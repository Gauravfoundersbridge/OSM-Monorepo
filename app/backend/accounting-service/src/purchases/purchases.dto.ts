import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { AddressDto } from '../contacts/contacts.dto';
import { PAYMENT_MODES, PaymentMode } from '../receivables/receivables.entities';
import { GST_TREATMENTS, GstTreatment } from '../tax/gst-calculator';
import { VENDOR_CREDIT_REASONS, VendorCreditReason } from './purchases.entities';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DATE_MSG = { message: 'must be a date YYYY-MM-DD' };
const MAX_PAISE = Number.MAX_SAFE_INTEGER;
const PAGE = () => (target: object, key: string) => {
  IsOptional()(target, key);
  Type(() => Number)(target, key);
  IsInt()(target, key);
  Min(1)(target, key);
};

/** One purchase line (PO, bill, vendor credit). */
export class PurchaseLineDto {
  /** Item to take description, HSN/SAC, tax, purchase price and account from. */
  @IsOptional() @IsUUID() itemId?: string;
  @IsOptional() @IsString() @MaxLength(2000) description?: string;
  @IsOptional() @IsString() @MaxLength(8) hsnSac?: string;
  @IsOptional() @IsBoolean() isService?: boolean;
  @IsNumber({ maxDecimalPlaces: 4 }) @Min(0.0001) @Max(1e9) quantity!: number;
  @IsOptional() @IsString() @MaxLength(16) unit?: string;
  /** Default: the item's purchase price. */
  @IsOptional() @IsInt() @Min(0) @Max(MAX_PAISE) unitPricePaise?: number;
  @IsOptional() @IsInt() @Min(0) @Max(MAX_PAISE) discountPaise?: number;
  @IsOptional() @IsString() @MaxLength(32) taxCode?: string;
  /** Expense, inventory or asset account; default: the item's purchase account, else Inventory (goods) or Other expenses. */
  @IsOptional() @IsUUID() accountId?: string;
  /** Blocked input tax (s.17(5)): food, motor vehicles, gifts… */
  @IsOptional() @IsBoolean() itcBlocked?: boolean;
  @IsOptional() @IsObject() externalRefs?: Record<string, string>;
}

export class BillLineDto extends PurchaseLineDto {
  /** The PO line it bills (three-way match). */
  @IsOptional() @IsUUID() purchaseOrderLineId?: string;
  /** A received line it bills directly (receipts without a PO). */
  @IsOptional() @IsUUID() receiveLineId?: string;
  /** Freight, duty… to add to the cost of the goods of this receive (landed cost). */
  @IsOptional() @IsUUID() landedCostReceiveId?: string;
}

const lines = (cls: () => new () => object) => (target: object, key: string) => {
  IsOptional()(target, key);
  IsArray()(target, key);
  ArrayMinSize(1)(target, key);
  ArrayMaxSize(500)(target, key);
  ValidateNested({ each: true })(target, key);
  Type(cls)(target, key);
};

/** GST header fields shared by POs, bills and vendor credits. */
class PurchaseHeaderDto {
  @IsOptional() @IsUUID() vendorId?: string;
  @IsOptional() @IsUUID() gstRegistrationId?: string;
  @IsOptional() @IsString() @MaxLength(64) referenceNo?: string | null;
  @IsOptional() @IsIn(GST_TREATMENTS) gstTreatment?: GstTreatment;
  @IsOptional() @Matches(/^\d{2}$/) placeOfSupply?: string;
  @IsOptional() @IsBoolean() reverseCharge?: boolean;
  @IsOptional() @IsInt() @Min(0) @Max(MAX_PAISE) overallDiscountPaise?: number;
  @IsOptional() @IsString() @MaxLength(4000) notes?: string | null;
}

// ---------- purchase orders ----------

