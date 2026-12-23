import { NdrService } from '../ndr/ndr.service';
import { AllocationService } from '../allocation/allocation.service';
import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { InjectRepository } from '@nestjs/typeorm';
import {
  ActionAvailability,
  ShipmentAction,
  ShipmentStatus,
  availableActions,
  shipmentMachine,
} from '@oms/oms-domain';
import { Brackets, DataSource, EntityManager, In, Repository, SelectQueryBuilder } from 'typeorm';
import {
  ListResult,
  clampLimit,
  containsPattern,
  countFacet,
  fetchCursorPage,
  parseSort,
  SortField,
} from '../common/list';
import { CourierAccount } from '../couriers/courier-account.entity';
import { findProvider } from '../couriers/providers';
import { Location } from '../master-data/entities/location.entity';
import { OrderLine } from '../orders/entities/order-line.entity';
import { Order } from '../orders/entities/order.entity';
import { transitionOrder } from '../orders/status/order-status';
import { addOutboxEvent } from '../outbox/outbox';
import {
  CourierApiError,
  CreateShipmentRequest,
  AdapterAddress,
} from '../shipping/adapters/courier-adapter';
import { CourierAdapterRegistry } from '../shipping/adapters/courier-adapter.registry';
import { LabelData, labelPdf, labelsPdf, labelZpl } from '../shipping/labels/label';
import { CONTENT_TYPES, ShippingFilesService, fileUrl } from '../shipping/shipping-files.service';
import { ShippingRatesService } from '../shipping/shipping-rates.service';
import { todayIst } from '../rate-cards/rate-cards.service';
import {
  BulkShipmentsDto,
  ChangeCourierDto,
  CreateShipmentDto,
  ListShipmentsQuery,
  MarkDeliveredDto,
  PackageDto,
} from './dto/shipment.dto';
import { Manifest } from './entities/manifest.entity';
import {
  Shipment,
  ShipmentItem,
  ShipmentPackage,
  ShipmentStatusHistory,
  ShippingFile,
} from './entities/shipment.entity';
import {
  ShipmentNotification,
  ShipmentTrackingEvent,
  TrackingPageSettings,
} from './entities/tracking.entity';
import { InvoicingService } from '../invoicing/invoicing.service';
import { PRE_PICKUP, TAB_STATUSES, tabCounts } from './shipment-tabs';
import {
  AGGREGATE_SHIPMENT,
  ShipmentActor,
  syncOrderFromShipment,
  transitionShipment,
} from './shipment-status';
import {
  ListContext,
  ShipmentListItem,
  ShipmentRecord,
  expectedTotal,
  toListItem,
  volumetricWeightG,
  weightVariance,
} from './shipment-views';

/**
 * Optional hook the tracking module (P4) provides under this token so bulk "refresh tracking"
 * can force a poll without a module cycle.
 */
export const SHIPMENT_TRACKING_REFRESHER = 'SHIPMENT_TRACKING_REFRESHER';
export interface ShipmentTrackingRefresher {
  refresh(organisationId: string, shipmentId: string): Promise<unknown>;
}

const SORTS: Record<string, SortField<Shipment>> = {
  createdAt: {
    expression: 's.created_at',
    type: 'timestamptz',
    value: (s) => s.createdAt.toISOString(),
  },
  statusChangedAt: {
    expression: 's.status_changed_at',
    type: 'timestamptz',
    value: (s) => s.statusChangedAt.toISOString(),
  },
  lastEventAt: {
    expression: "COALESCE(s.last_event_at, 'epoch'::timestamptz)",
    type: 'timestamptz',
    value: (s) => (s.lastEventAt ?? new Date(0)).toISOString(),
  },
  expectedDeliveryDate: {
    expression: "COALESCE(s.expected_delivery_date, '1970-01-01'::date)",
    type: 'date',
    value: (s) => s.expectedDeliveryDate ?? '1970-01-01',
  },
};

/** Machine actions people trigger from the record; courier-scan-driven ones are hidden. */
const MANUAL_ACTIONS: Partial<Record<ShipmentAction, { name: string; label: string }>> = {
  generate_label: { name: 'generate_label', label: 'Generate label' },
  deliver: { name: 'mark_delivered', label: 'Mark delivered' },
  reattempt: { name: 'reattempt', label: 'Re-attempt' },
  initiate_rto: { name: 'convert_rto', label: 'Convert to RTO' },
  mark_lost: { name: 'mark_lost', label: 'Mark lost' },
  cancel: { name: 'cancel', label: 'Cancel shipment' },
};

const ORDER_SHIPPABLE = ['confirmed', 'allocated', 'packed'];
const ACTIVE_FOR_ITEMS: ShipmentStatus[] = [
  'created',
  'label_generated',
  'manifested',
  'picked_up',
  'in_transit',
  'out_for_delivery',
  'delivered',
  'ndr',
  'rto_initiated',
  'rto_in_transit',
  'rto_delivered',
  'lost',
  'damaged',
];

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * Shipments (P3, Build Spec 1 §6.2–6.4, §11): list, record, create with expected charges, labels
 * through the courier adapter, manual outcomes and bulk actions. Status changes go through
 * `transitionShipment` (history + outbox + order sync).
 */
@Injectable()
export class ShipmentsService {
  private readonly logger = new Logger(ShipmentsService.name);

  constructor(
    private readonly dataSource: DataSource,
    @InjectRepository(Shipment) private readonly shipments: Repository<Shipment>,
    @InjectRepository(ShipmentPackage) private readonly packages: Repository<ShipmentPackage>,
    @InjectRepository(ShipmentItem) private readonly items: Repository<ShipmentItem>,
    @InjectRepository(Order) private readonly orders: Repository<Order>,
    @InjectRepository(OrderLine) private readonly lines: Repository<OrderLine>,
    @InjectRepository(CourierAccount) private readonly accounts: Repository<CourierAccount>,
    @InjectRepository(Location) private readonly locations: Repository<Location>,
    @InjectRepository(Manifest) private readonly manifests: Repository<Manifest>,
    private readonly rates: ShippingRatesService,
    private readonly adapters: CourierAdapterRegistry,
    private readonly files: ShippingFilesService,
    private readonly moduleRef: ModuleRef,
  ) {}

  /** Phase 6: the shipment's open NDR case, so desk actions go through it (courier push + log). */
  private async activeNdrCase(organisationId: string, shipmentId: string) {
    let service: NdrService;
    try {
      service = this.moduleRef.get(NdrService, { strict: false });
    } catch {
      return null;
    }
    const [row] = await this.dataSource.query<{ id: string }[]>(
      `SELECT id FROM ndr_cases WHERE organisation_id = $1 AND shipment_id = $2 AND closed_at IS NULL LIMIT 1`,
      [organisationId, shipmentId],
    );
    return row ? { id: row.id, service } : null;
  }

  /** Allocation engine (Phase 5), looked up lazily so shipments does not import its module. */
  private allocationService(): AllocationService | null {
    try {
      return this.moduleRef.get(AllocationService, { strict: false });
    } catch {
      return null;
    }
  }

  // ------------------------------------------------------------------ list

