import { ConflictException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { Order } from '../orders/entities/order.entity';
import { Shipment, ShipmentStatusHistory } from './entities/shipment.entity';
import { transitionShipment } from './shipment-status';
import { ShipmentsService } from './shipments.service';
import { OutboxEvent } from '../outbox/outbox-event.entity';

const ORG = '0b5f7c1e-7a2d-4d3e-9a51-2f3b4c5d6e7f';

/** Fake transaction manager: keeps one order and one shipment, records inserts. */
function fakeManager(orderStatus: string) {
  const order = {
    id: 'o1',
    organisationId: ORG,
    orderNo: 'ORD-1',
    status: orderStatus,
    version: 1,
  } as Order;
  const inserts: { entity: unknown; row: Record<string, unknown> }[] = [];
  const updates: { entity: unknown; changes: Record<string, unknown> }[] = [];
  const manager = {
    update: jest.fn(async (entity: unknown, _where: unknown, changes: Record<string, unknown>) => {
      updates.push({ entity, changes });
      if (entity === Order) Object.assign(order, changes);
      return { affected: 1 };
    }),
    insert: jest.fn(async (entity: unknown, row: Record<string, unknown>) => {
      inserts.push({ entity, row });
      return {};
    }),
    findOne: jest.fn(async (entity: unknown) => (entity === Order ? { ...order } : null)),
  } as unknown as EntityManager;
  return { manager, order, inserts, updates };
}

function shipment(status: Shipment['status']): Shipment {
  return {
    id: 's1',
    organisationId: ORG,
    orderId: 'o1',
    shipmentNo: 'SHP-100001',
    awb: '1490000000001',
    courierCode: 'delhivery',
    status,
    version: 1,
  } as Shipment;
}

describe('shipment flow: create → label → manifest → pickup', () => {
  const actor = { source: 'user' as const, by: null, requestId: 'r1' };

  it('label: status, history and oms.shipment.label_generated in one go; order allocated', async () => {
    const { manager, order, inserts } = fakeManager('confirmed');
    const s = shipment('created');
    const result = await transitionShipment(manager, s, 'generate_label', {
      actor,
      changes: { awb: s.awb },
    });
    expect(result).toEqual({ from: 'created', to: 'label_generated', version: 2 });
    const history = inserts.find((i) => i.entity === ShipmentStatusHistory)?.row;
    expect(history).toMatchObject({
      fromStatus: 'created',
      toStatus: 'label_generated',
      action: 'generate_label',
    });
    const event = inserts.find((i) => i.entity === OutboxEvent)?.row;
    expect(event).toMatchObject({
      eventType: 'oms.shipment.label_generated',
      aggregateType: 'shipment',
    });
    expect(order.status).toBe('allocated');
  });

  it('manifest close moves the order to packed; pickup scan to shipped', async () => {
    const { manager, order } = fakeManager('allocated');
    const s = shipment('label_generated');
    await transitionShipment(manager, s, 'manifest', { actor });
    expect(s.status).toBe('manifested');
    expect(order.status).toBe('packed');
    await transitionShipment(manager, s, 'pick_up', { actor: { ...actor, source: 'courier' } });
    expect(order.status).toBe('shipped');
  });

  it('refuses a transition the machine does not allow, writing nothing', async () => {
    const { manager, inserts } = fakeManager('shipped');
    await expect(
      transitionShipment(manager, shipment('delivered'), 'cancel', { actor, reasonCode: 'x' }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(inserts).toHaveLength(0);
  });

  it('reports a concurrent change as 409', async () => {
    const { manager } = fakeManager('confirmed');
    (manager.update as jest.Mock).mockResolvedValueOnce({ affected: 0 });
    await expect(
      transitionShipment(manager, shipment('created'), 'generate_label', { actor }),
    ).rejects.toThrow('changed meanwhile');
  });
});

describe('ShipmentsService guards', () => {
  const service = (row: Partial<Shipment>) => {
    const repo = { findOne: jest.fn(async () => ({ ...shipment('created'), ...row })) };
    const dataSource = { manager: {}, transaction: jest.fn() };
    const adapters = { forAccount: jest.fn() };
    const svc = new ShipmentsService(
      dataSource as never,
      repo as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      adapters as never,
      {} as never,
      {} as never,
    );
    return { svc, adapters, dataSource };
  };

  it('cancel is refused once the courier has the parcel, without calling the courier', async () => {
    const { svc, adapters, dataSource } = service({ status: 'in_transit' });
    await expect(svc.cancel(ORG, 's1', 'customer asked', { source: 'user' })).rejects.toThrow(
      'convert it to RTO',
    );
    expect(adapters.forAccount).not.toHaveBeenCalled();
    expect(dataSource.transaction).not.toHaveBeenCalled();
  });

  it('a label cannot be generated after pickup', async () => {
    const { svc } = service({ status: 'delivered' });
    await expect(svc.generateLabel(ORG, 's1', { source: 'user' })).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('the action bar offers change courier only before pickup', () => {
    const { svc } = service({});
    const before = svc.actionsFor(shipment('label_generated'));
    expect(before.find((a) => a.action === 'change_courier')?.enabled).toBe(true);
    expect(before.find((a) => a.action === 'request_pickup')?.enabled).toBe(true);
    expect(before.find((a) => a.action === 'cancel')?.enabled).toBe(true);
    const after = svc.actionsFor(shipment('in_transit'));
    expect(after.find((a) => a.action === 'change_courier')?.enabled).toBe(false);
    expect(after.map((a) => a.action)).toEqual(
      expect.arrayContaining(['mark_delivered', 'convert_rto', 'mark_lost', 'refresh_tracking']),
    );
    expect(after.map((a) => a.action)).not.toContain('pick_up');
  });
});
