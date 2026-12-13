import { render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { Provider } from 'react-redux';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { vi } from 'vitest';
import { createStore } from '../../store';
import { warehouseClient } from '../api/client';
import { WarehouseSectionRoutes } from '../WarehouseSection';

const me = {
  userId: 'u1',
  employeeCode: 'pick.blr1',
  displayName: 'Picker 1 (BLR)',
  organisationId: 'o1',
  roles: ['floor'],
  permissions: ['wms.read'],
  locationIds: null,
};
const status = {
  phase: 'P1 — Foundation and module shell',
  checkedAt: '2026-12-10T10:00:00.000Z',
  database: {
    connected: true,
    schema: 'wms',
    migrations: [
      { name: 'CreateWmsSchemaAndShared1796860800000', appliedAt: '2026-12-10T00:00:00.000Z' },
    ],
    tables: [
      { name: 'tenants', rows: 1 },
      { name: 'user_location_scopes', rows: 9 },
    ],
  },
  tenant: { id: 'o1', code: 'DEMO-D2C', name: 'Demo D2C Brand' },
  outbox: { pending: 0, published: 3, failing: 0 },
  queue: { name: 'wms-events', connected: true, counts: { waiting: 0, completed: 3, failed: 0 } },
};

function renderAt(path: string) {
  vi.spyOn(warehouseClient, 'request').mockImplementation(async (config) => {
    const url = config.url ?? '';
    if (url === '/wms/me') return { data: me };
    if (url === '/wms/dev/users')
      return {
        data: [
          {
            employeeCode: 'pick.blr1',
            displayName: 'Picker 1 (BLR)',
            roleCode: 'floor',
            locationId: null,
          },
        ],
      };
    if (url === '/wms/system/status') return { data: status };
    if (url === '/wms/warehouses')
      return { data: { data: [], meta: { page: 1, page_size: 200, total: 0 } } };
    if (url === '/wms/dashboard/summary') return { data: summary };
    throw new Error(`unexpected ${url}`);
  });
  return render(
    <Provider store={createStore()}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/warehouse/*" element={<WarehouseSectionRoutes />} />
        </Routes>
      </MemoryRouter>
    </Provider>,
  );
}

const summary = {
  stock: {
    skusInStock: 48,
    onHand: 60086,
    available: 57000,
    sellableAvailable: 50900,
    availableToPromise: 50000,
    reserved: 1700,
    reservedPinned: 60,
    received: 240,
    qcHold: 1140,
    picked: 0,
    packed: 0,
    damaged: 810,
    returned: 690,
    inTransit: 480,
    negativeRiskSkus: 1,
  },
  bins: {
    total: 1111,
    occupied: 540,
    full: 3,
    blocked: 6,
    overCapacity: 2,
    avgUtilisationPct: 21.7,
  },
  expiry: [{ bucket: 'expired', batches: 5, qty: 875 }],
  reservations: { active: 150, qty: 1712, expiringSoon: 5 },
  movements: [{ reasonCode: 'putaway', postings: 10, qty: 500 }],
  inbound: {
    expectedToday: 3,
    expectedTodayQty: 588,
    receivedTodayQty: 300,
    overdue: 2,
    openGrns: 2,
    excessPending: 1,
    qcPending: 2,
    putawayOpen: 7,
    putawayAgeing: { tasks: 2, units: 84, oldest: '2026-12-10T09:00:00Z' },
  },
  negativeRisk: [
    {
      skuId: 's1',
      skuCode: 'HOM-003',
      skuName: 'Bamboo Cutting Board',
      locationCode: 'BLR-WH1',
      sellableAvailable: 127,
      reservedUnpinned: 425,
    },
  ],
};

describe('Warehouse shell', () => {
  afterEach(() => vi.restoreAllMocks());

  it('redirects /warehouse to the dashboard and lists every section in the sidebar', async () => {
    renderAt('/warehouse');
    expect(await screen.findByRole('heading', { name: 'Warehouse dashboard' })).toBeInTheDocument();
    const nav = screen.getByRole('complementary', { name: 'Warehouse navigation' });
    for (const label of [
      'Dashboard',
      'Inbound',
      'Inventory',
      'Catalogue',
      'Counts',
      'Transfers',
      'Outbound',
      'Returns',
      'Kitting',
      'Setup',
      'Reports',
    ])
      expect(nav).toHaveTextContent(label);
  });

  it('shows foundation status from the API and pending KPIs without fake numbers', async () => {
    renderAt('/warehouse/dashboard');
    expect(await screen.findByText('Demo D2C Brand (DEMO-D2C)')).toBeInTheDocument();
    expect(screen.getAllByText('Available from P7')).toHaveLength(2);
    expect(screen.getAllByText(/Available from P/)).toHaveLength(5);
  });

  it('shows live stock KPIs from the dashboard summary', async () => {
    renderAt('/warehouse/dashboard');
    expect(await screen.findByText('60,086')).toBeInTheDocument();
    expect(screen.getByText('Units by stock state')).toBeInTheDocument();
    expect(screen.getByText('HOM-003')).toBeInTheDocument();
    // value is stripped server-side for users without wms.valuation.read
    expect(screen.queryByText('Inventory value (FIFO)')).not.toBeInTheDocument();
    // P5 inbound: received vs expected today, links into the queues, put-away ageing alert.
    expect(screen.getByRole('link', { name: '300 / 588' })).toHaveAttribute(
      'href',
      '/warehouse/inbound/expected?view=today',
    );
    expect(screen.getByText('1 waiting for excess approval')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('2 put-away tasks (84 units)');
  });

  it('hides the test-event action from users without wms.setup.manage', async () => {
    renderAt('/warehouse/dashboard');
    await screen.findByText('Demo D2C Brand (DEMO-D2C)');
    await waitFor(() =>
      expect(screen.getByText(/Switch to Admin or a Manager/)).toBeInTheDocument(),
    );
    expect(screen.queryByRole('button', { name: /Send test event/ })).not.toBeInTheDocument();
  });

  it('renders a placeholder with phase and spec reference for unbuilt sections', async () => {
    renderAt('/warehouse/outbound');
    expect(await screen.findByRole('heading', { name: 'Outbound' })).toBeInTheDocument();
    expect(screen.getByText('Planned: P7–P8')).toBeInTheDocument();
    expect(screen.getByText('Pick lists')).toBeInTheDocument();
  });
});
