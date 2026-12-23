import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { ORDER_STATUS_LABELS, PRE_SHIPMENT_CANCELLABLE } from '@oms/oms-domain';
import { randomUUID } from 'crypto';
import { RiskService } from '../../risk/risk.service';
import { PricingService } from '../../pricing/pricing.service';
import { AllocationService } from '../../allocation/allocation.service';
import { DataSource, EntityManager, Repository } from 'typeorm';
import { QueryDeepPartialEntity } from 'typeorm/query-builder/QueryPartialEntity';
import { clampLimit, fetchCursorPage, ListResult, parseSort, SortField } from '../../common/list';
import { addOutboxEvent } from '../../outbox/outbox';
import { OutboxEvent } from '../../outbox/outbox-event.entity';
import { OrderLine } from '../entities/order-line.entity';
import {
  OrderLineStatusHistory,
  OrderStatusHistory,
} from '../entities/order-status-history.entity';
import { Order } from '../entities/order.entity';
import { LineStatus, OrderStatus, PostalAddress } from '../entities/order.enums';
import { computeOrderTotals, LineInput } from '../order-totals';
import { AGGREGATE_ORDER, ChangeActor, recordLineChanges } from '../status/order-status';
import {
  CreateNoteDto,
  EditLineDto,
  ListExceptionsQuery,
  ReplaceLinesDto,
  ShippingAddressDto,
  UpdateOrderDto,
} from './dto/order-record.dto';
import { OrderNote } from './order-note.entity';

/**
 * Order record extras (P1-08, P1-19; Build Spec 1 §5.2, §11, §12): tags, notes, the merged
 * timeline, and edits of the header, lines and shipping address. Every edit runs in one
 * transaction that checks the optimistic `version`, bumps it, and queues `oms.order.updated`
 * with the changed fields or line diffs. The timeline shows edits from those outbox rows.
 */

export const ORDER_UPDATED = 'oms.order.updated';

/** Header and address are editable before Shipped (contract; §5.2 edit rules). */
const HEADER_EDITABLE: readonly OrderStatus[] = PRE_SHIPMENT_CANCELLABLE;
/** Items are editable before Allocated (§5.2, §11 PUT /orders/{id}/lines). */
const LINES_EDITABLE: readonly OrderStatus[] = [
  'received',
  'pending_confirmation',
  'confirmed',
  'on_hold',
];

/** Customer details stay out of events (§14); the event names the field, not the value. */
const PII_FIELDS = new Set(['customerName', 'customerEmail', 'billingAddress']);

const PINCODE = /^[1-9][0-9]{5}$/;
const MAX_TAGS = 20;
const TIMELINE_SOURCE_LIMIT = 500;

export type EditKind = 'tags' | 'header' | 'lines' | 'shipping_address';

export interface NoteView {
  id: string;
  body: string;
  pinned: boolean;
  mentions: string[];
  attachments: string[];
  createdBy: string | null;
  createdAt: Date;
}

export type TimelineKind = 'status' | 'line_status' | 'note' | 'event' | 'edit';

export interface TimelineItem {
  at: Date;
  kind: TimelineKind;
  title: string;
  detail?: string;
  by?: string | null;
  source?: string;
}

interface FieldChange {
  from: unknown;
  to: unknown;
}

interface EditOutcome {
  changes: QueryDeepPartialEntity<Order>;
  payload: Record<string, unknown> & { kind: EditKind; changedFields: string[] };
}

@Injectable()
export class OrderRecordService {
  constructor(
    @InjectRepository(Order) private readonly orders: Repository<Order>,
    private readonly dataSource: DataSource,
    /** Phase 5 (addendum A4): re-checks the allocated courier after an address change. */
    @Optional() private readonly allocation?: AllocationService,
    /** Phase 9: re-score risk and recompute expected values after header, line or address edits. */
    @Optional() private readonly risk?: RiskService,
    @Optional() private readonly pricing?: PricingService,
  ) {}

  private readonly logger = new Logger(OrderRecordService.name);

  // ---------------------------------------------------------------- tags

