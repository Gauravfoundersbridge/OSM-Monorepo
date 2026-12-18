import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { SqlRow } from '../common/sql-row';
import {
  LINE_REFUSAL_LABELS,
  PolicyOrder,
  PolicyResult,
  RETURN_REASON_LABELS,
  RETURN_STATUSES,
  ReturnReason,
  ReturnStatus,
  availableActions,
  checkReturnPolicy,
  returnMachine,
} from '@oms/oms-domain';
import { DataSource, EntityManager } from 'typeorm';
import { CourierAccount } from '../couriers/courier-account.entity';
import { Location } from '../master-data/entities/location.entity';
import { Order } from '../orders/entities/order.entity';
import { addOutboxEvent } from '../outbox/outbox';
import { RefundsService } from '../refunds/refunds.service';
import { OrderSettingsService } from '../settings/order-settings.service';
import {
  Shipment,
  ShipmentPackage,
  ShipmentItem,
  ShipmentStatusHistory,
} from '../shipments/entities/shipment.entity';
import { ShipmentsService } from '../shipments/shipments.service';
import { transitionShipment } from '../shipments/shipment-status';
import { ShippingRatesService } from '../shipping/shipping-rates.service';
import { isMarketplaceChannel, maskPhone } from '../tracking/notifications/notification-policy';
import { applyReturnReceived } from './return-received';
import {
  AGGREGATE_RETURN,
  ReturnActor,
  addReturnEvent,
  lockReturn,
  transitionReturn,
} from './return-status';
import {
  QcGrade,
  ReturnEvent,
  ReturnItem,
  ReturnPickupAddress,
  ReturnRecord,
  ReturnSource,
} from './returns.entities';

/** Return statuses that still hold units (count against what can be returned again). */
const LIVE = RETURN_STATUSES.filter((s) => s !== 'rejected');
const OPEN_TABS = [
  'requested',
  'approved',
  'pickup_scheduled',
  'picked_up',
  'in_transit',
  'received',
  'qc_passed',
  'qc_failed',
  'refund_pending',
];
const DELIVERED_ORDER = ['delivered', 'returned', 'completed'];

export interface CreateReturnInput {
  orderId: string;
  source: ReturnSource;
  reasonCode: ReturnReason;
  comment?: string | null;
  photos?: string[];
  items: { orderLineId: string; qty: number; reasonCode?: ReturnReason }[];
  pickupAddress?: ReturnPickupAddress | null;
  channelReturnId?: string | null;
  reverseAwb?: string | null;
  reverseCourier?: string | null;
  /** Marketplace returns: the platform's refund amount (we record, we do not decide). */
  amountPaise?: number | null;
  overridePolicy?: boolean;
  overrideNote?: string | null;
}

export interface ReturnListQuery {
  tab?: string;
  channel?: string;
  reason?: string;
  courierAccountId?: string;
  locationId?: string;
  refundMethod?: string;
  source?: string;
  from?: string;
  to?: string;
  q?: string;
  limit?: number | string;
  cursor?: string;
}

export interface ReturnRow {
  id: string;
  returnNo: string;
  orderId: string;
  orderNo: string;
  channel: string;
  source: ReturnSource;
  customerName: string;
  customerPhoneMasked: string | null;
  itemCount: number;
  unitCount: number;
  skus: string[];
  reasonCode: ReturnReason;
  reasonLabel: string;
  status: ReturnStatus;
  requestedAt: Date;
  approvedAt: Date | null;
  reverseAwb: string | null;
  reverseCourier: string | null;
  reverseShipmentId: string | null;
  trackingStatus: string | null;
  receivedAt: Date | null;
  qcResult: string | null;
  refundId: string | null;
  refundStatus: string | null;
  refundAmountPaise: number | null;
  refundProposalPaise: number;
  refundMethod: string | null;
  claimStatus: string | null;
  ageHours: number;
}

/**
 * Returns (Phase 7, Build Spec 1 §7.2; design note 08; ClickPost returns): policy check and
 * refund proposal, approval, reverse pickup as a `direction = 'reverse'` shipment (ClickPost RVP)
 * through the courier adapters, receipt and QC (WMS stand-ins), and the refund hand-off.
 */
@Injectable()
export class ReturnsService {
  private readonly logger = new Logger(ReturnsService.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly settings: OrderSettingsService,
    private readonly refunds: RefundsService,
    private readonly rates: ShippingRatesService,
    private readonly shipments: ShipmentsService,
  ) {}

  // ---------------------------------------------------------------- policy

  /** Loads what the policy check needs: lines with delivered units and dates, refundable cap. */
  private async policyOrder(manager: EntityManager, order: Order): Promise<PolicyOrder> {
    const lines = await manager.query(
      `SELECT l.id, l.sku, l.qty_ordered, l.qty_cancelled, l.qty_delivered, l.qty_returned,
              l.line_total_paise, l.discount_paise, s.status AS shipment_status,
              coalesce(s.delivered_at,
                       (SELECT max(h.changed_at) FROM order_status_history h
                         WHERE h.order_id = l.order_id AND h.to_status = 'delivered')) AS delivered_at,
              (SELECT coalesce(sum(ri.qty), 0)::int FROM return_items ri JOIN returns r ON r.id = ri.return_id
                WHERE ri.order_line_id = l.id AND r.status = ANY($2)) AS in_returns
         FROM order_lines l LEFT JOIN shipments s ON s.id = l.shipment_id
        WHERE l.order_id = $1 ORDER BY l.line_no`,
      [order.id, LIVE],
    );
    const orderDelivered = DELIVERED_ORDER.includes(order.status);
    const lineDiscounts = lines.reduce(
      (sum: number, l: SqlRow) => sum + Number(l.discount_paise),
      0,
    );
    const refundable = await this.refunds.refundableFor(manager, order);
    // COD / unpaid orders: the cap is what was collected (refundableFor counts it once delivered).
    return {
      channel: order.channel,
      orderDiscountPaise: Math.max(order.discountPaise - lineDiscounts, 0),
      refundableCapPaise: refundable,
      lines: lines.map((l: SqlRow) => {
        const open = l.qty_ordered - l.qty_cancelled;
        const delivered =
          l.qty_delivered + l.qty_returned > 0
            ? l.qty_delivered + l.qty_returned
            : l.shipment_status === 'delivered' || orderDelivered
              ? open
              : 0;
        return {
          id: l.id,
          sku: l.sku,
          qtyOrdered: l.qty_ordered,
          qtyDelivered: delivered,
          qtyInReturns: Number(l.in_returns),
          lineTotalPaise: Number(l.line_total_paise),
          deliveredAt: delivered > 0 && l.delivered_at ? new Date(l.delivered_at) : null,
        };
      }),
    };
  }