export class PurchaseOrderFieldsDto extends PurchaseHeaderDto {
  @IsOptional() @Matches(DATE, DATE_MSG) poDate?: string;
  @IsOptional() @Matches(DATE, DATE_MSG) expectedDate?: string | null;
  @IsOptional() @ValidateNested() @Type(() => AddressDto) deliveryAddress?: AddressDto | null;
  @IsOptional() @IsString() @MaxLength(4000) terms?: string | null;
  /** Ids in other modules, e.g. { "wms.poId": "…" }. */
  @IsOptional() @IsObject() externalRefs?: Record<string, string>;
  @lines(() => PurchaseLineDto) lines?: PurchaseLineDto[];
}

export class CreatePurchaseOrderDto extends PurchaseOrderFieldsDto {
  @IsUUID() entityId!: string;
  /** Number it and mark it issued (sent to the vendor) at once. */
  @IsOptional() @IsBoolean() issue?: boolean;
}

export class UpdatePurchaseOrderDto extends PurchaseOrderFieldsDto {
  @IsInt() @Min(1) version!: number;
}

export class ListPurchaseOrdersQuery {
  @IsUUID() entityId!: string;
  @IsOptional() @IsString() @MaxLength(24) status?: string;
  @IsOptional() @IsUUID() vendorId?: string;
  @IsOptional() @IsString() @MaxLength(100) search?: string;
  @IsOptional() @Matches(DATE, DATE_MSG) from?: string;
  @IsOptional() @Matches(DATE, DATE_MSG) to?: string;
  @PAGE() page?: number;
  @PAGE() @Max(500) pageSize?: number;
}

export class StatusNoteDto {
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}

export class QuantityPickDto {
  @IsUUID() lineId!: string;
  @IsNumber({ maxDecimalPlaces: 4 }) @Min(0.0001) @Max(1e9) quantity!: number;
}

export class ConvertPurchaseOrderDto {
  /** Bill: the vendor's bill number (required to bill); receive: ignored. */
  @IsOptional() @IsString() @Length(1, 64) billNo?: string;
  @IsOptional() @Matches(DATE, DATE_MSG) date?: string;
  /** Default: everything still to receive (receive) or to bill (bill). */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => QuantityPickDto)
  lines?: QuantityPickDto[];
}

// ---------- goods received ----------

export class ReceiveLineDto {
  /** PO line received (its net price is the cost). */
  @IsOptional() @IsUUID() purchaseOrderLineId?: string;
  /** The item; or `sku` (matched to the item's SKU or its "wms.skuId"). */
  @IsOptional() @IsUUID() itemId?: string;
  @IsOptional() @IsString() @MaxLength(64) sku?: string;
  @IsNumber({ maxDecimalPlaces: 4 }) @Min(0.0001) @Max(1e9) quantity!: number;
  /** Cost per unit before tax; default: the PO line's net price, else the item's purchase price. */
  @IsOptional() @IsInt() @Min(0) @Max(MAX_PAISE) unitCostPaise?: number;
  @IsOptional() @IsString() @MaxLength(2000) description?: string;
  @IsOptional() @IsObject() externalRefs?: Record<string, string>;
}

export class CreateReceiveDto {
  @IsUUID() entityId!: string;
  /** The vendor; taken from the PO when one is given. */
  @IsOptional() @IsUUID() vendorId?: string;
  @IsOptional() @IsUUID() purchaseOrderId?: string;
  @Matches(DATE, DATE_MSG) receiveDate!: string;
  /** `wms` for the warehouse; with `externalId` (its GRN id) the same receipt is booked once. */
  @IsOptional() @IsIn(['manual', 'wms', 'import']) source?: 'manual' | 'wms' | 'import';
  @IsOptional() @IsString() @Length(1, 100) externalId?: string;
  @IsOptional() @IsObject() externalRefs?: Record<string, string>;
  @IsOptional() @IsString() @MaxLength(4000) notes?: string;
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => ReceiveLineDto)
  lines!: ReceiveLineDto[];
}

