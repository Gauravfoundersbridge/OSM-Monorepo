/** Shapes of the B5 banking endpoints (accounting-service `src/banking/`). */

export type BankAccountType =
  | 'current'
  | 'savings'
  | 'od'
  | 'cash_credit'
  | 'cash'
  | 'credit_card'
  | 'wallet'
  | 'gateway_nodal';
export type StatementParser = 'generic' | 'hdfc' | 'icici';
export type BankTxnStatus = 'uncategorised' | 'matched' | 'categorised' | 'excluded' | 'transfer';
export type BankTxnTab = 'all' | BankTxnStatus;

export interface CsvMapping {
  date: string;
  narration: string;
  valueDate?: string;
  reference?: string;
  debit?: string;
  credit?: string;
  amount?: string;
  drCr?: string;
  balance?: string;
  dateFormat?: string;
}

export interface BankAccount {
  id: string;
  entityId: string;
  accountId: string;
  name: string;
  bankName: string | null;
  accountNoLast4: string | null;
  ifsc: string | null;
  type: BankAccountType;
  currency: string;
  statementParser: StatementParser;
  csvMapping: CsvMapping | null;
  openingBalancePaise: number;
  openingDate: string | null;
  openingJournalId: string | null;
  lastImportAt: string | null;
  isActive: boolean;
  version: number;
  ledgerCode: string;
  ledgerName: string;
  /** As the statement shows it (for a card: the amount owed). */
  booksBalancePaise: number;
  bankBalancePaise: number | null;
  bankBalanceDate: string | null;
  differencePaise: number | null;
  uncategorisedCount: number;
  feedSource: 'statement upload' | 'manual';
  lastReconciledOn: string | null;
}

export interface BankAccountInput {
  name: string;
  type: BankAccountType;
  bankName?: string;
  accountNoLast4?: string;
  ifsc?: string;
  accountId?: string;
  statementParser?: StatementParser;
  csvMapping?: CsvMapping;
  openingBalancePaise?: number;
  openingDate?: string;
}

export interface BankAccountUpdate {
  version: number;
  name?: string;
  bankName?: string | null;
  accountNoLast4?: string | null;
  ifsc?: string | null;
  statementParser?: StatementParser;
  csvMapping?: CsvMapping | null;
  isActive?: boolean;
  openingBalancePaise?: number;
  openingDate?: string;
}

export interface SuggestionTarget {
  id: string;
  amountPaise: number;
  label: string;
}

export interface Suggestion {
  kind: 'entry' | 'invoice' | 'bill' | 'transfer' | 'loan_emi' | 'rule';
  /** 1.0 reference; 0.9 rule; 0.8 amount and date or name; 0.5 amount only. */
  confidence: number;
  label: string;
  targets: SuggestionTarget[];
  contactId?: string;
  loanId?: string;
  ruleId?: string;
  /** Transfer: the other own account (its line is the target). */
  bankAccountId?: string;
}

export interface LinkedEntry {
  journalLineId: string;
  journalId: string;
  journalNo: string | null;
  label: string;
  amountPaise: number;
}

export interface BankTransaction {
  id: string;
  bankAccountId: string;
  txnDate: string;
  valueDate: string | null;
  narration: string;
  reference: string | null;
  debitPaise: number;
  creditPaise: number;
  balancePaise: number | null;
  source: 'import' | 'manual';
  status: BankTxnStatus;
  action: string | null;
  createdJournalId: string | null;
  documentKind: 'payment_received' | 'payment_made' | 'expense' | null;
  documentId: string | null;
  ruleId: string | null;
  transferTxnId: string | null;
  excludeReason: string | null;
  notes: string | null;
  reconciliationId: string | null;
  reconciledAt: string | null;
  suggestions: Suggestion[];
  linked: LinkedEntry[];
}

export interface TransactionPage {
  items: BankTransaction[];
  total: number;
  page: number;
  pageSize: number;
  counts: Record<BankTxnTab, number>;
}

export interface UnmatchResult extends BankTransaction {
  kept: string[];
}

export interface ImportSampleRow {
  rowNo: number;
  txnDate: string;
  narration: string;
  reference: string | null;
  debitPaise: number;
  creditPaise: number;
  balancePaise: number | null;
}

export interface ImportResult {
  preview: boolean;
  headers: string[];
  headerRow: number;
  sample: ImportSampleRow[];
  rowsRead: number;
  rowsNew: number;
  rowsDuplicate: number;
  rowsBeforeOpening: number;
  rowsSkipped: number;
  problems: string[];
  warnings: string[];
  from: string | null;
  to: string | null;
  closingBalancePaise: number | null;
  importId: string | null;
}

export interface ImportInput {
  fileName: string;
  content: string;
  parser?: StatementParser;
  mapping?: CsvMapping;
  preview?: boolean;
}

export interface StatementImport {
  id: string;
  fileName: string;
  parser: StatementParser;
  rowsTotal: number;
  rowsImported: number;
  rowsDuplicate: number;
  rowsSkipped: number;
  statementFrom: string | null;
  statementTo: string | null;
  closingBalancePaise: number | null;
  problems: string[];
  createdBy: string;
  createdAt: string;
}

export interface EntryCandidate {
  kind: 'entry';
  journalLineId: string;
  journalId: string;
  journalNo: string | null;
  date: string;
  /** Signed as the bank sees it (money in positive). */
  amountPaise: number;
  reference: string | null;
  label: string;
}