  async policyCheck(
    organisationId: string,
    orderId: string,
    lines: { orderLineId: string; qty: number }[],
    reason: ReturnReason,
  ) {
    const order = await this.loadOrder(organisationId, orderId);
    const settings = (await this.settings.get(organisationId)).returns;
    const policyOrder = await this.policyOrder(this.dataSource.manager, order);
    const request = lines.length
      ? lines
      : policyOrder.lines.map((l) => ({
          orderLineId: l.id,
          qty: Math.max(l.qtyDelivered - l.qtyInReturns, 1),
        }));
    const result = checkReturnPolicy(policyOrder, request, reason, settings, new Date());
    return {
      ...this.describePolicy(result),
      marketplace: isMarketplaceChannel(order.channel),
      orderLines: policyOrder.lines.map((l) => ({
        orderLineId: l.id,
        sku: l.sku,
        returnableQty: Math.max(l.qtyDelivered - l.qtyInReturns, 0),
        deliveredAt: l.deliveredAt,
      })),
    };
  }

  private describePolicy(result: PolicyResult) {
    return {
      ...result,
      lines: result.lines.map((l) => ({
        ...l,
        refusalLabels: l.refusals.map((r) => LINE_REFUSAL_LABELS[r]),
      })),
    };
  }

  // ---------------------------------------------------------------- create

  async create(organisationId: string, input: CreateReturnInput, actor: ReturnActor) {
    if (!input.items?.length) throw new BadRequestException('Pick at least one line to return.');
    const settingsAll = await this.settings.get(organisationId);
    const settings = settingsAll.returns;
    const created = await this.dataSource.transaction(async (manager) => {
      const order = await manager
        .getRepository(Order)
        .createQueryBuilder('o')
        .setLock('pessimistic_write')
        .where('o.id = :id AND o.organisation_id = :organisationId', {
          id: input.orderId,
          organisationId,
        })
        .getOne();
      if (!order) throw new NotFoundException(`Order ${input.orderId} not found`);
      const marketplace = input.source === 'marketplace';
      if (marketplace && !isMarketplaceChannel(order.channel))
        throw new UnprocessableEntityException(
          'Marketplace returns are only for marketplace orders.',
        );
      if (!marketplace && isMarketplaceChannel(order.channel) && input.source === 'customer')
        throw new UnprocessableEntityException(
          'Marketplace customers return through the marketplace; record it as a marketplace return.',
        );
      if (input.channelReturnId) {
        const dup = await manager.findOneBy(ReturnRecord, {
          organisationId,
          channel: order.channel,
          channelReturnId: input.channelReturnId,
        });
        if (dup) return { id: dup.id, existed: true, autoApprove: false };
      }

      const policyOrder = await this.policyOrder(manager, order);
      const request = input.items.map((i) => ({ orderLineId: i.orderLineId, qty: i.qty }));
      const policy = checkReturnPolicy(
        policyOrder,
        request,
        input.reasonCode,
        settings,
        new Date(),
      );
      // Quantity and unknown lines are never overridable; window / SKU / reason are, with a note.
      const hard = policy.lines.filter((l) =>
        l.refusals.some(
          (r) => r === 'unknown_line' || r === 'qty_exceeds_returnable' || r === 'not_delivered',
        ),
      );
      const blocked =
        hard.length > 0 || (!marketplace && !policy.eligible && !input.overridePolicy);
      if (blocked)
        throw new UnprocessableEntityException(
          `This return does not pass the return policy: ${[
            ...(!policy.reasonAllowed ? ['this reason is not accepted'] : []),
            ...policy.lines
              .filter((l) => l.refusals.length)
              .map(
                (l) =>
                  `${l.sku || 'unknown line'}: ${l.refusals.map((r) => LINE_REFUSAL_LABELS[r]).join(', ')}`,
              ),
          ].join('; ')}.`,
        );
      if (input.overridePolicy && !policy.eligible && !input.overrideNote?.trim())
        throw new BadRequestException('Add a note explaining why the policy is overridden.');

      const proposal = marketplace
        ? Math.max(Number(input.amountPaise ?? 0), 0)
        : policy.proposal.refundPaise;
      const [{ no }] = await manager.query(`SELECT nextval('return_no_seq')::text AS no`);
      const addr = order.shippingAddress;
      const inserted = await manager.insert(ReturnRecord, {
        organisationId,
        returnNo: `RET-${no}`,
        orderId: order.id,
        channel: order.channel,
        channelReturnId: input.channelReturnId ?? null,
        source: input.source,
        status: marketplace ? 'approved' : 'requested',
        reasonCode: input.reasonCode,
        customerComment: input.comment ?? null,
        photos: input.photos ?? [],
        policyResult: policy,
        policyOverridden: !policy.eligible && !marketplace,
        refundProposalPaise: proposal,
        refundMethod: marketplace
          ? 'marketplace'
          : settings.refundMethodDefault === 'store_credit'
            ? 'store_credit'
            : order.paymentMode === 'cod'
              ? 'bank_transfer'
              : 'gateway',
        approvedAt: marketplace ? new Date() : null,
        approvedBy: marketplace ? 'marketplace' : null,
        reverseAwb: input.reverseAwb ?? null,
        reverseCourier: input.reverseCourier ?? null,
        pickupAddress: input.pickupAddress ?? {
          name: order.customerName,
          phone: order.customerPhone,
          line1: addr.line1,
          line2: addr.line2 ?? null,
          city: addr.city,
          state: addr.state,
          pincode: addr.pincode,
        },
        returnLocationId: settings.returnLocationId ?? order.shipFromLocationId,
        createdBy: actor.by ?? null,
      });
      const id = inserted.identifiers[0].id as string;
      const unit = new Map(
        policy.lines.map((l) => [l.orderLineId, l.qty ? Math.round(l.refundPaise / l.qty) : 0]),
      );
      const skuOf = new Map(policyOrder.lines.map((l) => [l.id, l.sku]));
      await manager.insert(
        ReturnItem,
        input.items.map((i) => ({
          organisationId,
          returnId: id,
          orderLineId: i.orderLineId,
          sku: skuOf.get(i.orderLineId) ?? '',
          qty: i.qty,
          reasonCode: i.reasonCode ?? input.reasonCode,
          unitRefundPaise: unit.get(i.orderLineId) ?? 0,
        })),
      );
      const ret = { id, organisationId };
      await addReturnEvent(
        manager,
        ret,
        'requested',
        `Return requested (${RETURN_REASON_LABELS[input.reasonCode]}) — ${input.items.reduce((s, i) => s + i.qty, 0)} unit(s)`,
        actor,
        { source: input.source, comment: input.comment ?? null },
      );
      await addReturnEvent(
        manager,
        ret,
        'policy',
        policy.eligible
          ? `Policy passed; refund proposal ₹${(proposal / 100).toFixed(2)}`
          : marketplace
            ? 'Marketplace return: amounts follow the marketplace'
            : `Policy overridden: ${input.overrideNote}`,
        actor,
        { eligible: policy.eligible, proposal: policy.proposal },
      );
      await manager.query(
        `UPDATE customers SET returns_count = returns_count + 1, updated_at = now() WHERE id = $1`,
        [order.customerPartyId],
      );
      await addOutboxEvent(manager, {
        organisationId,
        eventType: 'oms.return.requested',
        aggregateType: AGGREGATE_RETURN,
        aggregateId: id,
        requestId: actor.requestId ?? null,
        payload: {
          returnId: id,
          returnNo: `RET-${no}`,
          orderId: order.id,
          channel: order.channel,
          source: input.source,
          reasonCode: input.reasonCode,
          items: input.items,
          refundProposalPaise: proposal,
          reverseAwb: input.reverseAwb ?? null,
        },
      });
      const autoApprove =
        !marketplace &&
        settings.autoApprove &&
        policy.eligible &&
        proposal <= settings.autoApproveMaxPaise;
      return { id, existed: false, autoApprove };
    });
    if (created.autoApprove)
      await this.approve(
        organisationId,
        created.id,
        {},
        { source: 'system', by: null },
        'Approved automatically (policy passed, within the limit)',
      );
    return this.record(organisationId, created.id);
  }

