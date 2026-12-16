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
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { InvoiceLineDto } from '../invoices/invoice.dto';
import { GST_TREATMENTS, GstTreatment } from '../tax/gst-calculator';
import { CHALLAN_TYPES, ChallanType, SalesDocumentKind } from './sales-document-rules';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DATE_MSG = { message: 'must be a date YYYY-MM-DD' };
const KINDS: SalesDocumentKind[] = ['estimate', 'sales_order', 'challan'];

export class SalesDocumentFieldsDto {
  @IsOptional() @IsUUID() customerId?: string;
  @IsOptional() @IsUUID() gstRegistrationId?: string;
  @IsOptional() @Matches(DATE, DATE_MSG) documentDate?: string;
  /** Estimates: valid until. */
  @IsOptional() @Matches(DATE, DATE_MSG) expiryDate?: string | null;
  /** Sales orders: expected shipment; challans: expected return. */
  @IsOptional() @Matches(DATE, DATE_MSG) expectedDate?: string | null;
  /** Delivery challans only. */
  @IsOptional() @IsIn(CHALLAN_TYPES) challanType?: ChallanType;
  @IsOptional() @IsString() @MaxLength(64) referenceNo?: string | null;
  @IsOptional() @IsIn(GST_TREATMENTS) gstTreatment?: GstTreatment;
  @IsOptional() @Matches(/^\d{2}$/) placeOfSupply?: string;
  @IsOptional() @IsInt() @Min(0) @Max(365) paymentTermsDays?: number | null;
  @IsOptional() @IsInt() @Min(0) @Max(Number.MAX_SAFE_INTEGER) overallDiscountPaise?: number;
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

export class CreateSalesDocumentDto extends SalesDocumentFieldsDto {
  @IsUUID() entityId!: string;
  @IsIn(KINDS) kind!: SalesDocumentKind;
  /** Number it at once: estimate sent, order confirmed, challan issued. */
  @IsOptional() @IsBoolean() issue?: boolean;
}

export class UpdateSalesDocumentDto extends SalesDocumentFieldsDto {
  @IsInt() @Min(1) version!: number;
}

export class ListSalesDocumentsQuery {
  @IsUUID() entityId!: string;
  @IsIn(KINDS) kind!: SalesDocumentKind;
  /** A display status (draft, sent, expired, confirmed, partially_invoiced…) or all. */
  @IsOptional() @IsString() @MaxLength(24) status?: string;
  @IsOptional() @IsUUID() customerId?: string;
  /** Number, reference or customer name. */
  @IsOptional() @IsString() @MaxLength(100) search?: string;
  @IsOptional() @Matches(DATE, DATE_MSG) from?: string;
  @IsOptional() @Matches(DATE, DATE_MSG) to?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(500) pageSize?: number;
}

export class ConvertLineDto {
  @IsUUID() lineId!: string;
  @IsNumber({ maxDecimalPlaces: 4 }) @Min(0.0001) quantity!: number;
}

export class ConvertToInvoiceDto {
  /** Default: today. */
  @IsOptional() @Matches(DATE, DATE_MSG) invoiceDate?: string;
  /** Sales orders and challans: what to invoice now. Default: everything left. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => ConvertLineDto)
  lines?: ConvertLineDto[];
  /** Post the invoice at once (default: a draft to check). */
  @IsOptional() @IsBoolean() post?: boolean;
}

export class StatusNoteDto {
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}
