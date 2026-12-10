import { render, RenderResult } from '@testing-library/react';
import type { AxiosRequestConfig } from 'axios';
import { Provider } from 'react-redux';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { vi } from 'vitest';
import { createStore } from '../../../store';
import { warehouseClient } from '../../api/client';
import { LOCATION_STORAGE_KEY } from '../../location';
import { WarehouseSectionRoutes } from '../../WarehouseSection';

export const LOC = '11111111-1111-4111-8111-111111111111';
export const LOC2 = '22222222-2222-4222-8222-222222222222';
export const ZONE = '33333333-3333-4333-8333-333333333333';
export const BIN_TYPE = '44444444-4444-4444-8444-444444444444';
export const BIN = '55555555-5555-4555-8555-555555555555';
export const SKU = '66666666-6666-4666-8666-666666666666';

export const MANAGER = ['wms.read', 'wms.setup.manage', 'wms.valuation.read'];
export const READER = ['wms.read'];

export const warehouseRow = {
  id: LOC,
  code: 'BLR-1',
  name: 'Bengaluru Main',
  kind: 'warehouse',
  subKind: null,
  address: { line1: '12 Industrial Rd', city: 'Bengaluru' },
  gstin: '29ABCDE1234F1Z5',
  stateCode: '29',
  pincode: '560001',
  timezone: 'Asia/Kolkata',
  isSellable: true,
  isDefaultShipFrom: true,
  status: 'active',
  version: 3,
  zoneCount: 3,
  binCount: 480,
  blockedBinCount: 2,
  skuCount: 25,
  onHandQty: 1200,
};

export const profile = {
  locationId: LOC,
  qcPolicy: 'by_item_class',
  weightTolerancePct: '5.00',
  photoRequired: true,
  manualQtyThreshold: 20,
  adjustmentApprovalPaise: '500000',
  adjustmentOwnerApprovalPaise: '5000000',
  countVariancePct: '2.00',
  reservationExpiryHours: 48,
  strictFefo: true,
  version: 1,
};

export const zoneRow = {
  id: ZONE,
  locationId: LOC,
  code: 'PICK',
  name: 'Pick face',
  kind: 'pick',
  temperatureClass: 'ambient',
  pickSequenceStart: 1000,
  isSellableZone: true,
  status: 'active',
  version: 1,
  binCount: 480,
  blockedBinCount: 2,
  usedUnits: 400,
  capacityUnits: 1000,
};

export const binTypeRow = {
  id: BIN_TYPE,
  code: 'SHELF-S',
  name: 'Small shelf',
  kind: 'shelf',
  lengthMm: 600,
  widthMm: 400,
  heightMm: 300,
  defaultCapacityUnits: 50,
  defaultCapacityVolumeCm3: null,
  defaultCapacityWeightG: null,
  capacityMeasure: 'units',
  isActive: true,
  version: 1,
  binCount: 480,
};

export const binRow = {
  id: BIN,
  locationId: LOC,
  zoneId: ZONE,
  zoneCode: 'PICK',
  zoneKind: 'pick',
  binTypeId: BIN_TYPE,
  binTypeCode: 'SHELF-S',
  capacityMeasure: 'units',
  code: 'PICK-01-01-A-1',
  barcode: 'PICK-01-01-A-1',
  aisle: '01',
  rack: '01',
  shelf: 'A',
  position: '1',
  pickSequence: 1000,
  capacityUnits: 50,
  capacityVolumeCm3: null,
  capacityWeightG: null,
  temperatureClass: 'ambient',
  isPickable: true,
  isReceivable: true,
  mixedSkuAllowed: false,
  mixedBatchAllowed: false,
  status: 'active',
  blockReason: null,
  overCapacity: false,
  lastCountedAt: null,
  usedUnits: 42,
  usedVolumeCm3: 0,
  usedWeightG: 0,
  utilisationPct: 84,
  version: 2,
  skuCount: 1,
};

export type Handler = (config: AxiosRequestConfig) => unknown;
export interface Call {
  method: string;
  url: string;
  params?: Record<string, unknown>;
  data?: unknown;
}

/** An axios-shaped HTTP error carrying the backend's standard error body. */
export function httpError(status: number, exceptionMessage: string): Error {
  return Object.assign(new Error(`Request failed with status code ${status}`), {
    isAxiosError: true,
    response: { status, data: { statusCode: status, exceptionMessage } },
  });
}

/**
 * Renders /warehouse routes against a mocked warehouse API. `routes` keys are
 * "METHOD /path"; unmatched requests fail the request (and show up in `calls`).
 */
export function renderWarehouse(
  path: string,
  routes: Record<string, Handler> = {},
  { permissions = MANAGER, location = LOC }: { permissions?: string[]; location?: string } = {},
): RenderResult & { calls: Call[] } {
  if (location) localStorage.setItem(LOCATION_STORAGE_KEY, location);
  else localStorage.removeItem(LOCATION_STORAGE_KEY);
  const calls: Call[] = [];
  const defaults: Record<string, Handler> = {
    'GET /wms/me': () => ({
      userId: 'u1',
      employeeCode: 'opshead',
      displayName: 'Ops Head',
      organisationId: 'o1',
      roles: ['ops_head'],
      permissions,
      locationIds: null,
    }),
    'GET /wms/dev/users': () => [],
    'GET /wms/warehouses': () => ({
      data: [warehouseRow],
      meta: { page: 1, page_size: 200, total: 1 },
    }),
    'GET /wms/system/status': () => ({}),
  };
  const table = { ...defaults, ...routes };
  vi.spyOn(warehouseClient, 'request').mockImplementation(async (config: AxiosRequestConfig) => {
    const method = (config.method ?? 'GET').toUpperCase();
    const url = config.url ?? '';
    calls.push({ method, url, params: config.params, data: config.data });
    const handler = table[`${method} ${url}`];
    if (!handler) throw httpError(404, `unmocked ${method} ${url}`);
    return { data: await handler(config) } as never;
  });
  const view = render(
    <Provider store={createStore()}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/warehouse/*" element={<WarehouseSectionRoutes />} />
        </Routes>
      </MemoryRouter>
    </Provider>,
  );
  return Object.assign(view, { calls });
}

export function lastCall(calls: Call[], method: string, url: string): Call | undefined {
  return [...calls].reverse().find((c) => c.method === method && c.url === url);
}