  // ---------------------------------------------------------------- decisions

  async approve(
    organisationId: string,
    id: string,
    dto: { refundProposalPaise?: number; refundMethod?: string; note?: string },
    actor: ReturnActor,
    summary?: string,
  ) {
    await this.dataSource.transaction(async (manager) => {
      const ret = await this.lock(manager, organisationId, id);
      const policyCap = (ret.policyResult as PolicyResult).proposal
        ? (ret.policyResult as PolicyResult).proposal.paidPaise
        : ret.refundProposalPaise;
      if (dto.refundProposalPaise !== undefined && dto.refundProposalPaise > policyCap)
        throw new UnprocessableEntityException(
          `The refund cannot exceed the paid value of the returned items (₹${(policyCap / 100).toFixed(2)}).`,
        );
      await transitionReturn(manager, ret, 'approve', {
        actor,
        summary: summary ?? `Approved${dto.note ? `: ${dto.note}` : ''}`,
        changes: {
          approvedAt: new Date(),
          approvedBy: actor.by ?? (actor.source === 'system' ? 'auto' : 'desk'),
          ...(dto.refundProposalPaise !== undefined
            ? { refundProposalPaise: dto.refundProposalPaise }
            : {}),
          ...(dto.refundMethod ? { refundMethod: dto.refundMethod } : {}),
        },
        data: { refundProposalPaise: dto.refundProposalPaise ?? ret.refundProposalPaise },
      });
    });
    return this.record(organisationId, id);
  }

  async reject(organisationId: string, id: string, reason: string, actor: ReturnActor) {
    await this.dataSource.transaction(async (manager) => {
      const ret = await this.lock(manager, organisationId, id);
      await transitionReturn(manager, ret, 'reject', {
        actor,
        reason,
        summary: `Rejected: ${reason}`,
        changes: { rejectedReason: reason },
      });
    });
    return this.record(organisationId, id);
  }

  async close(organisationId: string, id: string, note: string | undefined, actor: ReturnActor) {
    await this.dataSource.transaction(async (manager) => {
      const ret = await this.lock(manager, organisationId, id);
      await transitionReturn(manager, ret, 'close', {
        actor,
        summary: note ? `Closed: ${note}` : 'Closed',
      });
    });
    return this.record(organisationId, id);
  }

  async note(organisationId: string, id: string, note: string, actor: ReturnActor) {
    const ret = await this.load(organisationId, id);
    await addReturnEvent(this.dataSource.manager, ret, 'note', note, actor);
    return this.record(organisationId, id);
  }

