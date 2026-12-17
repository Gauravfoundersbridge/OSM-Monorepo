import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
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
import { DeducteeKind } from '../tax/rules/tds-rules';
import { GST_TREATMENTS, GstTreatment, RecordSource } from './contacts.entities';

const MAX_PAISE = Number.MAX_SAFE_INTEGER;
const SOURCES: RecordSource[] = ['manual', 'import', 'oms', 'wms'];
const toBool = ({ value }: { value: unknown }) =>
  value === 'true' ? true : value === 'false' ? false : value;

export class AddressDto {
  @IsOptional() @IsString() @MaxLength(120) attention?: string;
  @IsOptional() @IsString() @MaxLength(200) line1?: string;
  @IsOptional() @IsString() @MaxLength(200) line2?: string;
  @IsOptional() @IsString() @MaxLength(80) city?: string;
  /** GST state code, e.g. 27 for Maharashtra. */
  @IsOptional()
  @Matches(/^\d{2}$/, { message: 'stateCode must be a 2-digit GST state code' })
  stateCode?: string;
  @IsOptional() @IsString() @MaxLength(12) pincode?: string;
  @IsOptional() @IsString() @MaxLength(60) country?: string;
  @IsOptional() @IsString() @MaxLength(32) phone?: string;
}

export class ContactPersonDto {
  @IsString() @Length(1, 120) name!: string;
  @IsOptional() @IsEmail() email?: string;
  @IsOptional() @IsString() @MaxLength(32) phone?: string;
  @IsOptional() @IsString() @MaxLength(80) designation?: string;
  @IsOptional() @IsBoolean() isPrimary?: boolean;
}

class ContactFieldsDto {
  @IsOptional() @IsBoolean() isCustomer?: boolean;
  @IsOptional() @IsBoolean() isVendor?: boolean;
  @IsOptional() @IsString() @MaxLength(200) companyName?: string | null;
  @IsOptional() @IsEmail() email?: string | null;
  @IsOptional() @IsString() @MaxLength(32) phone?: string | null;
  @IsOptional() @IsString() @MaxLength(15) gstin?: string | null;
  @IsOptional() @IsString() @MaxLength(10) pan?: string | null;
  /** Default: the GSTIN's state, else the shipping or billing state; 96 for overseas. */
  @IsOptional() @Matches(/^\d{2}$/) placeOfSupply?: string | null;
  @IsOptional() @ValidateNested() @Type(() => AddressDto) billingAddress?: AddressDto | null;
  @IsOptional() @ValidateNested() @Type(() => AddressDto) shippingAddress?: AddressDto | null;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => ContactPersonDto)
  contactPersons?: ContactPersonDto[];
  @IsOptional() @IsInt() @Min(0) @Max(365) paymentTermsDays?: number | null;
  @IsOptional() @IsInt() @Min(0) @Max(MAX_PAISE) creditLimitPaise?: number | null;
  @IsOptional() @IsBoolean() creditHold?: boolean;
  /** Currency of the party's invoices or bills (B7); INR unless they trade abroad. */
  @IsOptional() @Matches(/^[A-Z]{3}$/) currency?: string;
  @IsOptional() @IsUUID() receivableAccountId?: string | null;
  @IsOptional() @IsUUID() payableAccountId?: string | null;
  @IsOptional()
  @IsIn(['individual_huf', 'company', 'firm', 'other'])
  deducteeKind?: DeducteeKind | null;
  @IsOptional() @IsString() @MaxLength(12) tdsSection?: string | null;
  @IsOptional() @IsIn(['micro', 'small', 'medium']) msmeType?: 'micro' | 'small' | 'medium' | null;
  @IsOptional() @IsString() @MaxLength(19) udyamNumber?: string | null;
  /** Vendor bank account (payment runs). */
  @IsOptional() @IsString() @MaxLength(120) bankAccountName?: string | null;
  @IsOptional() @IsString() @MaxLength(18) bankAccountNumber?: string | null;
  @IsOptional() @IsString() @MaxLength(11) bankIfsc?: string | null;
  @IsOptional() @IsString() @MaxLength(120) bankName?: string | null;
  @IsOptional() @IsString() @MaxLength(4000) notes?: string | null;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(40, { each: true })
  tags?: string[];
  /** Ids of this contact in other modules, e.g. { "oms.customerId": "c_123" }. */
  @IsOptional() @IsObject() externalRefs?: Record<string, string>;
}

