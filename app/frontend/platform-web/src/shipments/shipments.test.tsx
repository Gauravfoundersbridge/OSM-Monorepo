import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { MemoryRouter } from 'react-router-dom';
import { vi } from 'vitest';
import { App } from '../App';
import * as api from './api';
import { ShipmentDetailPage } from './ShipmentDetailPage';
import { ShipmentsListPage } from './ShipmentsListPage';
import { ShippingDashboardPage } from './ShippingDashboard';
import { ShipmentListItem, ShipmentRecord, ShippingDashboard } from './types';
import { Route, Routes } from 'react-router-dom';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./api')>()),
  listShipments: vi.fn(),
  getShipment: vi.fn(),
  shipmentAction: vi.fn(),
  bulkShipments: vi.fn(),
  getShippingDashboard: vi.fn(),
  getPublicTracking: vi.fn(),
}));

vi.mock('../couriers/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../couriers/api')>()),
  listCourierAccounts: vi.fn(() => Promise.resolve([])),
}));

vi.mock('../orders/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../orders/api')>()),
  listLocations: vi.fn(() => Promise.resolve([])),
}));

const row: ShipmentListItem = {
  id: 's-1',
  shipmentNo: 'SHP-100001',
  awb: 'DL123456789',
  orderId: 'o-1',
  orderNo: 'ORD-1',
  channel: 'shopify',
  courierAccountId: 'ca-1',
  courierCode: 'delhivery',
  courierLabel: 'Delhivery Surface',
  subCourier: null,
  mode: 'surface',
  shipFromLocationId: 'l-1',
  shipFromName: 'Bhiwandi WH',
  destinationCity: 'Pune',
  destinationState: 'Maharashtra',
  destinationPincode: '411001',
  packageCount: 1,
  declaredWeightG: 1200,
  packedWeightG: null,
  chargeableWeightG: 1500,
  paymentMode: 'cod',
  codAmountPaise: 150000,
  status: 'in_transit',
  lastEventStatus: 'Shipment received at facility',
  lastEventLocation: 'Pune_Hub',
  lastEventAt: '2026-12-10T10:00:00.000Z',
  statusChangedAt: '2026-12-10T10:00:00.000Z',
  promisedDeliveryDate: '2026-12-12',
  expectedDeliveryDate: '2026-12-12',
  attempts: 0,
  manifestId: null,
  manifestNo: null,
  expectedTotalPaise: 21179,
  isDelayed: true,
  isStuck: false,
  weightVarianceFlag: false,
  createdAt: '2026-12-09T10:00:00.000Z',
  pickedUpAt: '2026-12-09T15:00:00.000Z',
  deliveredAt: null,
};