  /** Missing or damaged item: claim draft for Recon with the QC photos (§7.2). */
  async raiseClaim(organisationId: string, id: string, note: string, actor: ReturnActor) {
    await this.dataSource.transaction(async (manager) => {
      const ret = await this.lock(manager, organisationId, id);
      if (
        !['received', 'qc_passed', 'qc_failed', 'refund_pending', 'refunded', 'closed'].includes(
          ret.status,
        )
      )
        throw new ConflictException('A claim can be raised once the return has been received.');
      if (ret.claimStatus) throw new ConflictException(`A claim is already ${ret.claimStatus}.`);
      await manager.update(ReturnRecord, { id }, { claimStatus: 'draft', claimNote: note });
      await addReturnEvent(manager, ret, 'claim', `Claim drafted for Recon: ${note}`, actor);
      const photos = await manager.findBy(ReturnItem, { returnId: id });
      await addOutboxEvent(manager, {
        organisationId,
        eventType: 'oms.claim.drafted',
        aggregateType: AGGREGATE_RETURN,
        aggregateId: id,
        requestId: actor.requestId ?? null,
        payload: {
          kind: 'return',
          reason:
            ret.source === 'marketplace'
              ? 'marketplace_return_damaged_or_missing'
              : 'return_damaged_or_missing',
          returnId: id,
          returnNo: ret.returnNo,
          orderId: ret.orderId,
          reverseAwb: ret.reverseAwb,
          note,
          evidence: photos.flatMap((p) => p.qcPhotos),
        },
      });
    });
    return this.record(organisationId, id);
  }

  // ---------------------------------------------------------------- reverse pickup

  /** Reverse-pickup courier options (ClickPost RVP allocation): reverse-capable, cheapest first. */
  async pickupOptions(organisationId: string, id: string) {
    const ret = await this.load(organisationId, id);
    const location = await this.returnLocation(organisationId, ret);
    const weightG = await this.returnWeight(ret);
    const quotes = await this.rates.rates(organisationId, {
      fromPincode: ret.pickupAddress?.pincode,
      toPincode: location.pincode,
      weightG,
      paymentMode: 'prepaid',
      reverse: true,
    } as never);
    // One option per courier account: the cheapest of its services (schedule-pickup takes the account).
    const best = new Map<string, (typeof quotes.quotes)[number]>();
    for (const q of quotes.quotes) {
      const seen = best.get(q.courierAccountId);
      if (!seen || (q.reversePaise ?? 1e12) < (seen.reversePaise ?? 1e12))
        best.set(q.courierAccountId, q);
    }
    return [...best.values()]
      .map((q) => ({
        courierAccountId: q.courierAccountId,
        label: q.label,
        provider: q.provider,
        serviceable: q.serviceable && q.reversePaise !== null,
        reason:
          q.reason ?? (q.reversePaise === null ? 'No reverse pickup on this account' : undefined),
        reversePaise: q.reversePaise,
        tatDays: q.tatDays,
      }))
      .sort(
        (a, b) =>
          Number(b.serviceable) - Number(a.serviceable) ||
          (a.reversePaise ?? 1e12) - (b.reversePaise ?? 1e12),
      );
  }

  async schedulePickup(
    organisationId: string,
    id: string,
    dto: { courierAccountId?: string },
    actor: ReturnActor,
  ) {
    const ret = await this.load(organisationId, id);
    if (ret.status !== 'approved')
      throw new ConflictException(
        `A pickup can be booked for an approved return; this one is ${ret.status.replace(/_/g, ' ')}.`,
      );
    if (ret.source === 'marketplace')
      throw new ConflictException('The marketplace books the reverse pickup for its returns.');
    if (!ret.pickupAddress)
      throw new UnprocessableEntityException('The return has no pickup address.');
    const options = await this.pickupOptions(organisationId, id);
    const chosen = dto.courierAccountId
      ? options.find((o) => o.courierAccountId === dto.courierAccountId)
      : options.find((o) => o.serviceable);
    if (!chosen || !chosen.serviceable)
      throw new UnprocessableEntityException(
        dto.courierAccountId
          ? `That courier cannot pick up from ${ret.pickupAddress.pincode}: ${chosen?.reason ?? 'not serviceable'}.`
          : `No reverse-pickup courier serves ${ret.pickupAddress.pincode}.`,
      );
    const location = await this.returnLocation(organisationId, ret);
    const items = await this.dataSource.getRepository(ReturnItem).findBy({ returnId: id });
    const weightG = await this.returnWeight(ret);
    const account = await this.dataSource
      .getRepository(CourierAccount)
      .findOneByOrFail({ id: chosen.courierAccountId });
    const order = await this.loadOrder(organisationId, ret.orderId);

    const shipmentId = await this.dataSource.transaction(async (manager) => {
      const [{ no }] = await manager.query(`SELECT nextval('shipment_no_seq')::text AS no`);
      const addr = ret.pickupAddress!;
      const shipment = await manager.save(
        manager.create(Shipment, {
          organisationId,
          orderId: ret.orderId,
          shipmentNo: `SHP-${no}`,
          courierAccountId: account.id,
          courierCode: account.provider,
          subCourier: null,
          mode: (account.modes[0] ?? 'surface') as Shipment['mode'],
          direction: 'reverse',
          returnId: ret.id,
          awb: null,
          status: 'created',
          statusChangedAt: new Date(),
          paymentMode: 'prepaid',
          codAmountPaise: 0,
          declaredValuePaise: Math.max(ret.refundProposalPaise, 100),
          shipFromLocationId: location.id,
          shipToAddress: {
            name: addr.name,
            phone: addr.phone,
            email: order.customerEmail,
            line1: addr.line1,
            line2: addr.line2 ?? undefined,
            city: addr.city,
            state: addr.state,
            pincode: addr.pincode,
            country: 'India',
          },
          destinationPincode: addr.pincode,
          destinationCity: addr.city,
          destinationState: addr.state,
          expectedFreightPaise: chosen.reversePaise ?? 0,
          tatDays: chosen.tatDays,
          chargeableWeightG: weightG,
          declaredWeightG: weightG,
          invoiceNo: `RET-${ret.returnNo}`.slice(0, 40),
          invoiceDate: new Date().toISOString().slice(0, 10),
          version: 1,
          createdBy: actor.by ?? null,
        } as Partial<Shipment>),
      );
      const pkg = await manager.save(
        manager.create(ShipmentPackage, {
          organisationId,
          shipmentId: shipment.id,
          packageNo: 1,
          lengthMm: 300,
          widthMm: 250,
          heightMm: 100,
          declaredWeightG: weightG,
          packedWeightG: null,
          volumetricWeightG: 1500,
        } as Partial<ShipmentPackage>),
      );
      await manager.insert(
        ShipmentItem,
        items.map((i) => ({
          organisationId,
          shipmentId: shipment.id,
          packageId: pkg.id,
          orderLineId: i.orderLineId,
          qty: i.qty,
          batchNo: null,
        })),
      );
      await manager.insert(ShipmentStatusHistory, {
        organisationId,
        shipmentId: shipment.id,
        fromStatus: null,
        toStatus: 'created',
        action: 'create',
        source: actor.source === 'user' ? 'user' : 'system',
        note: `Reverse pickup for return ${ret.returnNo}`,
        changedBy: actor.by ?? null,
        requestId: actor.requestId ?? null,
      } as Partial<ShipmentStatusHistory>);
      return shipment.id;
    });

    // Book with the courier (AWB + label) through the same adapter path as forward shipments.
    try {
      await this.shipments.generateLabel(organisationId, shipmentId, {
        source: actor.source === 'user' ? 'user' : 'system',
        by: actor.by ?? null,
        requestId: actor.requestId ?? null,
      });
    } catch (error) {
      await this.dataSource.getRepository(Shipment).delete({ id: shipmentId, organisationId });
      throw new UnprocessableEntityException(
        `${account.label} did not accept the reverse pickup: ${(error as Error).message}`,
      );
    }
    const booked = await this.dataSource
      .getRepository(Shipment)
      .findOneByOrFail({ id: shipmentId });
    await this.dataSource.transaction(async (manager) => {
      const locked = await this.lock(manager, organisationId, id);
      await transitionReturn(manager, locked, 'schedule_pickup', {
        actor,
        summary: `Reverse pickup booked with ${account.label} (AWB ${booked.awb})`,
        changes: {
          reverseShipmentId: shipmentId,
          reverseAwb: booked.awb,
          reverseCourier: account.label,
        },
        data: { shipmentId, awb: booked.awb, courierAccountId: account.id },
      });
    });
    return this.record(organisationId, id);
  }

