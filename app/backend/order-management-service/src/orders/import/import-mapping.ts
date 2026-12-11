import { looksLikeLegacyXls, readXlsx } from '../../common/xlsx/xlsx';
import { parseCsv } from './csv';
import { CsvRecord, ORDER_CSV_COLUMNS, OrderCsvColumn, REQUIRED_COLUMNS } from './order-csv';

/** Target field (template column) → column header in the uploaded file (spec §5.4 mapping template). */
export type ImportMapping = Partial<Record<OrderCsvColumn, string>>;

/** A file read into a header row and data rows; `line` is the 1-based line/row in the file. */
export interface ImportTable {
  columns: string[];
  rows: { line: number; cells: string[] }[];
}

/**
 * File readers by extension (CSV, Excel .xlsx — approved by the client 11 Dec 2026, read by our own
 * dependency-free reader). Everything downstream works on `ImportTable`.
 */
const READERS: Record<string, (content: Buffer) => ImportTable> = {
  csv: (content) => {
    if (looksLikeLegacyXls(content) || content.readUInt32LE(0) === 0x04034b50)
      throw new SyntaxError('This is an Excel file: upload it with the .xlsx extension');
    const rows = parseCsv(content.toString('utf8'));
    return { columns: (rows[0]?.cells ?? []).map((cell) => cell.trim()), rows: rows.slice(1) };
  },
  xlsx: (content) => {
    const rows = readXlsx(content);
    return { columns: (rows[0]?.cells ?? []).map((cell) => cell.trim()), rows: rows.slice(1) };
  },
};

/** Excel files are kept base64 in the job's text column; CSV stays plain text (older jobs). */
const STORED_BINARY_PREFIX = 'base64:';

export function storeImportContent(fileName: string, content: Buffer): string {
  return importFileExtension(fileName) === 'csv'
    ? content.toString('utf8')
    : STORED_BINARY_PREFIX + content.toString('base64');
}

export function loadImportContent(stored: string): Buffer {
  return stored.startsWith(STORED_BINARY_PREFIX)
    ? Buffer.from(stored.slice(STORED_BINARY_PREFIX.length), 'base64')
    : Buffer.from(stored, 'utf8');
}

export const SUPPORTED_IMPORT_EXTENSIONS = Object.keys(READERS);

export function importFileExtension(fileName: string): string {
  return /\.([a-z0-9]+)$/i.exec(fileName)?.[1]?.toLowerCase() ?? '';
}

/** Throws SyntaxError (unreadable file) or RangeError (unsupported type). */
export function readImportTable(fileName: string, content: Buffer): ImportTable {
  const extension = importFileExtension(fileName);
  if (extension === 'xls')
    throw new RangeError(
      'Old Excel format (.xls) is not supported. Save the file as .xlsx and upload again',
    );
  const reader = READERS[extension];
  if (!reader)
    throw new RangeError(
      `Unsupported file type. Upload a ${SUPPORTED_IMPORT_EXTENSIONS.map((e) => `.${e}`).join(' or ')} file`,
    );
  return reader(content);
}

/** "Lineitem SKU", "lineitem_sku" and "lineitem-sku" all normalise to "lineitemsku". */
export const normaliseHeader = (header: string): string =>
  header.toLowerCase().replace(/[^a-z0-9]/g, '');

/**
 * Common export headers per target field: Shopify order export, Amazon order report (flat file),
 * Unicommerce sale-order export, and generic spellings. Earlier aliases win.
 */
