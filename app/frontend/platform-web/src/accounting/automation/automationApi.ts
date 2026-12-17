import { accountingClient as http } from '../../api/client';

/** Automatic postings (B7): the Spec 3 §9 default rules of a company, settings, samples. */
export interface CatalogueRow {
  key: string;
  eventType: string;
  name: string;
  summary: string;
  postsNothing: boolean;
  rule: { id: string; version: number; isActive: boolean; changed: boolean } | null;
}

export interface PostingSettings {
  revenueRecognition: 'dispatch' | 'delivery';
  recoveryPosting: 'income' | 'reverse_expense';
}

export interface Catalogue {
  rules: CatalogueRow[];
  builtIn: Array<{ eventType: string; name: string; summary: string; where: string }>;
  installed: number;
  missing: number;
  settings: PostingSettings;
  canSendSamples: boolean;
}

export interface IngestResult {
  eventId: string;
  outcome: 'posted' | 'exception' | 'duplicate' | 'ignored' | 'skipped';
  journalId: string | null;
  exceptionId: string | null;
  reason?: string;
}

const get = async <T>(url: string, params?: object): Promise<T> =>
  (await http.get<T>(url, { params })).data;
const post = async <T>(url: string, body: object = {}): Promise<T> =>
  (await http.post<T>(url, body)).data;

export const getCatalogue = (entityId: string) =>
  get<Catalogue>('/books/automation/defaults', { entityId });
export const installDefaults = (entityId: string, keys?: string[]) =>
  post<{ installed: string[] }>('/books/automation/defaults/install', { entityId, keys });
export const getSample = (entityId: string, key: string) =>
  get<Record<string, unknown>>(`/books/automation/defaults/${encodeURIComponent(key)}/sample`, {
    entityId,
  });
export const sendSample = (entityId: string, key: string) =>
  post<IngestResult>(`/books/automation/defaults/${encodeURIComponent(key)}/send-sample`, {
    entityId,
  });
export const saveSettings = async (entityId: string, settings: Partial<PostingSettings>) =>
  (await http.put<PostingSettings>('/books/automation/settings', { entityId, ...settings })).data;
