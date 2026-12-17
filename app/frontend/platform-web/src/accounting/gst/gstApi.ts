import { accountingClient as http } from '../../api/client';
import {
  CalendarRow,
  ChallanInput,
  EDocKind,
  EDocRow,
  EInvoice,
  EwayBill,
  EwayCandidate,
  EwayInput,
  Form26asView,
  Form26q,
  GspStatus,
  GstReturn,
  Gstr2bAction,
  Gstr2bEntry,
  Gstr2bView,
  Heads,
  ItcAdjustmentInput,
  ItcRegister,
  JsonExport,
  RcmRow,
  ReturnType,
  TcsRegister,
  TdsChallan,
  TdsPayableRow,
} from './gstTypes';

/** Typed calls to the B6 endpoints of accounting-service (`/books/gst/*`, `/books/tds/*`). */

const get = async <T>(url: string, params?: object): Promise<T> =>
  (await http.get<T>(url, { params })).data;
const post = async <T>(url: string, body: object = {}): Promise<T> =>
  (await http.post<T>(url, body)).data;

// ---------- returns ----------
export const listReturns = (
  entityId: string,
  gstRegistrationId?: string,
  returnType?: ReturnType,
) => get<GstReturn[]>('/books/gst/returns', { entityId, gstRegistrationId, returnType });
export const getReturn = (id: string) => get<GstReturn>(`/books/gst/returns/${id}`);
export const prepareGstr1 = (gstRegistrationId: string, period: string) =>
  post<GstReturn>('/books/gst/returns/gstr1', { gstRegistrationId, period });
export const prepareGstr3b = (
  gstRegistrationId: string,
  period: string,
  extra: { openingCredit?: Partial<Heads>; interest?: Partial<Heads>; lateFee?: Partial<Heads> },
) => post<GstReturn>('/books/gst/returns/gstr3b', { gstRegistrationId, period, ...extra });
export const markFiled = (
  id: string,
  input: { arn: string; filedOn: string; paidFromAccountId?: string },
) => post<GstReturn>(`/books/gst/returns/${id}/file`, input);
/** The GSTR-1 JSON file, as the browser downloads it. */
export const gstr1Json = async (id: string): Promise<{ blob: Blob; fileName: string }> => {
  const res = await http.get(`/books/gst/returns/${id}/json`, { responseType: 'blob' });
  const disposition = String(res.headers['content-disposition'] ?? '');
  const fileName = /filename="([^"]+)"/.exec(disposition)?.[1] ?? 'GSTR1.json';
  return { blob: res.data as Blob, fileName };
};
export const filingCalendar = (entityId: string, date?: string) =>
  get<CalendarRow[]>('/books/gst/calendar', { entityId, date });

// ---------- 2B, ITC, RCM ----------
export const import2b = (gstRegistrationId: string, content: string, fileName?: string) =>
  post<Gstr2bView>('/books/gst/gstr2b/import', { gstRegistrationId, content, fileName });
export const get2b = (gstRegistrationId: string, period: string) =>
  get<Gstr2bView>('/books/gst/gstr2b', { gstRegistrationId, period });
export const act2b = (id: string, action: Gstr2bAction, note?: string) =>
  post<Gstr2bEntry>(`/books/gst/gstr2b/entries/${id}/action`, { action, note });
export const link2b = (id: string, billId: string) =>
  post<Gstr2bEntry>(`/books/gst/gstr2b/entries/${id}/link`, { billId });
export const itcRegister = (gstRegistrationId: string, period: string) =>
  get<ItcRegister>('/books/gst/itc', { gstRegistrationId, period });
export const adjustItc = (input: ItcAdjustmentInput) => post('/books/gst/itc', input);
export const voidItc = (id: string, reason: string) =>
  post(`/books/gst/itc/${id}/void`, { reason });
export const rcmRegister = (gstRegistrationId: string, period: string) =>
  get<RcmRow[]>('/books/gst/rcm', { gstRegistrationId, period });
