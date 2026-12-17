import { accountingClient as http } from '../../api/client';

/** Opening balances (B7): batches of the trial balance on the books-begin date. */
export interface OpeningBatch {
  id: string;
  kind: 'opening' | 'correction';
  status: 'draft' | 'posted';
  asOf: string;
  source: 'manual' | 'csv' | 'tally';
  fileName: string | null;
  notes: string | null;
  journalId: string | null;
  postedAt: string | null;
  createdAt: string;
}

export interface OpeningLine {
  id: string;
  lineNo: number;
  accountId: string;
  accountCode: string;
  accountName: string;
  debitPaise: number;
  creditPaise: number;
  partyId: string | null;
  partyName: string | null;
  docKind: 'invoice' | 'bill' | null;
  docNo: string | null;
  docDate: string | null;
  dueDate: string | null;
  docId: string | null;
  description: string | null;
}

export interface OpeningView extends OpeningBatch {
  lines: OpeningLine[];
  debitPaise: number;
  creditPaise: number;
  preview: { plainLines: number; newDocuments: number; problems: string[] } | null;
}

export interface OpeningLineInput {
  accountId: string;
  debitPaise: number;
  creditPaise: number;
  partyId?: string | null;
  docNo?: string | null;
  docDate?: string | null;
  dueDate?: string | null;
  description?: string | null;
}

const get = async <T>(url: string, params?: object): Promise<T> =>
  (await http.get<T>(url, { params })).data;
const post = async <T>(url: string, body: object = {}): Promise<T> =>
  (await http.post<T>(url, body)).data;

export const listOpenings = (entityId: string) =>
  get<OpeningBatch[]>('/books/opening-balances', { entityId });
export const getOpening = (id: string) => get<OpeningView>(`/books/opening-balances/${id}`);
export const openingTemplate = async (): Promise<Blob> =>
  (await http.get<Blob>('/books/opening-balances/template', { responseType: 'blob' })).data;
export const createOpening = (entityId: string, lines: OpeningLineInput[], notes?: string) =>
  post<OpeningView>('/books/opening-balances', { entityId, lines, notes });
export const importOpeningCsv = (entityId: string, content: string, fileName: string) =>
  post<OpeningView>('/books/opening-balances/import-csv', { entityId, content, fileName });
export const replaceOpeningLines = async (
  id: string,
  lines: OpeningLineInput[],
  notes?: string | null,
) => (await http.put<OpeningView>(`/books/opening-balances/${id}/lines`, { lines, notes })).data;
export const postOpening = (id: string) => post<OpeningView>(`/books/opening-balances/${id}/post`);
export const deleteOpening = async (id: string) => {
  await http.delete(`/books/opening-balances/${id}`);
};
