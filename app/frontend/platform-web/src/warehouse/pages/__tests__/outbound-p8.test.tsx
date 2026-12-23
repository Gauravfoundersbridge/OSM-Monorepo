import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LOC, httpError, lastCall, renderWarehouse } from './harness';

const PACKER = ['wms.read', 'wms.packing.execute'];
const SUPERVISOR = [...PACKER, 'wms.packing.override_weight', 'wms.packing.unpack'];
const DISPATCHER = ['wms.read', 'wms.dispatch.scan', 'wms.dispatch.close'];

const page = (data: unknown[], extra: Record<string, unknown> = {}) => ({
  data,
  meta: { page: 1, page_size: 50, total: data.length },
  ...extra,
});

const PKG = 'c0000000-0000-4000-8000-000000000001';
const MAN = 'd0000000-0000-4000-8000-000000000001';

const pkg = (over: Record<string, unknown> = {}) => ({
  id: PKG,
  ref: 'PKG-BLR-1-1001',
  outboundOrderId: 'o1',
  orderId: 'OMS-1',
  orderNo: 'SO-1001',
  locationId: LOC,
  locationCode: 'BLR-1',
  packageNo: 1,
  packageCount: 1,
  status: 'open',
  stationId: null,
  stationCode: null,
  boxPresetId: 'box1',
  boxCode: 'BOX-S',
  lengthMm: 200,
  widthMm: 150,
  heightMm: 100,
  weightG: null,
  weightSource: null,
  expectedWeightG: 560,
  expectedWeightMinG: 540,
  expectedWeightMaxG: 580,
  weightStatus: 'pending',
  weightOverrideBy: null,
  weightOverrideByName: null,
  weightOverrideReason: null,
  weightOverrideNote: null,
  photoFileIds: [],
  labelFileId: null,
  invoiceFileId: null,
  awb: null,
  shipmentId: null,
  courierAccountId: 'delhivery-blr',
  labelPrintedAt: null,
  labelStale: false,
  awbVerifiedAt: null,
  manifestId: null,
  manifestNo: null,
  packedBy: null,
  packedByName: null,
  createdAt: '2026-12-18T10:00:00Z',
  closedAt: null,
  dispatchedAt: null,
  unpackRequiredAt: null,
  unpackReason: null,
  unpackedAt: null,
  dispatchExceptionAt: null,
  clientEventId: null,
  units: 1,
  items: [
    {
      id: 'i1',
      orderLineId: 'ol1',
      skuId: 's1',
      skuCode: 'TEA-250',
      skuName: 'Green tea 250 g',
      batchId: null,
      batchNo: null,
      binId: 'b1',
      binCode: 'PICK-01',
      qty: 1,
      serials: [],
      bundleSkuId: null,
    },
  ],
  version: 1,
  ...over,
});

const line = (over: Record<string, unknown> = {}) => ({
  orderLineId: 'ol1',
  skuId: 's1',
  skuCode: 'TEA-250',
  skuName: 'Green tea 250 g',
  imageUrl: null,
  unitWeightG: 260,
  isBatchTracked: false,
  isSerialCaptured: false,
  barcodes: [{ barcode: '8901000000011', kind: 'unit', qtyPer: 1 }],
  picked: 2,
  packed: 1,
  remaining: 1,
  bundle: null,
  batches: [],
  ...over,
});

