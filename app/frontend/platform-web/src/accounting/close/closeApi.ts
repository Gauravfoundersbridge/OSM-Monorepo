import { accountingClient as http } from '../../api/client';

/** Period close and control tie-outs (B7, Spec 3 §8.3). */
export type AgeBucket = '0-30' | '31-60' | '61-90' | '90+';

export interface TieOutRow {
  accountId: string;
  code: string;
  name: string;
  systemKey: string | null;
  controlKind: string;
  mode: 'items' | 'balance';
  balancePaise: number;
  openItems: number;
  staleItems: number;
  unreferencedPaise: number;
  oldestDays: number | null;
  buckets: Record<AgeBucket, number>;
  mismatches: number;
  status: 'tied' | 'not_tied' | 'balance_only';
}

export interface TieOutReport {
  asOf: string;
  rows: TieOutRow[];
  tied: number;
  notTied: number;
}

export interface OpenItem {
  kind: string | null;
  label: string;
  ref: string | null;
  partyId: string | null;
  partyName: string | null;
  netPaise: number;
  firstDate: string;
  ageDays: number;
  documentNo: string | null;
  documentBalancePaise: number | null;
  mismatch: boolean;
}

export type Evaluation =
  | { state: 'ok' | 'attention'; count: number; amountPaise?: number; detail: string }
  | { state: 'manual'; count: 0; detail: string };

export type ItemStatus = 'open' | 'done' | 'not_applicable';

export interface ChecklistItem {
  key: string;
  title: string;
  help: string;
  kind: 'auto' | 'manual';
  blocking: boolean;
  link: string | null;
  status: ItemStatus;
  evaluation: Evaluation;
  done: boolean;
  owner: string | null;
  note: string | null;
  doneBy: string | null;
  doneAt: string | null;
}

export type PeriodStatus = 'open' | 'soft_closed' | 'locked';

export interface Checklist {
  period: {
    id: string;
    name: string;
    periodStart: string;
    periodEnd: string;
    status: PeriodStatus;
  };
  items: ChecklistItem[];
  doneCount: number;
  total: number;
  blockers: string[];
  notes: string | null;
}

export interface CloseMonth {
  id: string;
  name: string;
  periodStart: string;
  periodEnd: string;
  status: PeriodStatus;
  ticked: number;
}

const get = async <T>(url: string, params?: object): Promise<T> =>
  (await http.get<T>(url, { params })).data;
const post = async <T>(url: string, body: object = {}): Promise<T> =>
  (await http.post<T>(url, body)).data;

export const getTieOuts = (entityId: string, asOf: string) =>
  get<TieOutReport>('/books/close/tie-outs', { entityId, asOf });
export const getOpenItems = (entityId: string, accountId: string, asOf: string) =>
  get<OpenItem[]>(`/books/close/tie-outs/${accountId}/items`, { entityId, asOf });
export const listCloseMonths = (entityId: string) =>
  get<CloseMonth[]>('/books/close/periods', { entityId });
export const getChecklist = (periodId: string) =>
  get<Checklist>(`/books/close/periods/${periodId}`);
export const updateItem = async (
  periodId: string,
  key: string,
  change: { status?: ItemStatus; owner?: string | null; note?: string | null },
) => (await http.patch<Checklist>(`/books/close/periods/${periodId}/items/${key}`, change)).data;
export const saveCloseNotes = async (periodId: string, notes: string | null) =>
  (await http.put<Checklist>(`/books/close/periods/${periodId}/notes`, { notes })).data;
export const softClose = (periodId: string) =>
  post<Checklist>(`/books/close/periods/${periodId}/soft-close`);
export const lockPeriod = (periodId: string) =>
  post<Checklist>(`/books/close/periods/${periodId}/lock`);
export const reopenPeriod = (periodId: string, reason: string) =>
  post<Checklist>(`/books/close/periods/${periodId}/reopen`, { reason });
