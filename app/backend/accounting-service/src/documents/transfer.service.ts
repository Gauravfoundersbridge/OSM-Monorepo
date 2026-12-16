import { Injectable } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate, ValidationError } from 'class-validator';
import { EntityManager } from 'typeorm';
import { BusinessRulesException } from '../common/books-errors';
import { OrgContext } from '../common/org-context.service';
import { savepoint } from '../common/savepoint';
import { CreateContactDto, CreateItemDto } from '../contacts/contacts.dto';
import { ContactsService } from '../contacts/contacts.service';
import { GST_TREATMENTS } from '../contacts/contacts.entities';
import { ItemsService } from '../contacts/items.service';
import { readCsv, rupees, toCsv } from './csv';

export const EXPORT_KINDS = ['invoices', 'payments', 'credit_notes', 'customers', 'items'] as const;
export type ExportKind = (typeof EXPORT_KINDS)[number];
export const IMPORT_KINDS = ['customers', 'items'] as const;
export type ImportKind = (typeof IMPORT_KINDS)[number];

export interface ImportRowResult {
  /** Line in the file (the header is line 1). */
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
  /** Saved rows (0 for a preview). */
  created: number;
  /** Problems with the file itself (size, broken lines). */
  fileProblems: string[];
}

/** Column headers of the import templates (matched without case or punctuation). */
export const IMPORT_COLUMNS: Record<ImportKind, string[]> = {
  customers: [
    'Display Name',
    'Company Name',
    'GST Treatment',
    'GSTIN',
    'PAN',
    'Email',
    'Phone',
    'Place of Supply',
    'Address Line 1',
    'Address Line 2',
    'City',
    'State Code',
    'Pincode',
    'Payment Terms Days',
    'Credit Limit',
    'Is Vendor',
  ],
  items: [
    'Name',
    'Type',
    'SKU',
    'Unit',
    'HSN/SAC',
    'Tax Code',
    'Selling Price',
    'Sales Description',
    'Purchase Price',
  ],
};

class Rollback extends Error {}

/** CSV export of lists and CSV import of customers and items (B3e). */
@Injectable()
export class TransferService {
  constructor(
    private readonly orgContext: OrgContext,
    private readonly contacts: ContactsService,
    private readonly items: ItemsService,
  ) {}

  // ---------- export ----------

  export(org: string, kind: ExportKind, q: { entityId: string; from?: string; to?: string }) {
    return this.orgContext.run(org, async (manager) => {
      const text = await this.exportIn(manager, org, kind, q);
      return { text, fileName: `${kind}-${q.from ?? 'all'}-to-${q.to ?? 'today'}.csv` };
    });
  }

