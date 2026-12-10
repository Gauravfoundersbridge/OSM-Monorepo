/**
 * Message templates for sending documents and reminders (B3e). Plain text with {{field}}
 * placeholders; only the fields listed for a template may be used.
 */

export const TEMPLATE_KEYS = [
  'invoice',
  'credit_note',
  'estimate',
  'sales_order',
  'challan',
  'payment_receipt',
  'statement',
  'reminder',
] as const;
export type TemplateKey = (typeof TEMPLATE_KEYS)[number];

const COMMON = ['customerName', 'companyName'];
export const TEMPLATE_FIELDS: Record<TemplateKey, string[]> = {
  invoice: [...COMMON, 'documentNo', 'date', 'amount', 'balance', 'dueDate'],
  credit_note: [...COMMON, 'documentNo', 'date', 'amount'],
  estimate: [...COMMON, 'documentNo', 'date', 'amount', 'expiryDate'],
  sales_order: [...COMMON, 'documentNo', 'date', 'amount'],
  challan: [...COMMON, 'documentNo', 'date'],
  payment_receipt: [...COMMON, 'documentNo', 'date', 'amount'],
  statement: [...COMMON, 'periodFrom', 'periodTo', 'balance'],
  reminder: [...COMMON, 'documentNo', 'date', 'amount', 'balance', 'dueDate', 'daysOverdue'],
};

export interface MessageTemplate {
  subject: string;
  body: string;
}

const SIGN_OFF = '\n\nRegards,\n{{companyName}}';
export const DEFAULT_TEMPLATES: Record<TemplateKey, MessageTemplate> = {
  invoice: {
    subject: 'Invoice {{documentNo}} from {{companyName}}',
    body: `Dear {{customerName}},\n\nPlease find attached invoice {{documentNo}} dated {{date}} for {{amount}}. The balance of {{balance}} is due on {{dueDate}}.${SIGN_OFF}`,
  },
  credit_note: {
    subject: 'Credit note {{documentNo}} from {{companyName}}',
    body: `Dear {{customerName}},\n\nPlease find attached credit note {{documentNo}} dated {{date}} for {{amount}}.${SIGN_OFF}`,
  },
  estimate: {
    subject: 'Estimate {{documentNo}} from {{companyName}}',
    body: `Dear {{customerName}},\n\nPlease find attached estimate {{documentNo}} for {{amount}}, valid until {{expiryDate}}.${SIGN_OFF}`,
  },
  sales_order: {
    subject: 'Sales order {{documentNo}} from {{companyName}}',
    body: `Dear {{customerName}},\n\nPlease find attached our confirmation of your order, {{documentNo}}, for {{amount}}.${SIGN_OFF}`,
  },
  challan: {
    subject: 'Delivery challan {{documentNo}} from {{companyName}}',
    body: `Dear {{customerName}},\n\nPlease find attached delivery challan {{documentNo}} dated {{date}}.${SIGN_OFF}`,
  },
  payment_receipt: {
    subject: 'Payment received: {{documentNo}}',
    body: `Dear {{customerName}},\n\nThank you for your payment of {{amount}} on {{date}}. The receipt {{documentNo}} is attached.${SIGN_OFF}`,
  },
  statement: {
    subject: 'Statement of account from {{companyName}}',
    body: `Dear {{customerName}},\n\nPlease find attached your statement for {{periodFrom}} to {{periodTo}}. The balance due is {{balance}}.${SIGN_OFF}`,
  },
  reminder: {
    subject: 'Payment reminder: invoice {{documentNo}}',
    body: `Dear {{customerName}},\n\nThis is a reminder that {{balance}} on invoice {{documentNo}} dated {{date}} was due on {{dueDate}} ({{daysOverdue}} days ago). Please ignore this if you have already paid.${SIGN_OFF}`,
  },
};

const PLACEHOLDER = /\{\{\s*([a-zA-Z]+)\s*\}\}/g;

/** Placeholders a template uses that its key does not offer. */
export function unknownFields(key: TemplateKey, template: MessageTemplate): string[] {
  const allowed = new Set(TEMPLATE_FIELDS[key]);
  const used = [...`${template.subject}\n${template.body}`.matchAll(PLACEHOLDER)].map((m) => m[1]);
  return [...new Set(used.filter((f) => !allowed.has(f)))];
}

/** Fills the placeholders; a missing value prints as empty. */
export function renderTemplate(
  template: MessageTemplate,
  values: Record<string, string | number | null | undefined>,
): MessageTemplate {
  const fill = (text: string) =>
    text.replace(PLACEHOLDER, (_m, field: string) => {
      const v = values[field];
      return v === null || v === undefined ? '' : String(v);
    });
  return {
    subject: fill(template.subject)
      .replace(/[\r\n]+/g, ' ')
      .trim(),
    body: fill(template.body),
  };
}
