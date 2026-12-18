import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import type { ShipmentStatus } from '@oms/oms-domain';
import type { CourierMode } from '../../couriers/providers';
import { paise } from '../../orders/entities/order.enums';
import type { PostalAddress } from '../../orders/entities/order.enums';

/** Ship-to snapshot on the shipment (address at label time plus contact for the courier). */
export interface ShipToAddress extends PostalAddress {
  name: string;
  phone: string;
  email?: string | null;
}

/** Proof of delivery stored from the first `delivered` event (§6.5). */
export interface ProofOfDelivery {
  receiverName?: string | null;
  relation?: string | null;
  deliveredAt: string;
  otpVerified?: boolean;
  signatureUrl?: string | null;
  photoUrl?: string | null;
  location?: string | null;
}

/** A shipment (Build Spec 1 §6.2–6.5, §9 `shipments`). Own status machine (`shipmentMachine`). */
@Entity({ name: 'shipments' })
export class Shipment {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'order_id', type: 'uuid' }) orderId!: string;
  @Column({ name: 'shipment_no', type: 'varchar', length: 32 }) shipmentNo!: string;

  @Column({ name: 'courier_account_id', type: 'uuid' }) courierAccountId!: string;
  @Column({ name: 'courier_code', type: 'varchar', length: 32 }) courierCode!: string;
  @Column({ name: 'sub_courier', type: 'varchar', length: 64, nullable: true })
  subCourier!: string | null;
  @Column({ type: 'varchar', length: 16 }) mode!: CourierMode;
  /** `reverse` = return pickup (design note 08): never syncs the order, drives the return. */
  @Column({ type: 'varchar', length: 8, default: 'forward' }) direction!: 'forward' | 'reverse';
  @Column({ name: 'return_id', type: 'uuid', nullable: true }) returnId!: string | null;
  @Column({ type: 'varchar', length: 64, nullable: true }) awb!: string | null;

  @Column({ type: 'varchar', length: 24 }) status!: ShipmentStatus;
  @Column({ name: 'status_changed_at', type: 'timestamptz' }) statusChangedAt!: Date;

  @Column({ name: 'payment_mode', type: 'varchar', length: 16 }) paymentMode!: string;
  @Column({ name: 'cod_amount_paise', ...paise }) codAmountPaise!: number;
  @Column({ name: 'declared_value_paise', ...paise }) declaredValuePaise!: number;

  @Column({ name: 'ship_from_location_id', type: 'uuid' }) shipFromLocationId!: string;
  @Column({ name: 'ship_to_address', type: 'jsonb' }) shipToAddress!: ShipToAddress;
  @Column({ name: 'destination_pincode', type: 'char', length: 6 }) destinationPincode!: string;
  @Column({ name: 'destination_city', type: 'varchar', length: 100, nullable: true })
  destinationCity!: string | null;
  @Column({ name: 'destination_state', type: 'varchar', length: 100, nullable: true })
  destinationState!: string | null;

  @Column({ name: 'label_file_id', type: 'uuid', nullable: true }) labelFileId!: string | null;
  @Column({ name: 'label_zpl_file_id', type: 'uuid', nullable: true })
  labelZplFileId!: string | null;
  @Column({ name: 'label_generated_at', type: 'timestamptz', nullable: true })
  labelGeneratedAt!: Date | null;
  @Column({ name: 'label_error', type: 'varchar', length: 500, nullable: true })
  labelError!: string | null;
  @Column({ name: 'manifest_id', type: 'uuid', nullable: true }) manifestId!: string | null;
  @Column({ name: 'pickup_id', type: 'uuid', nullable: true }) pickupId!: string | null;
  @Column({ name: 'routing_code', type: 'varchar', length: 32, nullable: true })
  routingCode!: string | null;
  @Column({ name: 'invoice_no', type: 'varchar', length: 40, nullable: true })
  invoiceNo!: string | null;
  @Column({ name: 'invoice_date', type: 'date', nullable: true }) invoiceDate!: string | null;

  @Column({ name: 'expected_pickup_at', type: 'timestamptz', nullable: true })
  expectedPickupAt!: Date | null;
  @Column({ name: 'picked_up_at', type: 'timestamptz', nullable: true }) pickedUpAt!: Date | null;
  @Column({ name: 'promised_delivery_date', type: 'date', nullable: true })
  promisedDeliveryDate!: string | null;
  @Column({ name: 'expected_delivery_date', type: 'date', nullable: true })
  expectedDeliveryDate!: string | null;
  @Column({ name: 'delivered_at', type: 'timestamptz', nullable: true }) deliveredAt!: Date | null;
  @Column({ type: 'jsonb', nullable: true }) pod!: ProofOfDelivery | null;
  @Column({ type: 'integer', default: 0 }) attempts!: number;
  @Column({ name: 'is_delayed', type: 'boolean', default: false }) isDelayed!: boolean;
  @Column({ name: 'is_stuck', type: 'boolean', default: false }) isStuck!: boolean;
  @Column({ name: 'last_event_at', type: 'timestamptz', nullable: true })
  lastEventAt!: Date | null;
  @Column({ name: 'last_event_status', type: 'varchar', length: 120, nullable: true })
  lastEventStatus!: string | null;
  @Column({ name: 'last_event_location', type: 'varchar', length: 120, nullable: true })
  lastEventLocation!: string | null;
  @Column({ name: 'last_polled_at', type: 'timestamptz', nullable: true })
  lastPolledAt!: Date | null;
  @Column({ name: 'rto_initiated_at', type: 'timestamptz', nullable: true })
  rtoInitiatedAt!: Date | null;
  @Column({ name: 'rto_delivered_at', type: 'timestamptz', nullable: true })
  rtoDeliveredAt!: Date | null;

  @Column({ name: 'expected_freight_paise', ...paise }) expectedFreightPaise!: number;
  @Column({ name: 'expected_cod_fee_paise', ...paise }) expectedCodFeePaise!: number;
  @Column({ name: 'expected_fuel_paise', ...paise }) expectedFuelPaise!: number;
  @Column({ name: 'expected_gst_paise', ...paise }) expectedGstPaise!: number;
  @Column({ name: 'expected_rto_paise', ...paise }) expectedRtoPaise!: number;
  @Column({ name: 'rate_card_version_id', type: 'uuid', nullable: true })
  rateCardVersionId!: string | null;
  @Column({ type: 'varchar', length: 8, nullable: true }) zone!: string | null;
  @Column({ name: 'tat_days', type: 'integer', nullable: true }) tatDays!: number | null;
  @Column({ name: 'chargeable_weight_g', type: 'integer', default: 0 }) chargeableWeightG!: number;
  @Column({ name: 'declared_weight_g', type: 'integer', default: 0 }) declaredWeightG!: number;
  @Column({ name: 'packed_weight_g', type: 'integer', nullable: true })
  packedWeightG!: number | null;
  @Column({ name: 'weight_variance_flag', type: 'boolean', default: false })
  weightVarianceFlag!: boolean;

  @Column({ name: 'cancel_reason', type: 'varchar', length: 255, nullable: true })
  cancelReason!: string | null;
  @Column({ name: 'cancelled_at', type: 'timestamptz', nullable: true }) cancelledAt!: Date | null;
  @Column({ name: 'replaced_by_shipment_id', type: 'uuid', nullable: true })
  replacedByShipmentId!: string | null;

  @Column({ type: 'integer', default: 1 }) version!: number;
  @Column({ name: 'created_by', type: 'varchar', length: 128, nullable: true })
  createdBy!: string | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt!: Date;
}

