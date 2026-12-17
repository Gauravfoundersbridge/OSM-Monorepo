import { accountingClient as http } from '../../api/client';

/** Exchange rates and month-end revaluation (B7). */
export interface ExchangeRate {
  id: string;
  currency: string;
  rateDate: string;
  rate: string;
  source: 'manual' | 'rbi';
}

export interface Revaluation {
  id: string;
  asOf: string;
  status: 'posted' | 'undone';
  rates: Record<string, string>;
  differencePaise: number;
  journalId: string | null;
  reversalJournalId: string | null;
  undoneReason: string | null;
  createdAt: string;
}

export interface RevaluationPreview {
  asOf: string;
  rates: Record<string, string>;
  missingRates: string[];
  lines: Array<{
    docKind: 'invoice' | 'bill';
    docId: string;
    docNo: string | null;
    partyName: string;
    currency: string;
    fcBalancePaise: number;
    documentRate: string;
    rate: string;
    carriedPaise: number;
    revaluedPaise: number;
    gainPaise: number;
  }>;
  gainPaise: number;
  existing: Revaluation | null;
}

const get = async <T>(url: string, params?: object): Promise<T> =>
  (await http.get<T>(url, { params })).data;
const post = async <T>(url: string, body: object = {}): Promise<T> =>
  (await http.post<T>(url, body)).data;

export const listRates = (currency?: string) =>
  get<ExchangeRate[]>('/books/fx/rates', currency ? { currency } : {});
export const saveRate = async (input: { currency: string; rateDate: string; rate: string }) =>
  (await http.put<ExchangeRate>('/books/fx/rates', input)).data;
export const deleteRate = async (id: string) => {
  await http.delete(`/books/fx/rates/${id}`);
};
export const listRevaluations = (entityId: string) =>
  get<Revaluation[]>('/books/fx/revaluations', { entityId });
export const previewRevaluation = (entityId: string, asOf: string, rates: Record<string, string>) =>
  (async () =>
    (
      await http.post<RevaluationPreview>('/books/fx/revaluations/preview', {
        entityId,
        asOf,
        rates,
      })
    ).data)();
export const runRevaluation = (entityId: string, asOf: string, rates: Record<string, string>) =>
  post<Revaluation>('/books/fx/revaluations', { entityId, asOf, rates });
export const undoRevaluation = (id: string, reason: string) =>
  post<Revaluation>(`/books/fx/revaluations/${id}/undo`, { reason });