  async addTags(
    organisationId: string,
    orderId: string,
    tags: string[],
    actor: ChangeActor,
    version?: number,
  ): Promise<{ tags: string[] }> {
    const order = await this.edit(organisationId, orderId, version, actor, null, async (o) => {
      const known = new Set(o.tags.map((tag) => tag.toLowerCase()));
      const added = uniqueTags(tags).filter((tag) => !known.has(tag.toLowerCase()));
      if (!added.length) return null;
      const next = [...o.tags, ...added];
      if (next.length > MAX_TAGS)
        throw new BadRequestException(`An order can carry at most ${MAX_TAGS} tags.`);
      return {
        changes: { tags: next },
        payload: { kind: 'tags', changedFields: ['tags'], added, removed: [] },
      };
    });
    return { tags: order.tags };
  }

  async removeTags(
    organisationId: string,
    orderId: string,
    tags: string[],
    actor: ChangeActor,
    version?: number,
  ): Promise<{ tags: string[] }> {
    const order = await this.edit(organisationId, orderId, version, actor, null, async (o) => {
      const drop = new Set(tags.map((tag) => tag.trim().toLowerCase()));
      const removed = o.tags.filter((tag) => drop.has(tag.toLowerCase()));
      if (!removed.length) return null;
      return {
        changes: { tags: o.tags.filter((tag) => !drop.has(tag.toLowerCase())) },
        payload: { kind: 'tags', changedFields: ['tags'], added: [], removed },
      };
    });
    return { tags: order.tags };
  }

  // ---------------------------------------------------------------- notes

  async listNotes(organisationId: string, orderId: string): Promise<{ items: NoteView[] }> {
    await this.requireOrder(organisationId, orderId);
    const notes = await this.dataSource.manager.find(OrderNote, {
      where: { organisationId, orderId },
      order: { pinned: 'DESC', createdAt: 'DESC' },
    });
    return { items: notes.map(noteView) };
  }

  async addNote(
    organisationId: string,
    orderId: string,
    dto: CreateNoteDto,
    actor: ChangeActor,
  ): Promise<NoteView> {
    await this.requireOrder(organisationId, orderId);
    const note = await this.dataSource.manager.save(
      Object.assign(new OrderNote(), {
        organisationId,
        orderId,
        body: dto.body,
        pinned: dto.pinned ?? false,
        mentions: dto.mentions ?? [],
        attachments: dto.attachments ?? [],
        createdBy: actor.by ?? null,
      }),
    );
    return noteView(note);
  }

  // ---------------------------------------------------------------- timeline

  /** Merged, newest-first history of the order (§10 "Timeline merge"). */
  async timeline(organisationId: string, orderId: string): Promise<{ items: TimelineItem[] }> {
    await this.requireOrder(organisationId, orderId);
    const m = this.dataSource.manager;
    const scope = { organisationId, orderId };
    const [statuses, lineStatuses, notes, events, lines] = await Promise.all([
      m.find(OrderStatusHistory, {
        where: scope,
        order: { changedAt: 'DESC' },
        take: TIMELINE_SOURCE_LIMIT,
      }),
      m.find(OrderLineStatusHistory, {
        where: scope,
        order: { changedAt: 'DESC' },
        take: TIMELINE_SOURCE_LIMIT,
      }),
      m.find(OrderNote, {
        where: scope,
        order: { createdAt: 'DESC' },
        take: TIMELINE_SOURCE_LIMIT,
      }),
      m.find(OutboxEvent, {
        where: { organisationId, aggregateType: AGGREGATE_ORDER, aggregateId: orderId },
        order: { occurredAt: 'DESC' },
        take: TIMELINE_SOURCE_LIMIT,
      }),
      m.find(OrderLine, { where: { orderId }, select: { id: true, lineNo: true, sku: true } }),
    ]);
    const lineLabel = new Map(lines.map((line) => [line.id, `Line ${line.lineNo} (${line.sku})`]));

    const items: TimelineItem[] = [
      ...statuses.map((row) => statusItem(row)),
      ...lineStatuses.map((row) => lineStatusItem(row, lineLabel.get(row.orderLineId))),
      ...notes.map((note): TimelineItem => ({
        at: note.createdAt,
        kind: 'note',
        title: note.pinned ? 'Pinned note' : 'Note added',
        detail: note.body,
        by: note.createdBy,
        source: 'user',
      })),
      ...events.filter((event) => !duplicatesHistory(event)).map(eventItem),
    ];
    items.sort(
      (a, b) =>
        new Date(b.at).getTime() - new Date(a.at).getTime() ||
        KIND_RANK[a.kind] - KIND_RANK[b.kind],
    );
    return { items };
  }