export class CreateContactDto extends ContactFieldsDto {
  @IsUUID() entityId!: string;
  @IsString() @Length(1, 200) displayName!: string;
  @IsIn(GST_TREATMENTS) gstTreatment!: GstTreatment;
  @IsOptional() @IsIn(SOURCES) source?: RecordSource;
}

export class UpdateContactDto extends ContactFieldsDto {
  @IsInt() @Min(1) version!: number;
  @IsOptional() @IsString() @Length(1, 200) displayName?: string;
  @IsOptional() @IsIn(GST_TREATMENTS) gstTreatment?: GstTreatment;
  @IsOptional() @IsBoolean() isActive?: boolean;
}

export class ListContactsQuery {
  @IsUUID() entityId!: string;
  @IsOptional() @IsIn(['customer', 'vendor']) kind?: 'customer' | 'vendor';
  /** Name, company, GSTIN, PAN, email or phone. */
  @IsOptional() @IsString() @MaxLength(100) search?: string;
  @IsOptional() @IsIn(GST_TREATMENTS) gstTreatment?: GstTreatment;
  @IsOptional() @Transform(toBool) @IsBoolean() isActive?: boolean;
  /** Find by another module's id: `oms.customerId:c_123`. */
  @IsOptional() @Matches(/^[\w.-]{1,64}:.{1,128}$/) externalRef?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(500) pageSize?: number;
}

// ---------- items ----------

class ItemFieldsDto {
  @IsOptional() @IsString() @MaxLength(64) sku?: string | null;
  @IsOptional() @IsString() @MaxLength(16) unit?: string | null;
  @IsOptional() @IsString() @MaxLength(8) hsnSac?: string | null;
  /** Tax rate code (GST18, EXEMPT…). */
  @IsOptional() @IsString() @MaxLength(32) taxCode?: string | null;
  @IsOptional() @IsBoolean() isSellable?: boolean;
  @IsOptional() @IsInt() @Min(0) @Max(MAX_PAISE) salesPricePaise?: number | null;
  /** Default: Sales (4000). */
  @IsOptional() @IsUUID() salesAccountId?: string | null;
  @IsOptional() @IsString() @MaxLength(2000) salesDescription?: string | null;
  @IsOptional() @IsBoolean() isPurchasable?: boolean;
  @IsOptional() @IsInt() @Min(0) @Max(MAX_PAISE) purchasePricePaise?: number | null;
  /** Default: Cost of goods sold (5000). */
  @IsOptional() @IsUUID() purchaseAccountId?: string | null;
  @IsOptional() @IsString() @MaxLength(2000) purchaseDescription?: string | null;
  /** Ids of this item in other modules, e.g. { "wms.skuId": "sku_123" }. */
  @IsOptional() @IsObject() externalRefs?: Record<string, string>;
}

export class CreateItemDto extends ItemFieldsDto {
  @IsUUID() entityId!: string;
  @IsIn(['goods', 'service']) itemType!: 'goods' | 'service';
  @IsString() @Length(1, 200) name!: string;
  @IsOptional() @IsIn(SOURCES) source?: RecordSource;
}

export class UpdateItemDto extends ItemFieldsDto {
  @IsInt() @Min(1) version!: number;
  @IsOptional() @IsIn(['goods', 'service']) itemType?: 'goods' | 'service';
  @IsOptional() @IsString() @Length(1, 200) name?: string;
  @IsOptional() @IsBoolean() isActive?: boolean;
}

export class ListItemsQuery {
  @IsUUID() entityId!: string;
  @IsOptional() @IsIn(['goods', 'service']) itemType?: 'goods' | 'service';
  @IsOptional() @IsIn(['sales', 'purchases']) use?: 'sales' | 'purchases';
  /** Name, SKU or HSN/SAC. */
  @IsOptional() @IsString() @MaxLength(100) search?: string;
  @IsOptional() @Transform(toBool) @IsBoolean() isActive?: boolean;
  @IsOptional() @Matches(/^[\w.-]{1,64}:.{1,128}$/) externalRef?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(500) pageSize?: number;
}