export const selfInvoices = (gstRegistrationId: string, period: string) =>
  post<RcmRow[]>('/books/gst/rcm/self-invoices', { gstRegistrationId, period });

// ---------- e-invoice and e-way bill ----------
export const gspStatus = () => get<GspStatus>('/books/gst/einvoices/status');
export const listEDocs = (entityId: string, from: string, to: string) =>
  get<EDocRow[]>('/books/gst/einvoices', { entityId, from, to });
export const irpJson = (documentKind: EDocKind, documentId: string) =>
  get<JsonExport>('/books/gst/einvoices/json', { documentKind, documentId });
export const generateIrn = (documentKind: EDocKind, documentId: string) =>
  post<EInvoice>('/books/gst/einvoices/generate', { documentKind, documentId });
export const generateIrns = (documents: Array<{ documentKind: EDocKind; documentId: string }>) =>
  post<
    Array<{ documentKind: EDocKind; documentId: string; status: string; message: string | null }>
  >('/books/gst/einvoices/bulk', { documents });
export const recordIrn = (input: {
  documentKind: EDocKind;
  documentId: string;
  irn: string;
  ackNo: string;
  ackDate: string;
  signedQr?: string;
}) => post<EInvoice>('/books/gst/einvoices/record', input);
export const cancelIrn = (id: string, reasonCode: number, remarks: string) =>
  post<EInvoice>(`/books/gst/einvoices/${id}/cancel`, { reasonCode, remarks });
export const ewayCandidates = (entityId: string, from: string, to: string) =>
  get<EwayCandidate[]>('/books/gst/eway-bills/candidates', { entityId, from, to });
export const ewayJson = (input: EwayInput) => post<JsonExport>('/books/gst/eway-bills/json', input);
export const generateEway = (input: EwayInput) => post<EwayBill>('/books/gst/eway-bills', input);
export const recordEway = (
  input: EwayInput & { ewbNo: string; ewbDate: string; validUntil?: string },
) => post<EwayBill>('/books/gst/eway-bills/record', input);
export const partB = (
  id: string,
  input: { vehicleNo?: string; transporterId?: string; fromPlace: string; reason: string },
) => post<EwayBill>(`/books/gst/eway-bills/${id}/part-b`, input);
export const extendEway = (
  id: string,
  input: { remainingKm: number; fromPlace: string; reason: string },
) => post<EwayBill>(`/books/gst/eway-bills/${id}/extend`, input);
export const cancelEway = (id: string, reasonCode: number, remarks: string) =>
  post<EwayBill>(`/books/gst/eway-bills/${id}/cancel`, { reasonCode, remarks });

// ---------- TDS ----------
export const tdsPayable = (entityId: string, fy: string, quarter?: number, unallocated?: boolean) =>
  get<TdsPayableRow[]>('/books/tds/payable', {
    entityId,
    fy,
    quarter,
    ...(unallocated ? { unallocated: 'true' } : {}),
  });
export const listChallans = (entityId: string, fy: string) =>
  get<TdsChallan[]>('/books/tds/challans', { entityId, fy });
export const createChallan = (input: ChallanInput) =>
  post<TdsChallan>('/books/tds/challans', input);
export const voidChallan = (id: string, reason: string) =>
  post<TdsChallan>(`/books/tds/challans/${id}/void`, { reason });
export const form26q = (entityId: string, fy: string, quarter: number) =>
  get<Form26q>('/books/tds/form26q', { entityId, fy, quarter });
export const import26as = (entityId: string, fy: string, content: string, fileName?: string) =>
  post<Form26asView>('/books/tds/form26as/import', { entityId, fy, content, fileName });
export const list26as = (entityId: string, fy: string) =>
  get<Form26asView>('/books/tds/form26as', { entityId, fy });
export const link26as = (id: string, contactId: string) =>
  post<Form26asView>(`/books/tds/form26as/${id}/link`, { contactId });
export const tcsRegister = (entityId: string, from: string, to: string) =>
  get<TcsRegister>('/books/tds/tcs', { entityId, from, to });