@Entity({ name: 'shipment_packages' })
export class ShipmentPackage {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'shipment_id', type: 'uuid' }) shipmentId!: string;
  @Column({ name: 'package_no', type: 'integer' }) packageNo!: number;
  @Column({ name: 'length_mm', type: 'integer' }) lengthMm!: number;
  @Column({ name: 'width_mm', type: 'integer' }) widthMm!: number;
  @Column({ name: 'height_mm', type: 'integer' }) heightMm!: number;
  @Column({ name: 'declared_weight_g', type: 'integer' }) declaredWeightG!: number;
  @Column({ name: 'packed_weight_g', type: 'integer', nullable: true })
  packedWeightG!: number | null;
  @Column({ name: 'volumetric_weight_g', type: 'integer' }) volumetricWeightG!: number;
  @Column({ name: 'box_preset_id', type: 'varchar', length: 64, nullable: true })
  boxPresetId!: string | null;
  @Column({ name: 'photo_file_ids', type: 'uuid', array: true, default: () => "'{}'" })
  photoFileIds!: string[];
  @Column({ name: 'wms_package_id', type: 'varchar', length: 64, nullable: true })
  wmsPackageId!: string | null;
  @Column({ type: 'varchar', length: 255, nullable: true }) contents!: string | null;
}

@Entity({ name: 'shipment_items' })
export class ShipmentItem {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'shipment_id', type: 'uuid' }) shipmentId!: string;
  @Column({ name: 'package_id', type: 'uuid', nullable: true }) packageId!: string | null;
  @Column({ name: 'order_line_id', type: 'uuid' }) orderLineId!: string;
  @Column({ type: 'integer' }) qty!: number;
  @Column({ name: 'batch_no', type: 'varchar', length: 64, nullable: true })
  batchNo!: string | null;
}

export type ShipmentChangeSource = 'user' | 'system' | 'courier' | 'wms' | 'api';

@Entity({ name: 'shipment_status_history' })
export class ShipmentStatusHistory {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'shipment_id', type: 'uuid' }) shipmentId!: string;
  @Column({ name: 'from_status', type: 'varchar', length: 24, nullable: true })
  fromStatus!: ShipmentStatus | null;
  @Column({ name: 'to_status', type: 'varchar', length: 24 }) toStatus!: ShipmentStatus;
  @Column({ type: 'varchar', length: 32 }) action!: string;
  @Column({ type: 'varchar', length: 16 }) source!: ShipmentChangeSource;
  @Column({ name: 'reason_code', type: 'varchar', length: 64, nullable: true })
  reasonCode!: string | null;
  @Column({ type: 'varchar', length: 500, nullable: true }) note!: string | null;
  @Column({ name: 'changed_by', type: 'varchar', length: 128, nullable: true })
  changedBy!: string | null;
  @Column({ name: 'request_id', type: 'varchar', length: 64, nullable: true })
  requestId!: string | null;
  @CreateDateColumn({ name: 'changed_at', type: 'timestamptz' }) changedAt!: Date;
}

export const SHIPPING_FILE_KINDS = [
  'label_pdf',
  'label_zpl',
  'label_bulk_pdf',
  'manifest_pdf',
  'invoice_pdf',
  'pod',
] as const;
export type ShippingFileKind = (typeof SHIPPING_FILE_KINDS)[number];

/** Stored documents (labels, manifests, POD). Bytes in Postgres until object storage lands. */
@Entity({ name: 'shipping_files' })
export class ShippingFile {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ type: 'varchar', length: 24 }) kind!: ShippingFileKind;
  @Column({ name: 'content_type', type: 'varchar', length: 64 }) contentType!: string;
  @Column({ type: 'varchar', length: 160 }) filename!: string;
  @Column({ name: 'size_bytes', type: 'integer' }) sizeBytes!: number;
  @Column({ type: 'bytea', select: false }) content!: Buffer;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
}