export class ListReceivesQuery {
  @IsUUID() entityId!: string;
  @IsOptional() @IsUUID() vendorId?: string;
  @IsOptional() @IsUUID() purchaseOrderId?: string;
  @IsOptional() @IsIn(['posted', 'void']) status?: 'posted' | 'void';
  /** Only receipts with goods not yet billed. */
  @IsOptional() @IsIn(['true', 'false']) unbilled?: 'true' | 'false';
  @IsOptional() @IsString() @MaxLength(100) search?: string;
  @PAGE() page?: number;
  @PAGE() @Max(500) pageSize?: number;
}

// ---------- bills ----------

export class BillFieldsDto extends PurchaseHeaderDto {
  /** The vendor's invoice number. */
  @IsOptional() @IsString() @Length(1, 64) billNo?: string;
  @IsOptional() @Matches(DATE, DATE_MSG) billDate?: string;
  @IsOptional() @Matches(DATE, DATE_MSG) dueDate?: string;
  /** Foreign vendors (B7): INR per unit on the bill date; default the day's saved rate. */
  @IsOptional() @Matches(/^\d{1,10}(\.\d{1,8})?$/) exchangeRate?: string;
  @IsOptional() @IsInt() @Min(0) @Max(365) paymentTermsDays?: number | null;
  @IsOptional() @IsUUID() purchaseOrderId?: string | null;
  /** TDS section; default: the vendor's. `null` = no TDS on this bill. */
  @IsOptional() @IsString() @MaxLength(12) tdsSection?: string | null;
  @IsOptional() @IsObject() externalRefs?: Record<string, string>;
  @lines(() => BillLineDto) lines?: BillLineDto[];
}

export class CreateBillDto extends BillFieldsDto {
  @IsUUID() entityId!: string;
  @IsOptional() @IsBoolean() post?: boolean;
  /** With `post`: accept three-way match differences (the note is kept on the bill). */
  @IsOptional() @IsBoolean() acceptVariance?: boolean;
  @IsOptional() @IsString() @MaxLength(500) varianceNote?: string;
}

export class UpdateBillDto extends BillFieldsDto {
  @IsInt() @Min(1) version!: number;
}

export class PostBillDto {
  @IsOptional() @IsBoolean() acceptVariance?: boolean;
  @IsOptional() @IsString() @MaxLength(500) varianceNote?: string;
}

export const BILL_TABS = [
  'all',
  'draft',
  'open',
  'overdue',
  'partially_paid',
  'paid',
  'void',
] as const;
export type BillTab = (typeof BILL_TABS)[number];

export class ListBillsQuery {
  @IsUUID() entityId!: string;
  @IsOptional() @IsIn(BILL_TABS) status?: BillTab;
  @IsOptional() @IsUUID() vendorId?: string;
  /** Bill number, reference or vendor name. */
  @IsOptional() @IsString() @MaxLength(100) search?: string;
  @IsOptional() @Matches(DATE, DATE_MSG) from?: string;
  @IsOptional() @Matches(DATE, DATE_MSG) to?: string;
  /** Posted bills with something to pay, due on or before this date. */
  @IsOptional() @Matches(DATE, DATE_MSG) dueBy?: string;
  /** Micro and small vendors only. */
  @IsOptional() @IsIn(['true', 'false']) msme?: 'true' | 'false';
  @PAGE() page?: number;
  @PAGE() @Max(500) pageSize?: number;
}

export class VoidDto {
  @IsString() @Length(3, 500) reason!: string;
}

// ---------- vendor credits ----------

export class VendorCreditFieldsDto extends PurchaseHeaderDto {
  /** The bill corrected; its vendor, registration, treatment and place of supply are used. */
  @IsOptional() @IsUUID() billId?: string | null;
  @IsOptional() @Matches(DATE, DATE_MSG) creditDate?: string;
  @IsOptional() @IsIn(VENDOR_CREDIT_REASONS) reason?: VendorCreditReason;
  /** Leave out with a bill to copy all its lines. */
  @lines(() => PurchaseLineDto) lines?: PurchaseLineDto[];
}