describe('ShipmentsListPage', () => {
  it('shows spec tabs with counts, rows and sends tab + filters to the API', async () => {
    vi.mocked(api.listShipments).mockResolvedValue({
      items: [row],
      nextCursor: null,
      total: 1,
      facets: { tabs: { all: 7, in_transit: 3, ndr: 2 } },
    });
    render(
      <MemoryRouter initialEntries={['/orders/shipments?tab=in_transit&delayed=true']}>
        <ShipmentsListPage />
      </MemoryRouter>,
    );
    expect(await screen.findByText('DL123456789')).toBeInTheDocument();
    const tabs = screen.getByRole('tablist', { name: 'Shipment status' });
    expect(within(tabs).getAllByRole('tab')).toHaveLength(12);
    expect(within(tabs).getByRole('tab', { name: /In transit 3/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(api.listShipments).toHaveBeenCalledWith(
      expect.objectContaining({ tab: 'in_transit', delayed: 'true', limit: 50 }),
    );
    expect(screen.getByText('Delayed', { selector: '.flag' })).toBeInTheDocument();
    expect(screen.getByText('Delhivery Surface')).toBeInTheDocument();

    fireEvent.click(within(tabs).getByRole('tab', { name: /NDR 2/ }));
    await waitFor(() =>
      expect(api.listShipments).toHaveBeenLastCalledWith(expect.objectContaining({ tab: 'ndr' })),
    );
  });

  it('runs a bulk action on the selected shipments', async () => {
    vi.mocked(api.listShipments).mockResolvedValue({
      items: [row],
      nextCursor: null,
      total: 1,
      facets: { tabs: { all: 1 } },
    });
    vi.mocked(api.bulkShipments).mockResolvedValue({ results: [{ id: 's-1', ok: true }] });
    render(
      <MemoryRouter initialEntries={['/orders/shipments']}>
        <ShipmentsListPage />
      </MemoryRouter>,
    );
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Select DL123456789' }));
    fireEvent.click(screen.getByRole('button', { name: 'Refresh tracking' }));
    await waitFor(() =>
      expect(api.bulkShipments).toHaveBeenCalledWith('refresh_tracking', ['s-1'], undefined),
    );
    expect(await screen.findByText(/Refresh tracking: 1 done/)).toBeInTheDocument();
  });
});

const record: ShipmentRecord = {
  ...row,
  status: 'ndr',
  attempts: 1,
  shipToAddress: {
    name: 'Asha',
    phone: '98******10',
    line1: '12 MG Road',
    city: 'Pune',
    state: 'Maharashtra',
    pincode: '411001',
    country: 'IN',
  },
  routingCode: 'PNQ/HUB',
  invoiceNo: 'INV-1',
  labelFileId: 'f-1',
  labelZplFileId: 'f-2',
  labelError: null,
  pod: null,
  rtoInitiatedAt: null,
  rtoDeliveredAt: null,
  cancelReason: null,
  zone: 'D',
  tatDays: 3,
  version: 4,
  packages: [
    {
      id: 'p-1',
      packageNo: 1,
      lengthMm: 300,
      widthMm: 200,
      heightMm: 100,
      declaredWeightG: 1200,
      packedWeightG: null,
      volumetricWeightG: 1200,
    },
  ],
  items: [
    { id: 'i-1', orderLineId: 'l-1', sku: 'TSHIRT-M', title: 'T-shirt', qty: 1, packageId: null },
  ],
  charges: {
    freightPaise: 12900,
    codFeePaise: 3500,
    fuelPaise: 1548,
    gstPaise: 3231,
    rtoPaise: 12900,
    totalPaise: 21179,
    rateCardVersionId: 'rc-1',
    zone: 'D',
    chargeableWeightG: 1500,
  },
  documents: [
    { id: 'f-1', kind: 'label_pdf', filename: 'label.pdf', url: '/v1/shipping/files/f-1' },
  ],
  events: [
    {
      id: 'e-1',
      eventAt: '2026-12-10T10:00:00.000Z',
      receivedAt: '2026-12-10T10:01:00.000Z',
      courierStatusCode: 'UD-EOD-6',
      courierStatusText: 'Consignee unavailable',
      mappedStatus: 'ndr',
      clickpostStatusCode: 9,
      ndrReason: 'customer_unavailable',
      location: 'Pune_Hub',
      source: 'webhook',
    },
  ],
  history: [],
  notifications: [],
  actions: [
    { action: 'reattempt', label: 'Re-attempt', enabled: true },
    { action: 'convert_rto', label: 'Convert to RTO', enabled: true },
    { action: 'cancel', label: 'Cancel', enabled: false, reason: 'Already picked up' },
  ],
  order: {
    id: 'o-1',
    orderNo: 'ORD-1',
    status: 'shipped',
    channel: 'shopify',
    customerName: 'Asha',
  },
  courier: {
    accountId: 'ca-1',
    label: 'Delhivery Surface',
    provider: 'delhivery',
    providerName: 'Delhivery',
  },
  trackingUrl: '/track/demo/DL123456789',
};

describe('ShipmentDetailPage', () => {
  it('shows the record with NDR branch, timeline and runs a record action', async () => {
    vi.mocked(api.getShipment).mockResolvedValue(record);
    vi.mocked(api.shipmentAction).mockResolvedValue(record);
    render(
      <MemoryRouter initialEntries={['/orders/shipments/s-1']}>
        <Routes>
          <Route path="/orders/shipments/:id" element={<ShipmentDetailPage />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(await screen.findByRole('heading', { name: /DL123456789/ })).toBeInTheDocument();
    expect(screen.getByText('NDR · attempt 1')).toBeInTheDocument();
    expect(screen.getByText('Consignee unavailable')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'Convert to RTO' }));
    const dialog = screen.getByRole('dialog', { name: 'Convert to RTO' });
    fireEvent.change(within(dialog).getByRole('textbox'), {
      target: { value: 'Customer refused' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Convert to RTO' }));
    await waitFor(() =>
      expect(api.shipmentAction).toHaveBeenCalledWith('s-1', 'convert-rto', {
        note: 'Customer refused',
      }),
    );
  });
});

const dashboard: ShippingDashboard = {
  range: { from: '2026-11-12', to: '2026-12-11' },
  totals: {
    shipments: 120,
    pickupPending: 8,
    inTransit: 30,
    outForDelivery: 6,
    delivered: 64,
    ndr: 5,
    rto: 7,
    lostDamaged: 1,
    cancelled: 2,
    codPaise: 5_000_000,
    prepaidCount: 50,
    codCount: 70,
  },
  rates: {
    deliveredPct: 82.1,
    rtoPct: 9,
    ndrPct: 6.4,
    firstAttemptDeliveryPct: 88,
    onTimeDeliveryPct: 91.5,
    avgDeliveryDays: 3.2,
    pickupSlaPct: 95,
  },
  daily: [{ date: '2026-12-10', created: 5, pickedUp: 4, delivered: 3, ndr: 1, rto: 0 }],
  byCourier: [
    {
      courierAccountId: 'ca-1',
      courierLabel: 'Delhivery Surface',
      shipments: 80,
      delivered: 50,
      deliveredPct: 84,
      rtoPct: 8,
      ndrPct: 5,
      firstAttemptPct: 90,
      onTimePct: 92,
      avgDeliveryDays: 3.1,
      inTransit: 20,
      stuck: 2,
    },
  ],
  byZone: [{ zone: 'A', shipments: 10, deliveredPct: 90, rtoPct: 2, avgDeliveryDays: 1.2 }],
  byState: [{ state: 'Maharashtra', shipments: 40, deliveredPct: 85, rtoPct: 6 }],
  byPaymentMode: [
    { paymentMode: 'cod', shipments: 70, deliveredPct: 78, rtoPct: 12 },
    { paymentMode: 'prepaid', shipments: 50, deliveredPct: 88, rtoPct: 4 },
  ],
  ndrReasons: [{ reason: 'customer_unavailable', count: 3 }],
  pickupAging: [{ bucket: '0-24h', count: 6 }],
  exceptions: { stuck: 2, delayed: 4, labelFailures: 1, pickupsMissed: 0, overdueManifests: 0 },
  ordersFunnel: {
    received: 150,
    confirmed: 140,
    allocated: 130,
    packed: 125,
    shipped: 120,
    delivered: 64,
  },
};

describe('ShippingDashboardPage', () => {
  it('renders ClickPost-style tiles, rates and the courier scorecard', async () => {
    vi.mocked(api.getShippingDashboard).mockResolvedValue(dashboard);
    render(
      <MemoryRouter>
        <ShippingDashboardPage />
      </MemoryRouter>,
    );
    const tiles = await screen.findByRole('region', { name: 'Shipment status' });
    await within(tiles).findByText('120');
    expect(within(tiles).getByRole('link', { name: /NDR\s*5/ })).toHaveAttribute(
      'href',
      expect.stringContaining('/orders/shipments?tab=ndr'),
    );
    expect(screen.getByText('82.1%')).toBeInTheDocument();
    expect(screen.getByText('First-attempt delivery')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Delhivery Surface' })).toBeInTheDocument();
    expect(screen.getByText('customer unavailable')).toBeInTheDocument();
  });
});

describe('PublicTrackingPage', () => {
  it('renders the branded page without the app shell', async () => {
    vi.mocked(api.getPublicTracking).mockResolvedValue({
      brand: {
        name: 'Demo Brand',
        logoUrl: null,
        primaryColor: '#e11d48',
        supportEmail: 'help@example.com',
        supportPhone: null,
        helpUrl: null,
      },
      shipment: {
        awb: 'DL123456789',
        orderNo: 'ORD-1',
        courierName: 'Delhivery',
        status: 'out_for_delivery',
        statusLabel: 'Out for delivery',
        steps: [
          { key: 'ordered', label: 'Ordered', done: true, at: '2026-12-09T10:00:00.000Z' },
          { key: 'shipped', label: 'Shipped', done: true, at: '2026-12-09T15:00:00.000Z' },
          { key: 'ofd', label: 'Out for delivery', done: true, at: null },
          { key: 'delivered', label: 'Delivered', done: false, at: null },
        ],
        expectedDeliveryDate: '2026-12-11',
        deliveredAt: null,
        destinationCity: 'Pune',
        events: [{ at: '2026-12-11T08:00:00.000Z', status: 'Out for delivery', location: 'Pune' }],
      },
    });
    render(
      <MemoryRouter initialEntries={['/track/demo/DL123456789']}>
        <App />
      </MemoryRouter>,
    );
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Out for delivery' }),
    ).toBeInTheDocument();
    expect(api.getPublicTracking).toHaveBeenCalledWith('demo', 'DL123456789');
    expect(screen.getByText('Demo Brand')).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Orders' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Email support' })).toHaveAttribute(
      'href',
      'mailto:help@example.com',
    );
  });
});
