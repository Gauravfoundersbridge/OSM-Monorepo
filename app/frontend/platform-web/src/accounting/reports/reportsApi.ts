import { accountingClient as http } from '../../api/client';
import { fileNameFrom } from '../documents/documentLabels';

/** Report viewer (B8a): the shapes the service returns and one call per endpoint. */

export type ColumnKind = 'text' | 'money' | 'percent' | 'date' | 'number';
export type RowStyle = 'section' | 'account' | 'subtotal' | 'total' | 'grand_total' | 'detail';

export interface ReportColumn {
  key: string;
  label: string;
  kind: ColumnKind;
  from?: string;
  to?: string;
}

export type Drill =
  | { kind: 'ledger'; accountId: string }
  | { kind: 'document'; documentKind: string; id: string }
  | { kind: 'report'; code: string; params: Record<string, string> };

export interface ReportRow {
  key: string;
  label: string;
  level: number;
  style: RowStyle;
  cells: Record<string, string | number | null>;
  drill?: Drill;
  formula?: string;
  accountCode?: string;
}

export interface ReportResult {
  code: string;
  title: string;
  entityName: string;
  subtitle: string;
  basis: 'accrual' | 'cash';
  notes?: string[];
  columns: ReportColumn[];
  rows: ReportRow[];
  checks: Array<{ label: string; ok: boolean; detail: string }>;
  explain: string[];
  params: Record<string, string>;
  generatedAt: string;
}

export interface ReportOptions {
  dates: 'period' | 'as_of' | 'today';
  account?: 'bank' | 'cash' | 'any';
  cashBasis?: boolean;
  compare?: boolean;
  columns?: boolean;
  format?: boolean;
  basis?: boolean;
  gstin?: boolean;
}

export interface CatalogueEntry {
  code: string;
  group: string;
  name: string;
  description: string;
  runnable: boolean;
  path?: string;
  options?: ReportOptions;
  explain: string[];
}

export interface Catalogue {
  groups: Record<string, string>;
  reports: CatalogueEntry[];
}

export interface SavedView {
  id: string;
  entityId: string;
  reportCode: string;
  name: string;
  params: Record<string, string>;
  createdBy: string;
  updatedAt: string;
}

export type FileFormat = 'csv' | 'xlsx' | 'pdf';

export interface ReportSchedule {
  id: string;
  entityId: string;
  reportCode: string;
  name: string;
  params: Record<string, string>;
  fileFormat: FileFormat;
  frequency: 'weekly' | 'monthly';
  dayOfWeek: number | null;
  dayOfMonth: number | null;
  recipients: string[];
  isActive: boolean;
  nextRunOn: string;
  lastRunAt: string | null;
  lastStatus: 'sent' | 'queued' | 'failed' | null;
  lastError: string | null;
}

export interface ScheduleInput {
  entityId: string;
  reportCode: string;
  name: string;
  params: Record<string, string>;
  fileFormat: FileFormat;
  frequency: 'weekly' | 'monthly';
  dayOfWeek: number | null;
  dayOfMonth: number | null;
  recipients: string[];
  isActive: boolean;
}

export interface ReportRun {
  id: string;
  scheduleId: string | null;
  reportCode: string;
  subtitle: string;
  fileFormat: FileFormat;
  fileName: string;
  bytes: number;
  status: 'sent' | 'queued' | 'failed';
  createdAt: string;
}

const get = async <T>(url: string, params?: object): Promise<T> =>
  (await http.get<T>(url, { params })).data;

export const reportCatalogue = () => get<Catalogue>('/books/reports/catalogue');
export const runReport = (code: string, params: Record<string, string>) =>
  get<ReportResult>(`/books/reports/run/${code}`, params);

const download = async (url: string, params: object | undefined, fallback: string) => {
  const res = await http.get(url, { params, responseType: 'blob' });
  return {
    blob: res.data as Blob,
    fileName: fileNameFrom(res.headers['content-disposition'] as string | undefined, fallback),
  };
};
export const exportReport = (
  code: string,
  params: Record<string, string>,
  fileFormat: FileFormat,
) =>
  download(`/books/reports/run/${code}/export`, { ...params, fileFormat }, `${code}.${fileFormat}`);

export const listViews = (entityId: string, reportCode?: string) =>
  get<SavedView[]>('/books/reports/views', { entityId, reportCode });
export const createView = async (input: Omit<SavedView, 'id' | 'createdBy' | 'updatedAt'>) =>
  (await http.post<SavedView>('/books/reports/views', input)).data;
export const deleteView = async (id: string) => {
  await http.delete(`/books/reports/views/${id}`);
};

export const listSchedules = (entityId: string) =>
  get<ReportSchedule[]>('/books/reports/schedules', { entityId });
export const saveSchedule = async (input: ScheduleInput, id?: string) =>
  (id
    ? await http.put<ReportSchedule>(`/books/reports/schedules/${id}`, input)
    : await http.post<ReportSchedule>('/books/reports/schedules', input)
  ).data;
export const deleteSchedule = async (id: string) => {
  await http.delete(`/books/reports/schedules/${id}`);
};
export const sendScheduleNow = async (id: string) =>
  (await http.post<ReportRun>(`/books/reports/schedules/${id}/send-now`, {})).data;
export const listRuns = (id: string) => get<ReportRun[]>(`/books/reports/schedules/${id}/runs`);
export const runFile = (run: ReportRun) =>
  download(`/books/reports/runs/${run.id}/file`, undefined, run.fileName);
