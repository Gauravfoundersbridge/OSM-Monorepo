/** Shapes returned by accounting-service `/books/*` (see docs/accounting/01-ledger-core.md). */

export type AccountGroup = 'asset' | 'liability' | 'equity' | 'income' | 'expense';

export interface AccountTypeOption {
  value: string;
  label: string;
  group: AccountGroup;
}

export interface LegalEntity {
  id: string;
  name: string;
  legalName: string;
  entityType: string;
  pan: string | null;
  cin: string | null;
  stateCode: string;
  baseCurrency: string;
  fyStartMonth: number;
  booksBeginDate: string;
  isActive: boolean;
}

export interface CreateEntityInput {
  name: string;
  legalName: string;
  pan?: string;
  stateCode: string;
  booksBeginDate: string;
}

export interface Account {
  id: string;
  entityId: string;
  code: string;
  name: string;
  accountType: string;
  parentId: string | null;
  schedule3Line: string | null;
  isControl: boolean;
  controlKind: string | null;
  currency: string | null;
  isBank: boolean;
  isActive: boolean;
  isSystem: boolean;
  systemKey: string | null;
  description: string | null;
  version: number;
  /** Present with `withBalances=true`; debit-positive. */
  balancePaise?: number;
}

export interface AccountInput {
  code: string;
  name: string;
  accountType: string;
  parentId?: string | null;
  description?: string;
}

export type JournalStatus = 'draft' | 'posted' | 'reversed';
export type JournalSource =
  | 'manual'
  | 'automatic'
  | 'reversal'
  | 'opening'
  | 'invoice'
  | 'bill'
  | 'payment'
  | 'receipt'
  | 'recurring';

export interface Journal {
  id: string;
  entityId: string;
  journalNo: string | null;
  journalDate: string;
  type: string;
  sourceKind: JournalSource;
  sourceId: string | null;
  eventId: string | null;
  eventType: string | null;
  postingRuleId: string | null;
  ruleVersion: number | null;
  narration: string | null;
  referenceNo: string | null;
  notes: string | null;
  currency: string;
  totalDebitPaise: number;
  totalCreditPaise: number;
  status: JournalStatus;
  reversalOfId: string | null;
  reversedById: string | null;
  reversalReason: string | null;
  isLatePosting: boolean;
  postedAt: string | null;
  postedBy: string | null;
  createdBy: string;
  createdAt: string;
  version: number;
}

export interface JournalLine {
  id: string;
  lineNo: number;
  accountId: string;
  accountCode: string;
  accountName: string;
  debitPaise: number;
  creditPaise: number;
  description: string | null;
  partyId: string | null;
  subLedgerKind: string | null;
  subLedgerId: string | null;
}

export interface JournalView extends Journal {
  lines: JournalLine[];
}

export interface LineInput {
  accountId: string;
  debitPaise: number;
  creditPaise: number;
  description?: string;
}

export interface JournalInput {
  entityId: string;
  journalDate: string;
  narration?: string;
  referenceNo?: string;
  notes?: string;
  lines: LineInput[];
  post?: boolean;
}

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface BulkResult {
  id: string;
  ok: boolean;
  journalNo?: string | null;
  error?: string;
}

export type PeriodStatus = 'open' | 'soft_closed' | 'locked';

export interface FiscalYear {
  id: string;
  name: string;
  startDate: string;
  endDate: string;
}

export interface Period {
  id: string;
  fiscalYearId: string;
  name: string;
  periodStart: string;
  periodEnd: string;
  status: PeriodStatus;
  statusChangedBy: string | null;
  statusChangedAt: string | null;
}

export interface PostingException {
  id: string;
  entityId: string | null;
  eventId: string;
  eventType: string;
  reason: string;
  detail: string;
  status: 'open' | 'resolved' | 'ignored';
  attempts: number;
  journalId: string | null;
  resolvedBy: string | null;
  resolution: string | null;
  createdAt: string;
}

export interface PostingRule {
  id: string;
  eventType: string;
  name: string;
  priority: number;
  conditions: Record<string, unknown>;
  template: {
    narration?: string;
    lines: Array<{ account: string; side: string; amount: string | string[] }>;
  };
  version: number;
  effectiveFrom: string;
  effectiveTo: string | null;
  isActive: boolean;
}

export interface TemplateLine extends LineInput {
  description?: string;
}

export interface JournalTemplate {
  id: string;
  entityId: string;
  name: string;
  narration: string | null;
  referenceNo: string | null;
  notes: string | null;
  lines: TemplateLine[];
  isActive: boolean;
  version: number;
}

export interface TemplateInput {
  name: string;
  narration?: string;
  referenceNo?: string;
  notes?: string;
  lines: TemplateLine[];
}

export type Frequency = 'daily' | 'weekly' | 'monthly' | 'quarterly' | 'half_yearly' | 'yearly';
export type RecurringStatus = 'active' | 'paused' | 'stopped' | 'completed';

export interface RecurringRun {
  id: string;
  runDate: string;
  outcome: 'posted' | 'draft' | 'failed';
  journalId: string | null;
  message: string | null;
}

export interface RecurringProfile {
  id: string;
  entityId: string;
  name: string;
  template: {
    narration?: string | null;
    referenceNo?: string | null;
    notes?: string | null;
    lines: TemplateLine[];
  };
  frequency: Frequency;
  every: number;
  startDate: string;
  endDate: string | null;
  nextRunDate: string | null;
  lastRunDate: string | null;
  runsCount: number;
  autoPost: boolean;
  status: RecurringStatus;
  lastError: string | null;
  version: number;
  runs?: RecurringRun[];
}

export interface RecurringInput {
  name: string;
  frequency: Frequency;
  every: number;
  startDate: string;
  endDate?: string;
  autoPost: boolean;
  journal: { narration?: string; referenceNo?: string; notes?: string; lines: TemplateLine[] };
}

export interface RunSummary {
  profiles: number;
  posted: number;
  drafts: number;
  failed: number;
}

export interface TrialBalanceRow {
  accountId: string;
  code: string;
  name: string;
  accountType: string;
  group: AccountGroup;
  parentId: string | null;
  openingDebitPaise: number;
  openingCreditPaise: number;
  debitPaise: number;
  creditPaise: number;
  closingDebitPaise: number;
  closingCreditPaise: number;
}

export interface TrialBalance {
  entityId: string;
  from: string;
  to: string;
  rows: TrialBalanceRow[];
  totals: Omit<
    TrialBalanceRow,
    'accountId' | 'code' | 'name' | 'accountType' | 'group' | 'parentId'
  >;
  balanced: boolean;
}

export interface LedgerRow {
  journalId: string;
  journalNo: string;
  journalDate: string;
  sourceKind: string;
  narration: string | null;
  description: string | null;
  subLedgerKind: string | null;
  subLedgerId: string | null;
  debitPaise: number;
  creditPaise: number;
  balancePaise: number;
}

export interface GeneralLedger {
  account: { id: string; code: string; name: string; accountType: string };
  from: string;
  to: string;
  openingPaise: number;
  closingPaise: number;
  totalDebitPaise: number;
  totalCreditPaise: number;
  rows: LedgerRow[];
  total: number;
  page: number;
  pageSize: number;
}
