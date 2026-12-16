/** Shapes of `/books/contacts` and `/books/items` (docs/accounting/06-b3a-contacts-items.md). */
import { DeducteeKind } from '../tax/taxTypes';

export type GstTreatment =
  'registered' | 'composition' | 'unregistered' | 'consumer' | 'overseas' | 'sez' | 'deemed_export';

export type ContactKind = 'customer' | 'vendor';
export type MsmeType = 'micro' | 'small' | 'medium';

export interface Address {
  attention?: string;
  line1?: string;
  line2?: string;
  city?: string;
  stateCode?: string;
  pincode?: string;
  country?: string;
  phone?: string;
}

export interface ContactPerson {
  name: string;
  email?: string;
  phone?: string;
  designation?: string;
  isPrimary?: boolean;
}

export interface Contact {
  id: string;
  entityId: string;
  isCustomer: boolean;
  isVendor: boolean;
  displayName: string;
  companyName: string | null;
  email: string | null;
  phone: string | null;
  gstTreatment: GstTreatment;
  gstin: string | null;
  pan: string | null;
  placeOfSupply: string | null;
  billingAddress: Address | null;
  shippingAddress: Address | null;
  contactPersons: ContactPerson[];
  paymentTermsDays: number | null;
  creditLimitPaise: number | null;
  creditHold: boolean;
  currency: string;
  receivableAccountId: string | null;
  payableAccountId: string | null;
  deducteeKind: DeducteeKind | null;
  tdsSection: string | null;
  msmeType: MsmeType | null;
  udyamNumber: string | null;
  /** Vendor bank account (payment runs). */
  bankAccountName: string | null;
  bankAccountNumber: string | null;
  bankIfsc: string | null;
  bankName: string | null;
  notes: string | null;
  tags: string[];
  externalRefs: Record<string, string>;
  source: 'manual' | 'import' | 'oms' | 'wms';
  isActive: boolean;
  version: number;
  createdAt: string;
}

/** Fields sent when creating or changing a contact. */
export type ContactInput = Partial<
  Omit<Contact, 'id' | 'entityId' | 'currency' | 'source' | 'version' | 'createdAt'>
>;

export interface Item {
  id: string;
  entityId: string;
  itemType: 'goods' | 'service';
  name: string;
  sku: string | null;
  unit: string | null;
  hsnSac: string | null;
  taxCode: string | null;
  isSellable: boolean;
  salesPricePaise: number | null;
  salesAccountId: string | null;
  salesDescription: string | null;
  isPurchasable: boolean;
  purchasePricePaise: number | null;
  purchaseAccountId: string | null;
  purchaseDescription: string | null;
  externalRefs: Record<string, string>;
  source: 'manual' | 'import' | 'oms' | 'wms';
  isActive: boolean;
  version: number;
}

export type ItemInput = Partial<
  Omit<Item, 'id' | 'entityId' | 'source' | 'version' | 'externalRefs'>
>;

export interface ListPage<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}
