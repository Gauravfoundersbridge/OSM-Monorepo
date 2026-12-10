import { paiseToInput, parseRupees } from '../../shared/format';
import { Item, ItemInput } from './contactTypes';

export const UNITS = [
  'pcs',
  'nos',
  'box',
  'pack',
  'set',
  'kg',
  'g',
  'l',
  'ml',
  'm',
  'hrs',
  'day',
  'month',
];

export interface ItemFormState {
  itemType: 'goods' | 'service';
  name: string;
  sku: string;
  unit: string;
  hsnSac: string;
  taxCode: string;
  isSellable: boolean;
  salesPrice: string;
  salesAccountId: string;
  salesDescription: string;
  isPurchasable: boolean;
  purchasePrice: string;
  purchaseAccountId: string;
  purchaseDescription: string;
  isActive: boolean;
}

export function itemFormFrom(item: Item | null): ItemFormState {
  return {
    itemType: item?.itemType ?? 'goods',
    name: item?.name ?? '',
    sku: item?.sku ?? '',
    unit: item?.unit ?? '',
    hsnSac: item?.hsnSac ?? '',
    taxCode: item?.taxCode ?? 'GST18',
    isSellable: item?.isSellable ?? true,
    salesPrice: item?.salesPricePaise != null ? paiseToInput(item.salesPricePaise) : '',
    salesAccountId: item?.salesAccountId ?? '',
    salesDescription: item?.salesDescription ?? '',
    isPurchasable: item?.isPurchasable ?? false,
    purchasePrice: item?.purchasePricePaise != null ? paiseToInput(item.purchasePricePaise) : '',
    purchaseAccountId: item?.purchaseAccountId ?? '',
    purchaseDescription: item?.purchaseDescription ?? '',
    isActive: item?.isActive ?? true,
  };
}

/** Form → API input; empty account means "use the default" (Sales / Cost of goods sold). */
export function itemInput(form: ItemFormState): { input: ItemInput | null; problems: string[] } {
  const problems: string[] = [];
  const hsn = form.hsnSac.trim();
  const salesPrice = form.salesPrice.trim() ? parseRupees(form.salesPrice) : null;
  const purchasePrice = form.purchasePrice.trim() ? parseRupees(form.purchasePrice) : null;
  if (!form.name.trim()) problems.push('Enter the item name');
  if (!form.isSellable && !form.isPurchasable) problems.push('Tick sales, purchases or both');
  if (hsn && !/^(\d{4}|\d{6}|\d{8})$/.test(hsn)) problems.push('HSN/SAC must be 4, 6 or 8 digits');
  else if (hsn && form.itemType === 'service' && !hsn.startsWith('99'))
    problems.push('Services use a SAC code, which starts with 99');
  else if (hsn && form.itemType === 'goods' && hsn.startsWith('99'))
    problems.push('Codes starting with 99 are for services; goods need an HSN code');
  if (form.salesPrice.trim() && salesPrice === null)
    problems.push('Selling price must be rupees with up to 2 decimals');
  if (form.purchasePrice.trim() && purchasePrice === null)
    problems.push('Cost price must be rupees with up to 2 decimals');
  if (problems.length) return { input: null, problems };
  return {
    input: {
      itemType: form.itemType,
      name: form.name.trim(),
      sku: form.sku.trim() || null,
      unit: form.unit.trim() || null,
      hsnSac: hsn || null,
      taxCode: form.taxCode || null,
      isSellable: form.isSellable,
      salesPricePaise: form.isSellable ? salesPrice : null,
      salesAccountId: form.isSellable ? form.salesAccountId || null : null,
      salesDescription: form.isSellable ? form.salesDescription.trim() || null : null,
      isPurchasable: form.isPurchasable,
      purchasePricePaise: form.isPurchasable ? purchasePrice : null,
      purchaseAccountId: form.isPurchasable ? form.purchaseAccountId || null : null,
      purchaseDescription: form.isPurchasable ? form.purchaseDescription.trim() || null : null,
      isActive: form.isActive,
    },
    problems,
  };
}