  // ---------------------------------------------------------------- edits (P1-19)

  async updateHeader(
    organisationId: string,
    orderId: string,
    dto: UpdateOrderDto,
    version: number,
    actor: ChangeActor,
  ): Promise<Order> {
    return this.edit(organisationId, orderId, version, actor, HEADER_EDITABLE, async (order) => {
      const next = headerValues(dto);
      const current = headerValues(order);
      const changes: Record<string, unknown> = {};
      const diff: Record<string, FieldChange> = {};
      for (const [field, value] of Object.entries(next)) {
        if (value === undefined || sameValue(current[field], value)) continue;
        changes[field] = value;
        if (!PII_FIELDS.has(field)) diff[field] = { from: current[field] ?? null, to: value };
      }
      const changedFields = Object.keys(changes);
      if (!changedFields.length) return null;
      if (changes.shipBy !== undefined)
        changes.shipBy = changes.shipBy === null ? null : new Date(changes.shipBy as string);
      return {
        changes: changes as QueryDeepPartialEntity<Order>,
        payload: { kind: 'header', changedFields, changes: diff },
      };
    });
  }

  async replaceLines(
    organisationId: string,
    orderId: string,
    dto: ReplaceLinesDto,
    version: number,
    actor: ChangeActor,
  ): Promise<Order> {
    return this.edit(
      organisationId,
      orderId,
      version,
      actor,
      LINES_EDITABLE,
      async (order, manager) => {
        const active = order.lines.filter((line) => line.status !== 'cancelled');
        const byId = new Map(active.map((line) => [line.id, line]));
        const seen = new Set<string>();
        for (const line of dto.lines) {
          if (!line.id) continue;
          if (seen.has(line.id)) throw new BadRequestException(`Line ${line.id} is listed twice.`);
          seen.add(line.id);
          const existing = byId.get(line.id);
          if (!existing) {
            const cancelled = order.lines.find((l) => l.id === line.id);
            throw new BadRequestException(
              cancelled
                ? `Line ${cancelled.lineNo} (${cancelled.sku}) is cancelled and cannot be edited.`
                : `Line ${line.id} is not on this order.`,
            );
          }
          if (line.qty <= existing.qtyCancelled)
            throw new BadRequestException(
              `Line ${existing.lineNo} (${existing.sku}) already has ${existing.qtyCancelled} cancelled; quantity must be higher.`,
            );
        }

        const inputs: LineInput[] = dto.lines.map((line) => ({
          sku: line.sku,
          qty: line.qty - (line.id ? (byId.get(line.id)?.qtyCancelled ?? 0) : 0),
          unitPricePaise: line.unitPricePaise,
          discountPaise: line.discountPaise ?? 0,
          taxRate: line.taxRate ?? 0,
        }));
        const lineDiscounts = active.reduce((sum, line) => sum + line.discountPaise, 0);
        let totals;
        try {
          totals = computeOrderTotals(inputs, {
            shippingChargedPaise: order.shippingChargedPaise,
            codChargePaise: order.codChargePaise,
            giftwrapPaise: order.giftwrapPaise,
            discountPaise: Math.max(0, order.discountPaise - lineDiscounts),
          });
        } catch (error) {
          throw new BadRequestException((error as Error).message);
        }

        const removed = active.filter((line) => !seen.has(line.id));
        const changed: Record<string, unknown>[] = [];
        const added: Record<string, unknown>[] = [];
        let nextLineNo = Math.max(0, ...order.lines.map((line) => line.lineNo)) + 1;
        const newRows: Partial<OrderLine>[] = [];

        for (const [index, line] of dto.lines.entries()) {
          const values = lineValues(line);
          const lineTotals = totals.lines[index];
          if (line.id) {
            const existing = byId.get(line.id) as OrderLine;
            const fields = diffLine(existing, values);
            if (!Object.keys(fields).length) continue;
            await manager.update(
              OrderLine,
              { id: existing.id, orderId: order.id },
              { ...values, ...lineTotals },
            );
            changed.push({ lineId: existing.id, lineNo: existing.lineNo, sku: values.sku, fields });
          } else {
            const row = {
              ...values,
              ...lineTotals,
              id: randomUUID(),
              orderId: order.id,
              lineNo: nextLineNo++,
              status: 'open' as LineStatus,
            };
            newRows.push(row);
            added.push({ lineId: row.id, lineNo: row.lineNo, sku: row.sku, qty: row.qtyOrdered });
          }
        }
        if (!removed.length && !changed.length && !newRows.length) return null;

        for (const line of removed)
          await manager.update(
            OrderLine,
            { id: line.id, orderId: order.id },
            { qtyCancelled: line.qtyOrdered, status: 'cancelled' },
          );
        await recordLineChanges(
          manager,
          order,
          removed.map((line) => ({ line, to: 'cancelled' as LineStatus })),
          'edit_lines',
          actor,
          'removed_in_edit',
        );
        if (newRows.length) {
          await manager.insert(OrderLine, newRows as QueryDeepPartialEntity<OrderLine>[]);
          await manager.insert(
            OrderLineStatusHistory,
            newRows.map((row) => ({
              organisationId: order.organisationId,
              orderId: order.id,
              orderLineId: row.id as string,
              fromStatus: null,
              toStatus: 'open' as LineStatus,
              action: 'edit_lines',
              reasonCode: null,
              source: actor.source,
              changedBy: actor.by ?? null,
              requestId: actor.requestId ?? null,
            })),
          );
        }

        const kept = dto.lines.map((line) => line.weightG);
        const weightEstimateG = kept.every(Boolean)
          ? dto.lines.reduce((sum, line, i) => sum + (line.weightG ?? 0) * inputs[i].qty, 0)
          : null;
        const totalsChange = {
          subtotalPaise: totals.subtotalPaise,
          discountPaise: totals.discountPaise,
          taxPaise: totals.taxPaise,
          totalPaise: totals.totalPaise,
        };
        return {
          changes: {
            ...totalsChange,
            // COD collects the new total; a prepaid balance shows as total − paid (§5.2 Overview).
            ...(order.paymentMode === 'cod' ? { codToCollectPaise: totals.totalPaise } : {}),
            weightEstimateG,
          },
          payload: {
            kind: 'lines',
            changedFields: ['lines', 'totals'],
            lineDiffs: {
              added,
              removed: removed.map((line) => ({
                lineId: line.id,
                lineNo: line.lineNo,
                sku: line.sku,
                qty: line.qtyOrdered,
              })),
              changed,
            },
            totals: {
              from: {
                subtotalPaise: order.subtotalPaise,
                discountPaise: order.discountPaise,
                taxPaise: order.taxPaise,
                totalPaise: order.totalPaise,
              },
              to: totalsChange,
            },
          },
        };
      },
    );
  }

