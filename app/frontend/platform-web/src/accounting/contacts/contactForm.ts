import { paiseToInput, parseRupees } from '../../shared/format';
import { kindFromPan, PAN_FORMAT } from '../tax/taxLabels';
import { DeducteeKind } from '../tax/taxTypes';
import {
  Address,
  Contact,
  ContactInput,
  ContactKind,
  ContactPerson,
  GstTreatment,
  MsmeType,
} from './contactTypes';

export const TREATMENT_LABELS: Record<GstTreatment, string> = {
  registered: 'Registered business (regular)',
  composition: 'Registered business (composition)',
  unregistered: 'Unregistered business',
  consumer: 'Consumer',
  overseas: 'Overseas',
  sez: 'Special Economic Zone (SEZ)',
  deemed_export: 'Deemed export',
};

/** Short form for lists. */
export const TREATMENT_SHORT: Record<GstTreatment, string> = {
  registered: 'Registered',
  composition: 'Composition',
  unregistered: 'Unregistered',
  consumer: 'Consumer',
  overseas: 'Overseas',
  sez: 'SEZ',
  deemed_export: 'Deemed export',
};

export const NEEDS_GSTIN: readonly GstTreatment[] = [
  'registered',
  'composition',
  'sez',
  'deemed_export',
];

/** Zoho-style payment terms; any other number of days is shown as "Net N". */
export const PAYMENT_TERMS: Array<[string, string]> = [
  ['', 'Due on receipt'],
  ['15', 'Net 15'],
  ['30', 'Net 30'],
  ['45', 'Net 45'],
  ['60', 'Net 60'],
  ['90', 'Net 90'],
];

export function termsLabel(days: number | null): string {
  if (days === null) return 'Due on receipt';
  return days === 0 ? 'Due on receipt' : `Net ${days}`;
}

export const MSME_LABELS: Record<MsmeType, string> = {
  micro: 'Micro',
  small: 'Small',
  medium: 'Medium',
};

export interface PersonRow {
  key: number;
  name: string;
  email: string;
  phone: string;
  designation: string;
  isPrimary: boolean;
}

/** Everything the contact form holds while typing (money as rupees text). */
export interface ContactFormState {
  isCustomer: boolean;
  isVendor: boolean;
  displayName: string;
  companyName: string;
  email: string;
  phone: string;
  gstTreatment: GstTreatment;
  gstin: string;
  pan: string;
  placeOfSupply: string;
  /** Overseas parties only (B7): their invoices or bills are in this currency. */
  currency: string;
  billing: Address;
  shipping: Address;
  persons: PersonRow[];
  paymentTermsDays: string;
  creditLimit: string;
  creditHold: boolean;
  deducteeKind: DeducteeKind | '';
  tdsSection: string;
  msmeType: MsmeType | '';
  udyamNumber: string;
  bankAccountName: string;
  bankAccountNumber: string;
  bankIfsc: string;
  bankName: string;
  notes: string;
  isActive: boolean;
}

let nextKey = 1;
export function blankPerson(isPrimary = false): PersonRow {
  return { key: nextKey++, name: '', email: '', phone: '', designation: '', isPrimary };
}

