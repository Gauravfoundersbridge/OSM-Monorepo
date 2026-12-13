import {
  BadRequestException,
  ConflictException,
  HttpException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { autoSplitGroups, prorate, SplitGroupInput, validateSplit } from '@oms/oms-domain';
import { DataSource, EntityManager, In, IsNull, Repository } from 'typeorm';
import { CourierAccount } from '../couriers/courier-account.entity';
import { Location } from '../master-data/entities/location.entity';
import { OrderStatusHistory } from '../orders/entities/order-status-history.entity';
import { OrderLine } from '../orders/entities/order-line.entity';
import { Order } from '../orders/entities/order.entity';
import { OrderHold } from '../orders/holds/order-hold.entity';
import {
  AGGREGATE_ORDER,
  ChangeActor,
  recordLineChanges,
  recordOrderCreated,
  transitionOrder,
} from '../orders/status/order-status';
import { addOutboxEvent } from '../outbox/outbox';
import { AllocationSettings } from '../settings/order-settings.defaults';
import {
  AllocationOptions,
  AllocationPlanner,
  CourierOption,
  PackedFacts,
  CourierPlan,
  openQty,
  OrderPlan,
  publicLocation,
  toOptions,
} from './allocation-planner';
import { AllocationSettingsReader } from './allocation-settings';
import {
  Allocation,
  AllocationRule,
  CourierCandidate,
  LocationCandidate,
} from './entities/allocation.entities';
import {
  INVENTORY_PORT,
  InsufficientStockError,
  InventoryPort,
  Reservation,
} from './inventory/inventory.port';

/** Decision log entry (design note 06 `AllocationRecord`). */
export interface AllocationRecord {
  id: string;
  orderId: string;
  locationId: string;
  locationName: string | null;
  courierAccountId: string | null;
  courierName: string | null;
  mode: string | null;
  decidedBy: 'auto' | 'user';
  ruleId: string | null;
  ruleName: string | null;
  ruleVersion: number | null;
  strategy: string | null;
  isOverride: boolean;
  reason: string | null;
  recommended: Allocation['recommended'];
  candidates: Allocation['candidates'];
  reservationIds: string[];
  status: Allocation['status'];
  decidedAt: Date;
  actor: string | null;
}

export type AllocateResult =
  | ({ outcome: 'allocated' } & AllocationRecord)
  | { outcome: 'held'; orderId: string; reasonCode: string; message: string }
  | ({ outcome: 'split' } & SplitResult);

export interface SplitResult {
  parentId: string;
  children: { id: string; orderNo: string; status?: string; allocated?: boolean }[];
}

export interface AssignCourierInput {
  courierAccountId?: string;
  mode?: string;
  reason?: string;
  packedWeightG?: number;
  lengthMm?: number;
  widthMm?: number;
  heightMm?: number;
  /** System callers (label failure fallback). */
  decidedBy?: 'auto' | 'user';
  fallbackReason?: string;
}

export interface AllocateInput {
  locationId?: string;
  courierAccountId?: string;
  mode?: string;
  reason?: string;
}

/** `refuse`: never hold or split (shipment creation); `hold`: hold even when split is set. */
type PartialPolicy = 'setting' | 'refuse' | 'hold';

interface AllocateOptions {
  decidedBy: 'auto' | 'user';
  partial?: PartialPolicy;
  settings?: AllocationSettings;
}

export const BULK_ALLOCATION_ACTIONS = [
  'allocate',
  'allocate_to_location',
  'assign_courier',
] as const;
export type BulkAllocationAction = (typeof BULK_ALLOCATION_ACTIONS)[number];

export interface BulkAllocateItem {
  id: string;
  ok: boolean;
  status?: string;
  outcome?: AllocateResult['outcome'];
  error?: string;
}

/** Hold reason from the hold catalogue (§8.8) used for stock shortages. */
export const STOCK_HOLD_REASON = 'stock_short';
export const ADDRESS_HOLD_REASON = 'address_unserviceable';
const STOCK_EXCEPTIONS = ['stock_short', 'short_pick'];
const LIVE_SHIPMENT_STATUSES = [
  'created',
  'label_generated',
  'manifested',
  'picked_up',
  'in_transit',
  'out_for_delivery',
  'ndr',
];
const ORDER_AMOUNT_FIELDS = [
  'subtotalPaise',
  'discountPaise',
  'shippingChargedPaise',
  'codChargePaise',
  'giftwrapPaise',
  'taxPaise',
  'totalPaise',
  'paidPaise',
  'codToCollectPaise',
] as const;
const LINE_AMOUNT_FIELDS = [
  'discountPaise',
  'taxPaise',
  'cgstPaise',
  'sgstPaise',
  'igstPaise',
  'cessPaise',
  'lineTotalPaise',
] as const;

const actorName = (actor: ChangeActor) => actor.by ?? null;

/**
 * Warehouse + courier allocation (Build Spec 1 §6.1, §10, §11; design note 06). Reads stock and
 * reserves only through `InventoryPort`. Every decision is logged in `allocations` with all
 * candidates, the recommendation, rule id + version, and the override reason.
 */
@Injectable()
export class AllocationService {
  private readonly logger = new Logger(AllocationService.name);

  constructor(
    private readonly dataSource: DataSource,
    @InjectRepository(Order) private readonly orders: Repository<Order>,
    @InjectRepository(Allocation) private readonly allocations: Repository<Allocation>,
    @InjectRepository(AllocationRule) private readonly rules: Repository<AllocationRule>,
    @InjectRepository(Location) private readonly locations: Repository<Location>,
    @InjectRepository(CourierAccount) private readonly accounts: Repository<CourierAccount>,
    @Inject(INVENTORY_PORT) private readonly inventory: InventoryPort,
    private readonly planner: AllocationPlanner,
    private readonly settingsReader: AllocationSettingsReader,
  ) {}

  // ------------------------------------------------------------------ read

  async options(organisationId: string, orderId: string): Promise<AllocationOptions> {
    const order = await this.load(organisationId, orderId);
    return this.planner.options(order, await this.settingsReader.read(organisationId));
  }

  /** Decision log, newest first. */
  async log(organisationId: string, orderId: string): Promise<AllocationRecord[]> {
    await this.load(organisationId, orderId);
    const rows = await this.allocations.find({
      where: { organisationId, orderId },
      order: { decidedAt: 'DESC' },
    });
    return this.records(organisationId, rows);
  }

  // -------------------------------------------------------------- allocate

  async allocate(
    organisationId: string,
    orderId: string,
    input: AllocateInput,
    actor: ChangeActor,
    options: AllocateOptions = { decidedBy: 'user' },
  ): Promise<AllocateResult> {
    const order = await this.load(organisationId, orderId);
    assertActionable(order);
    if (order.status !== 'confirmed')
      throw new ConflictException(
        `Only confirmed orders can be allocated; this one is ${order.status.replace(/_/g, ' ')}.`,
      );
    const settings = options.settings ?? (await this.settingsReader.read(organisationId));
    const plan = await this.planner.plan(order, settings);
    if (!plan.openLines.length) throw new ConflictException('The order has no open lines.');
    if (plan.openLines.some((l) => !l.skuId))
      throw new UnprocessableEntityException(
        `Map every line to a SKU first: ${plan.openLines
          .filter((l) => !l.skuId)
          .map((l) => l.line.sku)
          .join(', ')} not in the SKU master.`,
      );

    if (input.locationId && !plan.locations.some((l) => l.locationId === input.locationId))
      throw new BadRequestException('That location is not an active location of this brand.');

    // Partial stock: no allowed location can serve every line.
    const forced = input.locationId
      ? plan.locations.find((l) => l.locationId === input.locationId)!
      : null;
    if (forced && !forced.fullStock) {
      if (!plan.partialStock)
        throw new ConflictException(
          `${forced.code} does not have stock for every line; pick a location with full stock.`,
        );
    }
    if (plan.partialStock && (!forced || !forced.fullStock))
      return this.handlePartial(plan, actor, options);

    const recommendedLocationId = plan.recommendedLocationId;
    const recommendedCouriers = recommendedLocationId
      ? await this.planner.couriers(plan, recommendedLocationId)
      : null;
    const recommended = {
      locationId: recommendedLocationId,
      courierAccountId: recommendedCouriers?.chosen?.courierAccountId ?? null,
      mode: recommendedCouriers?.chosen?.mode ?? null,
    };

    const courierWanted = input.courierAccountId
      ? { courierAccountId: input.courierAccountId, mode: input.mode ?? null }
      : null;
    const isOverride =
      (!!input.locationId && input.locationId !== recommended.locationId) ||
      (!!courierWanted &&
        (courierWanted.courierAccountId !== recommended.courierAccountId ||
          (courierWanted.mode !== null && courierWanted.mode !== recommended.mode)));
    const reason = input.reason?.trim() || null;
    if (isOverride && !reason)
      throw new BadRequestException(
        'You chose differently from the recommendation; give a reason (it is kept in the decision log).',
      );

    // Locations to try: the one asked for, else every full-stock allowed location in rank order
    // (a reservation race moves on to the next one, §10).
    const tryOrder = forced ? [forced] : plan.locations.filter((l) => l.eligible && l.fullStock);
    if (!tryOrder.length) throw new ConflictException(plan.locationReason);

    let lastRace: InsufficientStockError | null = null;
    for (const location of tryOrder) {
      const couriers =
        location.locationId === recommendedLocationId && recommendedCouriers
          ? recommendedCouriers
          : await this.planner.couriers(plan, location.locationId);
      const courier = this.pickCourier(couriers, courierWanted, settings);

      let reservations: Reservation[];
      try {
        reservations = await this.inventory.reserve(
          organisationId,
          plan.openLines.map((l) => ({
            orderLineId: l.line.id,
            skuId: l.skuId!,
            locationId: location.locationId,
            qty: l.openQty,
          })),
        );
      } catch (error) {
        if (error instanceof InsufficientStockError) {
          lastRace = error;
          if (forced) break;
          this.logger.log(`Stock moved at ${location.code} for ${order.orderNo}; trying next.`);
          continue;
        }
        throw error;
      }

      try {
        const allocation = await this.dataSource.transaction((manager) =>
          this.commitAllocation(manager, plan, {
            locationId: location.locationId,
            courier,
            couriers,
            recommended,
            isOverride,
            reason,
            decidedBy: options.decidedBy,
            reservations,
            actor,
          }),
        );
        const [record] = await this.records(organisationId, [allocation]);
        return { outcome: 'allocated', ...record };
      } catch (error) {
        await this.inventory.release(
          organisationId,
          reservations.map((r) => r.id),
        );
        throw error;
      }
    }
    throw new ConflictException(
      forced
        ? `Stock at ${forced.code} changed meanwhile; reload the options and try again.`
        : `Stock changed meanwhile at every location${lastRace ? '' : ''}; reload and try again.`,
    );
  }

  /** The courier to store: the one asked for (must be able to take it), else the recommendation. */
  private pickCourier(
    couriers: CourierPlan,
    wanted: { courierAccountId: string; mode: string | null } | null,
    settings: AllocationSettings,
  ): CourierOption | null {
    if (!wanted) return settings.courierChosenAt === 'pack' ? null : couriers.chosen;
    const matches = couriers.couriers.filter(
      (c) =>
        c.courierAccountId === wanted.courierAccountId && (!wanted.mode || c.mode === wanted.mode),
    );
    if (!matches.length)
      throw new BadRequestException(
        'That courier account and mode is not a candidate for this order (inactive, or not priced).',
      );
    const usable = matches.find((c) => c.serviceable && c.withinLimits);
    if (!usable)
      throw new UnprocessableEntityException(
        `${matches[0].courierName} cannot take this order: ${matches[0].reason ?? 'not serviceable'}.`,
      );
    return usable;
  }

  private async commitAllocation(
    manager: EntityManager,
    plan: OrderPlan,
    d: {
      locationId: string;
      courier: CourierOption | null;
      couriers: CourierPlan;
      recommended: {
        locationId: string | null;
        courierAccountId: string | null;
        mode: string | null;
      };
      isOverride: boolean;
      reason: string | null;
      decidedBy: 'auto' | 'user';
      reservations: Reservation[];
      actor: ChangeActor;
    },
  ): Promise<Allocation> {
    const { order } = plan;
    const organisationId = order.organisationId;
    await manager.update(
      Allocation,
      { organisationId, orderId: order.id, status: 'active' },
      { status: 'superseded' },
    );
    const candidates = {
      locations: plan.locations.map(locationCandidate),
      couriers: d.couriers.couriers.map(courierCandidate),
    };
    const allocation = await manager.save(
      manager.create(Allocation, {
        organisationId,
        orderId: order.id,
        locationId: d.locationId,
        courierAccountId: d.courier?.courierAccountId ?? null,
        mode: d.courier?.mode ?? null,
        decidedBy: d.decidedBy,
        ruleId: d.couriers.rule?.id ?? null,
        ruleVersion: d.couriers.rule?.version ?? null,
        strategy: d.couriers.strategy,
        candidates,
        recommended: d.recommended,
        isOverride: d.isOverride,
        reason: d.reason,
        reservationIds: d.reservations.map((r) => r.id),
        status: 'active',
        actor: actorName(d.actor),
      }),
    );

    const byLine = new Map(d.reservations.map((r) => [r.orderLineId, r]));
    await recordLineChanges(
      manager,
      order,
      plan.openLines.map((l) => ({ line: l.line, to: 'allocated' as const })),
      'allocate',
      d.actor,
    );
    for (const l of plan.openLines)
      await manager.update(
        OrderLine,
        { id: l.line.id, orderId: order.id },
        {
          status: 'allocated',
          qtyAllocated: l.openQty,
          reservationId: byLine.get(l.line.id)?.id ?? null,
          skuId: l.line.skuId ?? l.skuId,
        },
      );

    const courierView = d.courier
      ? { courierAccountId: d.courier.courierAccountId, mode: d.courier.mode }
      : null;
    await transitionOrder(manager, order, 'allocate', {
      actor: d.actor,
      context: { allLinesReserved: true },
      note: d.reason ?? undefined,
      changes: {
        shipFromLocationId: d.locationId,
        exceptions: (order.exceptions ?? []).filter((e) => !STOCK_EXCEPTIONS.includes(e)),
      },
      eventPayload: {
        allocationId: allocation.id,
        locationId: d.locationId,
        lines: plan.openLines.map((l) => ({
          orderLineId: l.line.id,
          sku: l.line.sku,
          skuId: l.skuId,
          qty: l.openQty,
          reservationId: byLine.get(l.line.id)?.id ?? null,
        })),
        reservationIds: d.reservations.map((r) => r.id),
        courier: courierView,
        priority: order.priority,
        shipBy: order.shipBy ?? null,
      },
    });
    await addOutboxEvent(manager, {
      organisationId,
      eventType: 'oms.allocation.decided',
      aggregateType: AGGREGATE_ORDER,
      aggregateId: order.id,
      requestId: d.actor.requestId,
      payload: {
        orderId: order.id,
        orderNo: order.orderNo,
        allocationId: allocation.id,
        chosen: { locationId: d.locationId, courier: courierView },
        recommended: d.recommended,
        rule: d.couriers.rule
          ? { id: d.couriers.rule.id, name: d.couriers.rule.name, version: d.couriers.rule.version }
          : null,
        strategy: d.couriers.strategy,
        decidedBy: d.decidedBy,
        isOverride: d.isOverride,
        reason: d.reason,
        candidates,
      },
    });
    return allocation;
  }

  /** Partial stock (§6.1): hold or split per settings; `refuse` for shipment creation. */
  private async handlePartial(
    plan: OrderPlan,
    actor: ChangeActor,
    options: AllocateOptions,
  ): Promise<AllocateResult> {
    const { order, settings } = plan;
    const policy = options.partial ?? 'setting';
    if (policy === 'refuse') throw new ConflictException(plan.locationReason);
    const best = plan.locations.find((l) => l.channelAllowed && l.anyStock);
    const groups =
      best && policy === 'setting' && settings.onPartialStock === 'split'
        ? autoSplitGroups(
            plan.openLines.map((l) => ({ orderLineId: l.line.id, openQty: l.openQty })),
            best.stock,
          )
        : null;
    if (groups) {
      const split = await this.splitOrder(
        order,
        groups,
        actor,
        `auto split: ${plan.locationReason}`,
      );
      // Group 1 fits the best location; group 2 waits for stock (held when none anywhere).
      for (const [index, child] of split.children.entries()) {
        try {
          const result = await this.allocate(order.organisationId, child.id, {}, actor, {
            decidedBy: 'auto',
            partial: 'hold',
            settings,
          });
          child.allocated = result.outcome === 'allocated';
          child.status = result.outcome === 'allocated' ? 'allocated' : 'on_hold';
        } catch (error) {
          this.logger.warn(
            `Child ${index + 1} of ${order.orderNo} not allocated: ${(error as Error).message}`,
          );
        }
      }
      return { outcome: 'split', ...split };
    }

    const message = plan.locationReason;
    if (!(await this.settingsReader.autoHoldOnStockShort(order.organisationId)))
      throw new ConflictException(`${message} (Auto-hold on stock short is off.)`);
    await this.dataSource.transaction(async (manager) => {
      await transitionOrder(manager, order, 'hold', {
        actor,
        reasonCode: STOCK_HOLD_REASON,
        note: message,
        changes: {
          holdReasonCode: STOCK_HOLD_REASON,
          exceptions: [...new Set([...(order.exceptions ?? []), 'stock_short'])],
        },
      });
      await manager.insert(OrderHold, {
        organisationId: order.organisationId,
        orderId: order.id,
        reasonCode: STOCK_HOLD_REASON,
        note: message,
        placedBy: actorName(actor),
      });
    });
    return { outcome: 'held', orderId: order.id, reasonCode: STOCK_HOLD_REASON, message };
  }

  // ------------------------------------------------------------ deallocate

  async deallocate(
    organisationId: string,
    orderId: string,
    reason: string,
    actor: ChangeActor,
  ): Promise<{ orderId: string; status: string; allocation: AllocationRecord | null }> {
    if (!reason?.trim()) throw new BadRequestException('Give a reason for deallocating.');
    const order = await this.load(organisationId, orderId);
    if (order.status !== 'allocated')
      throw new ConflictException(
        `Only allocated orders can be deallocated; this one is ${order.status.replace(/_/g, ' ')}.`,
      );
    if (await this.liveShipments(organisationId, orderId))
      throw new ConflictException('The order has a live shipment; cancel the shipment first.');

    const released = await this.dataSource.transaction(async (manager) => {
      await transitionOrder(manager, order, 'deallocate', {
        actor,
        note: reason.trim(),
        eventPayload: await this.releaseEventFields(manager, order),
      });
      return this.releaseWithin(manager, order, actor);
    });
    const [record] = released ? await this.records(organisationId, [released]) : [null];
    return { orderId, status: 'confirmed', allocation: record };
  }

  /**
   * Releases the order's active allocation and stock inside `manager` (deallocate, last shipment
   * cancelled). The order status change is the caller's.
   */
  async releaseWithin(
    manager: EntityManager,
    order: Pick<Order, 'id' | 'organisationId'>,
    actor: ChangeActor,
    options: { resetLines?: boolean } = {},
  ): Promise<Allocation | null> {
    const organisationId = order.organisationId;
    const active = await manager.findOne(Allocation, {
      where: { organisationId, orderId: order.id, status: 'active' },
    });
    const lines = await manager.find(OrderLine, { where: { orderId: order.id } });
    const ids = [
      ...new Set([
        ...(active?.reservationIds ?? []),
        ...lines.map((l) => l.reservationId).filter((id): id is string => !!id),
      ]),
    ];
    await this.inventory.release(organisationId, ids, { manager });
    if (active)
      await manager.update(Allocation, { id: active.id, organisationId }, { status: 'released' });
    if (options.resetLines === false) {
      await manager.update(
        OrderLine,
        { orderId: order.id },
        { qtyAllocated: 0, reservationId: null },
      );
      return active ? { ...active, status: 'released' } : null;
    }
    const allocatedLines = lines.filter((l) => l.status === 'allocated');
    await recordLineChanges(
      manager,
      order,
      allocatedLines.map((line) => ({ line, to: 'open' as const })),
      'deallocate',
      actor,
    );
    if (allocatedLines.length)
      await manager.update(
        OrderLine,
        { id: In(allocatedLines.map((l) => l.id)), orderId: order.id },
        { status: 'open', qtyAllocated: 0, reservationId: null },
      );
    return active ? { ...active, status: 'released' } : null;
  }

  private async releaseEventFields(manager: EntityManager, order: Order) {
    const active = await manager.findOne(Allocation, {
      where: { organisationId: order.organisationId, orderId: order.id, status: 'active' },
    });
    return {
      allocationId: active?.id ?? null,
      reservationIds: [
        ...new Set([
          ...(active?.reservationIds ?? []),
          ...(order.lines ?? []).map((l) => l.reservationId).filter((id): id is string => !!id),
        ]),
      ],
    };
  }

  // -------------------------------------------------------- assign courier

  async assignCourier(
    organisationId: string,
    orderId: string,
    input: AssignCourierInput,
    actor: ChangeActor,
  ): Promise<AllocationRecord> {
    const order = await this.load(organisationId, orderId);
    if (!['allocated', 'packed'].includes(order.status))
      throw new ConflictException(
        `A courier can be assigned to allocated or packed orders; this one is ${order.status.replace(/_/g, ' ')}.`,
      );
    const active = await this.allocations.findOne({
      where: { organisationId, orderId, status: 'active' },
    });
    if (!active)
      throw new ConflictException(
        'The order has no allocation record; deallocate and allocate it.',
      );
    const settings = await this.settingsReader.read(organisationId);
    const packed: PackedFacts | null =
      input.packedWeightG || input.lengthMm
        ? {
            weightG: input.packedWeightG,
            lengthMm: input.lengthMm,
            widthMm: input.widthMm,
            heightMm: input.heightMm,
          }
        : null;
    const plan = await this.planner.plan(order, settings, packed);
    if (!plan.locations.some((l) => l.locationId === active.locationId))
      throw new ConflictException('The allocated location is no longer active.');
    const couriers = await this.planner.couriers(plan, active.locationId);
    // Empty body: courier allocation now (courier deferred to packing, A7).
    const chosen = input.courierAccountId
      ? this.pickCourier(
          couriers,
          { courierAccountId: input.courierAccountId, mode: input.mode ?? null },
          settings,
        )!
      : couriers.chosen;
    if (!chosen)
      throw new UnprocessableEntityException('No courier can take this order from its location.');
    const isOverride =
      chosen.courierAccountId !== couriers.chosen?.courierAccountId ||
      chosen.mode !== couriers.chosen?.mode;
    const reason = input.reason?.trim() || (input.fallbackReason ?? null);
    if (isOverride && !reason)
      throw new BadRequestException(
        'You chose differently from the recommendation; give a reason (it is kept in the decision log).',
      );

    const saved = await this.dataSource.transaction(async (manager) => {
      const superseded = await manager.update(
        Allocation,
        { id: active.id, organisationId, status: 'active' },
        { status: 'superseded' },
      );
      if (!superseded.affected)
        throw new ConflictException('The allocation changed meanwhile; reload and try again.');
      const courierView = { courierAccountId: chosen.courierAccountId, mode: chosen.mode };
      const row = await manager.save(
        manager.create(Allocation, {
          organisationId,
          orderId,
          locationId: active.locationId,
          courierAccountId: chosen.courierAccountId,
          mode: chosen.mode,
          decidedBy: input.decidedBy ?? 'user',
          ruleId: couriers.rule?.id ?? null,
          ruleVersion: couriers.rule?.version ?? null,
          strategy: couriers.strategy,
          candidates: {
            locations: active.candidates?.locations ?? [],
            couriers: couriers.couriers.map(courierCandidate),
          },
          recommended: {
            locationId: active.locationId,
            courierAccountId: couriers.chosen?.courierAccountId ?? null,
            mode: couriers.chosen?.mode ?? null,
          },
          isOverride,
          reason,
          reservationIds: active.reservationIds,
          status: 'active',
          actor: actorName(actor),
        }),
      );
      await addOutboxEvent(manager, {
        organisationId,
        eventType: 'oms.allocation.decided',
        aggregateType: AGGREGATE_ORDER,
        aggregateId: orderId,
        requestId: actor.requestId,
        payload: {
          orderId,
          orderNo: order.orderNo,
          allocationId: row.id,
          chosen: { locationId: active.locationId, courier: courierView },
          recommended: row.recommended,
          rule: couriers.rule
            ? { id: couriers.rule.id, name: couriers.rule.name, version: couriers.rule.version }
            : null,
          strategy: couriers.strategy,
          decidedBy: row.decidedBy,
          isOverride,
          reason,
          candidates: row.candidates,
          supersedes: active.id,
        },
      });
      return row;
    });
    const [record] = await this.records(organisationId, [saved]);
    return record;
  }

  // ----------------------------------------------------------------- split

  async split(
    organisationId: string,
    orderId: string,
    groups: SplitGroupInput[],
    actor: ChangeActor,
  ): Promise<SplitResult> {
    const order = await this.load(organisationId, orderId);
    return this.splitOrder(order, groups, actor);
  }

  private async splitOrder(
    order: Order,
    groups: SplitGroupInput[],
    actor: ChangeActor,
    note?: string,
  ): Promise<SplitResult> {
    assertActionable(order);
    if (!['confirmed', 'on_hold'].includes(order.status))
      throw new ConflictException(
        `Only confirmed or on-hold orders can be split; this one is ${order.status.replace(/_/g, ' ')}.`,
      );
    const open = order.lines.filter((l) => openQty(l) > 0);
    const problems = validateSplit(
      open.map((l) => ({ orderLineId: l.id, openQty: openQty(l) })),
      groups,
    );
    if (problems.length) throw new BadRequestException(problems);
    const lineById = new Map(order.lines.map((l) => [l.id, l]));
    const lineValue = (line: OrderLine, qty: number) =>
      (line.lineTotalPaise * qty) / Math.max(1, openQty(line));
    const groupValues = groups.map((g) =>
      g.lines.reduce((sum, l) => sum + lineValue(lineById.get(l.orderLineId)!, l.qty), 0),
    );
    const orderShares = Object.fromEntries(
      ORDER_AMOUNT_FIELDS.map((field) => [field, prorate(order[field], groupValues)]),
    ) as Record<(typeof ORDER_AMOUNT_FIELDS)[number], number[]>;
    // Each line's amounts spread over the groups holding it, by quantity.
    const lineShares = new Map<string, Record<string, number[]>>();
    for (const line of open) {
      const qtys = groups.map((g) =>
        g.lines.filter((l) => l.orderLineId === line.id).reduce((s, l) => s + l.qty, 0),
      );
      lineShares.set(
        line.id,
        Object.fromEntries(LINE_AMOUNT_FIELDS.map((f) => [f, prorate(line[f], qtys)])),
      );
    }

    return this.dataSource.transaction(async (manager) => {
      const version = order.version + 1;
      const updated = await manager.update(
        Order,
        { id: order.id, organisationId: order.organisationId, version: order.version },
        {
          isSplitParent: true,
          tags: [...new Set([...(order.tags ?? []), 'split'])],
          version,
        },
      );
      if (!updated.affected)
        throw new ConflictException('The order changed meanwhile; reload and try again.');
      if (order.status === 'on_hold')
        await manager.update(
          OrderHold,
          { organisationId: order.organisationId, orderId: order.id, releasedAt: IsNull() },
          { releasedAt: new Date(), releasedBy: actorName(actor) },
        );

      const children: SplitResult['children'] = [];
      for (const [index, group] of groups.entries()) {
        const orderNo = `${order.orderNo}-${index + 1}`;
        const amounts = Object.fromEntries(
          ORDER_AMOUNT_FIELDS.map((f) => [f, orderShares[f][index]]),
        );
        const child = manager.create(Order, {
          organisationId: order.organisationId,
          orderNo,
          channel: order.channel,
          channelOrderId: null,
          channelOrderNo: order.channelOrderNo ?? order.channelOrderId,
          source: order.source,
          status: 'confirmed',
          orderDate: order.orderDate,
          paymentMode: order.paymentMode,
          paymentStatus: order.paymentStatus,
          gatewayPaymentId: order.gatewayPaymentId,
          currency: order.currency,
          ...amounts,
          customerName: order.customerName,
          customerPhone: order.customerPhone,
          customerEmail: order.customerEmail,
          customerPartyId: order.customerPartyId,
          shippingAddress: order.shippingAddress,
          billingAddress: order.billingAddress,
          shipFromLocationId: null,
          fulfilmentType: order.fulfilmentType,
          priority: order.priority,
          isB2b: order.isB2b,
          isGift: order.isGift,
          poNumber: order.poNumber,
          poDate: order.poDate,
          paymentTermsDays: order.paymentTermsDays,
          promiseDate: order.promiseDate,
          processBy: order.processBy,
          shipBy: order.shipBy,
          confirmationStatus: 'confirmed',
          parentOrderId: order.id,
          tags: (order.tags ?? []).filter((t) => t !== 'split'),
          exceptions: [],
          customerNote: order.customerNote,
          notes: null,
          weightEstimateG: null,
          createdBy: actorName(actor),
          lines: group.lines
            .filter((l) => l.qty > 0)
            .map((l, lineIndex) => {
              const parent = lineById.get(l.orderLineId)!;
              const groupIndex = index;
              const shares = lineShares.get(parent.id)!;
              return Object.assign(new OrderLine(), {
                lineNo: lineIndex + 1,
                sku: parent.sku,
                skuId: parent.skuId,
                channelSku: parent.channelSku,
                listingId: parent.listingId,
                titleSnapshot: parent.titleSnapshot,
                hsnCode: parent.hsnCode,
                status: 'open',
                qtyOrdered: l.qty,
                unitPricePaise: parent.unitPricePaise,
                taxRate: parent.taxRate,
                weightG: parent.weightG,
                ...Object.fromEntries(LINE_AMOUNT_FIELDS.map((f) => [f, shares[f][groupIndex]])),
              });
            }),
        });
        let saved: Order;
        try {
          saved = await manager.save(child);
        } catch (error) {
          if ((error as { code?: string }).code === '23505')
            throw new ConflictException(`Order ${orderNo} already exists.`);
          throw error;
        }
        await recordOrderCreated(manager, saved, actor);
        children.push({ id: saved.id, orderNo, status: 'confirmed' });
      }

      const summary = `Split into ${children.map((c) => c.orderNo).join(', ')}${note ? ` (${note})` : ''}`;
      await manager.insert(OrderStatusHistory, {
        organisationId: order.organisationId,
        orderId: order.id,
        fromStatus: order.status,
        toStatus: order.status,
        action: 'split',
        reasonCode: null,
        note: summary.slice(0, 500),
        source: actor.source,
        changedBy: actorName(actor),
        requestId: actor.requestId ?? null,
      });
      await addOutboxEvent(manager, {
        organisationId: order.organisationId,
        eventType: 'oms.order.split',
        aggregateType: AGGREGATE_ORDER,
        aggregateId: order.id,
        requestId: actor.requestId,
        payload: {
          orderId: order.id,
          orderNo: order.orderNo,
          children: children.map((c) => ({ orderId: c.id, orderNo: c.orderNo })),
          by: actorName(actor),
        },
      });
      return { parentId: order.id, children };
    });
  }

  // ------------------------------------------------------- automatic paths

  /** Settings-driven allocation after confirm (§6.1); failures are logged, never thrown. */
  async autoAllocateIfEnabled(
    organisationId: string,
    orderId: string,
    actor: ChangeActor,
  ): Promise<AllocateResult | null> {
    const settings = await this.settingsReader.read(organisationId);
    if (!settings.autoAllocateOnConfirm) return null;
    try {
      return await this.allocate(organisationId, orderId, {}, actor, {
        decidedBy: 'auto',
        settings,
      });
    } catch (error) {
      this.logger.warn(`Auto-allocation of ${orderId} failed: ${(error as Error).message}`);
      return null;
    }
  }

  /**
   * Shipment created from a confirmed order: allocate first with the chosen courier as a user
   * decision, so stock is reserved (design note 06). Partial stock is refused, not held.
   */
  async allocateForShipment(
    organisationId: string,
    orderId: string,
    input: { locationId?: string | null; courierAccountId: string; mode: string },
    actor: ChangeActor,
  ): Promise<AllocateResult> {
    return this.allocate(
      organisationId,
      orderId,
      {
        locationId: input.locationId ?? undefined,
        courierAccountId: input.courierAccountId,
        mode: input.mode,
        reason: 'Courier chosen when creating the shipment',
      },
      actor,
      { decidedBy: 'user', partial: 'refuse' },
    );
  }

  /**
   * `POST /orders/bulk/{allocate|allocate_to_location|assign_courier}` (§5.1, A1). One order at a
   * time (they compete for the same stock), each in its own transaction; per-item results.
   */
  async bulk(
    organisationId: string,
    action: BulkAllocationAction,
    input: {
      ids: string[];
      locationId?: string;
      courierAccountId?: string;
      mode?: string;
      reason?: string;
    },
    actor: ChangeActor,
  ): Promise<{ results: BulkAllocateItem[]; succeeded: number; failed: number }> {
    if (action === 'allocate_to_location' && !input.locationId)
      throw new BadRequestException('Choose the location to allocate to (locationId).');
    if (action === 'assign_courier' && (!input.courierAccountId || !input.mode))
      throw new BadRequestException('Choose the courier account and mode.');
    const unique = [...new Set(input.ids.map((id) => id.toLowerCase()))];
    const settings = await this.settingsReader.read(organisationId);
    const reason = input.reason?.trim() || `Bulk ${action.replace(/_/g, ' ')}`;
    const results: BulkAllocateItem[] = [];
    for (const id of unique) {
      try {
        if (action === 'assign_courier') {
          await this.assignCourier(
            organisationId,
            id,
            { courierAccountId: input.courierAccountId, mode: input.mode, reason },
            actor,
          );
          results.push({ id, ok: true, status: 'allocated', outcome: 'allocated' });
          continue;
        }
        const result = await this.allocate(
          organisationId,
          id,
          action === 'allocate_to_location' ? { locationId: input.locationId, reason } : {},
          actor,
          { decidedBy: 'user', settings },
        );
        results.push({
          id,
          ok: result.outcome === 'allocated',
          outcome: result.outcome,
          status:
            result.outcome === 'allocated'
              ? 'allocated'
              : result.outcome === 'held'
                ? 'on_hold'
                : 'split',
          ...(result.outcome === 'held' ? { error: result.message } : {}),
        });
      } catch (error) {
        results.push({ id, ok: false, error: bulkError(error) });
      }
    }
    const succeeded = results.filter((r) => r.ok).length;
    return { results, succeeded, failed: results.length - succeeded };
  }

  // ------------------------------------------------------ change ship-from

  /**
   * `POST /orders/:id/change-ship-from` (A2): release at the old location and reserve at the new
   * one in one transaction, new allocation row (override, reason required).
   */
  async changeShipFrom(
    organisationId: string,
    orderId: string,
    input: { locationId: string; reason: string },
    actor: ChangeActor,
  ): Promise<AllocationRecord> {
    const reason = input.reason?.trim();
    if (!reason)
      throw new BadRequestException('Give a reason for changing the ship-from location.');
    const order = await this.load(organisationId, orderId);
    if (order.status !== 'allocated')
      throw new ConflictException(
        `Ship-from can be changed on allocated orders; this one is ${order.status.replace(/_/g, ' ')}.`,
      );
    const active = await this.allocations.findOne({
      where: { organisationId, orderId, status: 'active' },
    });
    if (active?.locationId === input.locationId)
      throw new BadRequestException('The order already ships from that location.');
    const live = await this.liveShipments(organisationId, orderId);
    if (live)
      throw new ConflictException('The order has a live shipment; cancel the shipment first.');
    const settings = await this.settingsReader.read(organisationId);
    // Stock at the new location counts what this order holds there already as not available, so
    // read it as if the order were released.
    const plan = await this.planner.plan(order, settings);
    const target = plan.locations.find((l) => l.locationId === input.locationId);
    if (!target)
      throw new BadRequestException('That location is not an active location of this brand.');
    if (plan.openLines.some((l) => !l.skuId))
      throw new UnprocessableEntityException('Map every line to a SKU first.');
    const couriers = await this.planner.couriers(plan, target.locationId);
    const keep =
      active?.courierAccountId &&
      couriers.couriers.find(
        (c) =>
          c.courierAccountId === active.courierAccountId &&
          c.mode === active.mode &&
          c.serviceable &&
          c.withinLimits,
      );
    const courier = keep || (settings.courierChosenAt === 'pack' ? null : couriers.chosen);
    const oldIds = [
      ...new Set([
        ...(active?.reservationIds ?? []),
        ...order.lines.map((l) => l.reservationId).filter((id): id is string => !!id),
      ]),
    ];

    const saved = await this.dataSource.transaction(async (manager) => {
      await this.inventory.release(organisationId, oldIds, { manager });
      let reservations: Reservation[];
      try {
        reservations = await this.inventory.reserve(
          organisationId,
          plan.openLines.map((l) => ({
            orderLineId: l.line.id,
            skuId: l.skuId!,
            locationId: target.locationId,
            qty: l.openQty,
          })),
          { manager },
        );
      } catch (error) {
        if (error instanceof InsufficientStockError)
          throw new ConflictException(`${target.code} does not have stock for every line.`);
        throw error;
      }
      if (active)
        await manager.update(
          Allocation,
          { id: active.id, organisationId },
          { status: 'superseded' },
        );
      const version = order.version + 1;
      const updated = await manager.update(
        Order,
        { id: order.id, organisationId, version: order.version },
        { shipFromLocationId: target.locationId, version },
      );
      if (!updated.affected)
        throw new ConflictException('The order changed meanwhile; reload and try again.');
      const byLine = new Map(reservations.map((r) => [r.orderLineId, r.id]));
      for (const l of plan.openLines)
        await manager.update(
          OrderLine,
          { id: l.line.id, orderId },
          { reservationId: byLine.get(l.line.id) ?? null, skuId: l.line.skuId ?? l.skuId },
        );
      const row = await manager.save(
        manager.create(Allocation, {
          organisationId,
          orderId,
          locationId: target.locationId,
          courierAccountId: courier ? courier.courierAccountId : null,
          mode: courier ? courier.mode : null,
          decidedBy: 'user',
          ruleId: couriers.rule?.id ?? null,
          ruleVersion: couriers.rule?.version ?? null,
          strategy: couriers.strategy,
          candidates: {
            locations: plan.locations.map(locationCandidate),
            couriers: couriers.couriers.map(courierCandidate),
          },
          recommended: active?.recommended ?? null,
          isOverride: true,
          reason,
          reservationIds: reservations.map((r) => r.id),
          status: 'active',
          actor: actorName(actor),
        }),
      );
      const common = {
        organisationId,
        aggregateType: AGGREGATE_ORDER,
        aggregateId: orderId,
        requestId: actor.requestId,
      };
      // WMS releases the old outbound task and creates the new one.
      await addOutboxEvent(manager, {
        ...common,
        eventType: 'oms.order.deallocated',
        payload: {
          orderId,
          orderNo: order.orderNo,
          reservationIds: oldIds,
          allocationId: active?.id ?? null,
          reason: 'change_ship_from',
        },
      });
      await addOutboxEvent(manager, {
        ...common,
        eventType: 'oms.order.allocated',
        payload: {
          orderId,
          orderNo: order.orderNo,
          allocationId: row.id,
          locationId: target.locationId,
          lines: plan.openLines.map((l) => ({
            orderLineId: l.line.id,
            sku: l.line.sku,
            skuId: l.skuId,
            qty: l.openQty,
            reservationId: byLine.get(l.line.id) ?? null,
          })),
          reservationIds: reservations.map((r) => r.id),
          courier: courier
            ? { courierAccountId: courier.courierAccountId, mode: courier.mode }
            : null,
          priority: order.priority,
          shipBy: order.shipBy ?? null,
          reason: 'change_ship_from',
        },
      });
      await addOutboxEvent(manager, {
        ...common,
        eventType: 'oms.allocation.decided',
        payload: {
          orderId,
          orderNo: order.orderNo,
          allocationId: row.id,
          chosen: {
            locationId: target.locationId,
            courier: courier
              ? { courierAccountId: courier.courierAccountId, mode: courier.mode }
              : null,
          },
          decidedBy: 'user',
          isOverride: true,
          reason,
          candidates: row.candidates,
          supersedes: active?.id ?? null,
        },
      });
      return row;
    });
    const [record] = await this.records(organisationId, [saved]);
    return record;
  }

  // ------------------------------------------- address change (A4)

  /**
   * After a shipping address change on an allocated order: when the allocated courier (or, with
   * the courier deferred, every courier) cannot serve the new address, deallocate and hold with
   * `address_unserviceable`. Returns true when the order was held.
   */
  async recheckAfterAddressChange(
    organisationId: string,
    orderId: string,
    actor: ChangeActor,
  ): Promise<boolean> {
    const order = await this.load(organisationId, orderId);
    if (order.status !== 'allocated') return false;
    const active = await this.allocations.findOne({
      where: { organisationId, orderId, status: 'active' },
    });
    const locationId = active?.locationId ?? order.shipFromLocationId;
    if (!locationId) return false;
    const settings = await this.settingsReader.read(organisationId);
    const plan = await this.planner.plan(order, settings);
    const couriers = await this.planner.couriers(plan, locationId);
    const usable = (c: CourierOption) => c.serviceable && c.withinLimits;
    const ok = active?.courierAccountId
      ? couriers.couriers.some(
          (c) =>
            c.courierAccountId === active.courierAccountId && c.mode === active.mode && usable(c),
        )
      : couriers.couriers.some(usable);
    if (ok) return false;
    const note = active?.courierAccountId
      ? 'The allocated courier does not serve the new address.'
      : 'No courier serves the new address.';
    await this.dataSource.transaction(async (manager) => {
      await transitionOrder(manager, order, 'deallocate', {
        actor,
        note,
        eventPayload: await this.releaseEventFields(manager, order),
      });
      await this.releaseWithin(manager, order, actor);
      const fresh = await manager.findOneOrFail(Order, { where: { id: orderId, organisationId } });
      await transitionOrder(manager, fresh, 'hold', {
        actor,
        reasonCode: ADDRESS_HOLD_REASON,
        note,
        changes: { holdReasonCode: ADDRESS_HOLD_REASON },
      });
      await manager.insert(OrderHold, {
        organisationId,
        orderId,
        reasonCode: ADDRESS_HOLD_REASON,
        note,
        placedBy: actorName(actor),
      });
    });
    return true;
  }

  // ------------------------------------------------- short pick (A10)

  /**
   * `wms.picklist.short_pick` (§12 consumed; dev trigger until WMS emits it): the picker found
   * fewer units than reserved. Stock at the location drops by the short quantity, the order is
   * deallocated with a `short_pick` exception and re-allocated per settings (another location,
   * split, or hold).
   */
  async shortPick(
    organisationId: string,
    input: { orderLineId: string; qtyShort: number },
    actor: ChangeActor,
  ): Promise<{ orderId: string; result: AllocateResult | { outcome: 'deallocated' } }> {
    const [line] = await this.dataSource.query<{ order_id: string }[]>(
      `SELECT l.order_id FROM order_lines l JOIN orders o ON o.id = l.order_id
        WHERE l.id = $1 AND o.organisation_id = $2`,
      [input.orderLineId, organisationId],
    );
    if (!line) throw new NotFoundException('Order line not found.');
    const order = await this.load(organisationId, line.order_id);
    if (order.status !== 'allocated')
      throw new ConflictException('A short pick applies to allocated orders only.');
    const orderLine = order.lines.find((l) => l.id === input.orderLineId)!;
    if (input.qtyShort < 1 || input.qtyShort > orderLine.qtyAllocated)
      throw new BadRequestException(
        `qtyShort must be between 1 and the ${orderLine.qtyAllocated} unit(s) allocated.`,
      );
    const active = await this.allocations.findOne({
      where: { organisationId, orderId: order.id, status: 'active' },
    });
    const locationId = active?.locationId ?? order.shipFromLocationId;
    const note = `Short pick: ${input.qtyShort} unit(s) of ${orderLine.sku} missing`;
    await this.dataSource.transaction(async (manager) => {
      await transitionOrder(manager, order, 'deallocate', {
        actor: { ...actor, source: 'system' },
        note,
        changes: { exceptions: [...new Set([...(order.exceptions ?? []), 'short_pick'])] },
        eventPayload: await this.releaseEventFields(manager, order),
      });
      await this.releaseWithin(manager, order, actor);
      // The units are not there: the location's on-hand drops (WMS will own this).
      const skuId = orderLine.skuId;
      if (locationId && skuId)
        await manager.query(
          `UPDATE wms_stub_stock SET on_hand = GREATEST(reserved, on_hand - $4), updated_at = now()
            WHERE organisation_id = $1 AND location_id = $2 AND sku_id = $3`,
          [organisationId, locationId, skuId, input.qtyShort],
        );
    });
    try {
      const result = await this.allocate(organisationId, order.id, {}, actor, {
        decidedBy: 'auto',
      });
      return { orderId: order.id, result };
    } catch (error) {
      this.logger.warn(`Re-allocation after short pick failed: ${(error as Error).message}`);
      return { orderId: order.id, result: { outcome: 'deallocated' } };
    }
  }

  // ------------------------------------- label failure fallback (C1)

  /**
   * Next courier after a label/AWB failure (ClickPost auto re-allocation): the best-ranked usable
   * courier at the allocated location that has not been tried. Null when the setting is off or
   * nothing is left.
   */
  async labelFailureNext(
    organisationId: string,
    orderId: string,
    tried: { courierAccountId: string; mode: string | null }[],
  ): Promise<{ courierAccountId: string; mode: string } | null> {
    const settings = await this.settingsReader.read(organisationId);
    if (!settings.fallbackOnLabelFailure) return null;
    const order = await this.load(organisationId, orderId);
    const locationId = order.shipFromLocationId;
    if (!locationId) return null;
    const plan = await this.planner.plan(order, settings);
    if (!plan.locations.some((l) => l.locationId === locationId)) return null;
    const couriers = await this.planner.couriers(plan, locationId);
    const next = couriers.couriers.find(
      (c) =>
        c.rank !== null &&
        c.mode &&
        !tried.some((t) => t.courierAccountId === c.courierAccountId && t.mode === c.mode),
    );
    return next ? { courierAccountId: next.courierAccountId, mode: next.mode! } : null;
  }

  /** Logs the fallback courier as an automatic decision on the active allocation. */
  async recordLabelFallback(
    organisationId: string,
    orderId: string,
    courier: { courierAccountId: string; mode: string },
    failure: string,
    actor: ChangeActor,
  ): Promise<AllocationRecord | null> {
    try {
      return await this.assignCourier(
        organisationId,
        orderId,
        {
          ...courier,
          decidedBy: 'auto',
          fallbackReason: `label failure fallback: ${failure}`.slice(0, 500),
        },
        { ...actor, source: 'system' },
      );
    } catch (error) {
      this.logger.warn(`Fallback courier not logged for ${orderId}: ${(error as Error).message}`);
      return null;
    }
  }

  private async liveShipments(organisationId: string, orderId: string): Promise<number> {
    const live = await this.dataSource.query<{ n: number }[]>(
      `SELECT COUNT(*)::int AS n FROM shipments
        WHERE organisation_id = $1 AND order_id = $2 AND status = ANY($3)`,
      [organisationId, orderId, LIVE_SHIPMENT_STATUSES],
    );
    return Number(live[0]?.n ?? 0);
  }

  // ---------------------------------------------------------------- helpers

  private async load(organisationId: string, id: string): Promise<Order> {
    const order = await this.orders.findOne({
      where: { id, organisationId },
      relations: { lines: true },
      order: { lines: { lineNo: 'ASC' } },
    });
    if (!order) throw new NotFoundException(`Order ${id} not found`);
    return order;
  }

  private async records(organisationId: string, rows: Allocation[]): Promise<AllocationRecord[]> {
    if (!rows.length) return [];
    const ids = <T>(pick: (r: Allocation) => T | null) =>
      [...new Set(rows.map(pick).filter((v): v is T => v !== null))] as T[];
    const [locations, accounts, rules] = await Promise.all([
      this.locations.find({ where: { organisationId, id: In(ids((r) => r.locationId)) } }),
      ids((r) => r.courierAccountId).length
        ? this.accounts.find({ where: { organisationId, id: In(ids((r) => r.courierAccountId)) } })
        : Promise.resolve([] as CourierAccount[]),
      ids((r) => r.ruleId).length
        ? this.rules.find({ where: { organisationId, id: In(ids((r) => r.ruleId)) } })
        : Promise.resolve([] as AllocationRule[]),
    ]);
    const name = <T extends { id: string }>(
      list: T[],
      id: string | null,
      get: (x: T) => string,
    ) => {
      const hit = id ? list.find((x) => x.id === id) : undefined;
      return hit ? get(hit) : null;
    };
    return rows.map((r) => ({
      id: r.id,
      orderId: r.orderId,
      locationId: r.locationId,
      locationName: name(locations, r.locationId, (l) => l.name),
      courierAccountId: r.courierAccountId,
      courierName: name(accounts, r.courierAccountId, (a) => a.label),
      mode: r.mode,
      decidedBy: r.decidedBy,
      ruleId: r.ruleId,
      ruleName: name(rules, r.ruleId, (x) => x.name),
      ruleVersion: r.ruleVersion,
      strategy: r.strategy,
      isOverride: r.isOverride,
      reason: r.reason,
      recommended: r.recommended,
      candidates: r.candidates,
      reservationIds: r.reservationIds,
      status: r.status,
      decidedAt: r.decidedAt,
      actor: r.actor,
    }));
  }
}

/** Split parents keep their lines for the record but are no longer acted on (design note 06). */
export function assertActionable(order: Pick<Order, 'isSplitParent' | 'orderNo'>): void {
  if (order.isSplitParent)
    throw new ConflictException(
      `${order.orderNo} was split; allocate or ship its child orders instead.`,
    );
}

function locationCandidate(l: OrderPlan['locations'][number]): LocationCandidate {
  const view = publicLocation(l);
  return {
    locationId: view.locationId,
    code: view.code,
    name: view.name,
    fullStock: view.fullStock,
    distanceClass: view.distanceClass,
    channelAllowed: view.channelAllowed,
    rank: view.rank,
    lines: view.lines,
  };
}

function courierCandidate(c: CourierOption): CourierCandidate {
  return {
    courierAccountId: c.courierAccountId,
    courierName: c.courierName,
    mode: c.mode,
    serviceable: c.serviceable && c.withinLimits,
    ...(c.reason ? { reason: c.reason } : {}),
    costPaise: c.costPaise,
    tatDays: c.tatDays,
    score: c.score,
    rank: c.rank,
    deliveredRate: c.lane.deliveredRate,
    rtoRate: c.lane.rtoRate,
    ...(c.blockedByRule ? { blockedByRule: true } : {}),
  };
}

function bulkError(error: unknown): string {
  if (error instanceof NotFoundException) return 'Order not found.';
  if (error instanceof HttpException) {
    const response = error.getResponse() as { message?: string | string[] } | string;
    const message = typeof response === 'string' ? response : response.message;
    return Array.isArray(message) ? message.join(' ') : (message ?? error.message);
  }
  return 'Something went wrong with this order; try it again on its own.';
}

export { toOptions };
