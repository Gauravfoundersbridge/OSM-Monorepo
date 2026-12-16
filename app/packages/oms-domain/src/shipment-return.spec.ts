import { TransitionResult, transition } from './machine';
import { RETURN_STATUSES, ReturnStatus, returnMachine } from './return-machine';
import {
  CLICKPOST_STATUS_CODES,
  SHIPMENT_STATUSES,
  ShipmentStatus,
  shipmentMachine,
} from './shipment-machine';

describe('shipment machine', () => {
  it('runs the happy path label → delivered', () => {
    let status: ShipmentStatus = SHIPMENT_STATUSES[0];
    for (const action of [
      'generate_label',
      'manifest',
      'pick_up',
      'in_transit',
      'out_for_delivery',
      'deliver',
    ] as const) {
      const result: TransitionResult<ShipmentStatus> = transition(
        shipmentMachine,
        status,
        action,
        undefined,
      );
      if (!result.ok) throw new Error(result.reason);
      status = result.to;
    }
    expect(status).toBe('delivered');
  });

  it('returns to transit on re-attempt after an NDR', () => {
    expect(transition(shipmentMachine, 'out_for_delivery', 'ndr', undefined)).toMatchObject({
      ok: true,
      to: 'ndr',
    });
    expect(transition(shipmentMachine, 'ndr', 'reattempt', undefined)).toMatchObject({
      ok: true,
      to: 'in_transit',
    });
  });

  it('cancels only before pickup', () => {
    expect(transition(shipmentMachine, 'manifested', 'cancel', undefined, 'wrong courier').ok).toBe(
      true,
    );
    expect(transition(shipmentMachine, 'picked_up', 'cancel', undefined, 'wrong courier').ok).toBe(
      false,
    );
  });

  it('runs RTO to the end', () => {
    expect(transition(shipmentMachine, 'ndr', 'initiate_rto', undefined)).toMatchObject({
      to: 'rto_initiated',
    });
    expect(transition(shipmentMachine, 'rto_in_transit', 'rto_deliver', undefined)).toMatchObject({
      to: 'rto_delivered',
    });
  });

  it('gives every status at least one ClickPost code, and no code to two statuses except label/created', () => {
    const seen = new Map<number, string>();
    for (const status of SHIPMENT_STATUSES) {
      const codes = CLICKPOST_STATUS_CODES[status];
      expect(codes.length).toBeGreaterThan(0);
      for (const code of codes) {
        const other = seen.get(code);
        if (other) expect([other, status].sort()).toEqual(['created', 'label_generated']);
        seen.set(code, status);
      }
    }
  });
});

describe('return machine', () => {
  it('runs request → refunded → closed', () => {
    let status: ReturnStatus = RETURN_STATUSES[0];
    for (const action of [
      'approve',
      'schedule_pickup',
      'pick_up',
      'in_transit',
      'receive',
      'qc_pass',
      'request_refund',
      'refund',
      'close',
    ] as const) {
      const result: TransitionResult<ReturnStatus> = transition(
        returnMachine,
        status,
        action,
        undefined,
      );
      if (!result.ok) throw new Error(`${action}: ${result.reason}`);
      status = result.to;
    }
    expect(status).toBe('closed');
  });

  it('needs a reason to reject, and nothing leaves rejected', () => {
    expect(transition(returnMachine, 'requested', 'reject', undefined).ok).toBe(false);
    expect(transition(returnMachine, 'requested', 'reject', undefined, 'outside window').ok).toBe(
      true,
    );
    expect(transition(returnMachine, 'rejected', 'approve', undefined).ok).toBe(false);
  });
});
