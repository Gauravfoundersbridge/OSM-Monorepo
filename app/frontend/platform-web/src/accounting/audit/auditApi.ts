import { accountingClient as http } from '../../api/client';
import { fileNameFrom } from '../documents/documentLabels';

/** Auditor access and auditor packs (B8c). */
export interface Engagement {
  id: string;
  entityId: string;
  auditorName: string;
  firm: string | null;
  email: string;
  yearFrom: string;
  yearTo: string;
  status: 'active' | 'closed';
  notes: string | null;
  createdBy: string;
  createdAt: string;
  closedAt: string | null;
  closedBy: string | null;
}

export interface PackFile {
  name: string;
  report: string;
  rows: number;
  checks: Array<{ label: string; ok: boolean }>;
  error?: string;
}

export interface AuditorPack {
  id: string;
  entityId: string;
  yearFrom: string;
  yearTo: string;
  fileName: string;
  contents: PackFile[];
  warnings: string[];
  bytes: number;
  createdBy: string;
  createdAt: string;
}

export interface EngagementInput {
  entityId: string;
  auditorName: string;
  firm: string;
  email: string;
  yearContaining: string;
}

const get = async <T>(url: string, params?: object): Promise<T> =>
  (await http.get<T>(url, { params })).data;

export const listEngagements = (entityId: string) =>
  get<Engagement[]>('/books/audit/engagements', { entityId });
export const createEngagement = async (input: EngagementInput) =>
  (await http.post<Engagement>('/books/audit/engagements', input)).data;
export const closeEngagement = async (id: string) =>
  (await http.post<Engagement>(`/books/audit/engagements/${id}/close`, {})).data;
export const myAudit = () =>
  get<{ auditor: boolean; engagements: Engagement[] }>('/books/audit/me');

export const listPacks = (entityId: string) =>
  get<AuditorPack[]>('/books/audit/packs', { entityId });
/** Making a pack reads the whole year: allow it a few minutes. */
export const buildPack = async (entityId: string, yearContaining: string) =>
  (
    await http.post<AuditorPack>(
      '/books/audit/packs',
      { entityId, yearContaining },
      { timeout: 300_000 },
    )
  ).data;
export const packFile = async (pack: AuditorPack) => {
  const res = await http.get(`/books/audit/packs/${pack.id}/file`, {
    responseType: 'blob',
    timeout: 300_000,
  });
  return {
    blob: res.data as Blob,
    fileName: fileNameFrom(res.headers['content-disposition'] as string | undefined, pack.fileName),
  };
};

/** Fiscal years from the books' start to now, newest first: { from, to, name }. */
export function fiscalYears(booksBegin: string, today: string, startMonth: number) {
  const years: Array<{ from: string; to: string; name: string }> = [];
  const startYear = (date: string) => {
    const [y, m] = date.split('-').map(Number);
    return m >= startMonth ? y : y - 1;
  };
  for (let y = startYear(today); y >= startYear(booksBegin); y--) {
    const endMonth = startMonth === 1 ? 12 : startMonth - 1;
    const endYear = startMonth === 1 ? y : y + 1;
    const last = new Date(Date.UTC(endYear, endMonth, 0)).getUTCDate();
    const pad = (n: number) => String(n).padStart(2, '0');
    years.push({
      from: `${y}-${pad(startMonth)}-01`,
      to: `${endYear}-${pad(endMonth)}-${last}`,
      name: startMonth === 1 ? `FY ${y}` : `FY ${y}-${pad((y + 1) % 100)}`,
    });
  }
  return years;
}
