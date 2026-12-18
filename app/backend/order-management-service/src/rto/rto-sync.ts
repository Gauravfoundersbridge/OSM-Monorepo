import { ShipmentStatus } from '@oms/oms-domain';
import { EntityManager } from 'typeorm';
import { addOutboxEvent } from '../outbox/outbox';
import { mergeOrderSettings } from '../settings/order-settings.service';
import { RtoCase } from './rto.entities';

/**
 * Shipment → RTO case (Build Spec 1 §7.3; design note 08; ClickPost RTO tracker). Called by
 * `transitionShipment` for forward shipments: `rto_initiated` opens the case with the expected
 * arrival, `rto_delivered` stamps it and counts the RTO on the customer.
 */
export interface RtoShipmentFacts {
  id: string;
  organisationId: string;
  orderId: string;
  awb: string | null;
  courierAccountId: string;
  courierCode: string;
  tatDays: number | null;
  expectedRtoPaise: number;
  status: ShipmentStatus;
}

const addDays = (date: Date, days: number) => {
  const d = new Date(date.getTime() + days * 86_400_000);
  return d.toISOString().slice(0, 10);
};

export async function rtoTatDays(
  manager: EntityManager,
  organisationId: string,
  shipment: Pick<RtoShipmentFacts, 'courierCode' | 'tatDays'>,
): Promise<number> {
  const [row] = await manager.query(
    `SELECT settings FROM order_settings WHERE organisation_id = $1`,
    [organisationId],
  );
  const rto = mergeOrderSettings(row?.settings ?? null).rto;
  return (
    rto.rtoTatDaysByProvider[shipment.courierCode] ?? shipment.tatDays ?? rto.defaultRtoTatDays
  );
}

export async function syncRtoFromShipment(
  manager: EntityManager,
  shipment: RtoShipmentFacts,
  reasonCode: string | null,
  requestId: string | null,
): Promise<void> {
  if (shipment.status === 'rto_initiated') {
    // Reason: the caller's, else the open NDR case's reason (NDR → RTO), else `other`.
    let reason = reasonCode;
    if (!reason) {
      const [ndr] = await manager.query(
        `SELECT reason_code FROM ndr_cases WHERE shipment_id = $1 ORDER BY raised_at DESC LIMIT 1`,
        [shipment.id],
      );
      reason = ndr?.reason_code ?? 'other';
    }
    const now = new Date();
    const tat = await rtoTatDays(manager, shipment.organisationId, shipment);
    const inserted = await manager
      .createQueryBuilder()
      .insert()
      .into(RtoCase)
      .values({
        organisationId: shipment.organisationId,
        shipmentId: shipment.id,
        orderId: shipment.orderId,
        awb: shipment.awb,
        courierAccountId: shipment.courierAccountId,
        reason: (reason ?? 'other').slice(0, 40),
        initiatedAt: now,
        expectedArrivalDate: addDays(now, tat),
        expectedRtoPaise: shipment.expectedRtoPaise ?? 0,
      })
      .orIgnore()
      .execute();
    if (inserted.identifiers.length && inserted.identifiers[0])
      await addOutboxEvent(manager, {
        organisationId: shipment.organisationId,
        eventType: 'oms.rto.initiated',
        aggregateType: 'rto',
        aggregateId: shipment.id,
        requestId,
        payload: { shipmentId: shipment.id, orderId: shipment.orderId, awb: shipment.awb, reason },
      });
    return;
  }
  if (shipment.status === 'rto_delivered') {
    // Shipments that went RTO before Phase 7 have no case yet.
    await syncRtoFromShipment(
      manager,
      { ...shipment, status: 'rto_initiated' },
      reasonCode,
      requestId,
    );
    const updated = await manager.query(
      `UPDATE rto_cases SET delivered_at = now(), updated_at = now(), version = version + 1
        WHERE shipment_id = $1 AND delivered_at IS NULL RETURNING id`,
      [shipment.id],
    );
    const rows = Array.isArray(updated[0]) ? updated[0] : updated;
    if (!rows.length) return;
    await manager.query(
      `UPDATE customers c SET rto_count = rto_count + 1, updated_at = now()
         FROM orders o WHERE o.id = $1 AND c.id = o.customer_party_id`,
      [shipment.orderId],
    );
    await addOutboxEvent(manager, {
      organisationId: shipment.organisationId,
      eventType: 'oms.rto.delivered',
      aggregateType: 'rto',
      aggregateId: shipment.id,
      requestId,
      payload: { shipmentId: shipment.id, orderId: shipment.orderId, awb: shipment.awb },
    });
  }
}