  private async exportIn(
    manager: EntityManager,
    org: string,
    kind: ExportKind,
    q: { entityId: string; from?: string; to?: string },
  ): Promise<string> {
    const params = [org, q.entityId, q.from ?? '0001-01-01', q.to ?? '9999-12-31'];
    switch (kind) {
      case 'invoices': {
        const rows = await manager.query(
          `SELECT i.invoice_no, i.invoice_date::text d, i.due_date::text due, c.display_name, i.customer_gstin,
                  i.place_of_supply, i.gst_treatment, i.status, i.reference_no, i.taxable_paise, i.cgst_paise,
                  i.sgst_paise, i.igst_paise, i.cess_paise, i.round_off_paise, i.total_paise, i.balance_paise, i.source
             FROM books.invoices i JOIN books.contacts c ON c.id = i.customer_id
            WHERE i.organisation_id = $1 AND i.entity_id = $2 AND i.status <> 'draft'
              AND i.invoice_date BETWEEN $3 AND $4 ORDER BY i.invoice_date, i.invoice_no`,
          params,
        );
        return toCsv(
          [
            'Invoice No',
            'Date',
            'Due Date',
            'Customer',
            'Customer GSTIN',
            'Place of Supply',
            'GST Treatment',
            'Status',
            'Reference',
            'Taxable',
            'CGST',
            'SGST',
            'IGST',
            'Cess',
            'Round Off',
            'Total',
            'Balance',
            'Source',
          ],
          rows.map((r: Record<string, string>) => [
            r.invoice_no,
            r.d,
            r.due,
            r.display_name,
            r.customer_gstin,
            r.place_of_supply,
            r.gst_treatment,
            r.status,
            r.reference_no,
            rupees(+r.taxable_paise),
            rupees(+r.cgst_paise),
            rupees(+r.sgst_paise),
            rupees(+r.igst_paise),
            rupees(+r.cess_paise),
            rupees(+r.round_off_paise),
            rupees(+r.total_paise),
            rupees(+r.balance_paise),
            r.source,
          ]),
        );
      }
      case 'payments': {
        const rows = await manager.query(
          `SELECT p.payment_no, p.payment_date::text d, c.display_name, p.mode, p.reference_no, p.amount_paise,
                  p.bank_charges_paise, p.tds_paise, p.applied_paise, p.refunded_paise, p.unapplied_paise, p.status
             FROM books.payments_received p JOIN books.contacts c ON c.id = p.customer_id
            WHERE p.organisation_id = $1 AND p.entity_id = $2 AND p.payment_date BETWEEN $3 AND $4
            ORDER BY p.payment_date, p.payment_no`,
          params,
        );
        return toCsv(
          [
            'Payment No',
            'Date',
            'Customer',
            'Mode',
            'Reference',
            'Amount',
            'Bank Charges',
            'TDS',
            'Applied',
            'Refunded',
            'Unused',
            'Status',
          ],
          rows.map((r: Record<string, string>) => [
            r.payment_no,
            r.d,
            r.display_name,
            r.mode,
            r.reference_no,
            rupees(+r.amount_paise),
            rupees(+r.bank_charges_paise),
            rupees(+r.tds_paise),
            rupees(+r.applied_paise),
            rupees(+r.refunded_paise),
            rupees(+r.unapplied_paise),
            r.status,
          ]),
        );
      }
      case 'credit_notes': {
        const rows = await manager.query(
          `SELECT n.credit_note_no, n.credit_note_date::text d, c.display_name, n.reason, n.original_invoice_no,
                  n.taxable_paise, n.cgst_paise, n.sgst_paise, n.igst_paise, n.cess_paise, n.total_paise, n.balance_paise, n.status
             FROM books.credit_notes n JOIN books.contacts c ON c.id = n.customer_id
            WHERE n.organisation_id = $1 AND n.entity_id = $2 AND n.status <> 'draft'
              AND n.credit_note_date BETWEEN $3 AND $4 ORDER BY n.credit_note_date, n.credit_note_no`,
          params,
        );
        return toCsv(
          [
            'Credit Note No',
            'Date',
            'Customer',
            'Reason',
            'Against Invoice',
            'Taxable',
            'CGST',
            'SGST',
            'IGST',
            'Cess',
            'Total',
            'Credit Left',
            'Status',
          ],
          rows.map((r: Record<string, string>) => [
            r.credit_note_no,
            r.d,
            r.display_name,
            r.reason,
            r.original_invoice_no,
            rupees(+r.taxable_paise),
            rupees(+r.cgst_paise),
            rupees(+r.sgst_paise),
            rupees(+r.igst_paise),
            rupees(+r.cess_paise),
            rupees(+r.total_paise),
            rupees(+r.balance_paise),
            r.status,
          ]),
        );
      }
      case 'customers': {
        const rows = await manager.query(
          `SELECT c.display_name, c.company_name, c.gst_treatment, c.gstin, c.pan, c.email, c.phone, c.place_of_supply,
                  c.billing_address, c.payment_terms_days, c.credit_limit_paise, c.is_vendor, c.is_active,
                  COALESCE((SELECT sum(i.balance_paise) FROM books.invoices i WHERE i.customer_id = c.id AND i.status = 'posted'), 0) AS receivable
             FROM books.contacts c WHERE c.organisation_id = $1 AND c.entity_id = $2 AND c.is_customer
            ORDER BY c.display_name`,
          params.slice(0, 2),
        );
        return toCsv(
          [...IMPORT_COLUMNS.customers, 'Active', 'Receivable'],
          rows.map((r: Record<string, never>) => {
            const a = (r.billing_address ?? {}) as Record<string, string>;
            return [
              r.display_name,
              r.company_name,
              r.gst_treatment,
              r.gstin,
              r.pan,
              r.email,
              r.phone,
              r.place_of_supply,
              a.line1,
              a.line2,
              a.city,
              a.stateCode,
              a.pincode,
              r.payment_terms_days,
              r.credit_limit_paise === null ? null : rupees(Number(r.credit_limit_paise)),
              r.is_vendor,
              r.is_active,
              rupees(Number(r.receivable)),
            ];
          }),
        );
      }
      case 'items': {
        const rows = await manager.query(
          `SELECT name, item_type, sku, unit, hsn_sac, tax_code, sales_price_paise, sales_description, purchase_price_paise, is_active
             FROM books.items WHERE organisation_id = $1 AND entity_id = $2 ORDER BY name`,
          params.slice(0, 2),
        );
        return toCsv(
          [...IMPORT_COLUMNS.items, 'Active'],
          rows.map((r: Record<string, string | null>) => [
            r.name,
            r.item_type,
            r.sku,
            r.unit,
            r.hsn_sac,
            r.tax_code,
            r.sales_price_paise === null ? null : rupees(Number(r.sales_price_paise)),
            r.sales_description,
            r.purchase_price_paise === null ? null : rupees(Number(r.purchase_price_paise)),
            r.is_active === null ? null : Boolean(r.is_active),
          ]),
        );
      }
    }
  }