  async list(
    organisationId: string,
    query: ListShipmentsQuery,
  ): Promise<ListResult<ShipmentListItem>> {
    const sort = parseSort(query.sort, SORTS, '-createdAt');
    const limit = clampLimit(query.limit);

    const base = this.filtered(organisationId, query, false);
    const statusFacet = await countFacet(this.filtered(organisationId, query, true), 's.status');
    const total = await base.clone().getCount();
    const page = await fetchCursorPage(base, sort, {
      cursor: query.cursor,
      limit,
      idColumn: 's.id',
    });
    const items = await this.toListItems(organisationId, page.items);
    return {
      items,
      nextCursor: page.nextCursor,
      total,
      facets: { tabs: tabCounts(statusFacet), status: statusFacet },
    };
  }

  /** Every row matching the filters (export), newest first, capped at 10,000. */
  async exportCsv(organisationId: string, query: ListShipmentsQuery): Promise<string> {
    const rows = await this.filtered(organisationId, query, false)
      .orderBy('s.created_at', 'DESC')
      .limit(10_000)
      .getMany();
    const items = await this.toListItems(organisationId, rows);
    const head = [
      'AWB',
      'Shipment no',
      'Order no',
      'Channel',
      'Courier',
      'Mode',
      'Ship from',
      'Destination city',
      'Destination state',
      'Pincode',
      'Packages',
      'Declared weight g',
      'Packed weight g',
      'Payment',
      'COD amount',
      'Status',
      'Last event',
      'Last event at',
      'Promised delivery',
      'Expected delivery',
      'Attempts',
      'Manifest',
      'Expected freight',
      'Delayed',
      'Stuck',
      'Created at',
      'Picked up at',
      'Delivered at',
    ];
    const cell = (v: unknown) => {
      const s =
        v === null || v === undefined ? '' : v instanceof Date ? v.toISOString() : String(v);
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const lines = items.map((i) =>
      [
        i.awb,
        i.shipmentNo,
        i.orderNo,
        i.channel,
        i.courierLabel,
        i.mode,
        i.shipFromName,
        i.destinationCity,
        i.destinationState,
        i.destinationPincode,
        i.packageCount,
        i.declaredWeightG,
        i.packedWeightG,
        i.paymentMode,
        (i.codAmountPaise / 100).toFixed(2),
        i.status,
        i.lastEventStatus,
        i.lastEventAt,
        i.promisedDeliveryDate,
        i.expectedDeliveryDate,
        i.attempts,
        i.manifestNo,
        (i.expectedTotalPaise / 100).toFixed(2),
        i.isDelayed,
        i.isStuck,
        i.createdAt,
        i.pickedUpAt,
        i.deliveredAt,
      ]
        .map(cell)
        .join(','),
    );
    return [head.join(','), ...lines].join('\n') + '\n';
  }

  private filtered(
    organisationId: string,
    q: ListShipmentsQuery,
    forFacet: boolean,
  ): SelectQueryBuilder<Shipment> {
    const b = this.shipments
      .createQueryBuilder('s')
      .where('s.organisation_id = :organisationId', { organisationId })
      // Return pickups (design note 08) are listed on the return, not with forward shipments.
      .andWhere('s.direction = :direction', {
        direction: (q as { direction?: string }).direction === 'reverse' ? 'reverse' : 'forward',
      });
    if (!forFacet) {
      if (q.tab && q.tab !== 'all')
        b.andWhere('s.status IN (:...tabStatuses)', { tabStatuses: TAB_STATUSES[q.tab] });
      if (q.status) {
        const statuses = q.status
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
        if (statuses.length) b.andWhere('s.status IN (:...statuses)', { statuses });
      }
    }
    if (q.courierAccountId)
      b.andWhere('s.courier_account_id = :courierAccountId', {
        courierAccountId: q.courierAccountId,
      });
    if (q.mode) b.andWhere('s.mode = :mode', { mode: q.mode });
    if (q.locationId)
      b.andWhere('s.ship_from_location_id = :locationId', { locationId: q.locationId });
    if (q.orderId) b.andWhere('s.order_id = :orderId', { orderId: q.orderId });
    if (q.paymentMode === 'cod') b.andWhere("s.payment_mode = 'cod'");
    if (q.paymentMode === 'prepaid') b.andWhere("s.payment_mode <> 'cod'");
    if (q.destinationState)
      b.andWhere('s.destination_state ILIKE :state', { state: q.destinationState });
    if (q.delayed !== undefined) b.andWhere('s.is_delayed = :delayed', { delayed: q.delayed });
    if (q.stuck !== undefined) b.andWhere('s.is_stuck = :stuck', { stuck: q.stuck });
    if (q.weightVariance !== undefined)
      b.andWhere('s.weight_variance_flag = :wv', { wv: q.weightVariance });
    if (q.channel)
      b.andWhere(
        'EXISTS (SELECT 1 FROM orders o WHERE o.id = s.order_id AND o.organisation_id = s.organisation_id AND o.channel = :channel)',
        { channel: q.channel },
      );
    const dateColumn = {
      created: 's.created_at',
      picked_up: 's.picked_up_at',
      delivered: 's.delivered_at',
    }[q.dateField ?? 'created'];
    if (q.from) b.andWhere(`${dateColumn} >= CAST(:from AS timestamptz)`, { from: q.from });
    if (q.to) b.andWhere(`${dateColumn} < CAST(:to AS date) + 1`, { to: q.to.slice(0, 10) });
    const term = q.q?.trim();
    if (term) {
      const like = containsPattern(term);
      b.andWhere(
        new Brackets((w) =>
          w
            .where('s.awb ILIKE :like', { like })
            .orWhere('s.shipment_no ILIKE :like', { like })
            .orWhere(
              'EXISTS (SELECT 1 FROM orders o WHERE o.id = s.order_id AND o.organisation_id = s.organisation_id AND (o.order_no ILIKE :like OR o.channel_order_no ILIKE :like))',
              { like },
            ),
        ),
      );
    }
    return b;
  }

  /** List rows with order, courier, location, manifest and package counts batch-loaded. */
  async toListItems(organisationId: string, rows: Shipment[]): Promise<ShipmentListItem[]> {
    if (!rows.length) return [];
    const ctx = await this.listContext(organisationId, rows);
    return rows.map((s) => toListItem(s, ctx));
  }

  private async listContext(organisationId: string, rows: Shipment[]): Promise<ListContext> {
    const ids = rows.map((r) => r.id);
    const orderIds = [...new Set(rows.map((r) => r.orderId))];
    const accountIds = [...new Set(rows.map((r) => r.courierAccountId))];
    const locationIds = [...new Set(rows.map((r) => r.shipFromLocationId))];
    const manifestIds = [...new Set(rows.map((r) => r.manifestId).filter((m): m is string => !!m))];
    const [orders, accounts, locations, manifests, counts] = await Promise.all([
      this.orders.find({
        where: { organisationId, id: In(orderIds) },
        select: ['id', 'orderNo', 'channel'],
      }),
      this.accounts.find({
        where: { organisationId, id: In(accountIds) },
        select: ['id', 'label'],
      }),
      this.locations.find({
        where: { organisationId, id: In(locationIds) },
        select: ['id', 'name'],
      }),
      manifestIds.length
        ? this.manifests.find({
            where: { organisationId, id: In(manifestIds) },
            select: ['id', 'manifestNo'],
          })
        : Promise.resolve([] as Manifest[]),
      this.packages
        .createQueryBuilder('p')
        .select('p.shipment_id', 'id')
        .addSelect('COUNT(*)::int', 'n')
        .where('p.shipment_id IN (:...ids)', { ids })
        .groupBy('p.shipment_id')
        .getRawMany<{ id: string; n: number }>(),
    ]);
    return {
      orders: new Map(orders.map((o) => [o.id, { orderNo: o.orderNo, channel: o.channel }])),
      accounts: new Map(accounts.map((a) => [a.id, a.label])),
      locations: new Map(locations.map((l) => [l.id, l.name])),
      manifests: new Map(manifests.map((m) => [m.id, m.manifestNo])),
      packageCounts: new Map(counts.map((c) => [c.id, Number(c.n)])),
    };
  }

  // ---------------------------------------------------------------- record

  async load(organisationId: string, id: string, manager?: EntityManager): Promise<Shipment> {
    const repo = manager ? manager.getRepository(Shipment) : this.shipments;
    const shipment = await repo.findOne({ where: { id, organisationId } });
    if (!shipment) throw new NotFoundException('Shipment not found.');
    return shipment;
  }

  async record(organisationId: string, id: string): Promise<ShipmentRecord> {
    const s = await this.load(organisationId, id);
    const m = this.dataSource.manager;
    const [
      [item],
      packages,
      items,
      events,
      history,
      notifications,
      order,
      account,
      settings,
      manifestDoc,
    ] = await Promise.all([
      this.toListItems(organisationId, [s]),
      this.packages.find({
        where: { shipmentId: s.id, organisationId },
        order: { packageNo: 'ASC' },
      }),
      this.items.find({ where: { shipmentId: s.id, organisationId } }),
      m.find(ShipmentTrackingEvent, {
        where: { shipmentId: s.id, organisationId },
        order: { eventAt: 'DESC' },
      }),
      m.find(ShipmentStatusHistory, {
        where: { shipmentId: s.id, organisationId },
        order: { changedAt: 'DESC' },
      }),
      m.find(ShipmentNotification, {
        where: { shipmentId: s.id, organisationId },
        order: { createdAt: 'DESC' },
      }),
      this.orders.findOne({ where: { id: s.orderId, organisationId } }),
      this.accounts.findOne({ where: { id: s.courierAccountId, organisationId } }),
      m.findOne(TrackingPageSettings, { where: { organisationId } }),
      s.manifestId
        ? this.manifests.findOne({ where: { id: s.manifestId, organisationId } })
        : Promise.resolve(null),
    ]);
    const lineIds = items.map((i) => i.orderLineId);
    const lines = lineIds.length ? await this.lines.find({ where: { id: In(lineIds) } }) : [];
    const lineById = new Map(lines.map((l) => [l.id, l]));
    const divisor = account?.volumetricDivisor ?? 5000;

    const fileIds = [s.labelFileId, s.labelZplFileId, manifestDoc?.documentFileId].filter(
      (f): f is string => !!f,
    );
    const fileRows = fileIds.length
      ? await m.find(ShippingFile, { where: { id: In(fileIds), organisationId } })
      : [];

    return {
      ...item,
      shipToAddress: s.shipToAddress,
      routingCode: s.routingCode,
      invoiceNo: s.invoiceNo,
      invoiceDate: s.invoiceDate,
      labelFileId: s.labelFileId,
      labelZplFileId: s.labelZplFileId,
      labelGeneratedAt: s.labelGeneratedAt,
      labelError: s.labelError,
      pod: s.pod,
      rtoInitiatedAt: s.rtoInitiatedAt,
      rtoDeliveredAt: s.rtoDeliveredAt,
      cancelReason: s.cancelReason,
      cancelledAt: s.cancelledAt,
      replacedByShipmentId: s.replacedByShipmentId,
      zone: s.zone,
      tatDays: s.tatDays,
      version: s.version,
      packages: packages.map((p) => {
        const volumetric =
          p.volumetricWeightG || volumetricWeightG(p.lengthMm, p.widthMm, p.heightMm, divisor);
        return {
          id: p.id,
          packageNo: p.packageNo,
          lengthMm: p.lengthMm,
          widthMm: p.widthMm,
          heightMm: p.heightMm,
          declaredWeightG: p.declaredWeightG,
          packedWeightG: p.packedWeightG,
          volumetricWeightG: volumetric,
          chargeableWeightG: Math.max(p.packedWeightG ?? p.declaredWeightG, volumetric),
          contents: p.contents,
          boxPresetId: p.boxPresetId,
          photoFileIds: p.photoFileIds,
        };
      }),
      items: items.map((i) => ({
        id: i.id,
        orderLineId: i.orderLineId,
        sku: lineById.get(i.orderLineId)?.sku ?? '',
        title: lineById.get(i.orderLineId)?.titleSnapshot ?? '',
        qty: i.qty,
        packageId: i.packageId,
      })),
      charges: {
        freightPaise: s.expectedFreightPaise,
        codFeePaise: s.expectedCodFeePaise,
        fuelPaise: s.expectedFuelPaise,
        gstPaise: s.expectedGstPaise,
        rtoPaise: s.expectedRtoPaise,
        totalPaise: expectedTotal(s),
        rateCardVersionId: s.rateCardVersionId,
        zone: s.zone,
        chargeableWeightG: s.chargeableWeightG,
      },
      documents: fileRows.map((f) => ({
        id: f.id,
        kind: f.kind,
        filename: f.filename,
        url: fileUrl(f.id),
      })),
      events: events.map((e) => ({
        id: e.id,
        eventAt: e.eventAt,
        receivedAt: e.receivedAt,
        courierStatusCode: e.courierStatusCode,
        courierStatusText: e.courierStatusText,
        mappedStatus: e.mappedStatus,
        clickpostStatusCode: e.clickpostStatusCode,
        ndrReason: e.ndrReason,
        location: e.location,
        source: e.source,
      })),
      history: history.map((h) => ({
        fromStatus: h.fromStatus,
        toStatus: h.toStatus,
        action: h.action,
        source: h.source,
        note: h.note,
        reasonCode: h.reasonCode,
        changedBy: h.changedBy,
        changedAt: h.changedAt,
      })),
      notifications: notifications.map((n) => ({
        id: n.id,
        trigger: n.trigger,
        channel: n.channel,
        recipientMasked: n.recipientMasked,
        template: n.template,
        status: n.status,
        skipReason: n.skipReason,
        createdAt: n.createdAt,
        sentAt: n.sentAt,
      })),
      actions: this.actionsFor(s),
      order: order
        ? {
            id: order.id,
            orderNo: order.orderNo,
            status: order.status,
            channel: order.channel,
            customerName: order.customerName,
          }
        : null,
      courier: {
        accountId: s.courierAccountId,
        label: account?.label ?? null,
        provider: s.courierCode,
        providerName: findProvider(s.courierCode)?.name ?? s.courierCode,
      },
      trackingUrl: settings && s.awb ? `/track/${settings.slug}/${s.awb}` : null,
    };
  }

  /** Action bar (§6.3): manual machine actions plus change courier and request pickup. */
  actionsFor(s: Shipment): ActionAvailability<string>[] {
    // Names match the routes the web posts to (`/shipments/:id/<name with - for _>`, `/label`, bulk).
    const machine: ActionAvailability<string>[] = availableActions(shipmentMachine, s.status, {})
      .filter((a) => MANUAL_ACTIONS[a.action])
      .map((a) => {
        const def = MANUAL_ACTIONS[a.action]!;
        return {
          ...a,
          action: def.name,
          label: a.action === 'generate_label' && s.labelFileId ? 'Regenerate label' : def.label,
        };
      });
    const prePickup = PRE_PICKUP.includes(s.status);
    if (!machine.some((a) => a.action === 'generate_label') && prePickup)
      machine.unshift({ action: 'generate_label', label: 'Regenerate label', enabled: true });
    machine.push(
      prePickup
        ? { action: 'change_courier', label: 'Change courier', enabled: true }
        : {
            action: 'change_courier',
            label: 'Change courier',
            enabled: false,
            reason: 'The courier already has the parcel.',
          },
    );
    const canPickup = s.status === 'label_generated' || s.status === 'manifested';
    machine.push(
      canPickup
        ? { action: 'request_pickup', label: 'Request pickup', enabled: true }
        : {
            action: 'request_pickup',
            label: 'Request pickup',
            enabled: false,
            reason:
              s.status === 'created' ? 'Generate the label first.' : 'Not waiting for pickup.',
          },
    );
    if (s.status === 'label_generated' && !s.manifestId)
      machine.push({ action: 'add_to_manifest', label: 'Add to manifest', enabled: true });
    if (
      s.awb &&
      !PRE_PICKUP.includes(s.status) &&
      !['delivered', 'rto_delivered', 'lost', 'damaged', 'cancelled'].includes(s.status)
    )
      machine.push({ action: 'refresh_tracking', label: 'Refresh tracking', enabled: true });
    return machine;
  }

  // ---------------------------------------------------------------- create

  async create(
    organisationId: string,
    dto: CreateShipmentDto,
    actor: ShipmentActor,
  ): Promise<ShipmentRecord> {
    const id = await this.createInternal(organisationId, dto, actor);
    if (dto.generateLabel) {
      try {
        await this.generateLabel(organisationId, id, actor);
      } catch (error) {
        // The shipment stays (label pending) with `label_error`; the record shows why.
        this.logger.warn(`Label for new shipment ${id} failed: ${(error as Error).message}`);
      }
    }
    return this.record(organisationId, id);
  }

  async createInternal(
    organisationId: string,
    dto: CreateShipmentDto,
    actor: ShipmentActor,
    replaces?: Shipment,
  ): Promise<string> {
    const order = await this.orders.findOne({
      where: { id: dto.orderId, organisationId },
      relations: { lines: true },
    });
    if (!order) throw new NotFoundException('Order not found.');
    if (!ORDER_SHIPPABLE.includes(order.status))
      throw new ConflictException(
        `A shipment can be created when the order is confirmed, allocated or packed; it is ${order.status.replace(/_/g, ' ')}.`,
      );
    if (order.fulfilmentType !== 'self')
      throw new ConflictException(
        'This order is fulfilled by the marketplace; it is not shipped by us.',
      );

    const account = await this.accounts.findOne({
      where: { id: dto.courierAccountId, organisationId },
    });
    if (!account) throw new NotFoundException('Courier account not found.');
    if (account.status !== 'active')
      throw new ConflictException(`${account.label} is ${account.status}.`);
    if (account.kind === 'aggregator')
      throw new BadRequestException(
        'Pick a courier under the aggregator, not the aggregator account itself.',
      );
    if (!account.modes.includes(dto.mode as never))
      throw new BadRequestException(`${account.label} does not offer ${dto.mode}.`);

    // §4 / §10: Allocated means stock is reserved. A confirmed order is allocated through the
    // allocation engine first (reservation + decision log) with the courier picked here.
    if (order.status === 'confirmed' && !replaces) {
      const allocation = this.allocationService();
      if (allocation) {
        await allocation.allocateForShipment(
          organisationId,
          order.id,
          { courierAccountId: account.id, mode: dto.mode },
          { source: 'user', by: actor.by ?? null, requestId: actor.requestId ?? null },
        );
        const fresh = await this.orders.findOne({
          where: { id: order.id, organisationId },
          relations: { lines: true },
        });
        if (fresh) Object.assign(order, fresh);
      }
    }

    const location = order.shipFromLocationId
      ? await this.locations.findOne({ where: { id: order.shipFromLocationId, organisationId } })
      : // The brand's default pickup location, else its first active one.
        await this.locations.findOne({
          where: { organisationId, isActive: true },
          order: { isDefault: 'DESC', code: 'ASC' },
        });
    if (!location)
      throw new UnprocessableEntityException('The order has no ship-from location; set one first.');

    // Lines and quantities: requested, or every open quantity not already in a live shipment.
    const shipped = await this.items
      .createQueryBuilder('i')
      .innerJoin(Shipment, 's', 's.id = i.shipment_id')
      .select('i.order_line_id', 'lineId')
      .addSelect('SUM(i.qty)::int', 'qty')
      .where('s.order_id = :orderId AND s.organisation_id = :organisationId', {
        orderId: order.id,
        organisationId,
      })
      .andWhere('s.status IN (:...active)', { active: ACTIVE_FOR_ITEMS })
      .groupBy('i.order_line_id')
      .getRawMany<{ lineId: string; qty: number }>();
    const inShipments = new Map(shipped.map((r) => [r.lineId, Number(r.qty)]));
    const openQty = (l: OrderLine) => l.qtyOrdered - l.qtyCancelled - (inShipments.get(l.id) ?? 0);
    const wanted = dto.items?.length
      ? dto.items
      : order.lines
          .filter((l) => openQty(l) > 0)
          .map((l) => ({ orderLineId: l.id, qty: openQty(l) }));
    if (!wanted.length)
      throw new ConflictException('Every line of this order is already in a shipment.');
    const lineById = new Map(order.lines.map((l) => [l.id, l]));
    for (const w of wanted) {
      const line = lineById.get(w.orderLineId);
      if (!line) throw new BadRequestException(`Line ${w.orderLineId} is not on this order.`);
      if (w.qty > openQty(line))
        throw new ConflictException(
          `Line ${line.lineNo} (${line.sku}) has only ${openQty(line)} left to ship.`,
        );
    }

    const shareOf = (l: OrderLine, qty: number) =>
      Math.round((l.lineTotalPaise * qty) / Math.max(1, l.qtyOrdered));
    const declaredValuePaise = wanted.reduce(
      (sum, w) => sum + shareOf(lineById.get(w.orderLineId)!, w.qty),
      0,
    );
    const isCod =
      order.paymentMode === 'cod' ||
      (order.paymentMode === 'partial' && order.codToCollectPaise > 0);
    const orderValue = order.lines.reduce((sum, l) => sum + l.lineTotalPaise, 0) || 1;
    const codAmountPaise = isCod
      ? Math.min(
          order.codToCollectPaise,
          Math.round((order.codToCollectPaise * declaredValuePaise) / orderValue),
        )
      : 0;

    const divisor = account.volumetricDivisor || 5000;
    const pkgs = dto.packages.map((p, i) => ({
      ...p,
      packageNo: i + 1,
      volumetricWeightG: volumetricWeightG(p.lengthMm, p.widthMm, p.heightMm, divisor),
    }));
    const declaredWeightG = pkgs.reduce((s, p) => s + p.declaredWeightG, 0);
    const packedWeightG = pkgs.every((p) => p.packedWeightG)
      ? pkgs.reduce((s, p) => s + (p.packedWeightG ?? 0), 0)
      : null;
    const first = pkgs[0];

    const quoteSet = await this.rates.rates(organisationId, {
      shipFromLocationId: location.id,
      toPincode: order.shippingAddress.pincode,
      weightG: Math.max(declaredWeightG, packedWeightG ?? 0),
      lengthCm: Math.max(1, Math.round(first.lengthMm / 10)),
      widthCm: Math.max(1, Math.round(first.widthMm / 10)),
      heightCm: Math.max(1, Math.round(first.heightMm / 10)),
      paymentMode: isCod ? 'cod' : 'prepaid',
      codAmountPaise: isCod ? codAmountPaise : undefined,
      mode: dto.mode,
    });
    const quote = quoteSet.quotes.find((q) => q.courierAccountId === account.id);
    if (!quote || !quote.serviceable)
      throw new UnprocessableEntityException(
        `${account.label} cannot take this shipment to ${order.shippingAddress.pincode}: ${quote?.reason ?? 'not serviceable'}.`,
      );

    const today = todayIst();
    const promised = quote.tatDays !== null ? addDays(today, quote.tatDays + 1) : null;

    return this.dataSource.transaction(async (manager) => {
      const [{ no }] = await manager.query(`SELECT nextval('shipment_no_seq')::text AS no`);
      const shipment = await manager.save(
        manager.create(Shipment, {
          organisationId,
          orderId: order.id,
          shipmentNo: `SHP-${no}`,
          courierAccountId: account.id,
          courierCode: account.provider,
          subCourier: null,
          mode: dto.mode as Shipment['mode'],
          awb: null,
          status: 'created',
          statusChangedAt: new Date(),
          paymentMode: isCod ? 'cod' : 'prepaid',
          codAmountPaise,
          declaredValuePaise,
          shipFromLocationId: location.id,
          shipToAddress: {
            ...order.shippingAddress,
            name: order.customerName,
            phone: order.customerPhone,
            email: order.customerEmail,
          },
          destinationPincode: order.shippingAddress.pincode,
          destinationCity: quoteSet.to.city ?? order.shippingAddress.city,
          destinationState: quoteSet.to.state ?? order.shippingAddress.state,
          // Phase 5 (§10 SLA): the order's promise wins; else the courier TAT from today.
          promisedDeliveryDate: order.promiseDate
            ? String(order.promiseDate).slice(0, 10)
            : promised,
          expectedDeliveryDate: promised,
          expectedFreightPaise: quote.freightPaise ?? 0,
          expectedCodFeePaise: quote.codFeePaise ?? 0,
          expectedFuelPaise: quote.fuelPaise ?? 0,
          expectedGstPaise: quote.gstPaise ?? 0,
          expectedRtoPaise: quote.rtoPaise ?? 0,
          rateCardVersionId: quote.rateCardId,
          zone: quote.zone,
          tatDays: quote.tatDays,
          chargeableWeightG: quote.chargeableWeightG ?? declaredWeightG,
          declaredWeightG,
          packedWeightG,
          weightVarianceFlag: weightVariance(declaredWeightG, packedWeightG),
          invoiceNo: `INV-${order.orderNo}`.slice(0, 40),
          invoiceDate: today,
          version: 1,
          createdBy: actor.by ?? null,
        }),
      );
      const savedPackages = await manager.save(
        pkgs.map((p) =>
          manager.create(ShipmentPackage, {
            organisationId,
            shipmentId: shipment.id,
            packageNo: p.packageNo,
            lengthMm: p.lengthMm,
            widthMm: p.widthMm,
            heightMm: p.heightMm,
            declaredWeightG: p.declaredWeightG,
            packedWeightG: p.packedWeightG ?? null,
            volumetricWeightG: p.volumetricWeightG,
            boxPresetId: p.boxPresetId ?? null,
            wmsPackageId: p.wmsPackageId ?? null,
            contents: p.contents ?? null,
          }),
        ),
      );
      await manager.insert(
        ShipmentItem,
        wanted.map((w) => ({
          organisationId,
          shipmentId: shipment.id,
          packageId: savedPackages.length === 1 ? savedPackages[0].id : null,
          orderLineId: w.orderLineId,
          qty: w.qty,
          batchNo: null,
        })),
      );
      await manager.update(
        OrderLine,
        { id: In(wanted.map((w) => w.orderLineId)) },
        { shipmentId: shipment.id },
      );
      await manager.insert(ShipmentStatusHistory, {
        organisationId,
        shipmentId: shipment.id,
        fromStatus: null,
        toStatus: 'created',
        action: replaces ? 'change_courier' : 'create',
        source: actor.source,
        reasonCode: null,
        note: replaces ? `Replaces ${replaces.shipmentNo} (${replaces.awb ?? 'no AWB'})` : null,
        changedBy: actor.by ?? null,
        requestId: actor.requestId ?? null,
      });
      await addOutboxEvent(manager, {
        organisationId,
        eventType: 'oms.shipment.created',
        aggregateType: AGGREGATE_SHIPMENT,
        aggregateId: shipment.id,
        requestId: actor.requestId,
        payload: {
          shipmentId: shipment.id,
          shipmentNo: shipment.shipmentNo,
          orderId: order.id,
          orderNo: order.orderNo,
          courierAccountId: account.id,
          courierCode: account.provider,
          mode: dto.mode,
          codAmountPaise,
          expectedTotalPaise: expectedTotal(shipment),
        },
      });
      // Order: confirmed → allocated (WMS reservation is a stub until the WMS milestone).
      await syncOrderFromShipment(manager, shipment, actor);
      return shipment.id;
    });
  }

  // ----------------------------------------------------------------- label

  async generateLabel(
    organisationId: string,
    id: string,
    actor: ShipmentActor,
  ): Promise<{ awb: string; labelFileId: string; labelZplFileId: string }> {
    const s = await this.load(organisationId, id);
    if (!PRE_PICKUP.includes(s.status))
      throw new ConflictException(
        `A label cannot be generated when the shipment is ${s.status.replace(/_/g, ' ')}.`,
      );
    const account = await this.accounts.findOneOrFail({
      where: { id: s.courierAccountId, organisationId },
    });
    // Phase 9 (§6.6): the invoice is issued at dispatch, so the label prints its real number.
    await this.ensureInvoice(organisationId, s, actor);
    const ctx = await this.labelContext(organisationId, s, account);

    let awb = s.awb;
    let routingCode = s.routingCode;
    let subCourier = s.subCourier;
    if (!awb) {
      try {
        const adapter = await this.adapters.forAccount(account);
        const result = await adapter.createShipment(account, ctx.request);
        awb = result.awb;
        routingCode = result.routingCode;
        subCourier = result.subCourier;
      } catch (error) {
        const message = (error as Error).message.slice(0, 480);
        await this.shipments.update({ id: s.id, organisationId }, { labelError: message });
        await this.accounts.increment({ id: account.id, organisationId }, 'failuresToday', 1);
        if (error instanceof CourierApiError && error.retryable)
          throw new BadGatewayException(message);
        throw new UnprocessableEntityException(message);
      }
    }

    const labelData: LabelData = { ...ctx.label, awb, routingCode };
    const pdf = labelPdf(labelData);
    const zpl = Buffer.from(labelZpl(labelData), 'utf8');

    await this.dataSource.transaction(async (manager) => {
      const labelFileId = await this.files.save(
        organisationId,
        {
          kind: 'label_pdf',
          contentType: CONTENT_TYPES.pdf,
          filename: `label-${awb}.pdf`,
          content: pdf,
        },
        manager,
      );
      const labelZplFileId = await this.files.save(
        organisationId,
        {
          kind: 'label_zpl',
          contentType: CONTENT_TYPES.zpl,
          filename: `label-${awb}.zpl`,
          content: zpl,
        },
        manager,
      );
      const changes = {
        awb,
        routingCode,
        subCourier,
        labelFileId,
        labelZplFileId,
        labelGeneratedAt: new Date(),
        labelError: null,
      };
      const fresh = await this.load(organisationId, id, manager);
      if (fresh.status === 'created' || fresh.status === 'label_generated')
        await transitionShipment(manager, fresh, 'generate_label', {
          actor,
          changes,
          note: fresh.labelFileId ? 'Label regenerated' : undefined,
        });
      else await manager.update(Shipment, { id, organisationId }, changes);
    });
    await this.accounts.update({ id: account.id, organisationId }, { lastLabelAt: new Date() });
    const done = await this.load(organisationId, id);
    return {
      awb: done.awb as string,
      labelFileId: done.labelFileId as string,
      labelZplFileId: done.labelZplFileId as string,
    };
  }

  /**
   * Phase 9: issue (or reuse) the order's invoice and copy its number and date onto the shipment.
   * Never fails the label: no GSTIN or any other problem is logged (the order gets the exception)
   * and the label keeps the placeholder number.
   */
  private async ensureInvoice(
    organisationId: string,
    s: Shipment,
    actor: ShipmentActor,
  ): Promise<void> {
    // A reverse pickup (return) is not a sale: no invoice.
    if (s.direction === 'reverse') return;
    let invoicing: InvoicingService;
    try {
      invoicing = this.moduleRef.get(InvoicingService, { strict: false });
    } catch {
      return;
    }
    try {
      const invoice = await invoicing.issueForOrder(
        null,
        organisationId,
        s.orderId,
        {
          source: actor.source === 'user' ? 'user' : 'system',
          by: actor.by ?? null,
          requestId: actor.requestId ?? null,
        },
        { shipmentId: s.id },
      );
      if (invoice.invoiceNo !== s.invoiceNo || invoice.invoiceDate !== s.invoiceDate) {
        await this.shipments.update(
          { id: s.id, organisationId },
          { invoiceNo: invoice.invoiceNo, invoiceDate: invoice.invoiceDate },
        );
        s.invoiceNo = invoice.invoiceNo;
        s.invoiceDate = invoice.invoiceDate;
      }
    } catch (error) {
      this.logger.warn(
        `Invoice for shipment ${s.shipmentNo ?? s.id} not issued: ${(error as Error).message}`,
      );
    }
  }

  /** Data for the adapter request and the platform label. */
  private async labelContext(
    organisationId: string,
    s: Shipment,
    account: CourierAccount,
  ): Promise<{ request: CreateShipmentRequest; label: Omit<LabelData, 'awb' | 'routingCode'> }> {
    const [order, location, packages, items] = await Promise.all([
      this.orders.findOneOrFail({ where: { id: s.orderId, organisationId } }),
      this.locations.findOneOrFail({ where: { id: s.shipFromLocationId, organisationId } }),
      this.packages.find({
        where: { shipmentId: s.id, organisationId },
        order: { packageNo: 'ASC' },
      }),
      this.items.find({ where: { shipmentId: s.id, organisationId } }),
    ]);
    const lines = items.length
      ? await this.lines.find({ where: { id: In(items.map((i) => i.orderLineId)) } })
      : [];
    const lineById = new Map(lines.map((l) => [l.id, l]));
    const registered = account.registeredLocations.find((r) => r.locationId === location.id);
    const sender: AdapterAddress = {
      name: location.name,
      phone: '',
      line1: location.address.line1,
      line2: location.address.line2,
      city: location.address.city,
      state: location.address.state,
      pincode: location.pincode,
      country: location.address.country || 'India',
      gstin: location.gstin,
    };
    const to = s.shipToAddress;
    const receiver: AdapterAddress = {
      name: to.name,
      phone: to.phone,
      email: to.email ?? null,
      line1: to.line1,
      line2: to.line2,
      city: to.city,
      state: to.state,
      pincode: to.pincode,
      country: to.country || 'India',
    };
    const adapterLines = items.map((i) => {
      const l = lineById.get(i.orderLineId);
      return {
        sku: l?.sku ?? '',
        title: l?.titleSnapshot ?? '',
        qty: i.qty,
        hsn: l?.hsnCode ?? null,
        unitPricePaise: l?.unitPricePaise ?? 0,
      };
    });
    const first = packages[0];
    const request: CreateShipmentRequest = {
      shipmentNo: s.shipmentNo,
      orderNo: order.orderNo,
      mode: s.mode,
      paymentMode: s.paymentMode === 'cod' ? 'cod' : 'prepaid',
      codAmountPaise: s.codAmountPaise,
      declaredValuePaise: s.declaredValuePaise,
      invoiceNo: s.invoiceNo,
      invoiceDate: s.invoiceDate,
      pickupLocationName: registered?.courierCode ?? location.code,
      sender,
      // For a reverse pickup (ClickPost RVP, design note 08) `receiver` is still the customer: it
      // is the pickup point, and the return address (our location) is where the parcel goes.
      receiver,
      returnAddress: sender,
      reverse: s.direction === 'reverse',
      packages: packages.map((p) => ({
        packageNo: p.packageNo,
        lengthMm: p.lengthMm,
        widthMm: p.widthMm,
        heightMm: p.heightMm,
        weightG: p.packedWeightG ?? p.declaredWeightG,
      })),
      lines: adapterLines,
    };
    const label: Omit<LabelData, 'awb' | 'routingCode'> = {
      orderNo: order.orderNo,
      shipmentNo: s.shipmentNo,
      courierName: findProvider(account.provider)?.name ?? account.label,
      mode: s.mode,
      paymentMode: s.paymentMode,
      codAmountPaise: s.codAmountPaise,
      declaredValuePaise: s.declaredValuePaise,
      invoiceNo: s.invoiceNo,
      invoiceDate: s.invoiceDate,
      weightG: s.packedWeightG ?? s.declaredWeightG,
      dimensionsCm: first
        ? `${first.lengthMm / 10}x${first.widthMm / 10}x${first.heightMm / 10}`
        : null,
      packageCount: packages.length,
      shipTo: { ...receiver, line2: receiver.line2 ?? null },
      shipFrom: { ...sender, line2: sender.line2 ?? null },
      returnTo: { ...sender, line2: sender.line2 ?? null },
      lines: adapterLines.map((l) => ({ sku: l.sku, title: l.title, qty: l.qty })),
      createdAt: s.createdAt,
    };
    return { request, label };
  }

  /** Merged PDF of the labels of `ids` (generating missing ones); returns the stored file id. */
  async printLabels(organisationId: string, ids: string[], actor: ShipmentActor) {
    const results: { id: string; ok: boolean; error?: string }[] = [];
    const pages: LabelData[] = [];
    for (const id of ids) {
      try {
        let s = await this.load(organisationId, id);
        if (!s.awb) {
          await this.generateLabel(organisationId, id, actor);
          s = await this.load(organisationId, id);
        }
        const account = await this.accounts.findOneOrFail({
          where: { id: s.courierAccountId, organisationId },
        });
        const ctx = await this.labelContext(organisationId, s, account);
        pages.push({ ...ctx.label, awb: s.awb as string, routingCode: s.routingCode });
        results.push({ id, ok: true });
      } catch (error) {
        results.push({ id, ok: false, error: (error as Error).message });
      }
    }
    const fileId = pages.length
      ? await this.files.save(organisationId, {
          kind: 'label_bulk_pdf',
          contentType: CONTENT_TYPES.pdf,
          filename: `labels-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '')}-${pages.length}.pdf`,
          content: labelsPdf(pages),
        })
      : undefined;
    return { results, fileId };
  }

  // --------------------------------------------------------------- actions

  async cancel(
    organisationId: string,
    id: string,
    reason: string,
    actor: ShipmentActor,
    skipOrderSync = false,
  ) {
    const s = await this.load(organisationId, id);
    if (!PRE_PICKUP.includes(s.status))
      throw new ConflictException(
        s.status === 'cancelled'
          ? 'The shipment is already cancelled.'
          : 'The courier already has the parcel; convert it to RTO instead.',
      );
    if (s.awb) {
      const account = await this.accounts.findOneOrFail({
        where: { id: s.courierAccountId, organisationId },
      });
      try {
        const adapter = await this.adapters.forAccount(account);
        await adapter.cancelShipment(account, s.awb);
      } catch (error) {
        throw new BadGatewayException(
          `The courier did not accept the cancellation: ${(error as Error).message}`,
        );
      }
    }
    await this.dataSource.transaction(async (manager) => {
      const fresh = await this.load(organisationId, id, manager);
      if (fresh.manifestId) {
        const manifest = await manager.findOne(Manifest, {
          where: { id: fresh.manifestId, organisationId },
        });
        if (manifest?.status === 'open') {
          await manager.query(
            `DELETE FROM manifest_items WHERE manifest_id = $1 AND shipment_id = $2`,
            [manifest.id, id],
          );
          await manager.decrement(Manifest, { id: manifest.id }, 'shipmentCount', 1);
        }
      }
      await transitionShipment(manager, fresh, 'cancel', {
        actor,
        reasonCode: 'cancelled',
        note: reason,
        changes: { cancelReason: reason, cancelledAt: new Date(), manifestId: null },
        skipOrderSync: true,
      });
      await manager.update(OrderLine, { shipmentId: id }, { shipmentId: null });
      if (!skipOrderSync) await this.deallocateIfNoLiveShipment(manager, fresh, actor);
    });
    return this.record(organisationId, id);
  }

  /** Order back to confirmed when its last live shipment is cancelled before pickup. */
  private async deallocateIfNoLiveShipment(
    manager: EntityManager,
    s: Shipment,
    actor: ShipmentActor,
  ) {
    const live = await manager.count(Shipment, {
      where: { orderId: s.orderId, organisationId: s.organisationId, status: In(ACTIVE_FOR_ITEMS) },
    });
    if (live) return;
    const order = await manager.findOne(Order, {
      where: { id: s.orderId, organisationId: s.organisationId },
    });
    if (order?.status === 'allocated')
      await transitionOrder(manager, order, 'deallocate', {
        actor: {
          source: actor.source === 'user' ? 'user' : 'system',
          by: actor.by,
          requestId: actor.requestId,
        },
        note: `Shipment ${s.shipmentNo} cancelled`,
      });
  }

  async changeCourier(
    organisationId: string,
    id: string,
    dto: ChangeCourierDto,
    actor: ShipmentActor,
  ) {
    const old = await this.load(organisationId, id);
    if (!PRE_PICKUP.includes(old.status))
      throw new ConflictException('The courier can be changed only before pickup.');
    if (old.courierAccountId === dto.courierAccountId && old.mode === dto.mode)
      throw new BadRequestException('Pick a different courier or mode.');
    const [packages, items] = await Promise.all([
      this.packages.find({
        where: { shipmentId: id, organisationId },
        order: { packageNo: 'ASC' },
      }),
      this.items.find({ where: { shipmentId: id, organisationId } }),
    ]);
    const hadLabel = !!old.awb;
    await this.cancel(organisationId, id, `Courier changed to another account`, actor, true);
    const newId = await this.createInternal(
      organisationId,
      {
        orderId: old.orderId,
        courierAccountId: dto.courierAccountId,
        mode: dto.mode,
        packages: packages.map((p) => ({
          lengthMm: p.lengthMm,
          widthMm: p.widthMm,
          heightMm: p.heightMm,
          declaredWeightG: p.declaredWeightG,
          packedWeightG: p.packedWeightG ?? undefined,
          contents: p.contents ?? undefined,
        })),
        items: items.map((i) => ({ orderLineId: i.orderLineId, qty: i.qty })),
      },
      actor,
      old,
    );
    await this.shipments.update({ id, organisationId }, { replacedByShipmentId: newId });
    if (hadLabel) {
      try {
        await this.generateLabel(organisationId, newId, actor);
      } catch (error) {
        this.logger.warn(
          `Label for replacement shipment ${newId} failed: ${(error as Error).message}`,
        );
      }
    }
    return this.record(organisationId, newId);
  }

  async updatePackages(
    organisationId: string,
    id: string,
    input: PackageDto[],
    actor: ShipmentActor,
  ) {
    const s = await this.load(organisationId, id);
    if (!PRE_PICKUP.includes(s.status))
      throw new ConflictException('Packages can be changed only before pickup.');
    const account = await this.accounts.findOneOrFail({
      where: { id: s.courierAccountId, organisationId },
    });
    const divisor = account.volumetricDivisor || 5000;
    await this.dataSource.transaction(async (manager) => {
      await manager.update(ShipmentItem, { shipmentId: id }, { packageId: null });
      await manager.delete(ShipmentPackage, { shipmentId: id, organisationId });
      const saved = await manager.save(
        input.map((p, i) =>
          manager.create(ShipmentPackage, {
            organisationId,
            shipmentId: id,
            packageNo: i + 1,
            lengthMm: p.lengthMm,
            widthMm: p.widthMm,
            heightMm: p.heightMm,
            declaredWeightG: p.declaredWeightG,
            packedWeightG: p.packedWeightG ?? null,
            volumetricWeightG: volumetricWeightG(p.lengthMm, p.widthMm, p.heightMm, divisor),
            boxPresetId: p.boxPresetId ?? null,
            wmsPackageId: p.wmsPackageId ?? null,
            contents: p.contents ?? null,
          }),
        ),
      );
      if (saved.length === 1)
        await manager.update(ShipmentItem, { shipmentId: id }, { packageId: saved[0].id });
      const declared = saved.reduce((sum, p) => sum + p.declaredWeightG, 0);
      const packed = saved.every((p) => p.packedWeightG)
        ? saved.reduce((sum, p) => sum + (p.packedWeightG ?? 0), 0)
        : null;
      const volumetric = saved.reduce((sum, p) => sum + p.volumetricWeightG, 0);
      await manager.update(
        Shipment,
        { id, organisationId },
        {
          declaredWeightG: declared,
          packedWeightG: packed,
          chargeableWeightG: Math.max(packed ?? declared, volumetric),
          weightVarianceFlag: weightVariance(declared, packed),
          version: () => 'version + 1',
        },
      );
      await addOutboxEvent(manager, {
        organisationId,
        eventType: 'oms.shipment.packages_updated',
        aggregateType: AGGREGATE_SHIPMENT,
        aggregateId: id,
        requestId: actor.requestId,
        payload: {
          shipmentId: id,
          declaredWeightG: declared,
          packedWeightG: packed,
          packages: saved.length,
        },
      });
    });
    return this.record(organisationId, id);
  }

  async markDelivered(
    organisationId: string,
    id: string,
    dto: MarkDeliveredDto,
    actor: ShipmentActor,
  ) {
    const now = new Date();
    await this.manual(
      organisationId,
      id,
      'deliver',
      actor,
      dto.note ?? 'Marked delivered manually',
      {
        deliveredAt: now,
        pod: { receiverName: dto.receiverName, deliveredAt: now.toISOString(), otpVerified: false },
        isDelayed: false,
        isStuck: false,
      },
    );
    return this.record(organisationId, id);
  }

  async markLost(
    organisationId: string,
    id: string,
    note: string | undefined,
    actor: ShipmentActor,
  ) {
    await this.manual(organisationId, id, 'mark_lost', actor, note ?? 'Marked lost', {
      isStuck: false,
    });
    return this.record(organisationId, id);
  }

  async convertRto(
    organisationId: string,
    id: string,
    note: string | undefined,
    actor: ShipmentActor,
  ) {
    const ndrCase = await this.activeNdrCase(organisationId, id);
    if (ndrCase) {
      await ndrCase.service.rto(
        organisationId,
        ndrCase.id,
        { reason: note },
        { source: 'user', by: actor.by ?? null, requestId: actor.requestId ?? null },
      );
      return this.record(organisationId, id);
    }
    await this.manual(organisationId, id, 'initiate_rto', actor, note ?? 'Converted to RTO', {
      rtoInitiatedAt: new Date(),
    });
    return this.record(organisationId, id);
  }

  async reattempt(
    organisationId: string,
    id: string,
    note: string | undefined,
    actor: ShipmentActor,
  ) {
    const ndrCase = await this.activeNdrCase(organisationId, id);
    if (ndrCase) {
      await ndrCase.service.reattempt(
        organisationId,
        ndrCase.id,
        { instructions: note },
        { source: 'user', by: actor.by ?? null, requestId: actor.requestId ?? null },
      );
      return this.record(organisationId, id);
    }
    await this.manual(organisationId, id, 'reattempt', actor, note ?? 'Re-attempt requested');
    return this.record(organisationId, id);
  }

  private async manual(
    organisationId: string,
    id: string,
    action: ShipmentAction,
    actor: ShipmentActor,
    note: string,
    changes: Partial<Shipment> = {},
  ) {
    await this.dataSource.transaction(async (manager) => {
      const s = await this.load(organisationId, id, manager);
      await transitionShipment(manager, s, action, { actor, note, reasonCode: 'manual', changes });
    });
  }

  // ------------------------------------------------------------------ bulk

  async bulk(organisationId: string, dto: BulkShipmentsDto, actor: ShipmentActor) {
    const ids = [...new Set(dto.ids)];
    const results: { id: string; ok: boolean; error?: string }[] = [];
    const each = async (fn: (id: string) => Promise<unknown>) => {
      for (const id of ids) {
        try {
          await fn(id);
          results.push({ id, ok: true });
        } catch (error) {
          results.push({ id, ok: false, error: (error as Error).message });
        }
      }
    };
    switch (dto.action) {
      case 'generate_labels':
        await each((id) => this.generateLabel(organisationId, id, actor));
        return { results };
      case 'print_labels':
        return this.printLabels(organisationId, ids, actor);
      case 'cancel': {
        const reason = dto.reason?.trim();
        if (!reason || reason.length < 2)
          throw new BadRequestException('Bulk cancel needs a reason.');
        await each((id) => this.cancel(organisationId, id, reason, actor));
        return { results };
      }
      case 'refresh_tracking': {
        let refresher: ShipmentTrackingRefresher | undefined;
        try {
          refresher = this.moduleRef.get<ShipmentTrackingRefresher>(SHIPMENT_TRACKING_REFRESHER, {
            strict: false,
          });
        } catch {
          refresher = undefined;
        }
        await each(async (id) => {
          if (!refresher) throw new Error('Tracking refresh is not available yet.');
          await refresher.refresh(organisationId, id);
        });
        return { results };
      }
      case 'add_to_manifest':
      case 'request_pickup': {
        const { ManifestsService } = await import('../manifests/manifests.service');
        const { PickupsService } = await import('../pickups/pickups.service');
        if (dto.action === 'add_to_manifest') {
          const manifests = this.moduleRef.get(ManifestsService, { strict: false });
          return { results: await manifests.addToOpenManifests(organisationId, ids) };
        }
        const pickups = this.moduleRef.get(PickupsService, { strict: false });
        return { results: await pickups.requestForShipments(organisationId, ids, actor) };
      }
    }
  }

  /** Short summaries for the order record (`GET /v1/orders/:id/shipments`). */
  async forOrder(organisationId: string, orderId: string) {
    const order = await this.orders.findOne({
      where: { id: orderId, organisationId },
      select: ['id'],
    });
    if (!order) throw new NotFoundException('Order not found.');
    const rows = await this.shipments.find({
      where: { organisationId, orderId },
      order: { createdAt: 'DESC' },
    });
    const items = await this.toListItems(organisationId, rows);
    return {
      items: items.map((i) => ({
        id: i.id,
        shipmentNo: i.shipmentNo,
        awb: i.awb,
        courierLabel: i.courierLabel,
        mode: i.mode,
        status: i.status,
        lastEventStatus: i.lastEventStatus,
        lastEventAt: i.lastEventAt,
        expectedDeliveryDate: i.expectedDeliveryDate,
        expectedTotalPaise: i.expectedTotalPaise,
        createdAt: i.createdAt,
      })),
    };
  }
}
