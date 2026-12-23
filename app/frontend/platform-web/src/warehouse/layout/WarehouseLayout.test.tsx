import { render, screen, waitFor, within } from '@testing-library/react';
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

function renderAt(path: string, dashboard: object = summary) {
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
    if (url === '/wms/dashboard/summary') return { data: dashboard };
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
  outbound: {
    stages: [
      {
        stage: 'ready',
        orders: 16,
        units: 30,
        pastCutoff: 3,
        dueSoon: 5,
        nextCutoffAt: '2026-12-18T12:30:00Z',
      },
      { stage: 'waved', orders: 4, units: 9, pastCutoff: 0, dueSoon: 0, nextCutoffAt: null },
      {
        stage: 'picking',
        orders: 6,
        units: 11,
        pastCutoff: 1,
        dueSoon: 0,
        nextCutoffAt: '2026-12-18T11:00:00Z',
      },
      { stage: 'picked', orders: 2, units: 4, pastCutoff: 0, dueSoon: 0, nextCutoffAt: null },
      { stage: 'packing', orders: 0, units: 0, pastCutoff: 0, dueSoon: 0, nextCutoffAt: null },
      { stage: 'packed', orders: 0, units: 0, pastCutoff: 0, dueSoon: 0, nextCutoffAt: null },
    ],
    draftWaves: 1,
    openPicklists: 3,
    unassignedPicklists: 2,
    shortLinesToday: 1,
    shortUnitsToday: 2,
    openShortCounts: 1,
    ordersWithShort: 1,
    flaggedOrders: 0,
    packing: {
      openPackages: 2,
      packedToday: 14,
      awaitingManifest: 9,
      unpackRequired: 1,
      putBackOrders: 2,
      weightOverridesToday: 3,
      flaggedSkuWeights: 1,
    },
    dispatch: {
      openManifests: 2,
      awaitingSignature: 1,
      dispatchedPackagesToday: 21,
      dispatchedOrdersToday: 18,
      exceptions: 4,
    },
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
    // P7–P9 tiles are live now; only P6 station health is still waiting.
    expect(screen.queryByText('Available from P7')).not.toBeInTheDocument();
    expect(screen.queryByText('Available from P8')).not.toBeInTheDocument();
    expect(screen.queryByText('Available from P9')).not.toBeInTheDocument();
    expect(screen.getAllByText(/Available from P/)).toHaveLength(1);
  });

  it('shows outbound by stage against cut-offs and short picks (P7)', async () => {
    renderAt('/warehouse/dashboard');
    const flow = await screen.findByRole('region', { name: 'Outbound flow' });
    expect(within(flow).getByRole('link', { name: 'Ready to pick: 16 orders' })).toHaveAttribute(
      'href',
      '/warehouse/outbound/ready',
    );
    expect(within(flow).getByRole('link', { name: 'Picking: 6 orders' })).toHaveAttribute(
      'href',
      '/warehouse/outbound/ready?status=picking',
    );
    expect(
      within(flow).getByText('30 units · 3 past cut-off · 5 due within 2 h'),
    ).toBeInTheDocument();
    expect(
      within(flow).getByText('11 units · 1 past cut-off · 3 pick lists open'),
    ).toBeInTheDocument();
    expect(within(flow).getByRole('link', { name: '1 draft wave' })).toHaveAttribute(
      'href',
      '/warehouse/outbound/waves',
    );
    // Earliest pending cut-off across the stages.
    expect(within(flow).getByText(/next cut-off/)).toHaveTextContent(
      new Date('2026-12-18T11:00:00Z').toLocaleString('en-IN', {
        dateStyle: 'medium',
        timeStyle: 'short',
      }),
    );
    expect(screen.getByRole('link', { name: 'Orders past cut-off: 4' })).toHaveAttribute(
      'href',
      '/warehouse/outbound/ready?status=all',
    );
    expect(screen.getByRole('link', { name: 'Short picks today: 1' })).toHaveAttribute(
      'href',
      '/warehouse/outbound/picklists?view=counts',
    );
    expect(screen.getByText('2 units · 1 bin count open')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Unassigned pick lists: 2' })).toBeInTheDocument();
  });

  it('shows packing and dispatch figures linking into the P8 screens', async () => {
    renderAt('/warehouse/dashboard');
    const flow = await screen.findByRole('region', { name: 'Outbound flow' });
    expect(within(flow).getByRole('link', { name: 'Packed: 0 orders' })).toHaveAttribute(
      'href',
      '/warehouse/outbound/packed',
    );
    const panel = screen.getByRole('region', { name: 'Packing and dispatch' });
    expect(within(panel).getByRole('link', { name: '9' })).toHaveAttribute(
      'href',
      '/warehouse/outbound/packed',
    );
    expect(within(panel).getByRole('link', { name: '21' })).toHaveAttribute(
      'href',
      '/warehouse/outbound/dispatch-log',
    );
    expect(within(panel).getByText('18 orders · 3 weight overrides today')).toBeInTheDocument();
    expect(within(panel).getByRole('link', { name: '2 open manifests' })).toHaveAttribute(
      'href',
      '/warehouse/outbound/manifests',
    );
    expect(screen.getByRole('link', { name: 'Unpack and put-back: 3' })).toHaveAttribute(
      'href',
      '/warehouse/outbound/pack?view=unpack',
    );
    expect(
      screen.getByRole('link', { name: 'Packed over 24 h, not dispatched: 4' }),
    ).toHaveAttribute('href', '/warehouse/outbound/packed?view=exceptions');
    expect(screen.getByRole('link', { name: 'SKU weights flagged: 1' })).toHaveAttribute(
      'href',
      '/warehouse/outbound/pack?view=weights',
    );
  });

  it('leaves the outbound panel out when the server sends no outbound block', async () => {
    renderAt('/warehouse/dashboard', { ...summary, outbound: undefined });
    expect(await screen.findByText('60,086')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Outbound flow' })).not.toBeInTheDocument();
    expect(screen.queryByText('Short picks today')).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Packing and dispatch' })).not.toBeInTheDocument();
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
    renderAt('/warehouse/reports');
    expect(await screen.findByRole('heading', { name: 'Reports' })).toBeInTheDocument();
    expect(screen.getByText('Planned: P10')).toBeInTheDocument();
    expect(screen.getByText('Report viewer (all §13 reports)')).toBeInTheDocument();
  });

  it('shows returns, counts, transfers and kitting figures (P9)', async () => {
    renderAt('/warehouse/dashboard', {
      ...summary,
      returns: {
        expected: 5,
        expectedOverdue: 1,
        awaitingGrading: 3,
        gradedToday: 2,
        exceptions: 1,
        restockedUnitsToday: 4,
      },
      counts: {
        openTasks: 6,
        inProgress: 1,
        recountsOpen: 2,
        pendingVariances: 5,
        binsCounted30d: 40,
        accuracyPct30d: 92.5,
      },
      transfers: {
        drafts: 1,
        awaitingDispatch: 2,
        inTransitOut: 3,
        inTransitIn: 1,
        overdue: 1,
        disputed: 0,
      },
      kitting: { drafts: 1, completedToday: 2, unitsBuiltToday: 20 },
    });
    const panel = await screen.findByRole('region', { name: 'Returns, counts and transfers' });
    expect(within(panel).getByRole('link', { name: '3' })).toHaveAttribute(
      'href',
      '/warehouse/returns/grading',
    );
    expect(within(panel).getByRole('link', { name: '5' })).toHaveAttribute(
      'href',
      '/warehouse/counts/variances',
    );
    expect(within(panel).getByText(/accuracy 92.5% \(30 days\)/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Transfers overdue in transit: 1' })).toHaveAttribute(
      'href',
      '/warehouse/transfers/in-transit?overdue=true',
    );
    expect(screen.getByRole('link', { name: 'Recounts open: 2' })).toBeInTheDocument();
  });

  it('leaves the P9 panel out when the server sends no P9 blocks', async () => {
    renderAt('/warehouse/dashboard');
    expect(await screen.findByText('60,086')).toBeInTheDocument();
    expect(
      screen.queryByRole('region', { name: 'Returns, counts and transfers' }),
    ).not.toBeInTheDocument();
  });
});