  async updateShippingAddress(
    organisationId: string,
    orderId: string,
    dto: ShippingAddressDto,
    version: number,
    actor: ChangeActor,
  ): Promise<Order> {
    const updated = await this.edit(
      organisationId,
      orderId,
      version,
      actor,
      HEADER_EDITABLE,
      async (order) => {
        const address: PostalAddress = {
          line1: dto.line1.trim(),
          ...(dto.line2?.trim() ? { line2: dto.line2.trim() } : {}),
          ...(dto.landmark?.trim() ? { landmark: dto.landmark.trim() } : {}),
          city: dto.city?.trim() ?? '',
          state: dto.state?.trim() ?? '',
          pincode: dto.pincode.trim(),
          country: dto.country ?? order.shippingAddress?.country ?? 'IN',
        };
        const problems = addressProblems(address);
        const hadFlag = order.exceptions.includes('invalid_address');
        const exceptions = problems.length
          ? hadFlag
            ? order.exceptions
            : [...order.exceptions, 'invalid_address']
          : order.exceptions.filter((code) => code !== 'invalid_address');
        if (sameValue(order.shippingAddress, address) && exceptions === order.exceptions)
          return null;
        const before = order.shippingAddress ?? ({} as Partial<PostalAddress>);
        return {
          changes: { shippingAddress: address, exceptions },
          payload: {
            kind: 'shipping_address',
            changedFields:
              exceptions === order.exceptions
                ? ['shippingAddress']
                : ['shippingAddress', 'exceptions'],
            // Street lines are PII (§14); the area fields route the order and are safe to share.
            changes: {
              pincode: { from: before.pincode ?? null, to: address.pincode },
              city: { from: before.city ?? null, to: address.city },
              state: { from: before.state ?? null, to: address.state },
            },
            invalidAddress: problems.length ? problems : null,
            exceptions: { from: order.exceptions, to: exceptions },
          },
        };
      },
    );
    if (updated.status === 'allocated' && this.allocation) {
      const held = await this.allocation.recheckAfterAddressChange(organisationId, orderId, actor);
      if (held)
        return (await this.orders.findOne({ where: { id: orderId, organisationId } })) ?? updated;
    }
    return updated;
  }