  async cancelPickup(organisationId: string, id: string, actor: ReturnActor) {
    const ret = await this.load(organisationId, id);
    if (ret.status !== 'pickup_scheduled' || !ret.reverseShipmentId)
      throw new ConflictException('There is no booked pickup to cancel.');
    await this.shipments.cancel(organisationId, ret.reverseShipmentId, 'Return pickup cancelled', {
      source: actor.source === 'user' ? 'user' : 'system',
      by: actor.by ?? null,
      requestId: actor.requestId ?? null,
    });
    // The reverse-shipment hook moves the return back to approved; make sure it did.
    const after = await this.load(organisationId, id);
    if (after.status === 'pickup_scheduled')
      await this.dataSource.transaction(async (manager) => {
        const locked = await this.lock(manager, organisationId, id);
        await transitionReturn(manager, locked, 'cancel_pickup', {
          actor,
          changes: { reverseShipmentId: null, reverseAwb: null, reverseCourier: null },
        });
      });
    return this.record(organisationId, id);
  }

  /** Dev/desk: move the reverse shipment along like courier scans would (sandbox courier). */
  async simulateReverse(
    organisationId: string,
    id: string,
    step: 'picked_up' | 'in_transit' | 'delivered',
    actor: ReturnActor,
  ) {
    const ret = await this.load(organisationId, id);
    if (!ret.reverseShipmentId) throw new ConflictException('No reverse shipment on this return.');
    const actions = {
      picked_up: ['pick_up'],
      in_transit: ['pick_up', 'in_transit'],
      delivered: ['pick_up', 'in_transit', 'deliver'],
    }[step];
    await this.dataSource.transaction(async (manager) => {
      for (const action of actions) {
        const s = await manager.findOneByOrFail(Shipment, { id: ret.reverseShipmentId! });
        const allowed: Record<string, string[]> = {
          pick_up: ['label_generated', 'manifested', 'created'],
          in_transit: ['picked_up'],
          deliver: ['picked_up', 'in_transit', 'out_for_delivery'],
        };
        if (!allowed[action].includes(s.status)) continue;
        await transitionShipment(manager, s, action as never, {
          actor: { source: 'courier', by: actor.by ?? null, requestId: actor.requestId ?? null },
          note: 'Simulated courier scan (sandbox)',
          changes:
            action === 'pick_up'
              ? { pickedUpAt: new Date() }
              : action === 'deliver'
                ? { deliveredAt: new Date() }
                : {},
        });
      }
    });
    await this.afterReceipt(organisationId, id);
    return this.record(organisationId, id);
  }

  // ---------------------------------------------------------------- receipt + QC (WMS stand-ins)

  async markReceived(
    organisationId: string,
    id: string,
    dto: { locationId?: string },
    actor: ReturnActor,
  ) {
    await this.dataSource.transaction(async (manager) => {
      const ret = await this.lock(manager, organisationId, id);
      // Receiving while a pickup is booked skips the courier steps.
      if (ret.status === 'pickup_scheduled')
        await transitionReturn(manager, ret, 'pick_up', {
          actor,
          summary: 'Picked up (received at the warehouse)',
        });
      await transitionReturn(manager, ret, 'receive', {
        actor,
        summary: 'Received at the warehouse',
        changes: {
          receivedAt: new Date(),
          receivedLocationId: dto.locationId ?? ret.returnLocationId,
        },
      });
      await applyReturnReceived(manager, ret, actor);
    });
    await this.afterReceipt(organisationId, id);
    return this.record(organisationId, id);
  }