export const HEADER_ALIASES: Record<OrderCsvColumn, string[]> = {
  order_number: [
    'Name', // Shopify (#1001)
    'amazon-order-id',
    'Display Order Code', // Unicommerce
    'Sale Order Code',
    'Order Number',
    'Order No',
    'Order ID',
    'Order Code',
    'Reference Code',
  ],
  channel_order_id: ['Channel Order Id', 'Marketplace Order Id', 'Id', 'merchant-order-id'],
  order_date: [
    'Created at',
    'purchase-date',
    'Order Date as dd/mm/yyyy hh:MM:ss',
    'Order Date',
    'Date',
  ],
  payment_mode: ['Payment Method', 'payment-method', 'Payment Mode', 'Payment Type', 'Payment'],
  customer_name: [
    'Shipping Name',
    'recipient-name',
    'Shipping Address Name',
    'Customer Name',
    'buyer-name',
    'Billing Name',
  ],
  customer_phone: [
    'Shipping Phone',
    'ship-phone-number',
    'Shipping Address Phone',
    'buyer-phone-number',
    'Phone',
    'Mobile',
    'Phone Number',
    'Contact Number',
  ],
  customer_email: ['Email', 'buyer-email', 'Notification Email', 'Customer Email', 'Email ID'],
  address_line1: [
    'Shipping Address1',
    'Shipping Street',
    'ship-address-1',
    'Shipping Address Line 1',
    'Address Line 1',
    'Address 1',
    'Address',
  ],
  address_line2: [
    'Shipping Address2',
    'ship-address-2',
    'Shipping Address Line 2',
    'Address Line 2',
    'Address 2',
  ],
  landmark: ['Landmark', 'ship-address-3'],
  city: ['Shipping City', 'ship-city', 'Shipping Address City', 'City'],
  state: [
    'Shipping Province Name',
    'Shipping Province',
    'ship-state',
    'Shipping Address State',
    'State',
  ],
  pincode: [
    'Shipping Zip',
    'ship-postal-code',
    'Shipping Address Pincode',
    'Pin Code',
    'Pincode',
    'Postal Code',
    'Zip',
    'Zip Code',
  ],
  shipping_amount: [
    'Shipping',
    'shipping-price',
    'Shipping Charges',
    'Shipping Charge',
    'Shipping Amount',
  ],
  order_discount: ['Discount Amount', 'Order Discount', 'Discount'],
  notes: ['Notes', 'Note', 'Remarks', 'Comments'],
  sku: ['Lineitem sku', 'Item SKU Code', 'Seller SKU', 'Product SKU', 'SKU Code', 'SKU'],
  item_name: [
    'Lineitem name',
    'product-name',
    'Item Type Name',
    'Product Name',
    'Item Name',
    'Title',
    'Product',
  ],
  hsn_code: ['HSN Code', 'HSN', 'HSN/SAC'],
  quantity: [
    'Lineitem quantity',
    'quantity-purchased',
    'Quantity Ordered',
    'Qty',
    'Quantity',
    'Units',
  ],
  unit_price: ['Lineitem price', 'Selling Price', 'item-price', 'Unit Price', 'Price', 'Rate'],
  line_discount: ['Lineitem discount', 'item-promotion-discount', 'Item Discount', 'Line Discount'],
  tax_rate: ['Tax Rate', 'GST Rate', 'Tax %', 'GST %', 'Tax Percentage'],
  weight_grams: ['Weight (g)', 'Weight in grams', 'Weight Grams', 'Item Weight', 'Weight'],
};

/**
 * Suggests a mapping: first exact template names (order_number, sku, ...), then aliases in
 * order. A file column is suggested for at most one target.
 */
export function suggestMapping(columns: string[]): ImportMapping {
  const byKey = new Map<string, string>();
  for (const column of columns) {
    const key = normaliseHeader(column);
    if (key && !byKey.has(key)) byKey.set(key, column);
  }
  const used = new Set<string>();
  const mapping: ImportMapping = {};
  const take = (target: OrderCsvColumn, candidate: string): boolean => {
    const column = byKey.get(normaliseHeader(candidate));
    if (!column || used.has(column)) return false;
    mapping[target] = column;
    used.add(column);
    return true;
  };
  for (const target of ORDER_CSV_COLUMNS) take(target, target);
  for (const target of ORDER_CSV_COLUMNS) {
    if (mapping[target]) continue;
    HEADER_ALIASES[target].some((alias) => take(target, alias));
  }
  return mapping;
}

