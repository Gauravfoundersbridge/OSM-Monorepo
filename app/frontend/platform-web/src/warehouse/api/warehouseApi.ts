import { BaseQueryFn, createApi } from '@reduxjs/toolkit/query/react';
import type { AxiosRequestConfig } from 'axios';
import { errorMessage, warehouseClient } from './client';
import {
  BinDetail,
  BinRow,
  BinTreeNode,
  BinType,
  BulkCreateInput,
  BulkCreateReport,
  DevUser,
  FloorDevice,
  ImportReport,
  LookupResult,
  Printer,
  RegistrationTicket,
  Scale,
  Station,
  OpeningInput,
  OpeningResult,
  UserInput,
  WmsUser,
  ListResponse,
  QcChecklist,
  QueryParams,
  ReasonCode,
  ReasonKind,
  SkuDetail,
  SkuInput,
  SkuRow,
  SystemStatus,
  Warehouse,
  WarehouseDetail,
  WarehouseInput,
  WarehouseProfile,
  WmsActor,
  Zone,
  DashboardSummary,
  AdjustmentDetail,
  AdjustmentInput,
  AdjustmentLineInput,
  AdjustmentRow,
  BatchActionResult,
  BatchList,
  GenerateResult,
  HoldInput,
  HoldRow,
  LedgerPage,
  MoveInput,
  MoveTaskRow,
  PositionRow,
  ReplenishmentRule,
  ReservationRow,
  StockBinRow,
  StockRow,
  ExpectationDetail,
  ExpectationImportReport,
  ExpectationInput,
  ExpectationRow,
  GrnDetail,
  GrnLineInput,
  GrnRow,
  PutawayCompleteInput,
  PutawayRule,
  PutawaySuggestion,
  PutawayTaskDetail,
  PutawayTaskRow,
  QcQueueRow,
  QcResultInput,
  UploadedFile,
  CountTaskRow,
  PicklistDetail,
  PicklistRow,
  ReadyList,
  WaveDetail,
  WavePreview,
  WaveRequest,
  WaveRow,
  WaveRule,
  CloseResult,
  DispatchCourier,
  DispatchLogRow,
  DispatchScanResult,
  LabelResult,
  ManifestDetail,
  ManifestRow,
  PackageDetail,
  PackItemResult,
  PackQueueList,
  PackSession,
  SignatureResult,
  UnpackQueue,
  UnpackResult,
  WeightFlag,
} from './types';

export interface ApiError {
  status?: number;
  message: string;
}

const axiosBaseQuery: BaseQueryFn<AxiosRequestConfig, unknown, ApiError> = async (request) => {
  try {
    const response = await warehouseClient.request(request);
    return { data: response.data };
  } catch (error) {
    const status = (error as { response?: { status?: number } }).response?.status;
    return { error: { status, message: errorMessage(error) } };
  }
};

/** Drops empty filter values so URLs stay clean. */
function clean(params: QueryParams): QueryParams {
  return Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined && v !== ''));
}

/** Anything that changes stock refreshes every stock view. */
const STOCK_TAGS = [
  'Stock',
  'Batch',
  'Ledger',
  'Reservation',
  'Hold',
  'Adjustment',
  'Move',
  'Replenishment',
  'Dashboard',
  'Bin',
  'Sku',
  'Inbound',
  'Outbound',
] as const;