  async grade(
    organisationId: string,
    id: string,
    dto: {
      items: { itemId: string; grade: QcGrade; notes?: string; photos?: string[] }[];
      notes?: string;
    },
    actor: ReturnActor,
  ) {
    await this.dataSource.transaction(async (manager) => {
      const ret = await this.lock(manager, organisationId, id);
      if (ret.status !== 'received')
        throw new ConflictException(
          `QC runs on a received return; this one is ${ret.status.replace(/_/g, ' ')}.`,
        );
      const items = await manager.findBy(ReturnItem, { returnId: id });
      const byId = new Map(dto.items.map((i) => [i.itemId, i]));
      const missing = items.filter((i) => !byId.has(i.id));
      if (missing.length)
        throw new BadRequestException(
          `Grade every item (${missing.map((m) => m.sku).join(', ')} missing).`,
        );
      for (const item of items) {
        const g = byId.get(item.id)!;
        await manager.update(
          ReturnItem,
          { id: item.id },
          {
            qcGrade: g.grade,
            disposition: g.grade,
            qcNotes: g.notes ?? null,
            qcPhotos: g.photos ?? [],
          },
        );
      }
      const passed = dto.items.every((i) => i.grade !== 'scrap');
      await addReturnEvent(
        manager,
        ret,
        'graded',
        `QC: ${dto.items.map((i) => i.grade).join(', ')}`,
        actor,
        {
          items: dto.items,
        },
      );
      await transitionReturn(manager, ret, passed ? 'qc_pass' : 'qc_fail', {
        actor,
        summary: passed ? 'QC passed' : 'QC failed (item scrapped)',
        changes: { qcResult: passed ? 'passed' : 'failed', qcNotes: dto.notes ?? null },
      });
    });
    await this.afterReceipt(organisationId, id);
    return this.record(organisationId, id);
  }

  /**
   * After receipt / QC / pickup: start the refund when the brand's rules say so (§10), and run a
   * refund that was approved earlier but waited for the return.
   */
  async afterReceipt(organisationId: string, id: string): Promise<void> {
    const ret = await this.load(organisationId, id);
    const settings = (await this.settings.get(organisationId)).returns;
    const system: ReturnActor = { source: 'system', by: null };
    if (ret.refundId) {
      await this.refunds.afterChange(organisationId, ret.refundId, { source: 'system', by: null });
      // A refund that completed before receipt (refund on pickup): catch the return up.
      const refund = await this.dataSource.query(`SELECT status FROM refunds WHERE id = $1`, [
        ret.refundId,
      ]);
      if (
        refund[0]?.status === 'completed' &&
        ['received', 'qc_passed', 'qc_failed'].includes(ret.status)
      )
        await this.dataSource.transaction(async (manager) => {
          const locked = await this.lock(manager, organisationId, id);
          await transitionReturn(manager, locked, 'request_refund', { actor: system });
          await transitionReturn(manager, locked, 'refund', {
            actor: system,
            summary: 'Refunded earlier (at pickup)',
          });
        });
      return;
    }
    if (ret.refundProposalPaise <= 0 || ret.source === 'marketplace') return;
    const due =
      ret.status === 'qc_passed' ||
      (ret.status === 'received' && !settings.requireQc) ||
      (settings.refundOnPickup &&
        ['picked_up', 'in_transit'].includes(ret.status) &&
        (await this.trusted(ret)));
    if (!due) return;
    try {
      const refundId = await this.dataSource.transaction((manager) =>
        this.refunds.createInTransaction(
          manager,
          organisationId,
          {
            orderId: ret.orderId,
            returnId: ret.id,
            source: (ret.refundMethod as never) ?? undefined,
            amountPaise: ret.refundProposalPaise,
            reason: 'return',
            note: `Return ${ret.returnNo}`,
          },
          { source: 'system', by: null },
        ),
      );
      await this.refunds.afterChange(organisationId, refundId, { source: 'system', by: null });
    } catch (error) {
      await addReturnEvent(
        this.dataSource.manager,
        ret,
        'refund',
        `Refund not started: ${(error as Error).message}`,
        system,
      );
      this.logger.warn(`Return ${ret.returnNo}: refund not started: ${(error as Error).message}`);
    }
  }

  private async trusted(ret: ReturnRecord): Promise<boolean> {
    const [row] = await this.dataSource.query(
      `SELECT 1 FROM customers c JOIN orders o ON o.customer_party_id = c.id
        WHERE o.id = $1 AND 'trusted' = ANY(c.tags)`,
      [ret.orderId],
    );
    return !!row;
  }

  // ---------------------------------------------------------------- read

  async list(organisationId: string, query: ReturnListQuery) {
    const tab = query.tab ?? 'open';
    if (!['open', 'all', ...RETURN_STATUSES].includes(tab))
      throw new BadRequestException(`tab must be one of open, all, ${RETURN_STATUSES.join(', ')}`);
    const limit = Math.min(Math.max(Number(query.limit) || 50, 1), 200);
    const where: string[] = ['r.organisation_id = $1'];
    const params: unknown[] = [organisationId];
    const add = (sql: string, value: unknown) => {
      params.push(value);
      where.push(sql.replace(/\?/g, `$${params.length}`));
    };
    if (query.channel) add('r.channel = ?', query.channel);
    if (query.reason) add('r.reason_code = ?', query.reason);
    if (query.source) add('r.source = ?', query.source);
    if (query.refundMethod) add('r.refund_method = ?', query.refundMethod);
    if (query.locationId) add('r.return_location_id = ?', query.locationId);
    if (query.courierAccountId) add('rs.courier_account_id = ?', query.courierAccountId);
    if (query.from) add('r.created_at >= ?::date', query.from);
    if (query.to) add(`r.created_at < ?::date + interval '1 day'`, query.to);
    if (query.q?.trim())
      add(
        '(r.return_no ILIKE ? OR o.order_no ILIKE ? OR r.reverse_awb ILIKE ?)',
        `%${query.q.trim()}%`,
      );
    const base = where.join(' AND ');
    const tabWhere =
      tab === 'all'
        ? 'TRUE'
        : tab === 'open'
          ? `r.status = ANY('{${OPEN_TABS.join(',')}}')`
          : `r.status = '${tab}'`;
    const offset = query.cursor
      ? Math.max(0, Number(Buffer.from(query.cursor, 'base64url').toString()) || 0)
      : 0;
    const from = `FROM returns r JOIN orders o ON o.id = r.order_id LEFT JOIN shipments rs ON rs.id = r.reverse_shipment_id`;
    const [ids, totals, facets] = await Promise.all([
      this.dataSource.query<{ id: string }[]>(
        `SELECT r.id ${from} WHERE ${base} AND ${tabWhere} ORDER BY r.created_at DESC, r.id DESC LIMIT ${limit + 1} OFFSET ${offset}`,
        params,
      ),
      this.dataSource.query<{ n: number }[]>(
        `SELECT count(*)::int AS n ${from} WHERE ${base} AND ${tabWhere}`,
        params,
      ),
      this.dataSource.query<{ status: string; n: number }[]>(
        `SELECT r.status, count(*)::int AS n ${from} WHERE ${base} GROUP BY r.status`,
        params,
      ),
    ]);
    const tabCounts: Record<string, number> = Object.fromEntries(
      RETURN_STATUSES.map((s) => [s, 0]),
    );
    for (const f of facets) tabCounts[f.status] = f.n;
    tabCounts.open = OPEN_TABS.reduce((s, t) => s + (tabCounts[t] ?? 0), 0);
    tabCounts.all = RETURN_STATUSES.reduce((s, t) => s + tabCounts[t], 0);
    return {
      items: await this.rows(
        organisationId,
        ids.slice(0, limit).map((r) => r.id),
      ),
      nextCursor:
        ids.length > limit ? Buffer.from(String(offset + limit)).toString('base64url') : null,
      total: totals[0]?.n ?? 0,
      facets: { tab: tabCounts },
    };
  }

