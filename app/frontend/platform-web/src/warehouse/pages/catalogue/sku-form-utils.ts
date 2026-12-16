import type { SkuBarcodeKind, SkuDetail, SkuInput } from '../../api/types';

/** Helpers for SkuFormPage (kept apart so the page file exports only components). */
export const SKU_UOMS = ['each', 'pair', 'pack', 'box', 'set', 'kg', 'g', 'l', 'ml', 'm'];
export const BARCODE_KINDS: SkuBarcodeKind[] = ['unit', 'inner', 'case', 'gtin'];
export const CATEGORY_LIST_ID = 'wms-sku-categories';

export interface BarcodeRow {
  barcode: string;
  kind: SkuBarcodeKind;
  qtyPer: string;
}
export interface ComponentRow {
  componentCode: string;
  qty: string;
}

export interface SkuForm {
  code: string;
  name: string;
  category: string;
  subCategory: string;
  brand: string;
  itemClass: string;
  uom: string;
  weightG: string;
  lengthMm: string;
  widthMm: string;
  heightMm: string;
  mrp: string;
  standardCost: string;
  hsnCode: string;
  imageUrl: string;
  isBatchTracked: boolean;
  isExpiryTracked: boolean;
  isSerialCaptured: boolean;
  minShelfLifeDays: string;
  abcClass: string;
  status: string;
  barcodes: BarcodeRow[];
  components: ComponentRow[];
}

export const EMPTY_SKU: SkuForm = {
  code: '',
  name: '',
  category: '',
  subCategory: '',
  brand: '',
  itemClass: 'general',
  uom: 'each',
  weightG: '',
  lengthMm: '',
  widthMm: '',
  heightMm: '',
  mrp: '',
  standardCost: '',
  hsnCode: '',
  imageUrl: '',
  isBatchTracked: false,
  isExpiryTracked: false,
  isSerialCaptured: false,
  minShelfLifeDays: '',
  abcClass: '',
  status: 'active',
  barcodes: [],
  components: [],
};

const POSITIVE_INT = /^[1-9][0-9]*$/;
const RUPEES = /^[0-9]+(\.[0-9]{1,2})?$/;

/** "899.5" → "89950" (paise as a string, no float rounding). */
export function rupeesToPaise(value: string): string {
  const [whole, fraction = ''] = value.trim().split('.');
  return String(Number(whole) * 100 + Number(fraction.padEnd(2, '0')));
}

function paiseToRupees(value: string | null | undefined): string {
  if (value === null || value === undefined || value === '') return '';
  const paise = Number(value);
  return paise % 100 === 0 ? String(paise / 100) : (paise / 100).toFixed(2);
}

/** Mirrors the server's DTO rules so mistakes show next to the field before saving. */
export function validateSku(form: SkuForm, creating: boolean): Record<string, string> {
  const errors: Record<string, string> = {};
  if (creating && !/^[A-Z0-9-]{1,40}$/.test(form.code))
    errors.code = 'Use 1–40 capital letters, digits or dashes.';
  if (!form.name.trim()) errors.name = 'Name is required.';
  else if (form.name.trim().length > 200) errors.name = 'Keep the name under 200 characters.';
  if (!form.category.trim()) errors.category = 'Choose or type a category.';
  else if (form.category.trim().length > 80) errors.category = 'Keep it under 80 characters.';
  for (const key of ['weightG', 'lengthMm', 'widthMm', 'heightMm'] as const)
    if (form[key] && !POSITIVE_INT.test(form[key])) errors[key] = 'Whole number above 0.';
  for (const key of ['mrp', 'standardCost'] as const)
    if (form[key] && !RUPEES.test(form[key].trim()))
      errors[key] = 'Amount in ₹, e.g. 499 or 499.50.';
  if (form.hsnCode && !/^[0-9]{4,8}$/.test(form.hsnCode)) errors.hsnCode = 'HSN is 4–8 digits.';
  if (form.imageUrl && !/^https?:\/\/\S+$/.test(form.imageUrl.trim()))
    errors.imageUrl = 'Start with http:// or https://';
  if (form.minShelfLifeDays && !/^[0-9]+$/.test(form.minShelfLifeDays))
    errors.minShelfLifeDays = 'Whole number of days.';
  const seen = new Set<string>();
  form.barcodes.forEach((row, i) => {
    if (!/^[0-9A-Za-z-]{4,48}$/.test(row.barcode))
      errors[`barcode-${i}`] = '4–48 letters, digits or dashes.';
    else if (seen.has(row.barcode)) errors[`barcode-${i}`] = 'Listed twice.';
    seen.add(row.barcode);
    if (!POSITIVE_INT.test(row.qtyPer)) errors[`qtyPer-${i}`] = 'Whole number above 0.';
  });
  form.components.forEach((row, i) => {
    if (!/^[A-Z0-9-]{1,40}$/.test(row.componentCode))
      errors[`component-${i}`] = 'Enter an existing SKU code.';
    if (!POSITIVE_INT.test(row.qty)) errors[`componentQty-${i}`] = 'Whole number above 0.';
  });
  return errors;
}