/** RTK Query slice for the warehouse service (task.md D-08: server state lives here). */
export const warehouseApi = createApi({
  reducerPath: 'warehouseApi',
  baseQuery: axiosBaseQuery,
  tagTypes: [
    'Me',
    'Status',
    'Warehouse',
    'Zone',
    'BinType',
    'Bin',
    'Reason',
    'Qc',
    'Thresholds',
    'Sku',
    'Dashboard',
    'Stock',
    'Batch',
    'Ledger',
    'Reservation',
    'Hold',
    'Adjustment',
    'Move',
    'Replenishment',
    'Inbound',
    'PutawayRule',
    'User',
    'Device',
    'Hardware',
    'Outbound',
    'WaveRule',
  ],
  endpoints: (build) => ({
    devUsers: build.query<DevUser[], void>({ query: () => ({ url: '/wms/dev/users' }) }),
    me: build.query<WmsActor, string>({
      // The argument is the dev user code, so switching users refetches.
      query: () => ({ url: '/wms/me' }),
      providesTags: ['Me'],
    }),
    systemStatus: build.query<SystemStatus, void>({
      query: () => ({ url: '/wms/system/status' }),
      providesTags: ['Status'],
    }),
    pingEvent: build.mutation<{ eventId: string }, void>({
      query: () => ({ url: '/wms/system/ping-event', method: 'POST' }),
      invalidatesTags: ['Status'],
    }),

    // ---------------- warehouses (P2-FE-01)
    warehouses: build.query<ListResponse<Warehouse>, QueryParams>({
      query: (params) => ({ url: '/wms/warehouses', params: clean(params) }),
      providesTags: ['Warehouse'],
    }),
    warehouse: build.query<WarehouseDetail, string>({
      query: (id) => ({ url: `/wms/warehouses/${id}` }),
      providesTags: ['Warehouse'],
    }),
    createWarehouse: build.mutation<Warehouse, WarehouseInput>({
      query: (data) => ({ url: '/wms/warehouses', method: 'POST', data }),
      invalidatesTags: ['Warehouse'],
    }),
    updateWarehouse: build.mutation<Warehouse, { id: string; data: WarehouseInput }>({
      query: ({ id, data }) => ({ url: `/wms/warehouses/${id}`, method: 'PATCH', data }),
      invalidatesTags: ['Warehouse'],
    }),
    warehouseAction: build.mutation<
      Warehouse,
      { id: string; action: 'open' | 'close' | 'default-ship-from' }
    >({
      query: ({ id, action }) => ({ url: `/wms/warehouses/${id}/${action}`, method: 'POST' }),
      invalidatesTags: ['Warehouse'],
    }),
    cloneWarehouse: build.mutation<Warehouse, { id: string; code: string; name: string }>({
      query: ({ id, ...data }) => ({ url: `/wms/warehouses/${id}/clone`, method: 'POST', data }),
      invalidatesTags: ['Warehouse', 'Zone'],
    }),
    thresholds: build.query<WarehouseProfile, string>({
      query: (locationId) => ({ url: `/wms/thresholds/${locationId}` }),
      providesTags: ['Thresholds'],
    }),
    updateThresholds: build.mutation<
      WarehouseProfile,
      { locationId: string; data: Partial<WarehouseProfile> }
    >({
      query: ({ locationId, data }) => ({
        url: `/wms/thresholds/${locationId}`,
        method: 'PATCH',
        data,
      }),
      invalidatesTags: ['Thresholds', 'Warehouse'],
    }),

    // ---------------- zones, bin types (P2-FE-02)
    zones: build.query<Zone[], string>({
      query: (locationId) => ({ url: '/wms/zones', params: { location_id: locationId } }),
      providesTags: ['Zone'],
    }),
    saveZone: build.mutation<Zone, { id?: string; data: Record<string, unknown> }>({
      query: ({ id, data }) =>
        id
          ? { url: `/wms/zones/${id}`, method: 'PATCH', data }
          : { url: '/wms/zones', method: 'POST', data },
      invalidatesTags: ['Zone', 'Bin', 'Warehouse'],
    }),
    binTypes: build.query<BinType[], void>({
      query: () => ({ url: '/wms/bin-types' }),
      providesTags: ['BinType'],
    }),
    saveBinType: build.mutation<BinType, { id?: string; data: Record<string, unknown> }>({
      query: ({ id, data }) =>
        id
          ? { url: `/wms/bin-types/${id}`, method: 'PATCH', data }
          : { url: '/wms/bin-types', method: 'POST', data },
      invalidatesTags: ['BinType'],
    }),

    // ---------------- bins (P2-FE-03/04)
    bins: build.query<ListResponse<BinRow>, QueryParams>({
      query: (params) => ({ url: '/wms/bins', params: clean(params) }),
      providesTags: ['Bin'],
    }),
    binTree: build.query<BinTreeNode[], string>({
      query: (locationId) => ({ url: '/wms/bins/tree', params: { location_id: locationId } }),
      providesTags: ['Bin'],
    }),
    bin: build.query<BinDetail, string>({
      query: (id) => ({ url: `/wms/bins/${id}` }),
      providesTags: ['Bin'],
    }),
    updateBin: build.mutation<BinRow, { id: string; data: Record<string, unknown> }>({
      query: ({ id, data }) => ({ url: `/wms/bins/${id}`, method: 'PATCH', data }),
      invalidatesTags: ['Bin', 'Zone'],
    }),
    blockBin: build.mutation<
      BinRow,
      { id: string; blocked: boolean; reasonCode: string; note?: string }
    >({
      query: ({ id, blocked, reasonCode, note }) => ({
        url: `/wms/bins/${id}/${blocked ? 'block' : 'unblock'}`,
        method: 'POST',
        data: { reasonCode, ...(note ? { note } : {}) },
      }),
      invalidatesTags: ['Bin', 'Zone', 'Warehouse'],
    }),
    bulkCreateBins: build.mutation<BulkCreateReport, BulkCreateInput>({
      query: (data) => ({ url: '/wms/bins/bulk-create', method: 'POST', data }),
      invalidatesTags: (_r, _e, arg) => (arg.dryRun ? [] : ['Bin', 'Zone', 'Warehouse']),
    }),
    importBins: build.mutation<ImportReport, { locationId: string; csv: string; dryRun: boolean }>({
      query: (data) => ({ url: '/wms/bins/import', method: 'POST', data }),
      invalidatesTags: (_r, _e, arg) => (arg.dryRun ? [] : ['Bin', 'Zone', 'Warehouse']),
    }),

    // ---------------- reference data (P2-FE-06)
    reasonCodes: build.query<ReasonCode[], ReasonKind | void>({
      query: (kind) => ({ url: '/wms/reason-codes', params: kind ? { kind } : {} }),
      providesTags: ['Reason'],
    }),
    saveReasonCode: build.mutation<ReasonCode, { id?: string; data: Record<string, unknown> }>({
      query: ({ id, data }) =>
        id
          ? { url: `/wms/reason-codes/${id}`, method: 'PATCH', data }
          : { url: '/wms/reason-codes', method: 'POST', data },
      invalidatesTags: ['Reason'],
    }),
    qcChecklists: build.query<QcChecklist[], void>({
      query: () => ({ url: '/wms/qc-checklists' }),
      providesTags: ['Qc'],
    }),
    saveQcChecklist: build.mutation<QcChecklist, { id?: string; data: Record<string, unknown> }>({
      query: ({ id, data }) =>
        id
          ? { url: `/wms/qc-checklists/${id}`, method: 'PATCH', data }
          : { url: '/wms/qc-checklists', method: 'POST', data },
      invalidatesTags: ['Qc'],
    }),

    // ---------------- catalogue (P2-FE-05)
    skus: build.query<ListResponse<SkuRow>, QueryParams>({
      query: (params) => ({ url: '/wms/catalogue/skus', params: clean(params) }),
      providesTags: ['Sku'],
    }),
    sku: build.query<SkuDetail, string>({
      query: (id) => ({ url: `/wms/catalogue/skus/${id}` }),
      providesTags: ['Sku'],
    }),
    dashboardSummary: build.query<DashboardSummary, string>({
      // '' = every location the user can see
      query: (locationId) => ({
        url: '/wms/dashboard/summary',
        params: clean({ location_id: locationId }),
      }),
      providesTags: ['Dashboard'],
    }),
    categories: build.query<{ category: string; count: number }[], void>({
      query: () => ({ url: '/wms/catalogue/categories' }),
      providesTags: ['Sku'],
    }),
    createSku: build.mutation<{ id: string; code: string }, SkuInput>({
      query: (data) => ({ url: '/wms/catalogue/skus', method: 'POST', data }),
      invalidatesTags: ['Sku'],
    }),
    updateSku: build.mutation<{ id: string; code: string }, { id: string; data: SkuInput }>({
      query: ({ id, data }) => ({ url: `/wms/catalogue/skus/${id}`, method: 'PATCH', data }),
      invalidatesTags: ['Sku'],
    }),
    importSkus: build.mutation<ImportReport, { csv: string; dryRun: boolean }>({
      query: (data) => ({ url: '/wms/catalogue/skus/import', method: 'POST', data }),
      invalidatesTags: (_r, _e, arg) => (arg.dryRun ? [] : ['Sku']),
    }),

    // ---------------- users & roles, opening stock (additions beyond Spec 2)
    users: build.query<WmsUser[], void>({
      query: () => ({ url: '/wms/users' }),
      providesTags: ['User'],
    }),
    createUser: build.mutation<WmsUser, UserInput>({
      query: (data) => ({ url: '/wms/users', method: 'POST', data }),
      invalidatesTags: ['User'],
    }),
    updateUser: build.mutation<WmsUser, { userId: string; displayName: string }>({
      query: ({ userId, displayName }) => ({
        url: `/wms/users/${userId}`,
        method: 'PATCH',
        data: { displayName },
      }),
      invalidatesTags: ['User'],
    }),
    addAssignment: build.mutation<
      WmsUser,
      { userId: string; roleCode: string; locationId: string | null }
    >({
      query: ({ userId, ...data }) => ({
        url: `/wms/users/${userId}/assignments`,
        method: 'POST',
        data,
      }),
      invalidatesTags: ['User'],
    }),
    setAssignmentActive: build.mutation<
      WmsUser,
      { userId: string; assignmentId: string; isActive: boolean }
    >({
      query: ({ userId, assignmentId, isActive }) => ({
        url: `/wms/users/${userId}/assignments/${assignmentId}`,
        method: 'PATCH',
        data: { isActive },
      }),
      invalidatesTags: ['User'],
    }),
    openingBalance: build.mutation<OpeningResult, OpeningInput>({
      query: (data) => ({ url: '/wms/inventory/opening-balance', method: 'POST', data }),
      invalidatesTags: (_r, _e, arg) =>
        arg.dryRun ? [] : ['Stock', 'Batch', 'Ledger', 'Dashboard', 'Bin', 'Sku'],
    }),

    // ---------------- P6 hardware setup, devices, lookup
    devices: build.query<FloorDevice[], string>({
      query: (locationId) => ({ url: '/wms/devices', params: { location_id: locationId } }),
      providesTags: ['Device'],
    }),
    createDevice: build.mutation<
      RegistrationTicket,
      { locationId: string; label: string; stationId?: string }
    >({
      query: (data) => ({ url: '/wms/devices', method: 'POST', data }),
      invalidatesTags: ['Device'],
    }),
    reissueDeviceCode: build.mutation<RegistrationTicket, string>({
      query: (id) => ({ url: `/wms/devices/${id}/registration-code`, method: 'POST' }),
      invalidatesTags: ['Device'],
    }),
    revokeDevice: build.mutation<FloorDevice, { id: string; reason: string }>({
      query: ({ id, reason }) => ({
        url: `/wms/devices/${id}/revoke`,
        method: 'POST',
        data: { reason },
      }),
      invalidatesTags: ['Device'],
    }),
    stations: build.query<Station[], string>({
      query: (locationId) => ({ url: '/wms/stations', params: { location_id: locationId } }),
      providesTags: ['Hardware'],
    }),
    createStation: build.mutation<Station, Record<string, unknown>>({
      query: (data) => ({ url: '/wms/stations', method: 'POST', data }),
      invalidatesTags: ['Hardware'],
    }),
    printers: build.query<Printer[], string>({
      query: (locationId) => ({ url: '/wms/printers', params: { location_id: locationId } }),
      providesTags: ['Hardware'],
    }),
    createPrinter: build.mutation<Printer, Record<string, unknown>>({
      query: (data) => ({ url: '/wms/printers', method: 'POST', data }),
      invalidatesTags: ['Hardware'],
    }),
    scales: build.query<Scale[], string>({
      query: (locationId) => ({ url: '/wms/scales', params: { location_id: locationId } }),
      providesTags: ['Hardware'],
    }),
    createScale: build.mutation<Scale, Record<string, unknown>>({
      query: (data) => ({ url: '/wms/scales', method: 'POST', data }),
      invalidatesTags: ['Hardware'],
    }),
    lookup: build.query<LookupResult, { locationId: string; code: string }>({
      query: ({ locationId, code }) => ({
        url: '/wms/lookup',
        params: { location_id: locationId, code },
      }),
    }),

    // ---------------- inventory screens (P4-FE-01..04)
    stock: build.query<ListResponse<StockRow>, QueryParams>({
      query: (params) => ({ url: '/wms/inventory', params: clean(params) }),
      providesTags: ['Stock'],
    }),
    positions: build.query<ListResponse<PositionRow>, QueryParams>({
      query: (params) => ({ url: '/wms/inventory/positions', params: clean(params) }),
      providesTags: ['Stock'],
    }),
    stockByBin: build.query<ListResponse<StockBinRow>, QueryParams>({
      query: (params) => ({ url: '/wms/inventory/bins', params: clean(params) }),
      providesTags: ['Stock', 'Bin'],
    }),
    batches: build.query<BatchList, QueryParams>({
      query: (params) => ({ url: '/wms/batches', params: clean(params) }),
      providesTags: ['Batch', 'Stock'],
    }),
    batchAction: build.mutation<
      BatchActionResult,
      { id: string; action: 'block' | 'recall' | 'unblock'; reasonCode: string; note?: string }
    >({
      query: ({ id, ...data }) => ({ url: `/wms/batches/${id}`, method: 'PATCH', data }),
      invalidatesTags: STOCK_TAGS,
    }),
    ledger: build.query<LedgerPage, QueryParams>({
      query: (params) => ({ url: '/wms/ledger', params: clean(params) }),
      providesTags: ['Ledger'],
    }),
    reservations: build.query<ListResponse<ReservationRow>, QueryParams>({
      query: (params) => ({ url: '/wms/reservations', params: clean(params) }),
      providesTags: ['Reservation'],
    }),
    releaseReservation: build.mutation<ReservationRow, { id: string; reason: string }>({
      query: ({ id, reason }) => ({
        url: `/wms/reservations/${id}/release`,
        method: 'POST',
        data: { reason },
      }),
      invalidatesTags: STOCK_TAGS,
    }),

    // ---------------- holds (P4-FE-05)
    holds: build.query<ListResponse<HoldRow>, QueryParams>({
      query: (params) => ({ url: '/wms/holds', params: clean(params) }),
      providesTags: ['Hold'],
    }),
    placeHold: build.mutation<{ id: string; scopeLabel: string }, HoldInput>({
      query: (data) => ({ url: '/wms/holds', method: 'POST', data }),
      invalidatesTags: STOCK_TAGS,
    }),
    releaseHold: build.mutation<{ id: string }, { id: string; reason: string }>({
      query: ({ id, reason }) => ({
        url: `/wms/holds/${id}/release`,
        method: 'POST',
        data: { reason },
      }),
      invalidatesTags: STOCK_TAGS,
    }),

    // ---------------- adjustments (P4-FE-05)
    adjustments: build.query<ListResponse<AdjustmentRow>, QueryParams>({
      query: (params) => ({ url: '/wms/adjustments', params: clean(params) }),
      providesTags: ['Adjustment'],
    }),
    adjustment: build.query<AdjustmentDetail, string>({
      query: (id) => ({ url: `/wms/adjustments/${id}` }),
      providesTags: ['Adjustment'],
    }),
    createAdjustment: build.mutation<{ id: string; adjustmentNo: string }, AdjustmentInput>({
      query: (data) => ({ url: '/wms/adjustments', method: 'POST', data }),
      invalidatesTags: ['Adjustment', 'Dashboard'],
    }),
    updateAdjustment: build.mutation<
      { id: string; version: number },
      {
        id: string;
        version: number;
        reasonCode?: string;
        note?: string;
        lines?: AdjustmentLineInput[];
      }
    >({
      query: ({ id, ...data }) => ({ url: `/wms/adjustments/${id}`, method: 'PUT', data }),
      invalidatesTags: ['Adjustment'],
    }),
    adjustmentAction: build.mutation<
      { id: string; status: string },
      {
        id: string;
        action: 'submit' | 'approve' | 'reject' | 'post' | 'cancel';
        note?: string;
        version?: number;
      }
    >({
      query: ({ id, action, ...data }) => ({
        url: `/wms/adjustments/${id}/${action}`,
        method: 'POST',
        data,
      }),
      invalidatesTags: STOCK_TAGS,
    }),

    // ---------------- moves and replenishment (P4-FE-05)
    moves: build.query<ListResponse<MoveTaskRow>, QueryParams>({
      query: (params) => ({ url: '/wms/moves', params: clean(params) }),
      providesTags: ['Move'],
    }),
    createMove: build.mutation<{ id: string; taskNo: string; status: string }, MoveInput>({
      query: (data) => ({ url: '/wms/moves', method: 'POST', data }),
      invalidatesTags: STOCK_TAGS,
    }),
    executeMove: build.mutation<
      { id: string; status: string; movedQty: number },
      { id: string; qty?: number; toBinId?: string; note?: string; forceCapacity?: boolean }
    >({
      query: ({ id, ...data }) => ({ url: `/wms/moves/${id}/execute`, method: 'POST', data }),
      invalidatesTags: STOCK_TAGS,
    }),
    cancelMove: build.mutation<{ id: string }, { id: string; reason: string }>({
      query: ({ id, reason }) => ({
        url: `/wms/moves/${id}/cancel`,
        method: 'POST',
        data: { reason },
      }),
      invalidatesTags: ['Move', 'Replenishment', 'Dashboard'],
    }),
    replenishmentRules: build.query<ListResponse<ReplenishmentRule>, QueryParams>({
      query: (params) => ({ url: '/wms/replenishment/rules', params: clean(params) }),
      providesTags: ['Replenishment'],
    }),
    saveReplenishmentRule: build.mutation<
      { id: string },
      { id?: string; data: Record<string, unknown> }
    >({
      query: ({ id, data }) =>
        id
          ? { url: `/wms/replenishment/rules/${id}`, method: 'PATCH', data }
          : { url: '/wms/replenishment/rules', method: 'POST', data },
      invalidatesTags: ['Replenishment'],
    }),
    generateReplenishment: build.mutation<GenerateResult, string>({
      query: (locationId) => ({
        url: '/wms/replenishment/generate',
        method: 'POST',
        data: { locationId },
      }),
      invalidatesTags: ['Replenishment', 'Move', 'Dashboard'],
    }),

    // ---------------- inbound (P5-FE-01)
    expectations: build.query<ListResponse<ExpectationRow>, QueryParams>({
      query: (params) => ({ url: '/wms/inbound/expectations', params: clean(params) }),
      providesTags: ['Inbound'],
    }),
    expectation: build.query<ExpectationDetail, string>({
      query: (id) => ({ url: `/wms/inbound/expectations/${id}` }),
      providesTags: ['Inbound'],
    }),
    createExpectation: build.mutation<{ id: string; expectationNo: string }, ExpectationInput>({
      query: (data) => ({ url: '/wms/inbound/expectations', method: 'POST', data }),
      invalidatesTags: ['Inbound', 'Dashboard'],
    }),
    importExpectations: build.mutation<
      ExpectationImportReport,
      { locationId: string; csv: string; dryRun?: boolean }
    >({
      query: (data) => ({ url: '/wms/inbound/expectations/import', method: 'POST', data }),
      invalidatesTags: (result) => (result?.created.length ? ['Inbound', 'Dashboard'] : []),
    }),
    setAppointment: build.mutation<
      { id: string },
      { id: string; appointmentAt: string; dock?: string }
    >({
      query: ({ id, ...data }) => ({
        url: `/wms/inbound/expectations/${id}/appointment`,
        method: 'POST',
        data,
      }),
      invalidatesTags: ['Inbound'],
    }),
    closeExpectation: build.mutation<
      { id: string; shortLines: number },
      { id: string; reasonCode: string; note?: string }
    >({
      query: ({ id, ...data }) => ({
        url: `/wms/inbound/expectations/${id}/close`,
        method: 'POST',
        data,
      }),
      invalidatesTags: ['Inbound', 'Dashboard'],
    }),
    grns: build.query<ListResponse<GrnRow>, QueryParams>({
      query: (params) => ({ url: '/wms/grns', params: clean(params) }),
      providesTags: ['Inbound'],
    }),
    grn: build.query<GrnDetail, string>({
      query: (id) => ({ url: `/wms/grns/${id}` }),
      providesTags: ['Inbound'],
    }),
    createGrn: build.mutation<
      { id: string; grnNo: string; isBlind: boolean },
      {
        locationId: string;
        expectationId?: string;
        vendorName?: string;
        vehicleNo?: string;
        docketNo?: string;
        notes?: string;
      }
    >({
      query: (data) => ({ url: '/wms/grns', method: 'POST', data }),
      invalidatesTags: ['Inbound', 'Dashboard'],
    }),
    addGrnLine: build.mutation<
      { id: string; unitsAdded: number; skuCode?: string },
      { id: string; barcode?: string; skuId?: string; qty?: number } & GrnLineInput
    >({
      query: ({ id, ...data }) => ({ url: `/wms/grns/${id}/lines`, method: 'POST', data }),
      invalidatesTags: ['Inbound'],
    }),
    updateGrnLine: build.mutation<
      { id: string },
      { id: string; lineId: string; receivedQty?: number } & GrnLineInput
    >({
      query: ({ id, lineId, ...data }) => ({
        url: `/wms/grns/${id}/lines/${lineId}`,
        method: 'PATCH',
        data,
      }),
      invalidatesTags: ['Inbound'],
    }),
    grnAction: build.mutation<
      { id: string; status?: string },
      {
        id: string;
        action: 'send-to-qc' | 'excess/approve' | 'excess/reject' | 'post' | 'cancel';
        note?: string;
        reason?: string;
      }
    >({
      query: ({ id, action, ...data }) => ({
        url: `/wms/grns/${id}/${action}`,
        method: 'POST',
        data,
      }),
      invalidatesTags: STOCK_TAGS,
    }),
    qcQueue: build.query<ListResponse<QcQueueRow>, QueryParams>({
      query: (params) => ({ url: '/wms/qc', params: clean(params) }),
      providesTags: ['Inbound'],
    }),
    qcResult: build.mutation<
      { id: string; outcome: string; grnStatus: string; rejectBinCode: string | null },
      { grnLineId: string } & QcResultInput
    >({
      query: ({ grnLineId, ...data }) => ({
        url: `/wms/qc/${grnLineId}/result`,
        method: 'POST',
        data,
      }),
      invalidatesTags: STOCK_TAGS,
    }),
    putawayTasks: build.query<ListResponse<PutawayTaskRow>, QueryParams>({
      query: (params) => ({ url: '/wms/putaway', params: clean(params) }),
      providesTags: ['Inbound'],
    }),
    putawayTask: build.query<PutawayTaskDetail, string>({
      query: (id) => ({ url: `/wms/putaway/${id}` }),
      providesTags: ['Inbound'],
    }),
    assignPutaway: build.mutation<
      { id: string; assignedToName: string },
      { id: string; userId?: string }
    >({
      query: ({ id, ...data }) => ({ url: `/wms/putaway/${id}/assign`, method: 'POST', data }),
      invalidatesTags: ['Inbound'],
    }),
    resuggestPutaway: build.mutation<{ id: string; suggestions: PutawaySuggestion[] }, string>({
      query: (id) => ({ url: `/wms/putaway/${id}/suggest`, method: 'POST' }),
      invalidatesTags: ['Inbound'],
    }),
    completePutaway: build.mutation<
      { id: string; status: string; remaining: number; grnPosted: boolean; replayed?: boolean },
      { id: string } & PutawayCompleteInput
    >({
      query: ({ id, ...data }) => ({ url: `/wms/putaway/${id}/complete`, method: 'POST', data }),
      invalidatesTags: STOCK_TAGS,
    }),
    putawayRules: build.query<PutawayRule[], string | undefined>({
      query: (locationId) => ({
        url: '/wms/rules/putaway',
        params: locationId ? { location_id: locationId } : undefined,
      }),
      providesTags: ['PutawayRule'],
    }),
    savePutawayRule: build.mutation<{ id: string }, { id?: string; data: Record<string, unknown> }>(
      {
        query: ({ id, data }) =>
          id
            ? { url: `/wms/rules/putaway/${id}`, method: 'PATCH', data }
            : { url: '/wms/rules/putaway', method: 'POST', data },
        invalidatesTags: ['PutawayRule'],
      },
    ),
    // ---------------- outbound I (P7-FE-01)
    readyOrders: build.query<ReadyList, QueryParams>({
      query: (params) => ({ url: '/wms/outbound/ready', params: clean(params) }),
      providesTags: ['Outbound'],
    }),
    returnToOms: build.mutation<
      { orderId: string; status: string; releasedReservationIds: string[] },
      { orderId: string; reasonCode: string; note?: string }
    >({
      query: ({ orderId, ...data }) => ({
        url: `/wms/outbound/ready/${encodeURIComponent(orderId)}/return-to-oms`,
        method: 'POST',
        data,
      }),
      invalidatesTags: STOCK_TAGS,
    }),
    waveRules: build.query<WaveRule[], string | undefined>({
      query: (locationId) => ({
        url: '/wms/rules/wave',
        params: locationId ? { location_id: locationId } : undefined,
      }),
      providesTags: ['WaveRule'],
    }),
    waves: build.query<ListResponse<WaveRow>, QueryParams>({
      query: (params) => ({ url: '/wms/waves', params: clean(params) }),
      providesTags: ['Outbound'],
    }),
    wave: build.query<WaveDetail, string>({
      query: (id) => ({ url: `/wms/waves/${id}` }),
      providesTags: ['Outbound'],
    }),
    previewWave: build.mutation<WavePreview, WaveRequest>({
      query: (data) => ({ url: '/wms/waves/preview', method: 'POST', data }),
    }),
    createWave: build.mutation<
      { id: string; waveNo: string; status: string; orders: number },
      WaveRequest
    >({
      query: (data) => ({ url: '/wms/waves', method: 'POST', data }),
      invalidatesTags: ['Outbound', 'Dashboard'],
    }),
    releaseWave: build.mutation<
      { id: string; waveNo: string; status: string; picklists: { id: string }[]; orders: number },
      string
    >({
      query: (id) => ({ url: `/wms/waves/${id}/release`, method: 'POST' }),
      invalidatesTags: STOCK_TAGS,
    }),
    cancelWave: build.mutation<{ id: string; status: string }, { id: string; reason: string }>({
      query: ({ id, reason }) => ({
        url: `/wms/waves/${id}/cancel`,
        method: 'POST',
        data: { reason },
      }),
      invalidatesTags: ['Outbound', 'Dashboard'],
    }),
    picklists: build.query<ListResponse<PicklistRow>, QueryParams>({
      query: (params) => ({ url: '/wms/picklists', params: clean(params) }),
      providesTags: ['Outbound'],
    }),
    picklist: build.query<PicklistDetail, string>({
      query: (id) => ({ url: `/wms/picklists/${id}` }),
      providesTags: ['Outbound'],
    }),
    assignPicklist: build.mutation<
      { id: string; assignedTo: string; assignedToName: string },
      { id: string; userId?: string }
    >({
      query: ({ id, ...data }) => ({ url: `/wms/picklists/${id}/assign`, method: 'POST', data }),
      invalidatesTags: ['Outbound'],
    }),
    countTasks: build.query<ListResponse<CountTaskRow>, QueryParams>({
      query: (params) => ({ url: '/wms/count-tasks', params: clean(params) }),
      providesTags: ['Outbound'],
    }),
    // ---------------- outbound II: packing, unpack, manifests, dispatch (P8-FE-01)
    packQueue: build.query<PackQueueList, QueryParams>({
      query: (params) => ({ url: '/wms/pack-queue', params: clean(params) }),
      providesTags: ['Outbound'],
    }),
    packSession: build.query<PackSession, string>({
      query: (orderId) => ({ url: `/wms/pack-queue/${encodeURIComponent(orderId)}` }),
      providesTags: ['Outbound'],
    }),
    packages: build.query<ListResponse<PackageDetail>, QueryParams>({
      query: (params) => ({ url: '/wms/packages', params: clean(params) }),
      providesTags: ['Outbound'],
    }),
    package: build.query<PackageDetail, string>({
      query: (id) => ({ url: `/wms/packages/${id}` }),
      providesTags: ['Outbound'],
    }),
    startPackage: build.mutation<
      PackageDetail,
      {
        orderId: string;
        stationId?: string;
        boxPresetId?: string;
        lengthMm?: number;
        widthMm?: number;
        heightMm?: number;
      }
    >({
      query: (data) => ({ url: '/wms/packages', method: 'POST', data }),
      invalidatesTags: ['Outbound', 'Dashboard'],
    }),
    packItem: build.mutation<
      PackItemResult,
      {
        id: string;
        barcode?: string;
        skuId?: string;
        batchId?: string;
        batchNo?: string;
        qty?: number;
        serials?: string[];
        orderLineId?: string;
      }
    >({
      query: ({ id, ...data }) => ({ url: `/wms/packages/${id}/items`, method: 'POST', data }),
      invalidatesTags: ['Outbound'],
    }),
    removePackItem: build.mutation<PackageDetail, { id: string; itemId: string }>({
      query: ({ id, itemId }) => ({ url: `/wms/packages/${id}/items/${itemId}`, method: 'DELETE' }),
      invalidatesTags: ['Outbound'],
    }),
    setPackageBox: build.mutation<
      PackageDetail,
      { id: string; boxPresetId?: string; lengthMm?: number; widthMm?: number; heightMm?: number }
    >({
      query: ({ id, ...data }) => ({ url: `/wms/packages/${id}/box`, method: 'POST', data }),
      invalidatesTags: ['Outbound'],
    }),
    recordWeight: build.mutation<
      PackageDetail,
      { id: string; weightG: number; source: 'scale' | 'manual'; scaleId?: string }
    >({
      query: ({ id, ...data }) => ({ url: `/wms/packages/${id}/weight`, method: 'POST', data }),
      invalidatesTags: ['Outbound'],
    }),
    overrideWeight: build.mutation<
      PackageDetail & { skuFlagged: string[] },
      { id: string; reasonCode: string; note?: string }
    >({
      query: ({ id, ...data }) => ({
        url: `/wms/packages/${id}/override-weight`,
        method: 'POST',
        data,
      }),
      invalidatesTags: ['Outbound', 'Dashboard'],
    }),
    addPackagePhoto: build.mutation<PackageDetail, { id: string; fileId: string }>({
      query: ({ id, ...data }) => ({ url: `/wms/packages/${id}/photo`, method: 'POST', data }),
      invalidatesTags: ['Outbound'],
    }),
    printLabel: build.mutation<LabelResult, { id: string; format?: 'zpl' | 'pdf' }>({
      query: ({ id, ...data }) => ({ url: `/wms/packages/${id}/label`, method: 'POST', data }),
      invalidatesTags: ['Outbound'],
    }),
    closePackage: build.mutation<CloseResult, { id: string; awb?: string }>({
      query: ({ id, ...data }) => ({ url: `/wms/packages/${id}/close`, method: 'POST', data }),
      invalidatesTags: STOCK_TAGS,
    }),
    unpackPackage: build.mutation<UnpackResult, { id: string; reason: string; toBinId?: string }>({
      query: ({ id, ...data }) => ({ url: `/wms/packages/${id}/unpack`, method: 'POST', data }),
      invalidatesTags: STOCK_TAGS,
    }),
    unpackQueue: build.query<UnpackQueue, string | undefined>({
      query: (locationId) => ({
        url: '/wms/unpack-queue',
        params: clean({ location_id: locationId }),
      }),
      providesTags: ['Outbound'],
    }),
    putBack: build.mutation<
      { orderId: string; units: number; postingId: string },
      { orderId: string; toBinId?: string; note?: string }
    >({
      query: ({ orderId, ...data }) => ({
        url: `/wms/outbound/orders/${encodeURIComponent(orderId)}/put-back`,
        method: 'POST',
        data,
      }),
      invalidatesTags: STOCK_TAGS,
    }),
    weightFlags: build.query<WeightFlag[], string | undefined>({
      query: (locationId) => ({
        url: '/wms/packing/weight-flags',
        params: clean({ location_id: locationId }),
      }),
      providesTags: ['Outbound'],
    }),
    clearWeightFlag: build.mutation<{ skuId: string; cleared: true }, string>({
      query: (skuId) => ({ url: `/wms/packing/weight-flags/${skuId}/clear`, method: 'POST' }),
      invalidatesTags: ['Outbound', 'Dashboard', 'Sku'],
    }),
    manifests: build.query<ListResponse<ManifestRow>, QueryParams>({
      query: (params) => ({ url: '/wms/manifests', params: clean(params) }),
      providesTags: ['Outbound'],
    }),
    manifest: build.query<ManifestDetail, string>({
      query: (id) => ({ url: `/wms/manifests/${id}` }),
      providesTags: ['Outbound'],
    }),
    openManifest: build.mutation<
      ManifestDetail,
      { locationId: string; courierAccountId: string; omsManifestId?: string }
    >({
      query: (data) => ({ url: '/wms/manifests', method: 'POST', data }),
      invalidatesTags: ['Outbound', 'Dashboard'],
    }),
    closeManifest: build.mutation<
      ManifestDetail,
      { id: string; acceptExceptions?: boolean; reason?: string }
    >({
      query: ({ id, ...data }) => ({ url: `/wms/manifests/${id}/close`, method: 'POST', data }),
      invalidatesTags: ['Outbound', 'Dashboard'],
    }),
    dispatchCouriers: build.query<DispatchCourier[], string | undefined>({
      query: (locationId) => ({
        url: '/wms/dispatch/couriers',
        params: clean({ location_id: locationId }),
      }),
      providesTags: ['Outbound'],
    }),
    dispatchScan: build.mutation<
      DispatchScanResult,
      { manifestId?: string; locationId?: string; code: string }
    >({
      query: (data) => ({ url: '/wms/dispatch/scan', method: 'POST', data }),
      invalidatesTags: ['Outbound'],
    }),
    dispatchSignature: build.mutation<
      SignatureResult,
      { manifestId: string; courierRepName: string; signatureFileId?: string; vehicleNo?: string }
    >({
      query: ({ manifestId, ...data }) => ({
        url: `/wms/dispatch/${manifestId}/signature`,
        method: 'POST',
        data,
      }),
      invalidatesTags: STOCK_TAGS,
    }),
    dispatchLog: build.query<ListResponse<DispatchLogRow>, QueryParams>({
      query: (params) => ({ url: '/wms/dispatch/log', params: clean(params) }),
      providesTags: ['Outbound'],
    }),
    dispatchExceptions: build.query<ListResponse<PackageDetail>, QueryParams>({
      query: (params) => ({ url: '/wms/dispatch/exceptions', params: clean(params) }),
      providesTags: ['Outbound'],
    }),
    runDispatchExceptions: build.mutation<{ flagged: number }, void>({
      query: () => ({ url: '/wms/dispatch/exceptions/run', method: 'POST', data: {} }),
      invalidatesTags: ['Outbound', 'Dashboard'],
    }),
  }),
});