  async forOrder(organisationId: string, orderId: string): Promise<ReturnRow[]> {
    await this.loadOrder(organisationId, orderId);
    const ids = await this.dataSource.query<{ id: string }[]>(
      `SELECT id FROM returns WHERE organisation_id = $1 AND order_id = $2 ORDER BY created_at DESC`,
      [organisationId, orderId],
    );
    return this.rows(
      organisationId,
      ids.map((r) => r.id),
    );
  }

  async record(organisationId: string, id: string) {
    const [row] = await this.rows(organisationId, [id]);
    if (!row) throw new NotFoundException(`Return ${id} not found`);
    const ret = await this.load(organisationId, id);
    const [items, events, order, reverse] = await Promise.all([
      this.dataSource.query(
        `SELECT ri.*, l.title_snapshot, l.unit_price_paise, l.line_no
           FROM return_items ri JOIN order_lines l ON l.id = ri.order_line_id
          WHERE ri.return_id = $1 ORDER BY l.line_no`,
        [id],
      ),
      this.dataSource
        .getRepository(ReturnEvent)
        .find({ where: { returnId: id }, order: { at: 'ASC' } }),
      this.loadOrder(organisationId, ret.orderId),
      ret.reverseShipmentId
        ? this.dataSource.getRepository(Shipment).findOneBy({ id: ret.reverseShipmentId })
        : Promise.resolve(null),
    ]);
    const refund = ret.refundId
      ? await this.refunds.record(organisationId, ret.refundId).catch(() => null)
      : null;
    const marketplace = ret.source === 'marketplace';
    const actions = availableActions(returnMachine, ret.status, {})
      .filter(
        (a) =>
          !['pick_up', 'in_transit', 'qc_pass', 'qc_fail', 'request_refund', 'refund'].includes(
            a.action,
          ),
      )
      .filter((a) => !(marketplace && a.action === 'schedule_pickup'))
      .map((a) =>
        a.action === 'receive' ? { ...a, action: 'mark_received', label: 'Mark received' } : a,
      );
    if (ret.status === 'received')
      actions.push({ action: 'grade' as never, label: 'Record QC', enabled: true });
    if (!ret.refundId && ['received', 'qc_passed', 'qc_failed'].includes(ret.status))
      actions.push({
        action: 'issue_refund' as never,
        label: 'Issue refund',
        enabled: !marketplace,
      });
    if (
      !ret.claimStatus &&
      ['received', 'qc_passed', 'qc_failed', 'refund_pending', 'refunded', 'closed'].includes(
        ret.status,
      )
    )
      actions.push({ action: 'raise_claim' as never, label: 'Raise claim', enabled: true });
    return {
      ...row,
      customerComment: ret.customerComment,
      photos: ret.photos,
      policy: ret.policyResult,
      policyOverridden: ret.policyOverridden,
      approvedBy: ret.approvedBy,
      rejectedReason: ret.rejectedReason,
      pickupAddress: ret.pickupAddress
        ? { ...ret.pickupAddress, phone: maskPhone(ret.pickupAddress.phone) }
        : null,
      returnLocationId: ret.returnLocationId,
      receivedLocationId: ret.receivedLocationId,
      qcNotes: ret.qcNotes,
      claimNote: ret.claimNote,
      booksCreditNoteId: ret.booksCreditNoteId,
      closedAt: ret.closedAt,
      version: ret.version,
      order: {
        id: order.id,
        orderNo: order.orderNo,
        status: order.status,
        paymentMode: order.paymentMode,
        totalPaise: order.totalPaise,
        paidPaise: order.paidPaise,
      },
      items: items.map((i: SqlRow) => ({
        id: i.id,
        orderLineId: i.order_line_id,
        lineNo: i.line_no,
        sku: i.sku,
        title: i.title_snapshot,
        qty: i.qty,
        reasonCode: i.reason_code,
        unitPricePaise: Number(i.unit_price_paise),
        unitRefundPaise: Number(i.unit_refund_paise),
        qcGrade: i.qc_grade,
        disposition: i.disposition,
        qcNotes: i.qc_notes,
        qcPhotos: i.qc_photos,
      })),
      reverseShipment: reverse
        ? {
            id: reverse.id,
            shipmentNo: reverse.shipmentNo,
            awb: reverse.awb,
            status: reverse.status,
            courierCode: reverse.courierCode,
            pickedUpAt: reverse.pickedUpAt,
            deliveredAt: reverse.deliveredAt,
            lastEventStatus: reverse.lastEventStatus,
            lastEventAt: reverse.lastEventAt,
            expectedFreightPaise: reverse.expectedFreightPaise,
          }
        : null,
      refund,
      timeline: events.map((e) => ({ kind: e.kind, summary: e.summary, at: e.at, by: e.by })),
      actions,
    };
  }

