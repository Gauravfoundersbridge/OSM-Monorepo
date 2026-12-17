import { accountingClient as http } from '../../api/client';

/** TallyPrime import and export (B7). */
export type LedgerAction = 'customer' | 'vendor' | 'map' | 'create' | 'skip';

export interface ImportedLedger {
  name: string;
  parent: string;
  group: string;
  openingPaise: number;
  bills: Array<{ name: string; date: string | null; openingPaise: number }>;
  gstin: string | null;
  state: string | null;
  action: LedgerAction;
  accountId: string | null;
  contactId: string | null;
  accountType: string | null;
  result?: string;
}

export interface TallyImport {
  id: string;
  fileName: string | null;
  companyName: string | null;
  status: 'parsed' | 'committed';
  ledgers: ImportedLedger[];
  summary: {
    ledgers: number;
    customers: number;
    vendors: number;
    mapped: number;
    created: number;
    skipped: number;
    bills: number;
    debitPaise: number;
    creditPaise: number;
    differencePaise: number;
    problems: string[];
  };
  openingId: string | null;
  createdAt: string;
  committedAt: string | null;
}

export interface MappingInput {
  name: string;
  action: LedgerAction;
  accountId?: string | null;
  contactId?: string | null;
  accountType?: string | null;
}

const get = async <T>(url: string, params?: object): Promise<T> =>
  (await http.get<T>(url, { params })).data;
const post = async <T>(url: string, body: object = {}): Promise<T> =>
  (await http.post<T>(url, body)).data;

export const listTallyImports = (entityId: string) =>
  get<TallyImport[]>('/books/tally/imports', { entityId });
export const getTallyImport = (id: string) => get<TallyImport>(`/books/tally/imports/${id}`);
export const importTally = (entityId: string, contentBase64: string, fileName: string) =>
  post<TallyImport>('/books/tally/imports', { entityId, contentBase64, fileName });
export const saveTallyMapping = async (id: string, mappings: MappingInput[]) =>
  (await http.put<TallyImport>(`/books/tally/imports/${id}/mapping`, { mappings })).data;
export const commitTally = (id: string, mappings: MappingInput[]) =>
  post<TallyImport>(`/books/tally/imports/${id}/commit`, { mappings });
export const exportTally = async (
  entityId: string,
  from: string,
  to: string,
  kind: 'masters' | 'vouchers',
): Promise<{ blob: Blob; count: number }> => {
  const res = await http.get<Blob>('/books/tally/export', {
    params: { entityId, from, to, kind },
    responseType: 'blob',
  });
  return { blob: res.data, count: Number(res.headers['x-record-count'] ?? 0) };
};

/** Reads a file as base64 (TallyPrime writes UTF-16; the service decodes it). */
export function readBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? '').replace(/^data:[^,]*,/, ''));
    reader.onerror = () => reject(new Error('Could not read the file'));
    reader.readAsDataURL(file);
  });
}
