import { Order } from '../orders/entities/order.entity';
import { Shipment } from '../shipments/entities/shipment.entity';
import { ShipmentTrackingEvent } from '../shipments/entities/tracking.entity';
import { PublicTrackingService, buildSteps } from './public-tracking.service';

const shipment = Object.assign(new Shipment(), {
  id: 's1',
  organisationId: 'org',
  orderId: 'o1',
  shipmentNo: 'SHP-1',
  awb: '1490810000123',
  courierCode: 'delhivery',
  status: 'out_for_delivery',
  statusChangedAt: new Date('2026-12-10T03:00:00Z'),
  createdAt: new Date('2026-12-08T03:00:00Z'),
  pickedUpAt: new Date('2026-12-08T09:00:00Z'),
  deliveredAt: null,
  expectedDeliveryDate: '2026-12-10',
  destinationCity: 'Mumbai',
  destinationPincode: '400053',
  shipToAddress: {
    name: 'Asha Rao',
    phone: '9876543210',
    line1: '12 Lokhandwala Road',
    city: 'Mumbai',
    state: 'Maharashtra',
    pincode: '400053',
    country: 'IN',
  },
});
const order = Object.assign(new Order(), {
  id: 'o1',
  orderNo: 'ORD-1001',
  customerName: 'Asha Rao',
  customerPhone: '9876543210',
  customerEmail: 'asha@example.com',
  orderDate: new Date('2026-12-07T10:00:00Z'),
});
const event = Object.assign(new ShipmentTrackingEvent(), {
  eventAt: new Date('2026-12-10T03:00:00Z'),
  courierStatusText: 'Dispatched – Out for delivery',
  mappedStatus: 'out_for_delivery',
  location: 'Mumbai_DC',
  raw: { consignee: 'Asha Rao', phone: '9876543210' },
});

describe('PublicTrackingService', () => {
  const repos = new Map<unknown, unknown>([
    [Shipment, { findOne: async () => shipment }],
    [Order, { findOne: async () => order }],
    [ShipmentTrackingEvent, { find: async () => [event] }],
  ]);
  const dataSource = { getRepository: (e: unknown) => repos.get(e) };
  const settings = {
    findBySlug: async (slug: string) =>
      slug === 'demo'
        ? {
            organisationId: 'org',
            brandName: 'Demo',
            logoUrl: null,
            primaryColor: '#2563eb',
            supportEmail: 's@x.in',
            supportPhone: null,
            helpUrl: null,
          }
        : null,
  };
  const service = new PublicTrackingService(dataSource as never, settings as never);

  it('returns steps, timeline and city with no customer PII', async () => {
    const view = await service.track('demo', '1490810000123');
    const json = JSON.stringify(view);
    for (const secret of ['Asha', '9876543210', 'asha@example.com', 'Lokhandwala', '400053'])
      expect(json).not.toContain(secret);
    expect(view.shipment).toMatchObject({
      orderNo: 'ORD-1001',
      courierName: 'Delhivery',
      status: 'out_for_delivery',
      statusLabel: 'Out for delivery',
      destinationCity: 'Mumbai',
      expectedDeliveryDate: '2026-12-10',
    });
    expect(view.shipment.events).toEqual([
      { at: '2026-12-10T03:00:00.000Z', status: 'Out for delivery', location: 'Mumbai_DC' },
    ]);
    expect(view.shipment.steps.filter((s) => s.done).map((s) => s.key)).toEqual([
      'ordered',
      'packed',
      'shipped',
      'in_transit',
      'out_for_delivery',
    ]);
  });

  it('404s for an unknown slug', async () => {
    await expect(service.track('other', '1490810000123')).rejects.toThrow('No shipment found');
  });

  it('shows the return journey for RTO', () => {
    expect(buildSteps('rto_in_transit', new Date(), null).map((s) => s.key)).toEqual([
      'ordered',
      'shipped',
      'returning',
      'returned',
    ]);
  });
});
