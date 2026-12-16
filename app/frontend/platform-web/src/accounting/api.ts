import { accountingClient as http } from '../api/client';
import {
  Account,
  AccountInput,
  AccountTypeOption,
  BulkResult,
  CreateEntityInput,
  FiscalYear,
  GeneralLedger,
  Journal,
  JournalInput,
  JournalStatus,
  JournalTemplate,
  JournalView,
  LegalEntity,
  Page,
  Period,
  PostingException,
  PostingRule,
  RecurringInput,
  RecurringProfile,
  RunSummary,
  TemplateInput,
  TrialBalance,
} from './types';

/** Typed calls to accounting-service `/books/*`. One function per endpoint. */

const get = async <T>(url: string, params?: object): Promise<T> =>
  (await http.get<T>(url, { params })).data;
const post = async <T>(url: string, body: object = {}): Promise<T> =>
  (await http.post<T>(url, body)).data;

// ---------- legal entities ----------
export const listEntities = () => get<LegalEntity[]>('/books/entities');
export const createEntity = (input: CreateEntityInput) =>
  post<LegalEntity>('/books/entities', input);

// ---------- chart of accounts ----------
export const listAccounts = (entityId: string, withBalances = false, asOf?: string) =>
  get<Account[]>('/books/accounts', {
    entityId,
    ...(withBalances ? { withBalances: 'true', asOf } : {}),
  });
export const accountTypes = () => get<AccountTypeOption[]>('/books/ledger/account-types');
export const createAccount = (entityId: string, input: AccountInput) =>
  post<Account>('/books/accounts', { entityId, ...input, parentId: input.parentId || undefined });
export const updateAccount = async (
  id: string,
  version: number,
  changes: Partial<AccountInput> & { isActive?: boolean },
): Promise<Account> =>
  (await http.patch<Account>(`/books/accounts/${id}`, { version, ...changes })).data;
export const deleteAccount = async (id: string): Promise<void> => {
  await http.delete(`/books/accounts/${id}`);
};

// ---------- journals ----------
export interface JournalFilters {
  status?: JournalStatus;
  sourceKind?: string;
  search?: string;
  from?: string;
  to?: string;
  page?: number;
  pageSize?: number;
}
export const listJournals = (entityId: string, filters: JournalFilters = {}) =>
  get<Page<Journal>>('/books/journals', { entityId, ...clean(filters) });
export const getJournal = (id: string) => get<JournalView>(`/books/journals/${id}`);
export const createJournal = (input: JournalInput) => post<JournalView>('/books/journals', input);
export const updateJournal = async (
  id: string,
  version: number,
  input: JournalInput,
): Promise<JournalView> =>
  (await http.put<JournalView>(`/books/journals/${id}`, { ...input, version })).data;
export const deleteJournal = async (id: string): Promise<void> => {
  await http.delete(`/books/journals/${id}`);
};
export const postJournal = (id: string) => post<JournalView>(`/books/journals/${id}/post`);
export const reverseJournal = (id: string, reason: string, date?: string) =>
  post<JournalView>(`/books/journals/${id}/reverse`, { reason, ...(date ? { date } : {}) });
export const cloneJournal = (id: string, journalDate?: string) =>
  post<JournalView>(`/books/journals/${id}/clone`, journalDate ? { journalDate } : {});
export const bulkPostJournals = (ids: string[]) =>
  post<BulkResult[]>('/books/journals/bulk/post', { ids });
export const bulkDeleteJournals = (ids: string[]) =>
  post<BulkResult[]>('/books/journals/bulk/delete', { ids });

// ---------- templates ----------
export const listTemplates = (entityId: string) =>
  get<JournalTemplate[]>('/books/journal-templates', { entityId });
export const createTemplate = (entityId: string, input: TemplateInput) =>
  post<JournalTemplate>('/books/journal-templates', { entityId, ...input });
export const updateTemplate = async (
  id: string,
  version: number,
  input: TemplateInput,
): Promise<JournalTemplate> =>
  (await http.put<JournalTemplate>(`/books/journal-templates/${id}`, { ...input, version })).data;
export const deleteTemplate = async (id: string): Promise<void> => {
  await http.delete(`/books/journal-templates/${id}`);
};
export const applyTemplate = (
  id: string,
  body: {
    journalDate: string;
    amounts?: Array<{ debitPaise: number; creditPaise: number }>;
    post?: boolean;
  },
) => post<JournalView>(`/books/journal-templates/${id}/use`, body);

// ---------- recurring journals ----------
export const listRecurring = (entityId: string) =>
  get<RecurringProfile[]>('/books/recurring-journals', { entityId });
export const getRecurring = (id: string) =>
  get<RecurringProfile>(`/books/recurring-journals/${id}`);
export const createRecurring = (entityId: string, input: RecurringInput) =>
  post<RecurringProfile>('/books/recurring-journals', { entityId, ...input });
export const updateRecurring = async (
  id: string,
  version: number,
  changes: {
    name?: string;
    endDate?: string | null;
    autoPost?: boolean;
    journal?: RecurringInput['journal'];
  },
): Promise<RecurringProfile> =>
  (await http.patch<RecurringProfile>(`/books/recurring-journals/${id}`, { version, ...changes }))
    .data;
export const recurringAction = (id: string, action: 'pause' | 'resume' | 'stop') =>
  post<RecurringProfile>(`/books/recurring-journals/${id}/${action}`);
export const runDueRecurring = (asOf?: string) =>
  post<RunSummary>('/books/recurring-journals/run-due', asOf ? { asOf } : {});

// ---------- periods ----------
export const listFiscalYears = (entityId: string) =>
  get<FiscalYear[]>('/books/fiscal-years', { entityId });
export const createFiscalYear = (entityId: string, containing: string) =>
  post<FiscalYear>('/books/fiscal-years', { entityId, containing });
export const listPeriods = (entityId: string) => get<Period[]>('/books/periods', { entityId });
export const changePeriod = (
  id: string,
  action: 'soft-close' | 'lock' | 'reopen',
  reason?: string,
) => post<Period>(`/books/periods/${id}/${action}`, reason ? { reason } : {});

// ---------- posting engine ----------
export const listExceptions = (
  filters: { status?: string; entityId?: string; page?: number } = {},
) => get<Page<PostingException>>('/books/posting/exceptions', clean(filters));
export const replayException = (id: string, postingDate?: string) =>
  post<{ outcome: string; journalId: string | null; reason?: string }>(
    `/books/posting/exceptions/${id}/replay`,
    postingDate ? { postingDate } : {},
  );
export const ignoreException = (id: string, reason: string) =>
  post<PostingException>(`/books/posting/exceptions/${id}/ignore`, { reason });
export const listRules = (entityId: string) =>
  get<PostingRule[]>('/books/posting/rules', { entityId, includeInactive: 'true' });

// ---------- reports ----------
export const trialBalance = (entityId: string, from: string, to: string) =>
  get<TrialBalance>('/books/reports/trial-balance', { entityId, from, to });
export const generalLedger = (
  entityId: string,
  accountId: string,
  from: string,
  to: string,
  page = 1,
) =>
  get<GeneralLedger>('/books/reports/general-ledger', {
    entityId,
    accountId,
    from,
    to,
    page,
    pageSize: 500,
  });

/** Drops empty filter values so they are not sent as `?status=`. */
function clean<T extends object>(filters: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(filters).filter(
      ([, value]) => value !== undefined && value !== '' && value !== null,
    ),
  ) as Partial<T>;
}
