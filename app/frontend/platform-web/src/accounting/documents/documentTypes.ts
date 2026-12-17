/** Books B3e: PDFs, statements, sending, reminders, import/export (accounting-service). */

export type Channel = 'email' | 'whatsapp';
export type MessageStatus = 'queued' | 'sent' | 'failed';
export type TemplateKey =
  | 'invoice'
  | 'credit_note'
  | 'estimate'
  | 'sales_order'
  | 'challan'
  | 'payment_receipt'
  | 'statement'
  | 'reminder';
/** Which PDF endpoint a document uses. */
export type PdfResource = 'invoices' | 'credit-notes' | 'sales-documents' | 'payments-received';

export interface MessageDraft {
  channel: Channel;
  to: string[];
  subject: string;
  body: string;
  documentNo: string | null;
  customerId: string;
  customerName: string;
}

export interface SendInput {
  entityId: string;
  channel: Channel;
  documentKind: TemplateKey;
  /** The document; for a statement, the customer. */
  documentId: string;
  periodFrom?: string;
  periodTo?: string;
  to?: string[];
  cc?: string[];
  subject?: string;
  body?: string;
  attachPdf?: boolean;
}

export interface OutboundMessage {
  id: string;
  channel: Channel;
  to: string[];
  cc: string[];
  subject: string;
  body: string;
  /** `report`: a scheduled report (B8a); its id is the report file's. */
  documentKind: TemplateKey | 'report';
  documentId: string;
  documentNo: string | null;
  customerId: string | null;
  attachPdf: boolean;
  periodFrom: string | null;
  periodTo: string | null;
  reminderRuleId: string | null;
  status: MessageStatus;
  provider: string;
  error: string | null;
  sentAt: string | null;
  createdBy: string;
  createdAt: string;
}

export interface MessagePage {
  items: OutboundMessage[];
  total: number;
  page: number;
  pageSize: number;
}

export interface MessageTemplateView {
  key: TemplateKey;
  subject: string;
  body: string;
  isDefault: boolean;
  fields: string[];
}

export interface ReminderRule {
  id: string;
  name: string;
  daysOffset: number;
  isActive: boolean;
  version: number;
  label: string;
}

export type ReminderOutcome = 'queued' | 'sent' | 'failed' | 'no_contact';

export interface ReminderLogEntry {
  id: string;
  ruleId: string;
  ruleName: string;
  remindedOn: string;
  outcome: ReminderOutcome;
  messageId: string | null;
  note: string | null;
}

export interface ReminderRunSummary {
  queued: number;
  noContact: number;
  failed: number;
}

export type StatementEntryType = 'invoice' | 'payment' | 'credit_note' | 'refund' | 'write_off';

export interface StatementRow {
  date: string;
  type: StatementEntryType;
  number: string;
  detail: string;
  debitPaise: number;
  creditPaise: number;
  documentId: string;
  balancePaise: number;
}

export interface Statement {
  from: string;
  to: string;
  customerId: string;
  customerName: string;
  customerEmail: string | null;
  openingPaise: number;
  rows: StatementRow[];
  invoicedPaise: number;
  receivedPaise: number;
  closingPaise: number;
  /** [bucket label, paise], from Current to Over 45 days. */
  ageing: Array<[string, number]>;
  unusedCreditsPaise: number;
}

export type ExportKind = 'invoices' | 'payments' | 'credit_notes' | 'customers' | 'items';
export type ImportKind = 'customers' | 'items';

export interface ImportRowResult {
  row: number;
  name: string;
  problems: string[];
}

export interface ImportResult {
  kind: ImportKind;
  total: number;
  valid: number;
  invalid: number;
  rows: ImportRowResult[];
  created: number;
  fileProblems: string[];
}
