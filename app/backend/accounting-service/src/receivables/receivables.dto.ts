import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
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
import { InvoiceLineDto } from '../invoices/invoice.dto';
import { GST_TREATMENTS, GstTreatment } from '../tax/gst-calculator';
import {
  CREDIT_NOTE_REASONS,
  CreditNoteReason,
  PAYMENT_MODES,
  PaymentMode,
} from './receivables.entities';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DATE_MSG = { message: 'must be a date YYYY-MM-DD' };
const MAX_PAISE = Number.MAX_SAFE_INTEGER;

export class AllocationDto {
  @IsUUID() invoiceId!: string;
  @IsInt() @Min(1) @Max(MAX_PAISE) amountPaise!: number;
}

// ---------- payments received ----------

export class CreatePaymentDto {
  @IsUUID() entityId!: string;
  @IsUUID() customerId!: string;
  @Matches(DATE, DATE_MSG) paymentDate!: string;
  @IsIn(PAYMENT_MODES) mode!: PaymentMode;
  /** UTR, UPI reference, gateway id… */
  @IsOptional() @IsString() @MaxLength(64) referenceNo?: string;
  @IsOptional() @IsString() @MaxLength(16) chequeNo?: string;
  @IsOptional() @Matches(DATE, DATE_MSG) chequeDate?: string;
  /** Bank or cash account the money went into. */
  @IsUUID() depositAccountId!: string;
  /** What the customer sent, before bank charges. */
  @IsInt() @Min(1) @Max(MAX_PAISE) amountPaise!: number;
  @IsOptional() @IsInt() @Min(0) @Max(MAX_PAISE) bankChargesPaise?: number;
  /** TDS deducted by the customer (counts as paid on the invoices). */
  @IsOptional() @IsInt() @Min(0) @Max(MAX_PAISE) tdsPaise?: number;
  @IsOptional() @IsString() @MaxLength(4000) notes?: string;
  /**
   * Foreign parties (B7): the amount in their currency. `amountPaise` is then the rupees
   * the bank shows, and allocation amounts are in the party's currency (all of it allocated).
   */
  @IsOptional() @IsInt() @Min(1) @Max(MAX_PAISE) fcAmountPaise?: number;
  /**
   * Which invoices this pays. Leave out to apply automatically, oldest due first; send an empty
   * list to keep it all as an advance.
   */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => AllocationDto)
  allocations?: AllocationDto[];
}

export class VoidDto {
  @IsString() @Length(3, 500) reason!: string;
}

export class ApplyCreditDto {
  /** Default: today (never before the payment or credit note, nor the invoice). */
  @IsOptional() @Matches(DATE, DATE_MSG) date?: string;
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => AllocationDto)
  allocations!: AllocationDto[];
}

export class RefundDto {
  @Matches(DATE, DATE_MSG) date!: string;
  @IsInt() @Min(1) @Max(MAX_PAISE) amountPaise!: number;
  /** Bank or cash account the refund is paid from. */
  @IsUUID() accountId!: string;
  @IsIn(PAYMENT_MODES) mode!: PaymentMode;
  @IsOptional() @IsString() @MaxLength(64) referenceNo?: string;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}

export class ListPaymentsQuery {
  @IsUUID() entityId!: string;
  @IsOptional() @IsIn(['all', 'posted', 'void', 'unapplied']) status?:
    'all' | 'posted' | 'void' | 'unapplied';
  @IsOptional() @IsUUID() customerId?: string;
  /** Payment number, reference or customer name. */
  @IsOptional() @IsString() @MaxLength(100) search?: string;
  @IsOptional() @Matches(DATE, DATE_MSG) from?: string;
  @IsOptional() @Matches(DATE, DATE_MSG) to?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(500) pageSize?: number;
}

// ---------- credit notes ----------

export class CreditNoteFieldsDto {
  @IsOptional() @IsUUID() customerId?: string;
  /** The invoice being corrected; its customer, registration, treatment and place of supply are used. */
  @IsOptional() @IsUUID() invoiceId?: string | null;
  @IsOptional() @IsUUID() gstRegistrationId?: string;
  @IsOptional() @Matches(DATE, DATE_MSG) creditNoteDate?: string;
  @IsOptional() @IsIn(CREDIT_NOTE_REASONS) reason?: CreditNoteReason;
  @IsOptional() @IsString() @MaxLength(64) referenceNo?: string | null;
  @IsOptional() @IsIn(GST_TREATMENTS) gstTreatment?: GstTreatment;
  @IsOptional() @Matches(/^\d{2}$/) placeOfSupply?: string;
  @IsOptional() @IsInt() @Min(0) @Max(MAX_PAISE) overallDiscountPaise?: number;
  @IsOptional() @IsString() @MaxLength(4000) notes?: string | null;
  /** Leave out with an invoice to copy all its lines. Account default: Sales returns. */
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => InvoiceLineDto)
  lines?: InvoiceLineDto[];
}

export class CreateCreditNoteDto extends CreditNoteFieldsDto {
  @IsUUID() entityId!: string;
  @IsOptional() @IsBoolean() post?: boolean;
}

export class UpdateCreditNoteDto extends CreditNoteFieldsDto {
  @IsInt() @Min(1) version!: number;
}

export class ListCreditNotesQuery {
  @IsUUID() entityId!: string;
  @IsOptional() @IsIn(['all', 'draft', 'open', 'closed', 'void']) status?:
    'all' | 'draft' | 'open' | 'closed' | 'void';
  @IsOptional() @IsUUID() customerId?: string;
  @IsOptional() @IsUUID() invoiceId?: string;
  @IsOptional() @IsString() @MaxLength(100) search?: string;
  @IsOptional() @Matches(DATE, DATE_MSG) from?: string;
  @IsOptional() @Matches(DATE, DATE_MSG) to?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(500) pageSize?: number;
}

// ---------- receivables ----------

export class WriteOffDto {
  @Matches(DATE, DATE_MSG) date!: string;
  @IsString() @Length(3, 500) reason!: string;
}

export class UndoApplicationDto {
  /** Default: the date it was applied. */
  @IsOptional() @Matches(DATE, DATE_MSG) date?: string;
}

export class CustomerCreditsQuery {
  @IsUUID() entityId!: string;
  @IsUUID() customerId!: string;
}
