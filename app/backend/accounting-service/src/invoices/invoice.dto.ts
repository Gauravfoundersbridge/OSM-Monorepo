import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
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
import { GST_TREATMENTS, GstTreatment } from '../tax/gst-calculator';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DATE_MSG = { message: 'must be a date YYYY-MM-DD' };
const MAX_PAISE = Number.MAX_SAFE_INTEGER;

export class InvoiceLineDto {
  /** Item to take description, HSN/SAC, tax, price and account from (each can be overridden). */
  @IsOptional() @IsUUID() itemId?: string;
  @IsOptional() @IsString() @MaxLength(2000) description?: string;
  @IsOptional() @IsString() @MaxLength(8) hsnSac?: string;
  @IsOptional() @IsBoolean() isService?: boolean;
  @IsNumber({ maxDecimalPlaces: 4 }) @Min(0.0001) @Max(1e9) quantity!: number;
  @IsOptional() @IsString() @MaxLength(16) unit?: string;
  /** Default: the item's selling price. */
  @IsOptional() @IsInt() @Min(0) @Max(MAX_PAISE) unitPricePaise?: number;
  @IsOptional() @IsInt() @Min(0) @Max(MAX_PAISE) discountPaise?: number;
  /** Default: the item's tax code. */
  @IsOptional() @IsString() @MaxLength(32) taxCode?: string;
  /** Income account; default: the item's sales account, else Sales. */
  @IsOptional() @IsUUID() accountId?: string;
  /** Sales order or challan line this invoices (kept when a converted invoice is edited). */
  @IsOptional() @IsUUID() sourceLineId?: string;
}

export class InvoiceFieldsDto {
  @IsOptional() @IsUUID() customerId?: string;
  /** Default: the company's primary GST registration. */
  @IsOptional() @IsUUID() gstRegistrationId?: string;
  @IsOptional() @Matches(DATE, DATE_MSG) invoiceDate?: string;
  /** Default: invoice date + the customer's payment terms. */
  @IsOptional() @Matches(DATE, DATE_MSG) dueDate?: string;
  @IsOptional() @IsInt() @Min(0) @Max(365) paymentTermsDays?: number | null;
  @IsOptional() @IsString() @MaxLength(64) referenceNo?: string | null;
  /** Default: from the customer's GST treatment. */
  @IsOptional() @IsIn(GST_TREATMENTS) gstTreatment?: GstTreatment;
  /** Default: the customer's shipping state, else their place of supply, else ours. */
  @IsOptional() @Matches(/^\d{2}$/) placeOfSupply?: string;
  /** Foreign customers (B7): INR per unit on the invoice date; default the day's saved rate. */
  @IsOptional() @Matches(/^\d{1,10}(\.\d{1,8})?$/) exchangeRate?: string;
  @IsOptional() @IsBoolean() reverseCharge?: boolean;
  /** Discount on the whole invoice, before tax (spread over the lines). */
  @IsOptional() @IsInt() @Min(0) @Max(MAX_PAISE) overallDiscountPaise?: number;
  @IsOptional() @IsString() @MaxLength(4000) customerNotes?: string | null;
  @IsOptional() @IsString() @MaxLength(4000) terms?: string | null;
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => InvoiceLineDto)
  lines?: InvoiceLineDto[];
}

export class CreateInvoiceDto extends InvoiceFieldsDto {
  @IsUUID() entityId!: string;
  /** Post straight away (Save and send / Save as unpaid). */
  @IsOptional() @IsBoolean() post?: boolean;
}

export class UpdateInvoiceDto extends InvoiceFieldsDto {
  @IsInt() @Min(1) version!: number;
}

export class PostInvoiceDto {
  /** Post even though the customer's credit limit would be crossed. */
  @IsOptional() @IsBoolean() overrideCreditLimit?: boolean;
}

export class VoidInvoiceDto {
  @IsString() @Length(3, 500) reason!: string;
}

export const INVOICE_TABS = [
  'all',
  'draft',
  'unpaid',
  'overdue',
  'partially_paid',
  'paid',
  'void',
] as const;
export type InvoiceTab = (typeof INVOICE_TABS)[number];

export class ListInvoicesQuery {
  @IsUUID() entityId!: string;
  @IsOptional() @IsIn(INVOICE_TABS) status?: InvoiceTab;
  @IsOptional() @IsUUID() customerId?: string;
  /** Invoice number, reference or customer name. */
  @IsOptional() @IsString() @MaxLength(100) search?: string;
  @IsOptional() @Matches(DATE, DATE_MSG) from?: string;
  @IsOptional() @Matches(DATE, DATE_MSG) to?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(500) pageSize?: number;
}