  // ---------- import ----------

  /** The blank CSV with the right headers (and one example line). */
  template(kind: ImportKind): { text: string; fileName: string } {
    const example: Record<ImportKind, string[]> = {
      customers: [
        'Nykaa Retail',
        'Nykaa E-Retail Pvt Ltd',
        'registered',
        '07AAPFU0939F1ZX',
        '',
        'accounts@example.com',
        '9876543210',
        '07',
        'Plot 4, Okhla',
        '',
        'New Delhi',
        '07',
        '110020',
        '30',
        '500000',
        'No',
      ],
      items: [
        'Face Serum 30ml',
        'goods',
        'FS-30',
        'pcs',
        '33049910',
        'GST18',
        '499',
        'Vitamin C face serum',
        '220',
      ],
    };
    return {
      text: toCsv(IMPORT_COLUMNS[kind], [example[kind]]),
      fileName: `${kind}-import-template.csv`,
    };
  }

  /**
   * Checks every row with the same rules as the screens, by creating it inside a transaction.
   * A preview always rolls back; a real import saves the good rows only when asked to skip
   * the bad ones, and otherwise saves nothing while any row has a problem.
   */
  async import(
    org: string,
    kind: ImportKind,
    input: { entityId: string; csv: string; commit: boolean; skipInvalid?: boolean },
    actor: string,
  ): Promise<ImportResult> {
    const parsed = readCsv(input.csv);
    const result: ImportResult = {
      kind,
      total: parsed.rows.length,
      valid: 0,
      invalid: 0,
      rows: [],
      created: 0,
      fileProblems: parsed.problems,
    };
    if (!parsed.rows.length && !parsed.problems.length)
      result.fileProblems.push('The file has no rows');
    const required = kind === 'customers' ? ['displayname', 'gsttreatment'] : ['name', 'type'];
    const headers = Object.keys(parsed.rows[0] ?? {});
    for (const h of required)
      if (parsed.rows.length && !headers.includes(h))
        result.fileProblems.push(
          `Missing column "${IMPORT_COLUMNS[kind].find((c) => c.toLowerCase().replace(/[^a-z0-9]/g, '') === h)}"`,
        );
    if (result.fileProblems.length) return result;

    try {
      await this.orgContext.run(org, async (manager) => {
        for (const [i, raw] of parsed.rows.entries()) {
          const line = i + 2;
          const built =
            kind === 'customers' ? customerDto(raw, input.entityId) : itemDto(raw, input.entityId);
          const checked = await validated(built.dto, kind, built.flagged);
          const problems = [...built.problems, ...checked.problems];
          if (!problems.length) {
            try {
              await savepoint<unknown>(manager, (m) =>
                checked.dto instanceof CreateContactDto
                  ? this.contacts.createIn(m, org, checked.dto, actor)
                  : this.items.createIn(m, org, checked.dto, actor),
              );
            } catch (error) {
              const e = error as { problems?: string[]; message: string };
              problems.push(...(e.problems ?? [e.message.replace(/^[a-z_.]+: /, '')]));
            }
          }
          result.rows.push({ row: line, name: built.name, problems });
          if (problems.length) result.invalid += 1;
          else result.valid += 1;
        }
        const save = input.commit && (result.invalid === 0 || input.skipInvalid);
        if (!save) throw new Rollback();
        result.created = result.valid;
      });
    } catch (error) {
      if (!(error instanceof Rollback)) throw error;
    }
    if (input.commit && !result.created && result.invalid)
      throw new BusinessRulesException('import.invalid', [
        `${result.invalid} of ${result.total} rows have problems; nothing was imported. Fix them, or import only the good rows.`,
        ...result.rows
          .filter((r) => r.problems.length)
          .slice(0, 20)
          .map((r) => `Line ${r.row} (${r.name || 'no name'}): ${r.problems.join('; ')}`),
      ]);
    return result;
  }
}