  // ---------------------------------------------------------------- exceptions view

  /** Orders with open exception flags (§5.1 Exceptions), with per-flag counts. */
  async listExceptions(
    organisationId: string,
    query: ListExceptionsQuery,
  ): Promise<ListResult<Order>> {
    const sort = parseSort(query.sort, EXCEPTION_SORTS, '-order_date');
    const limit = clampLimit(query.limit);
    const builder = this.orders
      .createQueryBuilder('o')
      .where('o.organisation_id = :organisationId', { organisationId })
      .andWhere('cardinality(o.exceptions) > 0');
    if (query.exception)
      builder.andWhere(':exception = ANY(o.exceptions)', { exception: query.exception });
    const total = await builder.clone().getCount();
    const page = await fetchCursorPage(builder, sort, {
      cursor: query.cursor,
      limit,
      idColumn: 'o.id',
    });
    // Facets ignore the exception filter so every tab shows its count.
    const rows: { code: string; count: string | number }[] = await this.orders.query(
      `SELECT code, count(*) AS count
         FROM orders, unnest(exceptions) AS code
        WHERE organisation_id = $1
        GROUP BY code`,
      [organisationId],
    );
    const exception: Record<string, number> = {};
    for (const row of rows) exception[row.code] = Number(row.count);
    return { ...page, total, facets: { exception } };
  }

  // ---------------------------------------------------------------- internals

  private async requireOrder(organisationId: string, orderId: string): Promise<void> {
    const found = await this.orders.findOne({
      where: { id: orderId, organisationId },
      select: { id: true },
    });
    if (!found) throw new NotFoundException('Order not found');
  }

