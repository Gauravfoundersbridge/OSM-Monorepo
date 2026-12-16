import { shipmentMachine, transition } from '@oms/oms-domain';
import type { RawCourierScan } from '../shipping/adapters/courier-adapter';
import { Shipment } from '../shipments/entities/shipment.entity';
import { TrackingIngestService } from './tracking-ingest.service';

const actions: string[] = [];
jest.mock('../shipments/shipment-status', () => ({
  transitionShipment: jest.fn(
    async (_m: unknown, s: Shipment, action: string, input: { changes?: Partial<Shipment> }) => {
      const r = transition(shipmentMachine, s.status, action as never, {});
      if (!r.ok) throw new Error(r.reason);
      actions.push(action);
      Object.assign(s, input.changes ?? {}, { status: r.to, version: s.version + 1 });
      return { from: r.from, to: r.to, version: s.version };
    },
  ),
}));

function fakeDataSource(shipment: Shipment) {
  const seen = new Set<string>();
  const inserted: Record<string, unknown>[] = [];
  const updates: Record<string, unknown>[] = [];
  const insertBuilder = () => {
    let values: Record<string, unknown> = {};
    const b = {
      insert: () => b,
      into: () => b,
      values: (v: Record<string, unknown>) => ((values = v), b),
      orIgnore: () => b,
      returning: () => b,
      execute: async () => {
        const key = `${String(values.courierStatusCode)}|${(values.eventAt as Date).toISOString()}`;
        if (seen.has(key)) return { raw: [] };
        seen.add(key);
        inserted.push(values);
        return { raw: [{ id: key }] };
      },
    };
    return b;
  };
  const lockBuilder = {
    setLock: () => lockBuilder,
    where: () => lockBuilder,
    getOneOrFail: async () => shipment,
  };
  const manager = {
    getRepository: () => ({ createQueryBuilder: () => lockBuilder }),
    createQueryBuilder: insertBuilder,
    update: async (_e: unknown, _w: unknown, v: Record<string, unknown>) => {
      updates.push(v);
      Object.assign(shipment, v);
    },
    findOneByOrFail: async () => shipment,
  };
  const dataSource = {
    transaction: async (fn: (m: typeof manager) => unknown) => fn(manager),
    manager: {
      findOneByOrFail: async () => shipment,
      findOneBy: async () => ({ orderNo: 'ORD-1' }),
    },
  };
  return { dataSource, inserted, updates };
}

const scan = (code: string, at: string, extra: Partial<RawCourierScan> = {}): RawCourierScan => ({
  awb: 'AWB1',
  code,
  text: code,
  location: 'Hub',
  at,
  raw: {},
  ...extra,
});

function makeShipment(status: Shipment['status'] = 'label_generated'): Shipment {
  return Object.assign(new Shipment(), {
    id: 's1',
    organisationId: 'org',
    orderId: 'o1',
    shipmentNo: 'SHP-1',
    courierCode: 'delhivery',
    status,
    version: 1,
    attempts: 0,
    awb: 'AWB1',
    lastEventAt: null,
    lastEventStatus: null,
    lastEventLocation: null,
    expectedDeliveryDate: '2026-12-20',
    createdAt: new Date('2026-12-01'),
  });
}

function service(shipment: Shipment) {
  const fake = fakeDataSource(shipment);
  const notifications = {
    record: jest.fn(async () => [{ id: 'n1', to: '9876543210' }]),
    dispatch: jest.fn(async () => undefined),
  };
  const settings = { get: jest.fn(async () => ({ stuckAfterHours: 48, slug: 'demo' })) };
  const svc = new TrackingIngestService(
    fake.dataSource as never,
    notifications as never,
    settings as never,
  );
  return { svc, notifications, ...fake };
}

describe('TrackingIngestService', () => {
  beforeEach(() => (actions.length = 0));

  it('applies scans in event order, forward-filling skipped steps and stamping POD', async () => {
    const shipment = makeShipment();
    const { svc, notifications, inserted } = service(shipment);
    const result = await svc.ingest(
      's1',
      'org',
      [
        scan('DL:EOD-38', '2026-12-09T10:00:00Z', { pod: { receiverName: 'Asha' } }),
        scan('UD:X-IBD3F', '2026-12-08T10:00:00Z'),
      ],
      'webhook',
    );
    expect(inserted).toHaveLength(2);
    expect(actions).toEqual(['pick_up', 'in_transit', 'deliver']);
    expect(result).toMatchObject({
      from: 'label_generated',
      to: 'delivered',
      inserted: 2,
      duplicates: 0,
    });
    expect(shipment.pickedUpAt).toEqual(new Date('2026-12-08T10:00:00Z'));
    expect(shipment.deliveredAt).toEqual(new Date('2026-12-09T10:00:00Z'));
    expect(shipment.pod).toMatchObject({ receiverName: 'Asha' });
    expect(shipment.attempts).toBe(1);
    expect(shipment.lastEventAt).toEqual(new Date('2026-12-09T10:00:00Z'));
    expect(notifications.record).toHaveBeenCalledWith(expect.anything(), shipment, ['delivered']);
  });

  it('ignores duplicate scans and never moves status backwards on a late, older scan', async () => {
    const shipment = makeShipment();
    const { svc } = service(shipment);
    await svc.ingest('s1', 'org', [scan('UD:X-DDD3FD', '2026-12-09T08:00:00Z')], 'poll');
    expect(shipment.status).toBe('out_for_delivery');
    const again = await svc.ingest(
      's1',
      'org',
      [scan('UD:X-DDD3FD', '2026-12-09T08:00:00Z'), scan('UD:X-PIOM', '2026-12-08T08:00:00Z')],
      'poll',
    );
    expect(again).toMatchObject({ inserted: 1, duplicates: 1, to: 'out_for_delivery' });
    expect(shipment.status).toBe('out_for_delivery');
  });

  it('counts NDR attempts and records refused moves without failing', async () => {
    const shipment = makeShipment('in_transit');
    shipment.lastEventAt = new Date('2026-12-07T00:00:00Z');
    const { svc } = service(shipment);
    const result = await svc.ingest(
      's1',
      'org',
      [
        scan('UD:X-DDD3FD', '2026-12-08T08:00:00Z'),
        scan('UD:EOD-74', '2026-12-08T15:00:00Z'),
        scan('CN:CN-101', '2026-12-08T16:00:00Z'),
      ],
      'webhook',
    );
    expect(shipment.status).toBe('ndr');
    expect(shipment.attempts).toBe(1);
    expect(result.refused).toHaveLength(1);
    expect(result.refused[0].reason).toMatch(/ndr to cancelled/);
  });

  it('flags delayed shipments past their expected date', async () => {
    const shipment = makeShipment('in_transit');
    shipment.expectedDeliveryDate = '2026-01-01';
    const { svc } = service(shipment);
    await svc.ingest('s1', 'org', [scan('UD:X-IBD3F', new Date().toISOString())], 'poll');
    expect(shipment.isDelayed).toBe(true);
    expect(shipment.isStuck).toBe(false);
  });
});
