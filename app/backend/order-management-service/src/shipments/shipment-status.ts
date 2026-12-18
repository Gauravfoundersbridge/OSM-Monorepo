import { ConflictException } from '@nestjs/common';
import {
  OrderAction,
  OrderContext,
  ShipmentAction,
  ShipmentStatus,
  orderMachine,
  shipmentMachine,
  transition,
} from '@oms/oms-domain';
import { EntityManager } from 'typeorm';
import { QueryDeepPartialEntity } from 'typeorm/query-builder/QueryPartialEntity';
import { addOutboxEvent } from '../outbox/outbox';
import { Order } from '../orders/entities/order.entity';
import { ChangeSource } from '../orders/entities/order-status-history.entity';
import { transitionOrder } from '../orders/status/order-status';
import { Shipment, ShipmentChangeSource, ShipmentStatusHistory } from './entities/shipment.entity';
import { syncReturnFromShipment } from '../returns/reverse-sync';
import { syncRtoFromShipment } from '../rto/rto-sync';

/**
 * Shipment status helper (P3, Build Spec 1 §4, §9, §12). Every shipment status change goes
 * through `transitionShipment`: new status + history row + `oms.shipment.<status>` outbox event in
 * the caller's transaction, then the order is moved along (`syncOrderFromShipment`).
 */

export interface ShipmentActor {
  source: ShipmentChangeSource;
  by?: string | null;
  requestId?: string | null;
}

export interface ShipmentTransitionInput {
  actor: ShipmentActor;
  reasonCode?: string;
  note?: string;
  /** Extra shipment columns written with the status (e.g. `pickedUpAt`). */
  changes?: QueryDeepPartialEntity<Shipment>;
  /** Skip the order sync (bulk callers that sync themselves). */
  skipOrderSync?: boolean;
}

export const AGGREGATE_SHIPMENT = 'shipment';

/** §12 event names. */
export function shipmentEventType(to: ShipmentStatus): string {
  return `oms.shipment.${to}`;
}

export async function transitionShipment(
  manager: EntityManager,
  shipment: Shipment,
  action: ShipmentAction,
  input: ShipmentTransitionInput,
): Promise<{ from: ShipmentStatus; to: ShipmentStatus; version: number }> {
  const result = transition(shipmentMachine, shipment.status, action, {}, input.reasonCode);
  if (!result.ok) throw new ConflictException(result.reason);

  const version = shipment.version + 1;
  const updated = await manager.update(
    Shipment,
    { id: shipment.id, organisationId: shipment.organisationId, version: shipment.version },
    { ...input.changes, status: result.to, statusChangedAt: new Date(), version },
  );
  if (!updated.affected)
    throw new ConflictException('The shipment changed meanwhile; reload and try again.');

  const { actor } = input;
  await manager.insert(ShipmentStatusHistory, {
    organisationId: shipment.organisationId,
    shipmentId: shipment.id,
    fromStatus: result.from,
    toStatus: result.to,
    action,
    source: actor.source,
    reasonCode: input.reasonCode ?? null,
    note: input.note ?? null,
    changedBy: actor.by ?? null,
    requestId: actor.requestId ?? null,
  });
  await addOutboxEvent(manager, {
    organisationId: shipment.organisationId,
    eventType: shipmentEventType(result.to),
    aggregateType: AGGREGATE_SHIPMENT,
    aggregateId: shipment.id,
    requestId: actor.requestId,
    payload: {
      shipmentId: shipment.id,
      shipmentNo: shipment.shipmentNo,
      orderId: shipment.orderId,
      awb: shipment.awb,
      courierCode: shipment.courierCode,
      from: result.from,
      to: result.to,
      action,
      reasonCode: input.reasonCode ?? null,
      source: actor.source,
      version,
    },
  });

  shipment.status = result.to;
  shipment.version = version;
  if (shipment.direction === 'reverse') {
    // Return pickup (ClickPost RVP, design note 08): drives the return, never the order.
    await syncReturnFromShipment(manager, shipment, {
      source:
        actor.source === 'courier' || actor.source === 'wms'
          ? actor.source
          : actor.source === 'user'
            ? 'user'
            : 'system',
      by: actor.by ?? null,
      requestId: actor.requestId ?? null,
    });
    return { from: result.from, to: result.to, version };
  }
  await syncRtoFromShipment(manager, shipment, input.reasonCode ?? null, actor.requestId ?? null);
  if (!input.skipOrderSync) await syncOrderFromShipment(manager, shipment, actor);
  return { from: result.from, to: result.to, version };
}

/**
 * Order steps implied by a shipment status (§4: the order status is derived from its shipments once
 * shipped). WMS and invoicing are stubs until their milestones land, so their guards are met here:
 * reservation and packing are assumed once a shipment exists / is manifested, and the invoice is
 * assumed at label time (P9 builds invoicing).
 */
const ORDER_STEPS: Partial<Record<ShipmentStatus, OrderAction[]>> = {
  created: ['allocate'],
  label_generated: ['allocate'],
  manifested: ['allocate', 'packed'],
  picked_up: ['allocate', 'packed', 'shipped'],
  in_transit: ['allocate', 'packed', 'shipped'],
  out_for_delivery: ['allocate', 'packed', 'shipped'],
  ndr: ['allocate', 'packed', 'shipped'],
  delivered: ['allocate', 'packed', 'shipped', 'delivered'],
  rto_initiated: ['allocate', 'packed', 'shipped'],
  rto_in_transit: ['allocate', 'packed', 'shipped'],
  rto_delivered: ['allocate', 'packed', 'shipped', 'rto'],
};

const STUB_CONTEXT: OrderContext = {
  allLinesReserved: true,
  allLinesPacked: true,
  hasLabel: true,
  hasInvoice: true,
  hasManifest: true,
  podRecorded: true,
};

export async function syncOrderFromShipment(
  manager: EntityManager,
  shipment: Pick<Shipment, 'orderId' | 'organisationId' | 'status' | 'shipmentNo'>,
  actor: ShipmentActor,
): Promise<void> {
  const steps = ORDER_STEPS[shipment.status];
  if (!steps) return;
  for (const action of steps) {
    const order = await manager.findOne(Order, {
      where: { id: shipment.orderId, organisationId: shipment.organisationId },
    });
    if (!order) return;
    const check = transition(orderMachine, order.status, action, STUB_CONTEXT);
    if (!check.ok) continue; // already past this step, or not applicable
    await transitionOrder(manager, order, action, {
      actor: { source: toOrderSource(actor.source), by: actor.by, requestId: actor.requestId },
      context: STUB_CONTEXT,
      note: `Shipment ${shipment.shipmentNo} ${shipment.status.replace(/_/g, ' ')}`,
    });
  }
}

function toOrderSource(source: ShipmentChangeSource): ChangeSource {
  return source === 'courier' || source === 'wms' ? 'system' : source;
}