  /**
   * One edit in one transaction: load the order (tenant-scoped), check the expected version and
   * the editable statuses, apply, write the order with version + 1 (conditional on the version
   * read, so a concurrent edit fails with 409), and queue `oms.order.updated`.
   * `apply` returns null when nothing changes: no write, no event, no version bump.
   */
  private async edit(
    organisationId: string,
    orderId: string,
    expectedVersion: number | undefined,
    actor: ChangeActor,
    editable: readonly OrderStatus[] | null,
    apply: (order: Order, manager: EntityManager) => Promise<EditOutcome | null>,
  ): Promise<Order> {
    await this.dataSource.transaction(async (manager) => {
      const order = await manager.findOne(Order, {
        where: { id: orderId, organisationId },
        relations: { lines: true },
      });
      if (!order) throw new NotFoundException('Order not found');
      if (expectedVersion !== undefined && order.version !== expectedVersion)
        throw new ConflictException(
          `This order was changed by someone else (your copy is version ${expectedVersion}, it is now ${order.version}). Reload and try again.`,
        );
      if (editable && !editable.includes(order.status))
        throw new ConflictException(editRefusal(order.status, editable === LINES_EDITABLE));

      const outcome = await apply(order, manager);
      if (!outcome) return;

      const version = order.version + 1;
      const updated = await manager.update(
        Order,
        { id: order.id, organisationId, version: order.version },
        { ...outcome.changes, version, updatedBy: actor.by ?? null },
      );
      if (!updated.affected)
        throw new ConflictException('The order changed meanwhile; reload and try again.');
      await addOutboxEvent(manager, {
        organisationId,
        eventType: ORDER_UPDATED,
        aggregateType: AGGREGATE_ORDER,
        aggregateId: order.id,
        requestId: actor.requestId,
        payload: {
          orderId: order.id,
          orderNo: order.orderNo,
          ...outcome.payload,
          by: actor.by ?? null,
          source: actor.source,
          version,
        },
      });
    });
    if (editable) await this.afterEdit(organisationId, orderId, actor);
    const order = await this.orders.findOne({
      where: { id: orderId, organisationId },
      relations: { lines: true },
      order: { lines: { lineNo: 'ASC' } },
    });
    if (!order) throw new NotFoundException('Order not found');
    return order;
  }

  /** §10: risk is re-scored while the order awaits confirmation; expected values always. */
  private async afterEdit(organisationId: string, orderId: string, actor: ChangeActor) {
    try {
      const [row] = await this.dataSource.query(
        `SELECT status FROM orders WHERE id = $1 AND organisation_id = $2`,
        [orderId, organisationId],
      );
      if (this.risk && ['received', 'pending_confirmation'].includes(row?.status))
        await this.dataSource.transaction((manager) =>
          this.risk!.assess(manager, organisationId, orderId, 'edited', actor),
        );
      await this.pricing?.recompute(organisationId, orderId);
    } catch (error) {
      this.logger.warn(`Re-score after edit of ${orderId}: ${(error as Error).message}`);
    }
  }
}

// ------------------------------------------------------------------ helpers

const EXCEPTION_SORTS: Record<string, SortField<Order>> = {
  order_date: {
    expression: 'o.order_date',
    type: 'timestamptz',
    value: (row) => new Date(row.orderDate).toISOString(),
  },
  total_paise: { expression: 'o.total_paise', type: 'bigint', value: (row) => row.totalPaise },
};

function uniqueTags(tags: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of tags) {
    const tag = raw.trim();
    if (!tag || seen.has(tag.toLowerCase())) continue;
    seen.add(tag.toLowerCase());
    out.push(tag);
  }
  return out;
}

function noteView(note: OrderNote): NoteView {
  return {
    id: note.id,
    body: note.body,
    pinned: note.pinned,
    mentions: note.mentions ?? [],
    attachments: note.attachments ?? [],
    createdBy: note.createdBy,
    createdAt: note.createdAt,
  };
}

function editRefusal(status: OrderStatus, lines: boolean): string {
  const label = ORDER_STATUS_LABELS[status];
  if (lines)
    return status === 'allocated' || status === 'packed'
      ? `Items cannot be changed once the order is ${label}; deallocate it first.`
      : `Items cannot be changed on an order that is ${label}.`;
  return `This order is ${label}; it can no longer be edited.`;
}

/** Editable header values in comparable form (dates as YYYY-MM-DD / ISO strings). */
function headerValues(source: UpdateOrderDto | Order): Record<string, unknown> {
  const date = (value: string | Date | null | undefined) =>
    value === undefined ? undefined : value === null ? null : String(value).slice(0, 10);
  const instant = (value: string | Date | null | undefined) =>
    value === undefined ? undefined : value === null ? null : new Date(value).toISOString();
  const address = (value: UpdateOrderDto['billingAddress'] | PostalAddress | null | undefined) =>
    value === undefined
      ? undefined
      : value === null
        ? null
        : { ...value, country: value.country ?? 'IN' };
  return {
    priority: source.priority,
    tags: source.tags === undefined ? undefined : uniqueTags(source.tags),
    customerNote: source.customerNote,
    notes: source.notes,
    shipFromLocationId: source.shipFromLocationId,
    promiseDate: date(source.promiseDate),
    shipBy: instant(source.shipBy),
    isGift: source.isGift,
    customerName: source.customerName,
    customerEmail: source.customerEmail,
    billingAddress: address(source.billingAddress),
  };
}

