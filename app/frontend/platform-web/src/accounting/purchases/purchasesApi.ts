import { accountingClient as http } from '../../api/client';
import { fetchFile } from '../documents/documentsApi';
import { RefundInput } from '../receivables/receivableTypes';
import {
  BillAllocation,
  BillInput,
  BillPage,
  BillTab,
  BillView,
  ExpenseInput,
  ExpensePage,
  ExpenseView,
  Page,
  PayableApplication,
  PaymentMade,
  PaymentMadeInput,
  PaymentMadeView,
  PaymentRun,
  PaymentRunInput,
  PaymentRunView,
  PoPage,
  PoTab,
  PurchaseOrderInput,
  PurchaseOrderView,
  PurchaseSettings,
  Receive,
  ReceiveInput,
  ReceiveView,
  VendorCredit,
  VendorCreditInput,
  VendorCreditTab,
  VendorCreditView,
  VendorCreditsAvailable,
} from './purchaseTypes';

/** Typed calls to the B4 purchase endpoints. One function per endpoint. */

const get = async <T>(url: string, params?: object): Promise<T> =>
  (await http.get<T>(url, { params })).data;
const post = async <T>(url: string, body: object = {}): Promise<T> =>
  (await http.post<T>(url, body)).data;
const patch = async <T>(url: string, body: object): Promise<T> =>
  (await http.patch<T>(url, body)).data;
const del = async (url: string): Promise<void> => {
  await http.delete(url);
};
const clean = (entityId: string, filters: object) => ({
  entityId,
  ...Object.fromEntries(Object.entries(filters).filter(([, v]) => v !== undefined && v !== '')),
});

export interface ListFilters<T extends string = string> {
  status?: T;
  vendorId?: string;
  search?: string;
  from?: string;
  to?: string;
  page?: number;
  pageSize?: number;
}

// ---------- purchase orders ----------

export const listPurchaseOrders = (entityId: string, f: ListFilters<PoTab> = {}) =>
  get<PoPage>('/books/purchase-orders', clean(entityId, f));
export const getPurchaseOrder = (id: string) =>
  get<PurchaseOrderView>(`/books/purchase-orders/${id}`);
export const createPurchaseOrder = (entityId: string, input: PurchaseOrderInput) =>
  post<PurchaseOrderView>('/books/purchase-orders', { entityId, ...input });
export const updatePurchaseOrder = (id: string, version: number, input: PurchaseOrderInput) =>
  patch<PurchaseOrderView>(`/books/purchase-orders/${id}`, { version, ...input });
export const deletePurchaseOrder = (id: string) => del(`/books/purchase-orders/${id}`);
export const purchaseOrderAction = (
  id: string,
  action: 'issue' | 'close' | 'reopen' | 'cancel',
  note?: string,
) => post<PurchaseOrderView>(`/books/purchase-orders/${id}/${action}`, note ? { note } : {});
export const receivePurchaseOrder = (
  id: string,
  body: { date?: string; lines?: Array<{ lineId: string; quantity: number }> },
) => post<ReceiveView>(`/books/purchase-orders/${id}/receive`, body);
export const billPurchaseOrder = (
  id: string,
  body: { billNo: string; date?: string; lines?: Array<{ lineId: string; quantity: number }> },
) => post<BillView>(`/books/purchase-orders/${id}/convert-to-bill`, body);

// ---------- goods received ----------

export const listReceives = (
  entityId: string,
  f: ListFilters<'posted' | 'void'> & { purchaseOrderId?: string; unbilled?: 'true' } = {},
) => get<Page<Receive>>('/books/purchase-receives', clean(entityId, f));
export const getReceive = (id: string) => get<ReceiveView>(`/books/purchase-receives/${id}`);
export const createReceive = (entityId: string, input: ReceiveInput) =>
  post<ReceiveView>('/books/purchase-receives', { entityId, ...input });
export const voidReceive = (id: string, reason: string) =>
  post<ReceiveView>(`/books/purchase-receives/${id}/void`, { reason });

// ---------- bills ----------

export const listBills = (
  entityId: string,
  f: ListFilters<BillTab> & { dueBy?: string; msme?: 'true' } = {},
) => get<BillPage>('/books/bills', clean(entityId, f));
export const getBill = (id: string) => get<BillView>(`/books/bills/${id}`);
export const createBill = (entityId: string, input: BillInput) =>
  post<BillView>('/books/bills', { entityId, ...input });
export const updateBill = (id: string, version: number, input: BillInput) =>
  patch<BillView>(`/books/bills/${id}`, { version, ...input });
export const deleteBill = (id: string) => del(`/books/bills/${id}`);
export const postBill = (id: string, accept?: { varianceNote: string }) =>
  post<BillView>(`/books/bills/${id}/post`, accept ? { acceptVariance: true, ...accept } : {});
export const voidBill = (id: string, reason: string) =>
  post<BillView>(`/books/bills/${id}/void`, { reason });

