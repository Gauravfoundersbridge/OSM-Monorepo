import { accountingClient as http } from '../../api/client';
import { JournalView } from '../types';
import {
  BankAccount,
  BankAccountInput,
  BankAccountUpdate,
  BankingSettings,
  BankRule,
  BankRuleInput,
  BankTransaction,
  BankTxnTab,
  BulkResult,
  CategoriseInput,
  EntryCandidate,
  ImportInput,
  ImportResult,
  Loan,
  LoanInput,
  LoanPreview,
  MakePaymentInput,
  ManualLineInput,
  ReceivePaymentInput,
  Reconciliation,
  ReconciliationView,
  StatementImport,
  TransactionPage,
  Transfer,
  TransferInput,
  UnmatchResult,
} from './bankingTypes';

/** Typed calls to the B5 banking endpoints. One function per endpoint. */

const get = async <T>(url: string, params?: object): Promise<T> =>
  (await http.get<T>(url, { params })).data;
const post = async <T>(url: string, body: object = {}): Promise<T> =>
  (await http.post<T>(url, body)).data;
const patch = async <T>(url: string, body: object): Promise<T> =>
  (await http.patch<T>(url, body)).data;
const put = async <T>(url: string, body: object): Promise<T> => (await http.put<T>(url, body)).data;
const del = async (url: string): Promise<void> => {
  await http.delete(url);
};
const clean = (filters: object) =>
  Object.fromEntries(Object.entries(filters).filter(([, v]) => v !== undefined && v !== ''));

// ---------- accounts

export const listBankAccounts = (entityId: string) =>
  get<BankAccount[]>('/books/bank-accounts', { entityId });
export const getBankAccount = (id: string) => get<BankAccount>(`/books/bank-accounts/${id}`);
export const createBankAccount = (entityId: string, input: BankAccountInput) =>
  post<BankAccount>('/books/bank-accounts', { entityId, ...input });
export const updateBankAccount = (id: string, input: BankAccountUpdate) =>
  patch<BankAccount>(`/books/bank-accounts/${id}`, input);

// ---------- statements and lines

export const importStatement = (bankAccountId: string, input: ImportInput) =>
  post<ImportResult>(`/books/bank-accounts/${bankAccountId}/statements`, input);
export const listImports = (bankAccountId: string) =>
  get<StatementImport[]>(`/books/bank-accounts/${bankAccountId}/statements`);

export interface TransactionFilters {
  status?: BankTxnTab;
  from?: string;
  to?: string;
  search?: string;
  page?: number;
  pageSize?: number;
}
export const listTransactions = (bankAccountId: string, filters: TransactionFilters = {}) =>
  get<TransactionPage>(`/books/bank-accounts/${bankAccountId}/transactions`, clean(filters));
export const addTransaction = (bankAccountId: string, input: ManualLineInput) =>
  post<BankTransaction>(`/books/bank-accounts/${bankAccountId}/transactions`, input);
export const listEntries = (
  bankAccountId: string,
  filters: { from?: string; to?: string; search?: string } = {},
) => get<EntryCandidate[]>(`/books/bank-accounts/${bankAccountId}/entries`, clean(filters));

// ---------- actions on a line

const line = (id: string, action: string, body: object = {}) =>
  post<BankTransaction>(`/books/bank-transactions/${id}/${action}`, body);
export const getTransaction = (id: string) =>
  get<BankTransaction>(`/books/bank-transactions/${id}`);
export const matchEntries = (id: string, journalLineIds: string[]) =>
  line(id, 'match', { journalLineIds });
export const receivePayment = (id: string, input: ReceivePaymentInput) =>
  line(id, 'receive-payment', input);
export const makePayment = (id: string, input: MakePaymentInput) => line(id, 'make-payment', input);
export const categorise = (id: string, input: CategoriseInput) => line(id, 'categorise', input);
export const transferLine = (
  id: string,
  input: { toBankAccountId: string; counterpartTransactionId?: string },
) => line(id, 'transfer', input);
export const loanEmi = (id: string, input: { loanId: string; installmentNo?: number }) =>
  line(id, 'loan-emi', input);
export const excludeLine = (id: string, reason: string) => line(id, 'exclude', { reason });
export const restoreLine = (id: string) => line(id, 'restore');
export const unmatchLine = (id: string) =>
  post<UnmatchResult>(`/books/bank-transactions/${id}/unmatch`);
export const bulkAction = (input: {
  action: 'apply_rule' | 'exclude';
  ids: string[];
  reason?: string;
}) => post<BulkResult[]>('/books/bank-transactions/bulk', input);

// ---------- reconciliation

export const listReconciliations = (bankAccountId: string) =>
  get<Reconciliation[]>(`/books/bank-accounts/${bankAccountId}/reconciliations`);
export const startReconciliation = (
  bankAccountId: string,
  input: { periodEnd: string; statementClosingPaise: number },
) => post<ReconciliationView>(`/books/bank-accounts/${bankAccountId}/reconciliations`, input);
export const getReconciliation = (id: string) =>
  get<ReconciliationView>(`/books/bank-reconciliations/${id}`);
export const updateReconciliation = (
  id: string,
  input: { ticked?: string[]; statementClosingPaise?: number },
) => patch<ReconciliationView>(`/books/bank-reconciliations/${id}`, input);
export const completeReconciliation = (id: string) =>
  post<ReconciliationView>(`/books/bank-reconciliations/${id}/complete`);
export const undoReconciliation = (id: string, reason: string) =>
  post<ReconciliationView>(`/books/bank-reconciliations/${id}/undo`, { reason });
export const deleteReconciliation = (id: string) => del(`/books/bank-reconciliations/${id}`);

// ---------- rules, transfers, loans, settings

export const listRules = (entityId: string) => get<BankRule[]>('/books/bank-rules', { entityId });
export const createRule = (entityId: string, input: BankRuleInput) =>
  post<BankRule>('/books/bank-rules', { entityId, ...input });
export const updateRule = (id: string, version: number, input: Partial<BankRuleInput>) =>
  patch<BankRule>(`/books/bank-rules/${id}`, { version, ...input });
export const deleteRule = (id: string) => del(`/books/bank-rules/${id}`);

export const listTransfers = (entityId: string) =>
  get<Transfer[]>('/books/bank-transfers', { entityId });
export const createTransfer = (entityId: string, input: TransferInput) =>
  post<JournalView>('/books/bank-transfers', { entityId, ...input });

export const listLoans = (entityId: string) => get<Loan[]>('/books/loans', { entityId });
export const getLoan = (id: string) => get<Loan>(`/books/loans/${id}`);
export const createLoan = (entityId: string, input: LoanInput) =>
  post<Loan>('/books/loans', { entityId, ...input });
export const previewLoan = (entityId: string, input: LoanInput) =>
  post<LoanPreview>('/books/loans/preview', { entityId, ...input });

export const getBankingSettings = (entityId: string) =>
  get<BankingSettings>('/books/banking-settings', { entityId });
export const saveBankingSettings = (entityId: string, input: Partial<BankingSettings>) =>
  put<BankingSettings>('/books/banking-settings', { entityId, ...input });