// ---------- row mapping ----------

const TREATMENT_WORDS: Record<string, string> = {
  registeredbusiness: 'registered',
  regular: 'registered',
  b2b: 'registered',
  unregisteredbusiness: 'unregistered',
  consumer: 'consumer',
  b2c: 'consumer',
  overseas: 'overseas',
  export: 'overseas',
  sezunit: 'sez',
  sezdeveloper: 'sez',
  deemedexport: 'deemed_export',
};

function yes(value: string | undefined): boolean | undefined {
  if (!value) return undefined;
  return ['yes', 'y', 'true', '1'].includes(value.toLowerCase());
}

function paise(value: string | undefined, label: string, problems: string[]): number | undefined {
  if (!value) return undefined;
  const clean = value.replace(/[₹,\s]/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(clean)) {
    problems.push(`${label} "${value}" is not an amount in rupees`);
    return undefined;
  }
  return Math.round(Number(clean) * 100);
}

function customerDto(r: Record<string, string>, entityId: string) {
  const problems: string[] = [];
  const word = (r.gsttreatment ?? '').toLowerCase().replace(/[^a-z_]/g, '');
  const treatment = (GST_TREATMENTS as readonly string[]).includes(word)
    ? word
    : TREATMENT_WORDS[word.replace(/_/g, '')];
  if (r.gsttreatment && !treatment)
    problems.push(`GST treatment "${r.gsttreatment}" is not one of ${GST_TREATMENTS.join(', ')}`);
  const terms = r.paymenttermsdays ? Number(r.paymenttermsdays) : undefined;
  if (r.paymenttermsdays && !Number.isInteger(terms))
    problems.push('Payment terms days must be a whole number');
  const address = {
    line1: r.addressline1 || undefined,
    line2: r.addressline2 || undefined,
    city: r.city || undefined,
    stateCode: r.statecode ? r.statecode.padStart(2, '0') : undefined,
    pincode: r.pincode || undefined,
  };
  const hasAddress = Object.values(address).some(Boolean);
  const isVendor = yes(r.isvendor);
  // Fields reported above in the file's own words: the API's check would only repeat them.
  const flagged = [
    ...(r.gsttreatment && !treatment ? ['gstTreatment'] : []),
    ...(r.paymenttermsdays && !Number.isInteger(terms) ? ['paymentTermsDays'] : []),
  ];
  return {
    name: r.displayname ?? '',
    problems,
    flagged,
    dto: {
      entityId,
      displayName: r.displayname ?? '',
      companyName: r.companyname || undefined,
      gstTreatment: treatment ?? r.gsttreatment,
      gstin: r.gstin ? r.gstin.toUpperCase() : undefined,
      pan: r.pan ? r.pan.toUpperCase() : undefined,
      email: r.email || undefined,
      phone: r.phone || undefined,
      placeOfSupply: r.placeofsupply ? r.placeofsupply.padStart(2, '0') : undefined,
      billingAddress: hasAddress ? address : undefined,
      shippingAddress: hasAddress ? address : undefined,
      paymentTermsDays: terms,
      creditLimitPaise: paise(r.creditlimit, 'Credit limit', problems),
      isCustomer: true,
      isVendor: isVendor ?? false,
      source: 'import',
    } as Record<string, unknown>,
  };
}

