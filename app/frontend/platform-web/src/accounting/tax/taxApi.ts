import { accountingClient as http } from '../../api/client';
import {
  GstComputation,
  GstComputeInput,
  GstinCheck,
  GstRegistration,
  GstRegistrationInput,
  GstState,
  RecordDeductionInput,
  TaxRate,
  TaxRateInput,
  TaxSettings,
  TdsCertificate,
  TdsCertificateInput,
  TdsComputation,
  DeducteeInput,
  TdsDeduction,
  TdsDeductionPage,
  TdsSection,
  ThresholdRow,
} from './taxTypes';

/** Typed calls to the tax endpoints of accounting-service (`/books/gst`, `/books/taxes`, `/books/tds`). */

const get = async <T>(url: string, params?: object): Promise<T> =>
  (await http.get<T>(url, { params })).data;
const post = async <T>(url: string, body: object = {}): Promise<T> =>
  (await http.post<T>(url, body)).data;
const put = async <T>(url: string, body: object): Promise<T> => (await http.put<T>(url, body)).data;

// ---------- GST ----------
export const gstStates = () => get<GstState[]>('/books/gst/states');
export const validateGstin = (gstin: string, pan?: string | null) =>
  get<GstinCheck>('/books/gst/validate-gstin', { gstin, ...(pan ? { pan } : {}) });
export const listGstRegistrations = (entityId: string) =>
  get<GstRegistration[]>('/books/gst/registrations', { entityId });
export const createGstRegistration = (
  entityId: string,
  input: GstRegistrationInput & { gstin: string; effectiveFrom: string },
) => post<GstRegistration>('/books/gst/registrations', { entityId, ...dropEmpty(input) });
export const updateGstRegistration = (id: string, input: GstRegistrationInput) =>
  put<GstRegistration>(`/books/gst/registrations/${id}`, input);
export const computeGst = (input: GstComputeInput) =>
  post<GstComputation>('/books/gst/compute', input);

// ---------- tax rates ----------
export const listTaxRates = (entityId: string, all = false, asOf?: string) =>
  get<TaxRate[]>('/books/taxes', {
    entityId,
    ...(all ? { all: 'true' } : {}),
    ...(asOf ? { asOf } : {}),
  });
export const createTaxRate = (entityId: string, input: TaxRateInput) =>
  post<TaxRate>('/books/taxes', { entityId, ...input });
export const updateTaxRate = (id: string, input: { name?: string; isActive?: boolean }) =>
  put<TaxRate>(`/books/taxes/${id}`, input);
export const reviseTaxRate = (
  id: string,
  input: { effectiveFrom: string; rateBp: number; cessBp?: number; name?: string },
) => post<TaxRate>(`/books/taxes/${id}/revise`, input);

// ---------- TDS ----------
export const tdsSections = (asOf?: string) =>
  get<TdsSection[]>('/books/tds/sections', asOf ? { asOf } : {});
export const getTaxSettings = (entityId: string) =>
  get<TaxSettings>('/books/tds/settings', { entityId });
export const updateTaxSettings = (input: Partial<TaxSettings> & { entityId: string }) =>
  put<TaxSettings>('/books/tds/settings', input);
export const computeTds = (input: DeducteeInput) =>
  post<TdsComputation>('/books/tds/compute', dropEmpty(input));
export const recordTds = (input: RecordDeductionInput) =>
  post<TdsDeduction>('/books/tds/deductions', dropEmpty(input));
export const reverseTds = (id: string, reason: string) =>
  post<TdsDeduction>(`/books/tds/deductions/${id}/reverse`, { reason });

export interface TdsFilters {
  fy?: string;
  quarter?: number;
  section?: string;
  search?: string;
  status?: 'active' | 'reversed';
  page?: number;
  pageSize?: number;
}
export const listTdsDeductions = (entityId: string, filters: TdsFilters = {}) =>
  get<TdsDeductionPage>('/books/tds/deductions', { entityId, ...dropEmpty(filters) });
export const tdsThresholds = (entityId: string, fy: string) =>
  get<ThresholdRow[]>('/books/tds/thresholds', { entityId, fy });
export const listTdsCertificates = (entityId: string) =>
  get<TdsCertificate[]>('/books/tds/certificates', { entityId });
export const createTdsCertificate = (entityId: string, input: TdsCertificateInput) =>
  post<TdsCertificate>('/books/tds/certificates', { entityId, ...dropEmpty(input) });
export const updateTdsCertificate = (
  id: string,
  input: Partial<TdsCertificateInput> & { isActive?: boolean },
) => put<TdsCertificate>(`/books/tds/certificates/${id}`, input);

/** Drops undefined and empty-string values so optional fields are not sent blank. */
function dropEmpty<T extends object>(input: T): T {
  return Object.fromEntries(
    Object.entries(input).filter(([, value]) => value !== undefined && value !== ''),
  ) as T;
}
