import { BadgeTone } from '../../shared/ui';
import {
  Channel,
  ExportKind,
  ImportKind,
  MessageStatus,
  ReminderOutcome,
  StatementEntryType,
  TemplateKey,
} from './documentTypes';

export const CHANNEL_LABELS: Record<Channel, string> = { email: 'Email', whatsapp: 'WhatsApp' };

export const MESSAGE_STATUS_LABELS: Record<MessageStatus, string> = {
  queued: 'Queued',
  sent: 'Sent',
  failed: 'Failed',
};
export const MESSAGE_STATUS_TONES: Record<MessageStatus, BadgeTone> = {
  queued: 'info',
  sent: 'success',
  failed: 'danger',
};

export const OUTCOME_LABELS: Record<ReminderOutcome, string> = {
  queued: 'Queued',
  sent: 'Sent',
  failed: 'Failed',
  no_contact: 'No email address',
};
export const OUTCOME_TONES: Record<ReminderOutcome, BadgeTone> = {
  queued: 'info',
  sent: 'success',
  failed: 'danger',
  no_contact: 'warning',
};

export const TEMPLATE_LABELS: Record<TemplateKey, string> = {
  invoice: 'Invoice',
  credit_note: 'Credit note',
  estimate: 'Estimate',
  sales_order: 'Sales order',
  challan: 'Delivery challan',
  payment_receipt: 'Payment receipt',
  statement: 'Customer statement',
  reminder: 'Payment reminder',
};

export const STATEMENT_TYPE_LABELS: Record<StatementEntryType, string> = {
  invoice: 'Invoice',
  payment: 'Payment received',
  credit_note: 'Credit note',
  refund: 'Refund',
  write_off: 'Write-off',
};

export const EXPORT_LABELS: Record<ExportKind, string> = {
  invoices: 'Invoices',
  payments: 'Payments received',
  credit_notes: 'Credit notes',
  customers: 'Customers',
  items: 'Items',
};
/** Exports that are lists of documents and take a date range. */
export const DATED_EXPORTS: ExportKind[] = ['invoices', 'payments', 'credit_notes'];

export const IMPORT_LABELS: Record<ImportKind, string> = { customers: 'Customers', items: 'Items' };

/** Sending-log label of a message's document kind (scheduled reports included). */
export function messageKindLabel(kind: TemplateKey | 'report'): string {
  return kind === 'report' ? 'Scheduled report' : TEMPLATE_LABELS[kind];
}

/** Where the screen for a sent document is. Statements open the customer; reports, the schedules. */
export function documentPath(kind: TemplateKey | 'report', documentId: string): string {
  if (kind === 'report') return '/accounting/reports/schedules';
  const base: Record<TemplateKey, string> = {
    invoice: '/accounting/invoices',
    reminder: '/accounting/invoices',
    credit_note: '/accounting/credit-notes',
    estimate: '/accounting/estimates',
    sales_order: '/accounting/sales-orders',
    challan: '/accounting/delivery-challans',
    payment_receipt: '/accounting/payments-received',
    statement: '/accounting/customers',
  };
  return `${base[kind]}/${documentId}`;
}

/** Same wording as the service: "3 days before due", "On the due date", "7 days overdue". */
export function ruleLabel(daysOffset: number): string {
  if (daysOffset === 0) return 'On the due date';
  const n = Math.abs(daysOffset);
  return daysOffset < 0
    ? `${n} day${n > 1 ? 's' : ''} before due`
    : `${n} day${n > 1 ? 's' : ''} overdue`;
}

/** "a@x.com, b@y.com; c@z.com" or one per line → trimmed list without blanks or repeats. */
export function splitRecipients(text: string): string[] {
  return [
    ...new Set(
      text
        .split(/[,;\n]+/)
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  ];
}

/** File name from `Content-Disposition: inline; filename="INV-26-27-00001.pdf"`. */
export function fileNameFrom(disposition: string | undefined, fallback: string): string {
  const match = disposition?.match(/filename\*?=(?:UTF-8'')?"?([^";]+)"?/i);
  return match ? decodeURIComponent(match[1].trim()) : fallback;
}

/** Largest CSV the service takes (1 MB). */
export const MAX_IMPORT_BYTES = 1024 * 1024;

/** Statement periods offered as quick choices (dates as YYYY-MM-DD, `today` in India). */
export function statementPresets(
  today: string,
): Array<{ label: string; from: string; to: string }> {
  const y = +today.slice(0, 4);
  const m = +today.slice(5, 7);
  const pad = (n: number) => String(n).padStart(2, '0');
  const fyStart = m >= 4 ? y : y - 1;
  const lastMonth = m === 1 ? { y: y - 1, m: 12 } : { y, m: m - 1 };
  const lastDay = new Date(Date.UTC(lastMonth.y, lastMonth.m, 0)).getUTCDate();
  return [
    { label: 'This month', from: `${y}-${pad(m)}-01`, to: today },
    {
      label: 'Last month',
      from: `${lastMonth.y}-${pad(lastMonth.m)}-01`,
      to: `${lastMonth.y}-${pad(lastMonth.m)}-${pad(lastDay)}`,
    },
    { label: 'This financial year', from: `${fyStart}-04-01`, to: today },
    { label: 'Last financial year', from: `${fyStart - 1}-04-01`, to: `${fyStart}-03-31` },
  ];
}

/** "1 row", "3 rows"; `many` defaults to `one` + "s". */
export function count(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}