const session = (packages: unknown[] = [pkg()]) => ({
  order: {
    id: 'o1',
    orderId: 'OMS-1',
    orderNo: 'SO-1001',
    status: 'packing',
    locationId: LOC,
    locationCode: 'BLR-1',
    courierAccountId: 'delhivery-blr',
    channelId: 'shopify',
    cutoffAt: '2026-12-18T15:00:00Z',
    flaggedAt: null,
    flagReason: null,
    toteCodes: ['T-01'],
  },
  lines: [
    line(),
    line({
      orderLineId: 'ol2',
      skuId: 's2',
      skuCode: 'MUG-01',
      skuName: 'Mug',
      picked: 1,
      packed: 0,
      remaining: 1,
      bundle: { skuId: 'k1', skuCode: 'GIFT-BOX', skuName: 'Gift box', perUnit: 1, bundleQty: 1 },
    }),
  ],
  bundles: [
    {
      orderLineId: 'ol2',
      skuId: 'k1',
      skuCode: 'GIFT-BOX',
      skuName: 'Gift box',
      qty: 1,
      components: [{ skuId: 's2', skuCode: 'MUG-01', perUnit: 1 }],
    },
  ],
  packages,
  boxes: [
    {
      id: 'box1',
      code: 'BOX-S',
      name: 'Small',
      lengthMm: 200,
      widthMm: 150,
      heightMm: 100,
      tareG: 40,
      maxWeightG: 5000,
    },
  ],
  settings: { weightTolerancePct: 3, minToleranceG: 20, photoRequired: true },
  complete: false,
});

const reasons = [
  {
    id: 'r1',
    kind: 'override',
    code: 'weight_mismatch_ok',
    label: 'Weight checked, OK',
    requiresPhoto: false,
    requiresApproval: false,
    isActive: true,
    version: 1,
  },
];

const manifest = (over: Record<string, unknown> = {}) => ({
  id: MAN,
  manifestNo: 'MF-BLR-1-1001',
  omsManifestId: null,
  locationId: LOC,
  locationCode: 'BLR-1',
  courierAccountId: 'delhivery-blr',
  status: 'open',
  scannedCount: 1,
  pendingCount: 1,
  exceptionCount: 0,
  createdAt: '2026-12-18T11:00:00Z',
  createdByName: 'Ops Head',
  closedAt: null,
  closedByName: null,
  exceptionsAcceptedByName: null,
  exceptionReason: null,
  dispatchedAt: null,
  courierRepName: null,
  version: 1,
  packages: [
    {
      id: 'p1',
      ref: 'PKG-BLR-1-1001',
      awb: 'AWB111',
      orderId: 'OMS-1',
      orderNo: 'SO-1001',
      packageNo: 1,
      packageCount: 1,
      weightG: 560,
      scannedAt: '2026-12-18T11:05:00Z',
      scannedByName: 'Ops Head',
    },
  ],
  pending: [
    {
      id: 'p2',
      ref: 'PKG-BLR-1-1002',
      awb: 'AWB222',
      orderId: 'OMS-2',
      orderNo: 'SO-1002',
      packageNo: 1,
      packageCount: 1,
      closedAt: '2026-12-18T10:30:00Z',
    },
  ],
  exceptions: [],
  signature: null,
  ...over,
});

beforeEach(() => {
  Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:pdf'), revokeObjectURL: vi.fn() });
  vi.spyOn(window, 'open').mockImplementation(() => null);
});

describe('Outbound II navigation (P8-FE-01)', () => {
  it('adds pack queue, packed, manifests and dispatch log to the outbound nav', async () => {
    renderWarehouse(
      '/warehouse/outbound/pack',
      {
        'GET /wms/pack-queue': () =>
          page([], { summary: { orders: 0, units: 0, pastCutoff: 0, packing: 0 } }),
      },
      { permissions: PACKER },
    );
    const sub = await screen.findByRole('navigation', { name: 'Outbound' });
    const side = screen.getByRole('complementary', { name: 'Warehouse navigation' });
    for (const [label, href] of [
      ['Pack queue', '/warehouse/outbound/pack'],
      ['Packed', '/warehouse/outbound/packed'],
      ['Manifests', '/warehouse/outbound/manifests'],
      ['Dispatch log', '/warehouse/outbound/dispatch-log'],
    ]) {
      expect(within(sub).getByRole('link', { name: label })).toHaveAttribute('href', href);
      expect(within(side).getByRole('link', { name: label })).toHaveAttribute('href', href);
    }
  });
});

