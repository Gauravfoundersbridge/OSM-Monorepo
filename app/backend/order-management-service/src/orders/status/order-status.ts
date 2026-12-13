import { ConflictException } from '@nestjs/common';
import { OrderAction, OrderContext, orderMachine, transition } from '@oms/oms-domain';
import { EntityManager } from 'typeorm';
import { QueryDeepPartialEntity } from 'typeorm/query-builder/QueryPartialEntity';
import { addOutboxEvent } from '../../outbox/outbox';
import { OrderLine } from '../entities/order-line.entity';
import {
  ChangeSource,
  OrderLineStatusHistory,
  OrderStatusHistory,
} from '../entities/order-status-history.entity';
import { Order } from '../entities/order.entity';
import { LineStatus, OrderStatus } from '../entities/order.enums';

/**
 * Status-machine helper (P1-03, Build Spec 1 §4 and §9). Every order status change goes through
 * `transitionOrder`, which writes the new status, a history row and an outbox event with the
 * caller's transaction manager, so all three commit or roll back together.
 */

/** Who made the change. `by` stays NULL until real login exists (B-14). */
export interface ChangeActor {
  source: ChangeSource;
  by?: string | null;
  requestId?: string | null;
}

export interface OrderTransitionInput {
  actor: ChangeActor;
  reasonCode?: string;
  note?: string;
  /** Facts the status machine's guards need (§4). */
  context?: OrderContext;
  /** Extra order columns written with the status (e.g. `cancelledAt`). */
  changes?: QueryDeepPartialEntity<Order>;
  /** Extra event fields (§12 data, e.g. `oms.order.allocated` location, lines, reservations). */
  eventPayload?: Record<string, unknown>;
}

export interface OrderTransitionResult {
  from: OrderStatus;
  to: OrderStatus;
  version: number;
}

export const AGGREGATE_ORDER = 'order';

/** §12 event names where they differ from `oms.order.<new status>`. */
const EVENT_BY_ACTION: Partial<Record<OrderAction, string>> = {
  auto_confirm: 'oms.order.confirmed',
  release: 'oms.order.released',
  deallocate: 'oms.order.deallocated',
};

export function orderEventType(action: OrderAction, to: OrderStatus): string {
  return EVENT_BY_ACTION[action] ?? `oms.order.${to}`;
}

/**
 * Runs `action` on `order` through the status machine. Throws 409 with the machine's refusal in
 * plain words, or when the order changed since it was read (optimistic `version`).
 * `order` is not modified; reload it after the transaction.
 */
export async function transitionOrder(
  manager: EntityManager,
  order: Order,
  action: OrderAction,
  input: OrderTransitionInput,
): Promise<OrderTransitionResult> {
  const result = transition(
    orderMachine,
    order.status,
    action,
    input.context ?? {},
    input.reasonCode,
  );
  if (!result.ok) throw new ConflictException(result.reason);

  const version = order.version + 1;
  const updated = await manager.update(
    Order,
    { id: order.id, organisationId: order.organisationId, version: order.version },
    { ...input.changes, status: result.to, version },
  );
  if (!updated.affected)
    throw new ConflictException('The order changed meanwhile; reload and try again.');

  const { actor } = input;
  await manager.insert(OrderStatusHistory, {
    organisationId: order.organisationId,
    orderId: order.id,
    fromStatus: result.from,
    toStatus: result.to,
    action,
    reasonCode: input.reasonCode ?? null,
    note: input.note ?? null,
    source: actor.source,
    changedBy: actor.by ?? null,
    requestId: actor.requestId ?? null,
  });
  await addOutboxEvent(manager, {
    organisationId: order.organisationId,
    eventType: orderEventType(action, result.to),
    aggregateType: AGGREGATE_ORDER,
    aggregateId: order.id,
    requestId: actor.requestId,
    payload: {
      orderId: order.id,
      orderNo: order.orderNo,
      from: result.from,
      to: result.to,
      action,
      reasonCode: input.reasonCode ?? null,
      note: input.note ?? null,
      by: actor.by ?? null,
      source: actor.source,
      version,
      ...input.eventPayload,
    },
  });
  return { from: result.from, to: result.to, version };
}

/** History rows (from NULL) and `oms.order.created` for a newly saved order and its lines. */
export async function recordOrderCreated(
  manager: EntityManager,
  order: Order,
  actor: ChangeActor,
): Promise<void> {
  const common = {
    organisationId: order.organisationId,
    orderId: order.id,
    fromStatus: null,
    action: 'create',
    reasonCode: null,
    source: actor.source,
    changedBy: actor.by ?? null,
    requestId: actor.requestId ?? null,
  };
  await manager.insert(OrderStatusHistory, { ...common, toStatus: order.status, note: null });
  if (order.lines.length) {
    await manager.insert(
      OrderLineStatusHistory,
      order.lines.map((line) => ({ ...common, orderLineId: line.id, toStatus: line.status })),
    );
  }
  // §12 oms.order.created: ids, totals and lines only. Customer contact details stay out of
  // events (§14); consumers that need them call the orders API.
  await addOutboxEvent(manager, {
    organisationId: order.organisationId,
    eventType: 'oms.order.created',
    aggregateType: AGGREGATE_ORDER,
    aggregateId: order.id,
    requestId: actor.requestId,
    payload: {
      orderId: order.id,
      orderNo: order.orderNo,
      channel: order.channel,
      channelOrderId: order.channelOrderId,
      source: order.source,
      status: order.status,
      orderDate: order.orderDate,
      customerPartyId: order.customerPartyId ?? null,
      paymentMode: order.paymentMode,
      shipFromLocationId: order.shipFromLocationId,
      currency: order.currency,
      totals: {
        subtotalPaise: order.subtotalPaise,
        discountPaise: order.discountPaise,
        shippingChargedPaise: order.shippingChargedPaise,
        codChargePaise: order.codChargePaise,
        giftwrapPaise: order.giftwrapPaise,
        taxPaise: order.taxPaise,
        totalPaise: order.totalPaise,
        codToCollectPaise: order.codToCollectPaise,
      },
      lines: order.lines.map((line) => ({
        lineId: line.id,
        lineNo: line.lineNo,
        sku: line.sku,
        qty: line.qtyOrdered,
        unitPricePaise: line.unitPricePaise,
        discountPaise: line.discountPaise,
        taxRate: line.taxRate,
        taxPaise: line.taxPaise,
        lineTotalPaise: line.lineTotalPaise,
      })),
      by: actor.by ?? null,
    },
  });
}

export interface LineStatusChange {
  line: Pick<OrderLine, 'id' | 'status'>;
  to: LineStatus;
}

/** History rows for lines whose status actually changed; the caller updates the lines. */
export async function recordLineChanges(
  manager: EntityManager,
  order: Pick<Order, 'id' | 'organisationId'>,
  changes: LineStatusChange[],
  action: string,
  actor: ChangeActor,
  reasonCode?: string,
): Promise<void> {
  const rows = changes
    .filter((change) => change.line.status !== change.to)
    .map((change) => ({
      organisationId: order.organisationId,
      orderId: order.id,
      orderLineId: change.line.id,
      fromStatus: change.line.status,
      toStatus: change.to,
      action,
      reasonCode: reasonCode ?? null,
      source: actor.source,
      changedBy: actor.by ?? null,
      requestId: actor.requestId ?? null,
    }));
  if (rows.length) await manager.insert(OrderLineStatusHistory, rows);
}