export class CreateVendorCreditDto extends VendorCreditFieldsDto {
  @IsUUID() entityId!: string;
  @IsOptional() @IsBoolean() post?: boolean;
}

export class UpdateVendorCreditDto extends VendorCreditFieldsDto {
  @IsInt() @Min(1) version!: number;
}

export class ListVendorCreditsQuery {
  @IsUUID() entityId!: string;
  @IsOptional() @IsIn(['all', 'draft', 'open', 'closed', 'void']) status?:
    'all' | 'draft' | 'open' | 'closed' | 'void';
  @IsOptional() @IsUUID() vendorId?: string;
  @IsOptional() @IsString() @MaxLength(100) search?: string;
  @PAGE() page?: number;
  @PAGE() @Max(500) pageSize?: number;
}

// ---------- payments made ----------

export class BillAllocationDto {
  @IsUUID() billId!: string;
  @IsInt() @Min(1) @Max(MAX_PAISE) amountPaise!: number;
}

export class CreatePaymentMadeDto {
  @IsUUID() entityId!: string;
  @IsUUID() vendorId!: string;
  @Matches(DATE, DATE_MSG) paymentDate!: string;
  @IsIn(PAYMENT_MODES) mode!: PaymentMode;
  @IsOptional() @IsString() @MaxLength(64) referenceNo?: string;
  @IsOptional() @IsString() @MaxLength(16) chequeNo?: string;
  /** Bank, cash or credit card account it was paid from. */
  @IsUUID() paidThroughAccountId!: string;
  /** What the vendor gets. */
  @IsInt() @Min(1) @Max(MAX_PAISE) amountPaise!: number;
  /** Our bank's charges, on top. */
  @IsOptional() @IsInt() @Min(0) @Max(MAX_PAISE) bankChargesPaise?: number;
  @IsOptional() @IsString() @MaxLength(4000) notes?: string;
  /**
   * Foreign parties (B7): the amount in their currency. `amountPaise` is then the rupees
   * the bank shows, and allocation amounts are in the party's currency (all of it allocated).
   */
  @IsOptional() @IsInt() @Min(1) @Max(MAX_PAISE) fcAmountPaise?: number;
  /** Which bills it pays. Leave out to pay the oldest first; an empty list keeps it as an advance. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => BillAllocationDto)
  allocations?: BillAllocationDto[];
}

export class ApplyToBillsDto {
  @IsOptional() @Matches(DATE, DATE_MSG) date?: string;
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => BillAllocationDto)
  allocations!: BillAllocationDto[];
}

export class VendorRefundDto {
  @Matches(DATE, DATE_MSG) date!: string;
  @IsInt() @Min(1) @Max(MAX_PAISE) amountPaise!: number;
  /** Bank or cash account the vendor's refund went into. */
  @IsUUID() accountId!: string;
  @IsIn(PAYMENT_MODES) mode!: PaymentMode;
  @IsOptional() @IsString() @MaxLength(64) referenceNo?: string;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}

export class ListPaymentsMadeQuery {
  @IsUUID() entityId!: string;
  @IsOptional() @IsIn(['all', 'posted', 'void', 'unapplied']) status?:
    'all' | 'posted' | 'void' | 'unapplied';
  @IsOptional() @IsUUID() vendorId?: string;
  @IsOptional() @IsString() @MaxLength(100) search?: string;
  @IsOptional() @Matches(DATE, DATE_MSG) from?: string;
  @IsOptional() @Matches(DATE, DATE_MSG) to?: string;
  @PAGE() page?: number;
  @PAGE() @Max(500) pageSize?: number;
}

export class UndoDto {
  /** Default: the date it was applied. */
  @IsOptional() @Matches(DATE, DATE_MSG) date?: string;
}

export class VendorQuery {
  @IsUUID() entityId!: string;
  @IsUUID() vendorId!: string;
}

// ---------- expenses ----------