export interface ManualLineInput {
  txnDate: string;
  narration: string;
  reference?: string;
  debitPaise?: number;
  creditPaise?: number;
}

export interface Allocation {
  documentId: string;
  amountPaise: number;
}

export interface ReceivePaymentInput {
  customerId: string;
  allocations?: Allocation[];
  bankChargesPaise?: number;
  tdsPaise?: number;
}

export interface MakePaymentInput {
  vendorId: string;
  allocations?: Allocation[];
  bankChargesPaise?: number;
}

export interface CategoriseLine {
  accountId: string;
  amountPaise: number;
  description?: string;
  taxCode?: string;
  hsnSac?: string;
  isService?: boolean;
  itcBlocked?: boolean;
  reverseCharge?: boolean;
}

export interface CategoriseInput {
  lines: CategoriseLine[];
  contactId?: string;
  notes?: string;
}

export interface BulkResult {
  id: string;
  ok: boolean;
  status?: string;
  errors?: string[];
}

export interface RuleConditions {
  narrationContains?: string[];
  narrationPattern?: string;
  minPaise?: number;
  maxPaise?: number;
}

export type RuleAction =
  | {
      kind: 'categorise';
      accountId: string;
      contactId?: string;
      taxCode?: string;
      itcBlocked?: boolean;
      description?: string;
    }
  | { kind: 'transfer'; toBankAccountId: string }
  | { kind: 'match'; documentType: 'invoice' | 'bill' | 'entry' };

export interface BankRule {
  id: string;
  entityId: string;
  bankAccountId: string | null;
  name: string;
  priority: number;
  direction: 'any' | 'debit' | 'credit';
  conditions: RuleConditions;
  action: RuleAction;
  isActive: boolean;
  version: number;
}

export interface BankRuleInput {
  name: string;
  bankAccountId: string | null;
  priority: number;
  direction: 'any' | 'debit' | 'credit';
  conditions: RuleConditions;
  action: RuleAction;
  isActive: boolean;
}

export interface ReconSummary {
  openingPaise: number;
  /** Last reconciled balance + ticked entries; must equal the statement's closing balance. */
  clearedPaise: number;
  differencePaise: number;
  unclearedInPaise: number;
  unclearedOutPaise: number;
  /** Last reconciled balance + every entry up to the period end. */
  booksClosingPaise: number;
}

export interface ReconEntry {
  journalLineId: string;
  journalId: string;
  journalNo: string | null;
  date: string;
  label: string;
  amountPaise: number;
  ticked: boolean;
  bankLine: { id: string; txnDate: string; narration: string } | null;
}

export interface Reconciliation {
  id: string;
  bankAccountId: string;
  periodStart: string;
  periodEnd: string;
  statementClosingPaise: number;
  clearedPaise: number;
  booksClosingPaise: number;
  status: 'draft' | 'completed' | 'undone';
  isOpening: boolean;
  ticked: string[];
  completedBy: string | null;
  completedAt: string | null;
  undoneBy: string | null;
  undoneAt: string | null;
  undoReason: string | null;
  createdBy: string;
  createdAt: string;
}

export interface ReconciliationView extends Reconciliation {
  bankAccountName: string;
  isCard: boolean;
  statementClosingAsShownPaise: number;
  summary: ReconSummary;
  entries: ReconEntry[];
  uncategorisedLines: number;
}

export interface Transfer {
  journalId: string;
  journalNo: string;
  date: string;
  narration: string;
  referenceNo: string | null;
  amountPaise: number;
  status: string;
}

export interface TransferInput {
  fromBankAccountId: string;
  toBankAccountId: string;
  date: string;
  amountPaise: number;
  referenceNo?: string;
  notes?: string;
}

export interface LoanInstallment {
  id?: string;
  installmentNo: number;
  dueDate: string;
  emiPaise: number;
  principalPaise: number;
  interestPaise: number;
  balanceAfterPaise: number;
  status?: 'due' | 'paid';
  paidOn?: string | null;
  bankTransactionId?: string | null;
  journalId?: string | null;
}

export interface Loan {
  id: string;
  entityId: string;
  name: string;
  lender: string | null;
  loanAccountId: string;
  interestAccountId: string;
  bankAccountId: string | null;
  principalPaise: number;
  annualRateBp: number;
  tenureMonths: number;
  firstEmiDate: string;
  emiPaise: number;
  disbursedOn: string | null;
  disbursementJournalId: string | null;
  status: 'active' | 'closed';
  notes: string | null;
  loanAccountName: string;
  interestAccountName: string;
  bankAccountName: string | null;
  installments: LoanInstallment[];
  paidCount: number;
  outstandingPrincipalPaise: number;
  interestPaidPaise: number;
  nextDue: LoanInstallment | null;
}

export interface LoanInput {
  name: string;
  lender?: string;
  principalPaise: number;
  annualRateBp: number;
  tenureMonths: number;
  firstEmiDate: string;
  emiPaise?: number;
  bankAccountId?: string;
  disbursedOn?: string;
  loanAccountId?: string;
  interestAccountId?: string;
  notes?: string;
}

export interface LoanPreview {
  emiPaise: number;
  installments: LoanInstallment[];
}

export interface BankingSettings {
  amountTolerancePaise: number;
  dateWindowDays: number;
}