/** Builds the request body; blank optional fields are left out. */
export function toSkuInput(form: SkuForm, creating: boolean, showCost: boolean): SkuInput {
  const text = (v: string) => (v.trim() ? v.trim() : undefined);
  const int = (v: string) => (v ? Number(v) : undefined);
  const body: SkuInput = {
    name: form.name.trim(),
    category: form.category.trim(),
    subCategory: text(form.subCategory),
    brand: text(form.brand),
    itemClass: form.itemClass,
    uom: form.uom,
    weightG: int(form.weightG),
    lengthMm: int(form.lengthMm),
    widthMm: int(form.widthMm),
    heightMm: int(form.heightMm),
    mrpPaise: form.mrp ? rupeesToPaise(form.mrp) : undefined,
    standardCostPaise: showCost && form.standardCost ? rupeesToPaise(form.standardCost) : undefined,
    hsnCode: text(form.hsnCode),
    imageUrl: text(form.imageUrl),
    isBatchTracked: form.isBatchTracked || form.isExpiryTracked,
    isExpiryTracked: form.isExpiryTracked,
    isSerialCaptured: form.isSerialCaptured,
    minShelfLifeDays: form.minShelfLifeDays ? Number(form.minShelfLifeDays) : undefined,
    abcClass: (form.abcClass || undefined) as SkuInput['abcClass'],
    barcodes: form.barcodes.map((b) => ({
      barcode: b.barcode.trim(),
      kind: b.kind,
      qtyPer: Number(b.qtyPer),
    })),
  };
  if (creating) {
    body.code = form.code;
    if (form.components.length)
      body.components = form.components.map((c) => ({
        componentCode: c.componentCode,
        qty: Number(c.qty),
      }));
  } else body.status = form.status as SkuInput['status'];
  return Object.fromEntries(Object.entries(body).filter(([, v]) => v !== undefined)) as SkuInput;
}

export function fromDetail(s: SkuDetail): SkuForm {
  const str = (v: number | string | null | undefined) =>
    v === null || v === undefined ? '' : String(v);
  return {
    ...EMPTY_SKU,
    code: s.code,
    name: s.name,
    category: s.category,
    subCategory: s.subCategory ?? '',
    brand: s.brand ?? '',
    itemClass: s.itemClass,
    uom: s.uom,
    weightG: str(s.weightG),
    lengthMm: str(s.lengthMm),
    widthMm: str(s.widthMm),
    heightMm: str(s.heightMm),
    mrp: paiseToRupees(s.mrpPaise),
    standardCost: paiseToRupees(s.standardCostPaise),
    hsnCode: s.hsnCode ?? '',
    imageUrl: s.imageUrl ?? '',
    isBatchTracked: s.isBatchTracked,
    isExpiryTracked: s.isExpiryTracked,
    isSerialCaptured: s.isSerialCaptured,
    minShelfLifeDays: str(s.minShelfLifeDays),
    abcClass: s.abcClass ?? '',
    status: s.status,
    barcodes: s.barcodes.map((b) => ({
      barcode: b.barcode,
      kind: b.kind as SkuBarcodeKind,
      qtyPer: String(b.qtyPer),
    })),
  };
}

/** Same columns and sample row as the server's `GET /wms/catalogue/skus/import-template`. */
export const SKU_CSV_TEMPLATE =
  'code,name,category,sub_category,brand,item_class,uom,weight_g,length_mm,width_mm,height_mm,mrp,standard_cost,hsn_code,batch_tracked,expiry_tracked,serial_captured,min_shelf_life_days,abc_class,barcode,image_url\r\n' +
  'SNK-200,Masala Chips 50g,Packaged foods,Chips,Crunchy,general,each,55,180,40,250,20,9.5,2005,yes,yes,no,60,B,8900000000017,\r\n';
