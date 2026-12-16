import { writeXlsx } from '../../common/xlsx/xlsx';
import { parseCsv } from './csv';
/** Column order of the downloadable template. One row per line item; rows sharing order_number form one order. */
export const ORDER_CSV_COLUMNS = [
  'order_number',
  'channel_order_id',
  'order_date',
  'payment_mode',
  'customer_name',
  'customer_phone',
  'customer_email',
  'address_line1',
  'address_line2',
  'landmark',
  'city',
  'state',
  'pincode',
  'shipping_amount',
  'order_discount',
  'notes',
  'sku',
  'item_name',
  'hsn_code',
  'quantity',
  'unit_price',
  'line_discount',
  'tax_rate',
  'weight_grams',
] as const;

export type OrderCsvColumn = (typeof ORDER_CSV_COLUMNS)[number];
export const REQUIRED_COLUMNS: OrderCsvColumn[] = [
  'order_number',
  'payment_mode',
  'customer_name',
  'customer_phone',
  'address_line1',
  'city',
  'state',
  'pincode',
  'sku',
  'item_name',
  'quantity',
  'unit_price',
];

export const ORDER_CSV_TEMPLATE = [
  ORDER_CSV_COLUMNS.join(','),
  'WEB-1001,,2026-12-06,cod,Asha Verma,9876543210,asha@example.com,12 MG Road,Flat 4B,Near City Mall,Pune,Maharashtra,411001,60,0,Leave at gate,MUG-1,Ceramic mug,6912,2,250,0,18,350',
  'WEB-1001,,2026-12-06,cod,Asha Verma,9876543210,asha@example.com,12 MG Road,Flat 4B,Near City Mall,Pune,Maharashtra,411001,60,0,Leave at gate,CAP-1,Cotton cap,6505,1,199,20,12,120',
  'WEB-1002,,2026-12-06,prepaid,Rahul Nair,9123456789,,"22, Residency Road",,,Bengaluru,Karnataka,560025,0,0,,TSHIRT-M,T-shirt (M),6109,1,499,0,5,250',
  '',
].join('\r\n');

export type CsvRecord = Partial<Record<OrderCsvColumn, string>>;

const optional = (value: string | undefined): string | undefined => {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
};

/** Numbers stay raw strings when not numeric so class-validator reports them instead of silently becoming NaN/0. */
const number = (value: string | undefined): number | string | undefined => {
  const trimmed = optional(value);
  if (trimmed === undefined) return undefined;
  const parsed = Number(trimmed.replace(/,/g, ''));
  return Number.isFinite(parsed) ? parsed : trimmed;
};

/** A rupee cell → paise; non-numeric text is kept so validation reports it. */
const paiseCell = (value: string | undefined): number | string | undefined => {
  const parsed = number(value);
  return typeof parsed === 'number' ? Math.round(parsed * 100) : parsed;
};

/** Builds the create-order payload (before validation) from the rows of one order. Amounts in the CSV are rupees. */
export function toCreateOrderPayload(records: CsvRecord[]): Record<string, unknown> {
  const first = records[0];
  return {
    orderNo: optional(first.order_number),
    channel: 'csv',
    // Re-uploading the same file returns the existing order instead of failing.
    channelOrderId: optional(first.channel_order_id) ?? optional(first.order_number),
    orderDate: optional(first.order_date),
    paymentMode: optional(first.payment_mode)?.toLowerCase(),
    customerName: optional(first.customer_name),
    customerPhone: optional(first.customer_phone)?.replace(/[\s-]/g, ''),
    customerEmail: optional(first.customer_email),
    shippingAddress: {
      line1: optional(first.address_line1),
      line2: optional(first.address_line2),
      landmark: optional(first.landmark),
      city: optional(first.city),
      state: optional(first.state),
      pincode: optional(first.pincode),
    },
    shippingChargedPaise: paiseCell(first.shipping_amount),
    discountPaise: paiseCell(first.order_discount),
    notes: optional(first.notes),
    lines: records.map((record) => ({
      sku: optional(record.sku),
      title: optional(record.item_name),
      hsnCode: optional(record.hsn_code),
      qty: number(record.quantity),
      unitPricePaise: paiseCell(record.unit_price),
      discountPaise: paiseCell(record.line_discount),
      taxRate: number(record.tax_rate),
      weightG: number(record.weight_grams),
    })),
  };
}

/** API field → CSV column, so import errors name the column the user typed in. */
export const CSV_FIELD_NAMES: [RegExp, string][] = [
  [/^item (\d+): discountPaise/, 'item $1: line_discount'],
  [/^item (\d+): unitPricePaise/, 'item $1: unit_price'],
  [/^item (\d+): qty/, 'item $1: quantity'],
  [/^item (\d+): title/, 'item $1: item_name'],
  [/^item (\d+): weightG/, 'item $1: weight_grams'],
  [/^item (\d+): taxRate/, 'item $1: tax_rate'],
  [/^item (\d+): hsnCode/, 'item $1: hsn_code'],
  [/^shippingChargedPaise/, 'shipping_amount'],
  [/^discountPaise/, 'order_discount'],
  [/^orderNo/, 'order_number'],
  [/^orderDate/, 'order_date'],
  [/^paymentMode/, 'payment_mode'],
  [/^customerName/, 'customer_name'],
  [/^customerPhone/, 'customer_phone'],
  [/^customerEmail/, 'customer_email'],
  [/^shippingAddress\.line1/, 'address_line1'],
  [/^shippingAddress\.(\w+)/, '$1'],
];

export const toCsvFieldNames = (message: string): string =>
  CSV_FIELD_NAMES.reduce((text, [pattern, name]) => text.replace(pattern, name), message);

/** The same template as an Excel workbook (rows of the CSV template). */
export function orderImportTemplateXlsx(): Buffer {
  const rows = parseCsv(ORDER_CSV_TEMPLATE).map((row) => row.cells);
  return writeXlsx(rows, { sheetName: 'Orders' });
}
