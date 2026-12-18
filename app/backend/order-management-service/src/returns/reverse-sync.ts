import { ReturnAction, ShipmentStatus } from '@oms/oms-domain';
import { EntityManager } from 'typeorm';
import { ReturnActor, lockReturn, transitionReturn } from './return-status';
import { applyReturnReceived } from './return-received';

/**
 * Reverse shipment → return (design note 08; ClickPost RVP tracking). Called by
 * `transitionShipment` for `direction = 'reverse'` shipments instead of the order sync.
 */
const STEPS: Partial<Record<ShipmentStatus, ReturnAction[]>> = {
  picked_up: ['pick_up'],
  in_transit: ['pick_up', 'in_transit'],
  out_for_delivery: ['pick_up', 'in_transit'],
  delivered: ['pick_up', 'in_transit', 'receive'],
  cancelled: ['cancel_pickup'],
};

const FROM: Record<string, string[]> = {
  pick_up: ['pickup_scheduled'],
  in_transit: ['picked_up'],
  receive: ['approved', 'picked_up', 'in_transit'],
  cancel_pickup: ['pickup_scheduled'],
};

export async function syncReturnFromShipment(
  manager: EntityManager,
  shipment: {
    organisationId: string;
    returnId: string | null;
    status: ShipmentStatus;
    awb: string | null;
    shipFromLocationId: string;
  },
  actor: ReturnActor,
): Promise<void> {
  if (!shipment.returnId) return;
  for (const action of STEPS[shipment.status] ?? []) {
    const ret = await lockReturn(manager, shipment.organisationId, shipment.returnId);
    if (!ret || !FROM[action].includes(ret.status)) continue;
    const changes =
      action === 'receive'
        ? { receivedAt: new Date(), receivedLocationId: shipment.shipFromLocationId }
        : action === 'cancel_pickup'
          ? { reverseShipmentId: null, reverseAwb: null }
          : {};
    await transitionReturn(manager, ret, action, {
      actor,
      summary:
        action === 'receive'
          ? `Reverse shipment ${shipment.awb ?? ''} delivered to the warehouse`.trim()
          : action === 'cancel_pickup'
            ? 'Reverse pickup cancelled'
            : `Reverse shipment ${shipment.status.replace(/_/g, ' ')}`,
      changes,
    });
    if (action === 'receive') await applyReturnReceived(manager, ret, actor);
  }
}