function lineValues(line: EditLineDto) {
  return {
    sku: line.sku,
    titleSnapshot: line.title,
    channelSku: line.channelSku ?? null,
    hsnCode: line.hsnCode ?? null,
    qtyOrdered: line.qty,
    unitPricePaise: line.unitPricePaise,
    discountPaise: line.discountPaise ?? 0,
    taxRate: (line.taxRate ?? 0).toFixed(2),
    weightG: line.weightG ?? null,
  };
}

function diffLine(
  existing: OrderLine,
  values: ReturnType<typeof lineValues>,
): Record<string, FieldChange> {
  const fields: Record<string, FieldChange> = {};
  for (const [field, to] of Object.entries(values)) {
    let from = (existing as unknown as Record<string, unknown>)[field] ?? null;
    if (field === 'taxRate') from = Number(from ?? 0).toFixed(2);
    if (!sameValue(from, to)) fields[field] = { from, to };
  }
  return fields;
}

function addressProblems(address: PostalAddress): string[] {
  const problems: string[] = [];
  if (!PINCODE.test(address.pincode)) problems.push('pincode');
  if (!address.city) problems.push('city');
  if (!address.state) problems.push('state');
  return problems;
}

/** Deep equality for the plain values an edit compares (JSON-shaped; key order ignored). */
function sameValue(a: unknown, b: unknown): boolean {
  return canonical(a ?? null) === canonical(b ?? null);
}

