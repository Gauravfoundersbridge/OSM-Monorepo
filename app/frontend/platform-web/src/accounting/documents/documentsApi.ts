import axios from 'axios';
import { accountingClient as http } from '../../api/client';
import {
  ExportKind,
  ImportKind,
  ImportResult,
  MessageDraft,
  MessagePage,
  MessageTemplateView,
  OutboundMessage,
  PdfResource,
  ReminderLogEntry,
  ReminderRule,
  ReminderRunSummary,
  SendInput,
  Statement,
  TemplateKey,
} from './documentTypes';
import { fileNameFrom } from './documentLabels';

/** Typed calls to accounting-service B3e endpoints (PDFs, statements, sending, reminders, CSV). */

const get = async <T>(url: string, params?: object): Promise<T> =>
  (await http.get<T>(url, { params })).data;
const post = async <T>(url: string, body: object = {}): Promise<T> =>
  (await http.post<T>(url, body)).data;

// ---------- files (PDF, CSV) ----------

export interface DownloadedFile {
  blob: Blob;
  fileName: string;
}

/**
 * Fetches a file with the platform headers (a plain link cannot send `x-organisation-id`).
 * On an error the service answers JSON inside the blob; it is turned back into JSON so
 * `errorMessages` can read it.
 */
export async function fetchFile(
  url: string,
  params: object | undefined,
  fallbackName: string,
): Promise<DownloadedFile> {
  try {
    const res = await http.get<Blob>(url, { params, responseType: 'blob', timeout: 60_000 });
    return {
      blob: res.data,
      fileName: fileNameFrom(
        res.headers['content-disposition'] as string | undefined,
        fallbackName,
      ),
    };
  } catch (error) {
    if (axios.isAxiosError(error) && error.response?.data instanceof Blob) {
      try {
        error.response.data = JSON.parse(await error.response.data.text());
      } catch {
        // not JSON: leave as is
      }
    }
    throw error;
  }
}

export const documentPdf = (resource: PdfResource, id: string) =>
  fetchFile(`/books/${resource}/${id}/pdf`, undefined, 'document.pdf');

// ---------- statements ----------

export const getStatement = (entityId: string, customerId: string, from: string, to: string) =>
  get<Statement>(`/books/statements/${customerId}`, { entityId, from, to });
export const statementFile = (
  entityId: string,
  customerId: string,
  from: string,
  to: string,
  format: 'pdf' | 'csv',
) =>
  fetchFile(
    `/books/statements/${customerId}/${format}`,
    { entityId, from, to },
    `statement.${format}`,
  );

// ---------- sending ----------

export const messageDraft = (input: Omit<SendInput, 'to' | 'cc' | 'subject' | 'body'>) =>
  get<MessageDraft>('/books/messages/draft', input);
export const sendMessage = (input: SendInput) => post<OutboundMessage>('/books/messages', input);
export const listMessages = (
  entityId: string,
  filters: { documentId?: string; status?: string; page?: number; pageSize?: number } = {},
) =>
  get<MessagePage>('/books/messages', {
    entityId,
    ...Object.fromEntries(Object.entries(filters).filter(([, v]) => v !== undefined && v !== '')),
  });

export const listMessageTemplates = (entityId: string) =>
  get<MessageTemplateView[]>('/books/message-templates', { entityId });
export const saveMessageTemplate = async (
  entityId: string,
  key: TemplateKey,
  subject: string,
  body: string,
): Promise<MessageTemplateView> =>
  (
    await http.put<MessageTemplateView>(`/books/message-templates/${key}`, {
      entityId,
      subject,
      body,
    })
  ).data;
export const resetMessageTemplate = async (
  entityId: string,
  key: TemplateKey,
): Promise<MessageTemplateView> =>
  (
    await http.delete<MessageTemplateView>(`/books/message-templates/${key}`, {
      params: { entityId },
    })
  ).data;

// ---------- reminders ----------

export const listReminderRules = (entityId: string) =>
  get<ReminderRule[]>('/books/reminder-rules', { entityId });
export const createReminderRule = (entityId: string, daysOffset: number, name?: string) =>
  post<ReminderRule>('/books/reminder-rules', { entityId, daysOffset, ...(name ? { name } : {}) });
export const updateReminderRule = async (
  id: string,
  version: number,
  changes: { name?: string; daysOffset?: number; isActive?: boolean },
): Promise<ReminderRule> =>
  (await http.patch<ReminderRule>(`/books/reminder-rules/${id}`, { version, ...changes })).data;
export const deleteReminderRule = async (id: string): Promise<void> => {
  await http.delete(`/books/reminder-rules/${id}`);
};
export const runReminders = (entityId: string) =>
  post<ReminderRunSummary>('/books/reminders/run', { entityId });
export const invoiceReminders = (invoiceId: string) =>
  get<ReminderLogEntry[]>(`/books/invoices/${invoiceId}/reminders`);
export const stopReminders = (invoiceId: string, reason: string) =>
  post<unknown>(`/books/invoices/${invoiceId}/reminders/stop`, { reason });
export const resumeReminders = (invoiceId: string) =>
  post<unknown>(`/books/invoices/${invoiceId}/reminders/resume`);

// ---------- import and export ----------

export const exportFile = (entityId: string, kind: ExportKind, from?: string, to?: string) =>
  fetchFile(
    `/books/exports/${kind}`,
    { entityId, ...(from ? { from } : {}), ...(to ? { to } : {}) },
    `${kind}.csv`,
  );
export const importTemplate = (kind: ImportKind) =>
  fetchFile(`/books/imports/${kind}/template`, undefined, `${kind}-import-template.csv`);
export const importCsv = (
  entityId: string,
  kind: ImportKind,
  csv: string,
  commit: boolean,
  skipInvalid = false,
) =>
  post<ImportResult>(`/books/imports/${kind}`, {
    entityId,
    csv,
    commit,
    ...(skipInvalid ? { skipInvalid } : {}),
  });