// ---------- vendor credits ----------

export const listVendorCredits = (entityId: string, f: ListFilters<VendorCreditTab> = {}) =>
  get<Page<VendorCredit & { vendorName: string }>>('/books/vendor-credits', clean(entityId, f));
export const getVendorCredit = (id: string) => get<VendorCreditView>(`/books/vendor-credits/${id}`);
export const createVendorCredit = (entityId: string, input: VendorCreditInput) =>
  post<VendorCreditView>('/books/vendor-credits', { entityId, ...input });
export const updateVendorCredit = (id: string, version: number, input: VendorCreditInput) =>
  patch<VendorCreditView>(`/books/vendor-credits/${id}`, { version, ...input });
export const deleteVendorCredit = (id: string) => del(`/books/vendor-credits/${id}`);
export const postVendorCredit = (id: string) =>
  post<VendorCreditView>(`/books/vendor-credits/${id}/post`);
export const applyVendorCredit = (id: string, allocations: BillAllocation[], date?: string) =>
  post<VendorCreditView>(`/books/vendor-credits/${id}/apply`, {
    allocations,
    ...(date ? { date } : {}),
  });
export const refundVendorCredit = (id: string, input: RefundInput) =>
  post<VendorCreditView>(`/books/vendor-credits/${id}/refund`, input);
export const voidVendorCredit = (id: string, reason: string) =>
  post<VendorCreditView>(`/books/vendor-credits/${id}/void`, { reason });

// ---------- payments made ----------

export const listPaymentsMade = (
  entityId: string,
  f: ListFilters<'all' | 'posted' | 'void' | 'unapplied'> = {},
) => get<Page<PaymentMade>>('/books/payments-made', clean(entityId, f));
export const getPaymentMade = (id: string) => get<PaymentMadeView>(`/books/payments-made/${id}`);
export const createPaymentMade = (entityId: string, input: PaymentMadeInput) =>
  post<PaymentMadeView>('/books/payments-made', { entityId, ...input });
export const applyPaymentMade = (id: string, allocations: BillAllocation[], date?: string) =>
  post<PaymentMadeView>(`/books/payments-made/${id}/apply`, {
    allocations,
    ...(date ? { date } : {}),
  });
export const refundPaymentMade = (id: string, input: RefundInput) =>
  post<PaymentMadeView>(`/books/payments-made/${id}/refund`, input);
export const voidPaymentMade = (id: string, reason: string) =>
  post<PaymentMadeView>(`/books/payments-made/${id}/void`, { reason });
export const undoPayableApplication = (id: string, date?: string) =>
  post<PayableApplication>(`/books/payable-applications/${id}/undo`, date ? { date } : {});
export const vendorCreditsAvailable = (entityId: string, vendorId: string) =>
  get<VendorCreditsAvailable>('/books/vendor-credits-available', { entityId, vendorId });

// ---------- expenses ----------

export const listExpenses = (
  entityId: string,
  f: ListFilters<'posted' | 'void'> & { expenseAccountId?: string } = {},
) => get<ExpensePage>('/books/expenses', clean(entityId, f));
export const getExpense = (id: string) => get<ExpenseView>(`/books/expenses/${id}`);
export const createExpense = (entityId: string, input: ExpenseInput) =>
  post<ExpenseView>('/books/expenses', { entityId, ...input });
export const voidExpense = (id: string, reason: string) =>
  post<ExpenseView>(`/books/expenses/${id}/void`, { reason });

// ---------- payment runs ----------

export const listPaymentRuns = (entityId: string, f: { status?: string; page?: number } = {}) =>
  get<Page<PaymentRun>>('/books/payment-runs', clean(entityId, f));
export const getPaymentRun = (id: string) => get<PaymentRunView>(`/books/payment-runs/${id}`);
export const createPaymentRun = (entityId: string, input: PaymentRunInput) =>
  post<PaymentRunView>('/books/payment-runs', { entityId, ...input });
export const approvePaymentRun = (id: string) =>
  post<PaymentRunView>(`/books/payment-runs/${id}/approve`);
export const payPaymentRun = (id: string, body: { date?: string; referenceNo?: string }) =>
  post<PaymentRunView>(`/books/payment-runs/${id}/pay`, body);
export const cancelPaymentRun = (id: string, reason: string) =>
  post<PaymentRunView>(`/books/payment-runs/${id}/cancel`, { reason });
export const paymentRunBankFile = (id: string) =>
  fetchFile(`/books/payment-runs/${id}/bank-file`, undefined, 'bank-file.csv');

// ---------- settings ----------

export const getPurchaseSettings = (entityId: string) =>
  get<PurchaseSettings>('/books/purchase-settings', { entityId });
export const savePurchaseSettings = async (entityId: string, input: Partial<PurchaseSettings>) =>
  (await http.put<PurchaseSettings>('/books/purchase-settings', { entityId, ...input })).data;