export const {
  useDevUsersQuery,
  useMeQuery,
  useSystemStatusQuery,
  usePingEventMutation,
  useWarehousesQuery,
  useWarehouseQuery,
  useCreateWarehouseMutation,
  useUpdateWarehouseMutation,
  useWarehouseActionMutation,
  useCloneWarehouseMutation,
  useThresholdsQuery,
  useUpdateThresholdsMutation,
  useZonesQuery,
  useSaveZoneMutation,
  useBinTypesQuery,
  useSaveBinTypeMutation,
  useBinsQuery,
  useBinTreeQuery,
  useBinQuery,
  useUpdateBinMutation,
  useBlockBinMutation,
  useBulkCreateBinsMutation,
  useImportBinsMutation,
  useReasonCodesQuery,
  useSaveReasonCodeMutation,
  useQcChecklistsQuery,
  useSaveQcChecklistMutation,
  useSkusQuery,
  useSkuQuery,
  useCategoriesQuery,
  useCreateSkuMutation,
  useUpdateSkuMutation,
  useImportSkusMutation,
  useUsersQuery,
  useCreateUserMutation,
  useUpdateUserMutation,
  useAddAssignmentMutation,
  useSetAssignmentActiveMutation,
  useOpeningBalanceMutation,
  useDevicesQuery,
  useCreateDeviceMutation,
  useReissueDeviceCodeMutation,
  useRevokeDeviceMutation,
  useStationsQuery,
  useCreateStationMutation,
  usePrintersQuery,
  useCreatePrinterMutation,
  useScalesQuery,
  useCreateScaleMutation,
  useLazyLookupQuery,
  useDashboardSummaryQuery,
  useStockQuery,
  usePositionsQuery,
  useStockByBinQuery,
  useBatchesQuery,
  useBatchActionMutation,
  useLedgerQuery,
  useLazyLedgerQuery,
  useReservationsQuery,
  useReleaseReservationMutation,
  useHoldsQuery,
  usePlaceHoldMutation,
  useReleaseHoldMutation,
  useAdjustmentsQuery,
  useAdjustmentQuery,
  useCreateAdjustmentMutation,
  useUpdateAdjustmentMutation,
  useAdjustmentActionMutation,
  useMovesQuery,
  useCreateMoveMutation,
  useExecuteMoveMutation,
  useCancelMoveMutation,
  useReplenishmentRulesQuery,
  useSaveReplenishmentRuleMutation,
  useGenerateReplenishmentMutation,
  useExpectationsQuery,
  useExpectationQuery,
  useCreateExpectationMutation,
  useImportExpectationsMutation,
  useSetAppointmentMutation,
  useCloseExpectationMutation,
  useGrnsQuery,
  useGrnQuery,
  useCreateGrnMutation,
  useAddGrnLineMutation,
  useUpdateGrnLineMutation,
  useGrnActionMutation,
  useQcQueueQuery,
  useQcResultMutation,
  usePutawayTasksQuery,
  usePutawayTaskQuery,
  useAssignPutawayMutation,
  useResuggestPutawayMutation,
  useCompletePutawayMutation,
  usePutawayRulesQuery,
  useSavePutawayRuleMutation,
  useReadyOrdersQuery,
  useReturnToOmsMutation,
  useWaveRulesQuery,
  useWavesQuery,
  useWaveQuery,
  usePreviewWaveMutation,
  useCreateWaveMutation,
  useReleaseWaveMutation,
  useCancelWaveMutation,
  usePicklistsQuery,
  usePicklistQuery,
  useAssignPicklistMutation,
  useCountTasksQuery,
  usePackQueueQuery,
  usePackSessionQuery,
  usePackagesQuery,
  usePackageQuery,
  useStartPackageMutation,
  usePackItemMutation,
  useRemovePackItemMutation,
  useSetPackageBoxMutation,
  useRecordWeightMutation,
  useOverrideWeightMutation,
  useAddPackagePhotoMutation,
  usePrintLabelMutation,
  useClosePackageMutation,
  useUnpackPackageMutation,
  useUnpackQueueQuery,
  usePutBackMutation,
  useWeightFlagsQuery,
  useClearWeightFlagMutation,
  useManifestsQuery,
  useManifestQuery,
  useOpenManifestMutation,
  useCloseManifestMutation,
  useDispatchCouriersQuery,
  useDispatchScanMutation,
  useDispatchSignatureMutation,
  useDispatchLogQuery,
  useDispatchExceptionsQuery,
  useRunDispatchExceptionsMutation,
} = warehouseApi;

