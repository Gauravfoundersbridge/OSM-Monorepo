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
  ImportReport,
  ListResponse,
  QcChecklist,
  QueryParams,
  ReasonCode,
  ReasonKind,
  SkuDetail,
  SkuRow,
  SystemStatus,
  Warehouse,
  WarehouseDetail,
  WarehouseInput,
  WarehouseProfile,
  WmsActor,
  Zone,
  DashboardSummary,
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
  useDashboardSummaryQuery,
} = warehouseApi;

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
