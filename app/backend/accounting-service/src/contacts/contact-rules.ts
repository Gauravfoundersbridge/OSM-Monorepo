import { checkGstin, isStateCode, OUTSIDE_INDIA } from '../tax/gstin';
import { DeducteeKind, kindFromPan, TDS_SECTIONS } from '../tax/rules/tds-rules';
import { Address, ContactPerson, GstTreatment, NEEDS_GSTIN } from './contacts.entities';

/**
 * Checks and defaults for contacts and items — pure, unit-tested. The services call these
 * and turn problems into one 422 with every message, so a form can show them all at once.
 */

export interface ContactFields {
  isCustomer: boolean;
  isVendor: boolean;
  gstTreatment: GstTreatment;
  gstin: string | null;
  pan: string | null;
  placeOfSupply: string | null;
  billingAddress: Address | null;
  shippingAddress: Address | null;
  contactPersons: ContactPerson[];
  deducteeKind: DeducteeKind | null;
  tdsSection: string | null;
  udyamNumber: string | null;
  msmeType: 'micro' | 'small' | 'medium' | null;
  bankAccountName?: string | null;
  bankAccountNumber?: string | null;
  bankIfsc?: string | null;
}

const PAN = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
export { kindFromPan };

const UDYAM = /^UDYAM-[A-Z]{2}-\d{2}-\d{7}$/;

/** Normalises a contact (upper-cases codes, fills PAN, place of supply, deductee type) and lists problems. */
export function normaliseContact(input: ContactFields): {
  contact: ContactFields;
  problems: string[];
} {
  const problems: string[] = [];
  const c: ContactFields = {
    ...input,
    gstin: input.gstin?.trim().toUpperCase() || null,
    pan: input.pan?.trim().toUpperCase() || null,
    udyamNumber: input.udyamNumber?.trim().toUpperCase() || null,
    tdsSection: input.tdsSection?.trim() || null,
    bankAccountNumber: input.bankAccountNumber?.replace(/\s+/g, '') || null,
    bankIfsc: input.bankIfsc?.trim().toUpperCase() || null,
    bankAccountName: input.bankAccountName?.trim() || null,
  };

  if (!c.isCustomer && !c.isVendor) problems.push('A contact must be a customer, a vendor or both');

  const needsGstin = NEEDS_GSTIN.includes(c.gstTreatment);
  if (needsGstin && !c.gstin) problems.push('GSTIN is needed for this GST treatment');
  if (!needsGstin && c.gstin)
    problems.push('Remove the GSTIN or choose a registered GST treatment');
  if (c.gstin && needsGstin) {
    const check = checkGstin(c.gstin);
    if (!check.valid) problems.push(...check.problems);
    else if (c.pan && c.pan !== check.pan)
      problems.push(`PAN ${c.pan} does not match the GSTIN (PAN ${check.pan})`);
    else c.pan = check.pan;
  }
  if (c.pan && !PAN.test(c.pan)) problems.push('PAN must look like ABCDE1234F');

  for (const [label, address] of [
    ['Billing', c.billingAddress],
    ['Shipping', c.shippingAddress],
  ] as const) {
    if (address?.stateCode && !isStateCode(address.stateCode))
      problems.push(`${label} address: ${address.stateCode} is not a GST state code`);
    if (
      address?.pincode &&
      !/^[1-9][0-9]{5}$/.test(address.pincode) &&
      c.gstTreatment !== 'overseas'
    )
      problems.push(`${label} address: PIN code must be 6 digits`);
  }

  if (c.gstTreatment === 'overseas') {
    if (c.placeOfSupply && c.placeOfSupply !== OUTSIDE_INDIA)
      problems.push('Overseas contacts have place of supply 96 (outside India)');
    c.placeOfSupply = OUTSIDE_INDIA;
  } else {
    if (c.placeOfSupply && !isStateCode(c.placeOfSupply))
      problems.push(`${c.placeOfSupply} is not a valid place of supply`);
    const valid = (code?: string | null) => (code && isStateCode(code) ? code : null);
    c.placeOfSupply =
      c.placeOfSupply ||
      valid(c.gstin?.slice(0, 2)) ||
      valid(c.shippingAddress?.stateCode) ||
      valid(c.billingAddress?.stateCode) ||
      null;
  }

  if (c.isVendor && c.pan && !c.deducteeKind) c.deducteeKind = kindFromPan(c.pan);
  if (c.pan && c.deducteeKind && PAN.test(c.pan) && kindFromPan(c.pan) !== c.deducteeKind)
    problems.push('Deductee type does not match the PAN (its 4th letter tells the type)');
  if (c.tdsSection && !TDS_SECTIONS.some((s) => s.section === c.tdsSection))
    problems.push(`${c.tdsSection} is not a TDS section Books knows`);
  if (c.udyamNumber && !UDYAM.test(c.udyamNumber))
    problems.push('Udyam number must look like UDYAM-MH-01-0001234');
  if (c.msmeType && !c.udyamNumber) problems.push('Give the Udyam number for an MSME vendor');

  if (c.bankAccountNumber && !/^\d{6,18}$/.test(c.bankAccountNumber))
    problems.push('Bank account number must be 6 to 18 digits');
  if (c.bankIfsc && !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(c.bankIfsc))
    problems.push('IFSC must look like HDFC0001234 (4 letters, 0, then 6 letters or digits)');
  if ((c.bankAccountNumber || c.bankIfsc) && !(c.bankAccountNumber && c.bankIfsc))
    problems.push('Give both the bank account number and the IFSC');

  if (c.contactPersons.filter((p) => p.isPrimary).length > 1)
    problems.push('Only one contact person can be primary');

  return { contact: c, problems };
}

export interface ItemFields {
  itemType: 'goods' | 'service';
  hsnSac: string | null;
  isSellable: boolean;
  isPurchasable: boolean;
}

/** HSN for goods, SAC (chapter 99) for services; 4, 6 or 8 digits. */
export function checkItem(item: ItemFields): string[] {
  const problems: string[] = [];
  if (!item.isSellable && !item.isPurchasable)
    problems.push('An item must be sold, bought or both');
  const code = item.hsnSac?.trim();
  if (code) {
    if (!/^(\d{4}|\d{6}|\d{8})$/.test(code)) problems.push('HSN/SAC must be 4, 6 or 8 digits');
    else if (item.itemType === 'service' && !code.startsWith('99'))
      problems.push('Services use a SAC code, which starts with 99');
    else if (item.itemType === 'goods' && code.startsWith('99'))
      problems.push('Codes starting with 99 are SAC (services); goods need an HSN code');
  }
  return problems;
}