/**
 * Opens a stored file (package photo, label, invoice, courier signature) in a new tab. GET
 * /wms/files/:id needs the auth headers, so it is fetched as a blob rather than linked.
 */
export async function openStoredFile(fileId: string): Promise<void> {
  const response = await warehouseClient.request<Blob>({
    url: `/wms/files/${fileId}`,
    responseType: 'blob',
  });
  const url = URL.createObjectURL(response.data);
  window.open(url, '_blank', 'noopener');
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** GRN put-away labels as raw text (HTML to print, ZPL for the label printer). */
export async function fetchGrnLabels(grnId: string, format: 'html' | 'zpl'): Promise<string> {
  const response = await warehouseClient.request<string>({
    url: `/wms/grns/${grnId}/labels`,
    method: 'POST',
    params: { format },
    responseType: 'text',
    transformResponse: (body: string) => body,
  });
  return response.data;
}

/** Uploads a QC / damage photo (multipart field "file"); returns the stored file id. */
export async function uploadFile(
  file: File,
  meta: { kind: 'photo' | 'document'; locationId?: string; ownerKind?: string; ownerId?: string },
): Promise<UploadedFile> {
  const form = new FormData();
  form.append('file', file);
  for (const [key, value] of Object.entries(meta)) if (value) form.append(key, value);
  const response = await warehouseClient.request<UploadedFile>({
    url: '/wms/files',
    method: 'POST',
    data: form,
  });
  return response.data;
}

/** Ledger CSV export of the current filter (server caps at 50,000 rows). */
export async function fetchLedgerCsv(params: QueryParams): Promise<string> {
  const response = await warehouseClient.request<string>({
    url: '/wms/ledger',
    params: { ...clean(params), format: 'csv', limit: 50_000 },
    responseType: 'text',
    transformResponse: (body: string) => body,
  });
  return response.data;
}

/** Labels come back as raw text (HTML or ZPL), so they bypass RTK Query. */
export async function fetchBinLabels(binIds: string[], format: 'html' | 'zpl'): Promise<string> {
  const response = await warehouseClient.request<string>({
    url: '/wms/bins/labels',
    method: 'POST',
    data: { binIds, format },
    responseType: 'text',
    transformResponse: (body: string) => body,
  });
  return response.data;
}