function canonical(value: unknown): string {
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object')
    return `{${Object.keys(value)
      .filter((key) => (value as Record<string, unknown>)[key] !== undefined)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`)
      .join(',')}}`;
  return JSON.stringify(value);
}

// ------------------------------------------------------------------ timeline rendering

/** Same instant (one transaction): order status first, then its lines, then the edit. */
const KIND_RANK: Record<TimelineKind, number> = {
  status: 0,
  line_status: 1,
  edit: 2,
  event: 3,
  note: 4,
};

const LINE_STATUS_LABELS: Record<LineStatus, string> = {
  open: 'Open',
  allocated: 'Allocated',
  packed: 'Packed',
  shipped: 'Shipped',
  delivered: 'Delivered',
  cancelled: 'Cancelled',
  returned: 'Returned',
};

const FIELD_LABELS: Record<string, string> = {
  priority: 'Priority',
  tags: 'Tags',
  customerNote: 'Customer note',
  notes: 'Internal note',
  shipFromLocationId: 'Ship-from',
  promiseDate: 'Promise date',
  shipBy: 'Ship by',
  isGift: 'Gift',
  customerName: 'Customer name',
  customerEmail: 'Customer email',
  billingAddress: 'Billing address',
  shippingAddress: 'Shipping address',
  exceptions: 'Exceptions',
  lines: 'Items',
  totals: 'Totals',
};

const humanise = (code: string) => {
  const text = code.replace(/_/g, ' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
};

const rupees = (paise: unknown) => `₹${(Number(paise) / 100).toFixed(2)}`;

function statusItem(row: OrderStatusHistory): TimelineItem {
  const to = ORDER_STATUS_LABELS[row.toStatus];
  const detail = [row.reasonCode && humanise(row.reasonCode), row.note].filter(Boolean).join(' · ');
  return {
    at: row.changedAt,
    kind: 'status',
    title: row.fromStatus
      ? `${ORDER_STATUS_LABELS[row.fromStatus]} → ${to}`
      : `Order created · ${to}`,
    ...(detail ? { detail } : {}),
    by: row.changedBy,
    source: row.source,
  };
}

function lineStatusItem(row: OrderLineStatusHistory, label = 'Line'): TimelineItem {
  const to = LINE_STATUS_LABELS[row.toStatus];
  return {
    at: row.changedAt,
    kind: 'line_status',
    title: row.fromStatus
      ? `${label}: ${LINE_STATUS_LABELS[row.fromStatus]} → ${to}`
      : `${label} added · ${to}`,
    ...(row.reasonCode ? { detail: humanise(row.reasonCode) } : {}),
    by: row.changedBy,
    source: row.source,
  };
}

/** Status events mirror order_status_history rows; showing both would double every change. */
function duplicatesHistory(event: OutboxEvent): boolean {
  if (event.eventType === 'oms.order.created') return true;
  const payload = event.payload ?? {};
  return typeof payload.action === 'string' && 'to' in payload && 'from' in payload;
}

function eventItem(event: OutboxEvent): TimelineItem {
  const payload = event.payload ?? {};
  const by = (payload.by as string | null | undefined) ?? null;
  const source = (payload.source as string | undefined) ?? 'system';
  if (event.eventType !== ORDER_UPDATED)
    return { at: event.occurredAt, kind: 'event', title: event.eventType, by, source };
  const { title, detail } = describeEdit(payload);
  return { at: event.occurredAt, kind: 'edit', title, ...(detail ? { detail } : {}), by, source };
}

function describeEdit(payload: Record<string, unknown>): { title: string; detail?: string } {
  const fields = (payload.changedFields as string[] | undefined) ?? [];
  switch (payload.kind as EditKind | undefined) {
    case 'tags': {
      const added = (payload.added as string[] | undefined) ?? [];
      const removed = (payload.removed as string[] | undefined) ?? [];
      return {
        title: 'Tags changed',
        detail: [
          added.length ? `Added: ${added.join(', ')}` : '',
          removed.length ? `Removed: ${removed.join(', ')}` : '',
        ]
          .filter(Boolean)
          .join(' · '),
      };
    }
    case 'lines': {
      const diffs = (payload.lineDiffs ?? {}) as {
        added?: { sku: string; qty: number }[];
        removed?: { sku: string }[];
        changed?: { sku: string; fields: Record<string, FieldChange> }[];
      };
      const totals = payload.totals as
        { from: { totalPaise: number }; to: { totalPaise: number } } | undefined;
      const parts = [
        ...(diffs.added ?? []).map((line) => `Added ${line.sku} × ${line.qty}`),
        ...(diffs.removed ?? []).map((line) => `Removed ${line.sku}`),
        ...(diffs.changed ?? []).map((line) =>
          line.fields.qtyOrdered
            ? `${line.sku} qty ${line.fields.qtyOrdered.from} → ${line.fields.qtyOrdered.to}`
            : `${line.sku} changed`,
        ),
      ];
      if (totals && totals.from.totalPaise !== totals.to.totalPaise)
        parts.push(`Total ${rupees(totals.from.totalPaise)} → ${rupees(totals.to.totalPaise)}`);
      return { title: 'Items edited', detail: parts.join(' · ') };
    }
    case 'shipping_address': {
      const changes = (payload.changes ?? {}) as Record<string, FieldChange>;
      const parts = Object.entries(changes)
        .filter(([, change]) => change.from !== change.to)
        .map(([field, change]) => `${humanise(field)} ${change.from ?? '—'} → ${change.to}`);
      const problems = payload.invalidAddress as string[] | null | undefined;
      if (problems?.length) parts.push(`Flagged invalid address (${problems.join(', ')})`);
      return { title: 'Shipping address changed', detail: parts.join(' · ') || undefined };
    }
    default: {
      const changes = (payload.changes ?? {}) as Record<string, FieldChange>;
      const parts = fields.map((field) => {
        const change = changes[field];
        const label = FIELD_LABELS[field] ?? humanise(field);
        if (!change || typeof change.to === 'object') return label;
        return `${label}: ${formatValue(change.from)} → ${formatValue(change.to)}`;
      });
      return { title: 'Order edited', detail: parts.join(' · ') || undefined };
    }
  }
}

function formatValue(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  return String(value);
}