function itemDto(r: Record<string, string>, entityId: string) {
  const problems: string[] = [];
  const type = (r.type ?? '').toLowerCase();
  const taxCode = r.taxcode
    ? r.taxcode
        .toUpperCase()
        .replace(/^(\d+(\.\d+)?)%?$/, 'GST$1')
        .replace('.', '_')
    : undefined;
  const purchase = paise(r.purchaseprice, 'Purchase price', problems);
  return {
    name: r.name ?? '',
    problems,
    flagged: [] as string[],
    dto: {
      entityId,
      itemType:
        type === 'service' || type === 'services'
          ? 'service'
          : type === 'goods' || type === 'product'
            ? 'goods'
            : r.type,
      name: r.name ?? '',
      sku: r.sku || undefined,
      unit: r.unit || undefined,
      hsnSac: r.hsnsac || undefined,
      taxCode,
      salesPricePaise: paise(r.sellingprice, 'Selling price', problems),
      salesDescription: r.salesdescription || undefined,
      isPurchasable: purchase !== undefined,
      purchasePricePaise: purchase,
      source: 'import',
    } as Record<string, unknown>,
  };
}

/** CSV column for each checked field, so problems name what the person sees in the file. */
const COLUMN_NAMES: Record<string, string> = {
  displayName: 'Display Name',
  companyName: 'Company Name',
  gstTreatment: 'GST Treatment',
  gstin: 'GSTIN',
  pan: 'PAN',
  email: 'Email',
  phone: 'Phone',
  placeOfSupply: 'Place of Supply',
  'billingAddress.line1': 'Address Line 1',
  'billingAddress.line2': 'Address Line 2',
  'billingAddress.city': 'City',
  'billingAddress.stateCode': 'State Code',
  'billingAddress.pincode': 'Pincode',
  paymentTermsDays: 'Payment Terms Days',
  creditLimitPaise: 'Credit Limit',
  itemType: 'Type',
  name: 'Name',
  sku: 'SKU',
  unit: 'Unit',
  hsnSac: 'HSN/SAC',
  taxCode: 'Tax Code',
  salesPricePaise: 'Selling Price',
  salesDescription: 'Sales Description',
  purchasePricePaise: 'Purchase Price',
};

/** Every failed check, nested ones (the address) included, as "<path>: <message>". */
function flatten(errors: ValidationError[], parent = ''): Array<[string, string]> {
  return errors.flatMap((e) => {
    const path = parent ? `${parent}.${e.property}` : e.property;
    return [
      ...Object.values(e.constraints ?? {}).map((m): [string, string] => [path, m]),
      ...flatten(e.children ?? [], path),
    ];
  });
}

/**
 * The same field checks (and type conversion) the API runs on a request body. Messages name
 * the CSV column; fields in `flagged` were already reported and are skipped. The shipping
 * address is a copy of the billing one, so only the billing address is reported.
 */
async function validated(
  plain: Record<string, unknown>,
  kind: ImportKind,
  flagged: string[] = [],
): Promise<{ dto: CreateContactDto | CreateItemDto; problems: string[] }> {
  const dto =
    kind === 'customers'
      ? plainToInstance(CreateContactDto, plain)
      : plainToInstance(CreateItemDto, plain);
  const errors = await validate(dto, { whitelist: true });
  const problems = flatten(errors)
    .filter(([path]) => !flagged.includes(path) && !path.startsWith('shippingAddress'))
    .map(([path, message]) => {
      const leaf = path.split('.').pop()!;
      const column = COLUMN_NAMES[path] ?? path;
      return message.startsWith(leaf)
        ? column + message.slice(leaf.length)
        : `${column}: ${message}`;
    });
  return { dto, problems: [...new Set(problems)] };
}