describe('Pack queue (P8-FE-01)', () => {
  it('lists picked orders with KPIs, highlights missed cut-offs and searches by tote', async () => {
    const { calls } = renderWarehouse(
      '/warehouse/outbound/pack',
      {
        'GET /wms/pack-queue': () =>
          page(
            [
              {
                id: 'o1',
                orderId: 'OMS-1',
                orderNo: 'SO-1001',
                locationId: LOC,
                locationCode: 'BLR-1',
                status: 'picked',
                courierAccountId: 'delhivery-blr',
                channelId: 'shopify',
                cutoffAt: '2026-12-18T15:00:00Z',
                cutoffMissed: true,
                priority: 0,
                waveId: null,
                waveNo: null,
                lineCount: 2,
                unitsPicked: 3,
                unitsPacked: 0,
                unitsToPack: 3,
                packageCount: 0,
                openPackageId: null,
                toteCodes: ['T-01'],
                hasBundle: true,
                flaggedAt: null,
                flagReason: null,
                updatedAt: '2026-12-18T11:00:00Z',
              },
            ],
            { summary: { orders: 1, units: 3, pastCutoff: 1, packing: 0 } },
          ),
      },
      { permissions: PACKER },
    );
    expect(await screen.findByRole('link', { name: 'SO-1001' })).toHaveAttribute(
      'href',
      '/warehouse/outbound/pack/OMS-1',
    );
    expect(screen.getByText('Cut-off passed', { selector: '.wms-badge' })).toBeInTheDocument();
    expect(screen.getByText('Orders to pack')).toBeInTheDocument();
    expect(screen.getByText('T-01')).toBeInTheDocument();
    expect(lastCall(calls, 'GET', '/wms/pack-queue')!.params).toMatchObject({ location_id: LOC });
    const search = screen.getByPlaceholderText('Order id, number or tote');
    fireEvent.change(search, { target: { value: 'T-01' } });
    await waitFor(() =>
      expect(lastCall(calls, 'GET', '/wms/pack-queue')!.params).toMatchObject({ q: 'T-01' }),
    );
  });

  it('lists unpack work and unpacks with a reason', async () => {
    const { calls } = renderWarehouse(
      '/warehouse/outbound/pack?view=unpack',
      {
        'GET /wms/unpack-queue': () => ({
          packages: [
            pkg({ status: 'closed', unpackRequiredAt: '2026-12-18T12:00:00Z', unpackReason: null }),
          ],
          putBack: [],
        }),
        [`POST /wms/packages/${PKG}/unpack`]: () => ({
          package: pkg({ status: 'unpacked' }),
          outcome: 'restock',
          postingId: 'post1',
        }),
      },
      { permissions: SUPERVISOR },
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Unpack' }));
    const dialog = await screen.findByRole('dialog', { name: 'Unpack PKG-BLR-1-1001' });
    fireEvent.change(within(dialog).getByLabelText('Reason'), {
      target: { value: 'Order cancelled' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Unpack' }));
    await waitFor(() =>
      expect(lastCall(calls, 'POST', `/wms/packages/${PKG}/unpack`)!.data).toEqual({
        reason: 'Order cancelled',
      }),
    );
    expect(
      await screen.findByText('PKG-BLR-1-1001 unpacked: returned to stock'),
    ).toBeInTheDocument();
  });
});

describe('Pack station (P8-FE-01)', () => {
  it('shows lines with bundle components under their bundle', async () => {
    renderWarehouse(
      '/warehouse/outbound/pack/OMS-1',
      { 'GET /wms/pack-queue/OMS-1': () => session() },
      { permissions: PACKER },
    );
    const lines = await screen.findByRole('table', { name: 'Order lines' });
    expect(within(lines).getByText('1 × GIFT-BOX')).toBeInTheDocument();
    expect(within(lines).getByText('MUG-01')).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: /Package PKG-BLR-1-1001 · box 1 of 1/ }),
    ).toBeInTheDocument();
  });

  it('posts scanned items and shows a wrong item loudly', async () => {
    let scans = 0;
    const { calls } = renderWarehouse(
      '/warehouse/outbound/pack/OMS-1',
      {
        'GET /wms/pack-queue/OMS-1': () => session(),
        [`POST /wms/packages/${PKG}/items`]: () => {
          scans += 1;
          if (scans === 2) throw httpError(422, 'WRONG_SKU: 8909999999999 is not on order OMS-1');
          return {
            package: pkg(),
            added: [{ itemId: 'i2', orderLineId: 'ol1', skuId: 's1', batchId: null, qty: 1 }],
            remaining: 1,
            warnings: [],
          };
        },
      },
      { permissions: PACKER },
    );
    const input = await screen.findByLabelText('Scan item');
    fireEvent.change(input, { target: { value: '8901000000011' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() =>
      expect(lastCall(calls, 'POST', `/wms/packages/${PKG}/items`)!.data).toEqual({
        barcode: '8901000000011',
        qty: 1,
      }),
    );
    expect(await screen.findByText(/Last scan TEA-250: \+1 · 1 left to pack/)).toBeInTheDocument();

    // A SKU code typed instead of a barcode goes as the SKU id.
    fireEvent.change(input, { target: { value: '8909999999999' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Wrong item: this is not on the order');
    expect(alert).toHaveTextContent('WRONG_SKU: 8909999999999 is not on order OMS-1');

    fireEvent.change(input, { target: { value: 'tea-250' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() =>
      expect(lastCall(calls, 'POST', `/wms/packages/${PKG}/items`)!.data).toEqual({
        skuId: 's1',
        qty: 1,
      }),
    );
  });

  it('records a manual weight, flagged manual', async () => {
    const { calls } = renderWarehouse(
      '/warehouse/outbound/pack/OMS-1',
      {
        'GET /wms/pack-queue/OMS-1': () =>
          session([pkg({ weightG: 561, weightSource: 'manual', weightStatus: 'ok' })]),
        [`POST /wms/packages/${PKG}/weight`]: () => pkg(),
      },
      { permissions: PACKER },
    );
    expect(await screen.findByText('Manual')).toBeInTheDocument();
    expect(screen.getByText('Weight OK')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Weight (g)'), { target: { value: '565' } });
    fireEvent.click(screen.getByRole('button', { name: 'Record weight' }));
    await waitFor(() =>
      expect(lastCall(calls, 'POST', `/wms/packages/${PKG}/weight`)!.data).toEqual({
        weightG: 565,
        source: 'manual',
      }),
    );
  });

  it('offers the weight override only with the override permission', async () => {
    const out = () =>
      session([pkg({ weightG: 700, weightSource: 'manual', weightStatus: 'out_of_tolerance' })]);
    const first = renderWarehouse(
      '/warehouse/outbound/pack/OMS-1',
      { 'GET /wms/pack-queue/OMS-1': out },
      { permissions: PACKER },
    );
    expect(await screen.findByText('Out of tolerance')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Override weight' })).not.toBeInTheDocument();
    expect(screen.getByText(/a supervisor must override the weight/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Print label' })).toBeDisabled();
    first.unmount();

    const { calls } = renderWarehouse(
      '/warehouse/outbound/pack/OMS-1',
      {
        'GET /wms/pack-queue/OMS-1': out,
        'GET /wms/reason-codes': () => reasons,
        [`POST /wms/packages/${PKG}/override-weight`]: () => ({
          ...pkg({ weightStatus: 'overridden' }),
          skuFlagged: [],
        }),
      },
      { permissions: SUPERVISOR },
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Override weight' }));
    const dialog = await screen.findByRole('dialog', { name: 'Override weight of PKG-BLR-1-1001' });
    await within(dialog).findByRole('option', { name: 'Weight checked, OK (Override)' });
    fireEvent.change(within(dialog).getByRole('combobox'), {
      target: { value: 'weight_mismatch_ok' },
    });
    fireEvent.change(within(dialog).getByLabelText('Note (optional)'), {
      target: { value: 'Extra bubble wrap' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Override' }));
    await waitFor(() =>
      expect(lastCall(calls, 'POST', `/wms/packages/${PKG}/override-weight`)!.data).toEqual({
        reasonCode: 'weight_mismatch_ok',
        note: 'Extra bubble wrap',
      }),
    );
  });

  it('prints the label, shows the AWB, then closes with the scanned AWB', async () => {
    const ready = pkg({
      weightG: 560,
      weightSource: 'scale',
      weightStatus: 'ok',
      photoFileIds: ['f1'],
    });
    const { calls } = renderWarehouse(
      '/warehouse/outbound/pack/OMS-1',
      {
        'GET /wms/pack-queue/OMS-1': () => session([ready]),
        [`POST /wms/packages/${PKG}/label`]: () => ({
          package: { ...ready, awb: 'AWB123', labelPrintedAt: '2026-12-18T11:00:00Z' },
          awb: 'AWB123',
          shipmentId: 'sh1',
          zpl: '^XA^XZ',
          pdfBase64: 'JVBERi0xLjQ=',
          labelFileId: 'lf1',
          invoiceFileId: 'if1',
          reprint: [],
        }),
        [`POST /wms/packages/${PKG}/close`]: () => ({
          package: { ...ready, status: 'closed' },
          orderStatus: 'packed',
          orderPacked: true,
          postingId: 'post1',
        }),
      },
      { permissions: PACKER },
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Print label' }));
    await waitFor(() =>
      expect(lastCall(calls, 'POST', `/wms/packages/${PKG}/label`)!.data).toEqual({
        format: 'pdf',
      }),
    );
    expect(await screen.findByText('Label printed: AWB AWB123')).toBeInTheDocument();
    expect(window.open).toHaveBeenCalledWith('blob:pdf', '_blank', 'noopener');
    fireEvent.change(screen.getByLabelText('Scan printed AWB (optional)'), {
      target: { value: 'AWB123' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Close package' }));
    await waitFor(() =>
      expect(lastCall(calls, 'POST', `/wms/packages/${PKG}/close`)!.data).toEqual({
        awb: 'AWB123',
      }),
    );
    expect(
      await screen.findByText('PKG-BLR-1-1001 closed. The order is packed.'),
    ).toBeInTheDocument();
  });

  it('starts a package with the chosen box when none is open', async () => {
    const { calls } = renderWarehouse(
      '/warehouse/outbound/pack/OMS-1',
      {
        'GET /wms/pack-queue/OMS-1': () => session([]),
        'GET /wms/stations': () => [],
        'POST /wms/packages': () => pkg({ items: [] }),
      },
      { permissions: PACKER },
    );
    fireEvent.change(await screen.findByLabelText('Box'), { target: { value: 'box1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Start package' }));
    await waitFor(() =>
      expect(lastCall(calls, 'POST', '/wms/packages')!.data).toEqual({
        orderId: 'OMS-1',
        boxPresetId: 'box1',
      }),
    );
  });
});

describe('Packed (P8-FE-01)', () => {
  it('lists closed packages with weight evidence and runs the 24 h check', async () => {
    const { calls } = renderWarehouse(
      '/warehouse/outbound/packed',
      {
        'GET /wms/packages': () =>
          page([
            pkg({
              status: 'closed',
              items: [],
              awb: 'AWB123',
              weightG: 610,
              weightSource: 'manual',
              weightStatus: 'overridden',
              photoFileIds: ['f1', 'f2'],
              closedAt: '2026-12-18T11:00:00Z',
            }),
          ]),
        'GET /wms/dispatch/exceptions': () => page([]),
        'POST /wms/dispatch/exceptions/run': () => ({ flagged: 2 }),
        [`GET /wms/packages/${PKG}`]: () => pkg({ status: 'closed', photoFileIds: ['f1'] }),
      },
      { permissions: DISPATCHER },
    );
    expect(await screen.findByText('AWB123')).toBeInTheDocument();
    expect(lastCall(calls, 'GET', '/wms/packages')!.params).toMatchObject({ status: 'closed' });
    expect(screen.getByText('Manual')).toBeInTheDocument();
    expect(screen.getByText('Overridden')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'PKG-BLR-1-1001' }));
    const drawer = await screen.findByRole('dialog', { name: 'Package PKG-BLR-1-1001' });
    expect(await within(drawer).findByText(/1 × TEA-250/)).toBeInTheDocument();
    expect(within(drawer).getByRole('button', { name: 'Photo 1' })).toBeInTheDocument();
    fireEvent.click(within(drawer).getByRole('button', { name: 'Close' }));

    fireEvent.click(screen.getByRole('tab', { name: '24 h exceptions' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Run check' }));
    expect(await screen.findByText('Check done: 2 new exception(s)')).toBeInTheDocument();
  });
});

describe('Manifests and dispatch (P8-FE-01)', () => {
  it('opens a manifest for a courier', async () => {
    const { calls } = renderWarehouse(
      '/warehouse/outbound/manifests',
      {
        'GET /wms/manifests': () => page([manifest()]),
        'GET /wms/dispatch/couriers': () => [
          {
            courierAccountId: 'bluedart-blr',
            packedPackages: 4,
            openManifestId: null,
            openManifestNo: null,
          },
        ],
        'POST /wms/manifests': () => manifest({ courierAccountId: 'bluedart-blr' }),
        [`GET /wms/manifests/${MAN}`]: () => manifest(),
      },
      { permissions: DISPATCHER },
    );
    expect(await screen.findByRole('link', { name: 'MF-BLR-1-1001' })).toBeInTheDocument();
    expect(lastCall(calls, 'GET', '/wms/manifests')!.params).toMatchObject({ status: 'open' });
    fireEvent.click(screen.getByRole('button', { name: 'Open manifest' }));
    const dialog = await screen.findByRole('dialog', { name: 'Open manifest' });
    await within(dialog).findByRole('option', { name: /bluedart-blr · 4 packed box/ });
    fireEvent.change(within(dialog).getByLabelText('Courier'), {
      target: { value: 'bluedart-blr' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Open manifest' }));
    await waitFor(() =>
      expect(lastCall(calls, 'POST', '/wms/manifests')!.data).toEqual({
        locationId: LOC,
        courierAccountId: 'bluedart-blr',
      }),
    );
    expect(
      await screen.findByRole('heading', { name: 'Manifest MF-BLR-1-1001' }),
    ).toBeInTheDocument();
  });

  it('refuses another courier’s box loudly', async () => {
    const { calls } = renderWarehouse(
      `/warehouse/outbound/manifests/${MAN}`,
      {
        [`GET /wms/manifests/${MAN}`]: () => manifest(),
        'POST /wms/dispatch/scan': () => {
          throw httpError(422, 'WRONG_COURIER: AWB999 is for bluedart-blr');
        },
      },
      { permissions: DISPATCHER },
    );
    fireEvent.change(await screen.findByLabelText('Scan box'), { target: { value: 'AWB999' } });
    fireEvent.click(screen.getByRole('button', { name: 'Scan' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Wrong courier');
    expect(alert).toHaveTextContent('WRONG_COURIER: AWB999 is for bluedart-blr');
    expect(lastCall(calls, 'POST', '/wms/dispatch/scan')!.data).toEqual({
      manifestId: MAN,
      code: 'AWB999',
    });
    expect(screen.getByRole('table', { name: 'Pending packages' })).toHaveTextContent(
      'PKG-BLR-1-1002',
    );
  });

  it('needs accepted exceptions and a reason to close with unscanned boxes', async () => {
    const { calls } = renderWarehouse(
      `/warehouse/outbound/manifests/${MAN}`,
      {
        [`GET /wms/manifests/${MAN}`]: () => manifest(),
        [`POST /wms/manifests/${MAN}/close`]: () => manifest({ status: 'closed' }),
      },
      { permissions: DISPATCHER },
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Close manifest' }));
    const dialog = await screen.findByRole('dialog', { name: 'Close MF-BLR-1-1001' });
    expect(within(dialog).getByRole('list', { name: 'Exceptions' })).toHaveTextContent(
      'PKG-BLR-1-1002',
    );
    const close = within(dialog).getByRole('button', { name: 'Close with exceptions' });
    expect(close).toBeDisabled();
    fireEvent.click(within(dialog).getByLabelText('Accept these exceptions'));
    expect(close).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText('Reason'), {
      target: { value: 'Box damaged, held back' },
    });
    expect(close).toBeEnabled();
    fireEvent.click(close);
    await waitFor(() =>
      expect(lastCall(calls, 'POST', `/wms/manifests/${MAN}/close`)!.data).toEqual({
        acceptExceptions: true,
        reason: 'Box damaged, held back',
      }),
    );
  });

  it('takes the courier signature to dispatch, then shows it read-only', async () => {
    let signed = false;
    const signature = {
      courierRepName: 'Ramesh',
      vehicleNo: 'KA01AB1234',
      signatureFileId: null,
      signedAt: '2026-12-18T12:00:00Z',
      signedByName: 'Ops Head',
    };
    const { calls } = renderWarehouse(
      `/warehouse/outbound/manifests/${MAN}`,
      {
        [`GET /wms/manifests/${MAN}`]: () =>
          signed
            ? manifest({ status: 'dispatched', pending: [], signature })
            : manifest({ status: 'closed', pending: [] }),
        [`POST /wms/dispatch/${MAN}/signature`]: () => {
          signed = true;
          return {
            manifest: manifest({ status: 'dispatched', signature }),
            postingId: 'post1',
            dispatchedPackages: 3,
            dispatchedOrders: 2,
          };
        },
      },
      { permissions: DISPATCHER },
    );
    expect(screen.queryByLabelText('Scan box')).not.toBeInTheDocument();
    fireEvent.change(await screen.findByLabelText('Courier representative'), {
      target: { value: 'Ramesh' },
    });
    fireEvent.change(screen.getByLabelText('Vehicle number (optional)'), {
      target: { value: 'KA01AB1234' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Sign and dispatch' }));
    await waitFor(() =>
      expect(lastCall(calls, 'POST', `/wms/dispatch/${MAN}/signature`)!.data).toEqual({
        courierRepName: 'Ramesh',
        vehicleNo: 'KA01AB1234',
      }),
    );
    expect(await screen.findByText('Dispatched 3 package(s), 2 order(s)')).toBeInTheDocument();
    expect(await screen.findByText('KA01AB1234')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sign and dispatch' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Close manifest' })).not.toBeInTheDocument();
  });

  it('shows the dispatch log with courier and date filters', async () => {
    const { calls } = renderWarehouse(
      '/warehouse/outbound/dispatch-log?courier_account_id=delhivery-blr&from=2026-12-01&to=2026-12-18',
      {
        'GET /wms/dispatch/log': () =>
          page([
            {
              manifestId: MAN,
              manifestNo: 'MF-BLR-1-1001',
              locationCode: 'BLR-1',
              courierAccountId: 'delhivery-blr',
              packageCount: 3,
              orderCount: 2,
              units: 5,
              closedAt: '2026-12-18T11:30:00Z',
              dispatchedAt: '2026-12-18T12:00:00Z',
              courierRepName: 'Ramesh',
              vehicleNo: 'KA01AB1234',
              signatureFileId: null,
              exceptionCount: 1,
              exceptionsAcceptedByName: 'Ops Head',
            },
          ]),
      },
      { permissions: ['wms.read'] },
    );
    expect(await screen.findByRole('link', { name: 'MF-BLR-1-1001' })).toBeInTheDocument();
    expect(screen.getByText('3 · 2 · 5')).toBeInTheDocument();
    expect(screen.getByText('1 accepted')).toBeInTheDocument();
    expect(lastCall(calls, 'GET', '/wms/dispatch/log')!.params).toMatchObject({
      courier_account_id: 'delhivery-blr',
      from: '2026-12-01',
      to: '2026-12-18',
      location_id: LOC,
    });
  });
});