  private async rows(organisationId: string, ids: string[]): Promise<ReturnRow[]> {
    if (!ids.length) return [];
    const raw = await this.dataSource.query(
      `SELECT r.*, o.order_no, o.customer_name, o.customer_phone,
              rs.status AS reverse_status, rs.last_event_status,
              f.status AS refund_status, f.amount_paise AS refund_amount,
              (SELECT count(*)::int FROM return_items i WHERE i.return_id = r.id) AS item_count,
              (SELECT coalesce(sum(qty), 0)::int FROM return_items i WHERE i.return_id = r.id) AS unit_count,
              (SELECT array_agg(i.sku ORDER BY i.sku) FROM return_items i WHERE i.return_id = r.id) AS skus
         FROM returns r JOIN orders o ON o.id = r.order_id
         LEFT JOIN shipments rs ON rs.id = r.reverse_shipment_id
         LEFT JOIN refunds f ON f.id = r.refund_id
        WHERE r.organisation_id = $1 AND r.id = ANY($2)`,
      [organisationId, ids],
    );
    const byId = new Map<string, ReturnRow>(
      raw.map((r: SqlRow) => [
        r.id,
        {
          id: r.id,
          returnNo: r.return_no,
          orderId: r.order_id,
          orderNo: r.order_no,
          channel: r.channel,
          source: r.source,
          customerName: r.customer_name,
          customerPhoneMasked: r.source === 'marketplace' ? null : maskPhone(r.customer_phone),
          itemCount: r.item_count,
          unitCount: r.unit_count,
          skus: r.skus ?? [],
          reasonCode: r.reason_code,
          reasonLabel: RETURN_REASON_LABELS[r.reason_code as ReturnReason] ?? r.reason_code,
          status: r.status,
          requestedAt: r.created_at,
          approvedAt: r.approved_at,
          reverseAwb: r.reverse_awb,
          reverseCourier: r.reverse_courier,
          reverseShipmentId: r.reverse_shipment_id,
          trackingStatus: r.last_event_status ?? r.reverse_status ?? null,
          receivedAt: r.received_at,
          qcResult: r.qc_result,
          refundId: r.refund_id,
          refundStatus: r.refund_status,
          refundAmountPaise: r.refund_amount === null ? null : Number(r.refund_amount),
          refundProposalPaise: Number(r.refund_proposal_paise),
          refundMethod: r.refund_method,
          claimStatus: r.claim_status,
          ageHours: Math.floor((Date.now() - new Date(r.created_at).getTime()) / 3_600_000),
        } satisfies ReturnRow,
      ]),
    );
    return ids.map((id) => byId.get(id)).filter((r): r is ReturnRow => !!r);
  }

  async summary(organisationId: string) {
    const [counts] = await this.dataSource.query(
      `SELECT count(*) FILTER (WHERE status = 'requested')::int AS pending_approval,
              count(*) FILTER (WHERE status IN ('approved', 'pickup_scheduled', 'picked_up', 'in_transit'))::int AS pending_receipt,
              count(*) FILTER (WHERE status IN ('received'))::int AS pending_qc,
              count(*) FILTER (WHERE status = 'refund_pending')::int AS refund_pending
         FROM returns WHERE organisation_id = $1`,
      [organisationId],
    );
    const reasons = await this.dataSource.query(
      `SELECT reason_code, count(*)::int AS n FROM returns
        WHERE organisation_id = $1 AND created_at > now() - interval '30 days' GROUP BY 1 ORDER BY 2 DESC`,
      [organisationId],
    );
    return {
      pendingApproval: counts.pending_approval,
      pendingReceipt: counts.pending_receipt,
      pendingQc: counts.pending_qc,
      refundPending: counts.refund_pending,
      reasons30d: reasons.map((r: SqlRow) => ({
        reasonCode: r.reason_code,
        label: RETURN_REASON_LABELS[r.reason_code as ReturnReason] ?? r.reason_code,
        count: r.n,
      })),
    };
  }

  // ---------------------------------------------------------------- helpers

  private async returnLocation(organisationId: string, ret: ReturnRecord): Promise<Location> {
    const repo = this.dataSource.getRepository(Location);
    const location = ret.returnLocationId
      ? await repo.findOneBy({ id: ret.returnLocationId, organisationId })
      : await repo.findOne({
          where: { organisationId, isActive: true },
          order: { isDefault: 'DESC', code: 'ASC' },
        });
    if (!location)
      throw new UnprocessableEntityException('Set a return location first (Settings → Returns).');
    return location;
  }

  private async returnWeight(ret: ReturnRecord): Promise<number> {
    const [row] = await this.dataSource.query(
      `SELECT coalesce(sum(coalesce(l.weight_g, 500) * i.qty), 500)::int AS g
         FROM return_items i JOIN order_lines l ON l.id = i.order_line_id WHERE i.return_id = $1`,
      [ret.id],
    );
    return Math.max(Number(row?.g ?? 500), 100);
  }

  private async loadOrder(organisationId: string, id: string): Promise<Order> {
    const order = await this.dataSource.getRepository(Order).findOneBy({ id, organisationId });
    if (!order) throw new NotFoundException(`Order ${id} not found`);
    return order;
  }

  private async load(organisationId: string, id: string): Promise<ReturnRecord> {
    const ret = await this.dataSource.getRepository(ReturnRecord).findOneBy({ id, organisationId });
    if (!ret) throw new NotFoundException(`Return ${id} not found`);
    return ret;
  }

  private async lock(
    manager: EntityManager,
    organisationId: string,
    id: string,
  ): Promise<ReturnRecord> {
    const ret = await lockReturn(manager, organisationId, id);
    if (!ret) throw new NotFoundException(`Return ${id} not found`);
    return ret;
  }
}