/** Problems with a mapping against the file's columns; empty when it can run. */
export function mappingProblems(mapping: ImportMapping, columns: string[]): string[] {
  const problems: string[] = [];
  const known = new Set<string>(ORDER_CSV_COLUMNS);
  const present = new Set(columns);
  for (const [target, column] of Object.entries(mapping)) {
    if (!known.has(target)) problems.push(`Unknown field "${target}"`);
    else if (column && !present.has(column))
      problems.push(`Column "${column}" mapped to ${target} is not in the file`);
  }
  for (const target of REQUIRED_COLUMNS)
    if (!mapping[target]) problems.push(`Choose a column for ${target}`);
  return problems;
}

/** Keeps only known targets with a non-empty column name. */
export function cleanMapping(input: unknown): ImportMapping {
  const mapping: ImportMapping = {};
  if (!input || typeof input !== 'object' || Array.isArray(input)) return mapping;
  for (const [target, column] of Object.entries(input as Record<string, unknown>)) {
    if (typeof column === 'string' && column.trim())
      mapping[target as OrderCsvColumn] = column.trim();
  }
  return mapping;
}

const PAYMENT_ALIASES: [RegExp, string][] = [
  [/\bcod\b|cash on delivery|^cash$/i, 'cod'],
  // Gateway names as Shopify/WooCommerce export them ("Shopify Payments", "Razorpay Secure (UPI, Cards…)").
  [
    /prepaid|^paid$|online|upi|card|net ?banking|wallet|shopify payments|razorpay|payu|cashfree|paytm|phonepe|stripe|paypal|ccavenue|simpl|snapmint/i,
    'prepaid',
  ],
  [/^(credit|on credit|net \d+)$/i, 'credit'],
];

/** "06/12/2026 14:05:00" (Unicommerce dd/mm/yyyy) and "2026-12-06 10:15:00 +0530" (Shopify) → ISO. */
export function normaliseDate(value: string): string {
  const text = value.trim();
  const dmy = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(
    text,
  );
  if (dmy) {
    const [, d, m, y, hh = '0', mm = '0', ss = '0'] = dmy;
    const pad = (n: string) => n.padStart(2, '0');
    // Indian exports are local time (IST).
    return `${y}-${pad(m)}-${pad(d)}T${pad(hh)}:${pad(mm)}:${pad(ss)}+05:30`;
  }
  const spaced = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}(?::\d{2})?)(?: ?([+-]\d{2}):?(\d{2}))?$/.exec(
    text,
  );
  if (spaced) {
    const [, date, time, tzh, tzm] = spaced;
    return `${date}T${time}${tzh ? `${tzh}:${tzm}` : ''}`;
  }
  return text;
}

/** Applies a mapping to data rows and normalises payment mode and date values from other exports. */
export function applyMapping(
  table: ImportTable,
  mapping: ImportMapping,
): { line: number; record: CsvRecord }[] {
  const indexes = Object.entries(mapping)
    .map(([target, column]) => [target, table.columns.indexOf(column ?? '')] as const)
    .filter(([, index]) => index >= 0);
  return table.rows.map((row) => {
    const record: CsvRecord = {};
    for (const [target, index] of indexes)
      record[target as OrderCsvColumn] = row.cells[index] ?? '';
    const payment = record.payment_mode?.trim();
    if (payment) {
      const match = PAYMENT_ALIASES.find(([pattern]) => pattern.test(payment));
      if (match) record.payment_mode = match[1];
    }
    if (record.order_date?.trim()) record.order_date = normaliseDate(record.order_date);
    if (record.order_number) record.order_number = record.order_number.trim().replace(/^#/, '');
    return { line: row.line, record };
  });
}

/** Turns per-order messages ("item 2: quantity must ...", "pincode must ...") into per-row errors. */
export function toRowErrors(
  lines: number[],
  messages: string[],
): { row: number; field: string; message: string }[] {
  return messages.map((message) => {
    const item = /^item (\d+): (\w+)/.exec(message);
    if (item) return { row: lines[Number(item[1]) - 1] ?? lines[0], field: item[2], message };
    const field = /^(\w+) /.exec(message)?.[1];
    return {
      row: lines[0],
      field: field && (ORDER_CSV_COLUMNS as readonly string[]).includes(field) ? field : 'order',
      message,
    };
  });
}