export class CreateExpenseDto {
  @IsUUID() entityId!: string;
  @Matches(DATE, DATE_MSG) expenseDate!: string;
  @IsUUID() expenseAccountId!: string;
  /** Bank, cash, credit card, or Employee reimbursements. */
  @IsUUID() paidThroughAccountId!: string;
  @IsOptional() @IsUUID() vendorId?: string;
  /** Before tax. */
  @IsInt() @Min(1) @Max(MAX_PAISE) amountPaise!: number;
  /** GST rate; leave out when the expense has no GST. */
  @IsOptional() @IsString() @MaxLength(32) taxCode?: string;
  @IsOptional() @IsString() @MaxLength(8) hsnSac?: string;
  @IsOptional() @IsBoolean() isService?: boolean;
  @IsOptional() @IsBoolean() itcBlocked?: boolean;
  @IsOptional() @IsBoolean() reverseCharge?: boolean;
  /** Round the total to the rupee; default: the GST registration's setting. A bank line's
   * expense is never rounded: the bank took the exact amount. */
  @IsOptional() @IsBoolean() roundOff?: boolean;
  @IsOptional() @IsUUID() gstRegistrationId?: string;
  @IsOptional() @IsString() @MaxLength(64) referenceNo?: string;
  @IsOptional() @IsString() @MaxLength(2000) description?: string;
  @IsOptional() @IsString() @MaxLength(4000) notes?: string;
  @IsOptional() @IsObject() externalRefs?: Record<string, string>;
}

export class ListExpensesQuery {
  @IsUUID() entityId!: string;
  @IsOptional() @IsIn(['posted', 'void']) status?: 'posted' | 'void';
  @IsOptional() @IsUUID() vendorId?: string;
  @IsOptional() @IsUUID() expenseAccountId?: string;
  @IsOptional() @IsString() @MaxLength(100) search?: string;
  @IsOptional() @Matches(DATE, DATE_MSG) from?: string;
  @IsOptional() @Matches(DATE, DATE_MSG) to?: string;
  @PAGE() page?: number;
  @PAGE() @Max(500) pageSize?: number;
}

// ---------- payment runs ----------

export class RunBillDto {
  @IsUUID() billId!: string;
  /** Default: the bill's balance. */
  @IsOptional() @IsInt() @Min(1) @Max(MAX_PAISE) amountPaise?: number;
}

export class CreatePaymentRunDto {
  @IsUUID() entityId!: string;
  @Matches(DATE, DATE_MSG) paymentDate!: string;
  @IsUUID() paidThroughAccountId!: string;
  /** The bills to pay; or leave out and give `dueBy` to take every open bill due by then. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(1000)
  @ValidateNested({ each: true })
  @Type(() => RunBillDto)
  bills?: RunBillDto[];
  @IsOptional() @Matches(DATE, DATE_MSG) dueBy?: string;
  @IsOptional() @IsString() @MaxLength(4000) notes?: string;
}

export class PayRunDto {
  /** Default: the run's payment date. */
  @IsOptional() @Matches(DATE, DATE_MSG) date?: string;
  @IsOptional() @IsString() @MaxLength(64) referenceNo?: string;
}

export class CancelRunDto {
  @IsString() @Length(3, 500) reason!: string;
}

export class ListPaymentRunsQuery {
  @IsUUID() entityId!: string;
  @IsOptional() @IsIn(['draft', 'approved', 'paid', 'cancelled']) status?: string;
  @PAGE() page?: number;
  @PAGE() @Max(200) pageSize?: number;
}

// ---------- settings ----------

export class PurchaseSettingsDto {
  @IsUUID() entityId!: string;
  @IsOptional() @IsInt() @Min(0) @Max(5000) priceToleranceBp?: number;
  @IsOptional() @IsInt() @Min(0) @Max(5000) quantityToleranceBp?: number;
  @IsOptional() @IsBoolean() requireReceipt?: boolean;
}

export class EntityQuery {
  @IsUUID() entityId!: string;
}