export function contactFormFrom(contact: Contact | null, kind: ContactKind): ContactFormState {
  return {
    isCustomer: contact ? contact.isCustomer : kind === 'customer',
    isVendor: contact ? contact.isVendor : kind === 'vendor',
    displayName: contact?.displayName ?? '',
    companyName: contact?.companyName ?? '',
    email: contact?.email ?? '',
    phone: contact?.phone ?? '',
    gstTreatment: contact?.gstTreatment ?? (kind === 'customer' ? 'consumer' : 'registered'),
    gstin: contact?.gstin ?? '',
    pan: contact?.pan ?? '',
    placeOfSupply: contact?.placeOfSupply ?? '',
    currency: contact?.currency ?? 'INR',
    billing: { ...(contact?.billingAddress ?? {}) },
    shipping: { ...(contact?.shippingAddress ?? {}) },
    persons: (contact?.contactPersons ?? []).map((p) => ({
      key: nextKey++,
      name: p.name,
      email: p.email ?? '',
      phone: p.phone ?? '',
      designation: p.designation ?? '',
      isPrimary: !!p.isPrimary,
    })),
    paymentTermsDays: contact?.paymentTermsDays ? String(contact.paymentTermsDays) : '',
    creditLimit: contact?.creditLimitPaise ? paiseToInput(contact.creditLimitPaise) : '',
    creditHold: contact?.creditHold ?? false,
    deducteeKind: contact?.deducteeKind ?? '',
    tdsSection: contact?.tdsSection ?? '',
    msmeType: contact?.msmeType ?? '',
    udyamNumber: contact?.udyamNumber ?? '',
    bankAccountName: contact?.bankAccountName ?? '',
    bankAccountNumber: contact?.bankAccountNumber ?? '',
    bankIfsc: contact?.bankIfsc ?? '',
    bankName: contact?.bankName ?? '',
    notes: contact?.notes ?? '',
    isActive: contact?.isActive ?? true,
  };
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function cleanAddress(address: Address): Address | null {
  const entries = Object.entries(address)
    .map(([k, v]) => [k, typeof v === 'string' ? v.trim() : v] as const)
    .filter(([, v]) => v);
  return entries.length ? (Object.fromEntries(entries) as Address) : null;
}

/** Form → API input (empty fields sent as null so they clear), or the problems to show. */
export function contactInput(form: ContactFormState): {
  input: ContactInput | null;
  problems: string[];
} {
  const problems: string[] = [];
  const gstin = form.gstin.trim().toUpperCase();
  const pan = form.pan.trim().toUpperCase();
  const needsGstin = NEEDS_GSTIN.includes(form.gstTreatment);
  const days = form.paymentTermsDays.trim();
  const credit = form.creditLimit.trim() ? parseRupees(form.creditLimit) : null;

  if (!form.displayName.trim()) problems.push('Enter the display name');
  if (!form.isCustomer && !form.isVendor) problems.push('Tick customer, vendor or both');
  if (needsGstin && !gstin) problems.push('GSTIN is needed for this GST treatment');
  if (needsGstin && gstin && gstin.length !== 15) problems.push('GSTIN has 15 characters');
  if (pan && !PAN_FORMAT.test(pan)) problems.push('PAN must look like ABCDE1234F');
  if (form.email.trim() && !EMAIL.test(form.email.trim())) problems.push('Email looks wrong');
  if (days && (!/^\d+$/.test(days) || Number(days) > 365))
    problems.push('Payment terms: a number of days up to 365');
  if (form.creditLimit.trim() && credit === null)
    problems.push('Credit limit must be rupees with up to 2 decimals');
  if (form.msmeType && !form.udyamNumber.trim()) problems.push('Give the Udyam number');
  const accountNo = form.bankAccountNumber.replace(/\s+/g, '');
  const ifsc = form.bankIfsc.trim().toUpperCase();
  if (accountNo && !/^\d{6,18}$/.test(accountNo))
    problems.push('Bank account number must be 6 to 18 digits');
  if (ifsc && !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc))
    problems.push('IFSC must look like HDFC0001234');
  if ((accountNo || ifsc) && !(accountNo && ifsc))
    problems.push('Give both the bank account number and the IFSC');
  const persons = form.persons.filter((p) => p.name.trim() || p.email.trim() || p.phone.trim());
  if (persons.some((p) => !p.name.trim())) problems.push('Every contact person needs a name');
  if (persons.some((p) => p.email.trim() && !EMAIL.test(p.email.trim())))
    problems.push('A contact person email looks wrong');
  if (problems.length) return { input: null, problems };

  const contactPersons: ContactPerson[] = persons.map((p) => ({
    name: p.name.trim(),
    ...(p.email.trim() ? { email: p.email.trim() } : {}),
    ...(p.phone.trim() ? { phone: p.phone.trim() } : {}),
    ...(p.designation.trim() ? { designation: p.designation.trim() } : {}),
    ...(p.isPrimary ? { isPrimary: true } : {}),
  }));
  const vendorPan = form.isVendor && pan;
  return {
    input: {
      isCustomer: form.isCustomer,
      isVendor: form.isVendor,
      displayName: form.displayName.trim(),
      companyName: form.companyName.trim() || null,
      email: form.email.trim() || null,
      phone: form.phone.trim() || null,
      gstTreatment: form.gstTreatment,
      gstin: needsGstin ? gstin : null,
      pan: pan || null,
      placeOfSupply: form.gstTreatment === 'overseas' ? '96' : form.placeOfSupply || null,
      currency: form.gstTreatment === 'overseas' ? form.currency || 'INR' : 'INR',
      billingAddress: cleanAddress(form.billing),
      shippingAddress: cleanAddress(form.shipping),
      contactPersons,
      paymentTermsDays: days ? Number(days) : null,
      creditLimitPaise: credit,
      creditHold: form.creditHold,
      deducteeKind: form.isVendor
        ? form.deducteeKind || (vendorPan ? kindFromPan(pan) : null)
        : null,
      tdsSection: form.isVendor ? form.tdsSection || null : null,
      msmeType: form.isVendor ? form.msmeType || null : null,
      udyamNumber: form.isVendor ? form.udyamNumber.trim().toUpperCase() || null : null,
      bankAccountName: form.isVendor ? form.bankAccountName.trim() || null : null,
      bankAccountNumber: form.isVendor ? accountNo || null : null,
      bankIfsc: form.isVendor ? ifsc || null : null,
      bankName: form.isVendor ? form.bankName.trim() || null : null,
      notes: form.notes.trim() || null,
      isActive: form.isActive,
    },
    problems,
  };
}

/** One-line address for lists and the detail page. */
export function addressLine(address: Address | null, stateName?: string): string {
  if (!address) return '';
  return [address.line1, address.line2, address.city, stateName, address.pincode, address.country]
    .filter(Boolean)
    .join(', ');
}
