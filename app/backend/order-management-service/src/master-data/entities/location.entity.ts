import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
  VersionColumn,
} from 'typeorm';
import type { BusinessHours } from '@oms/oms-domain';
import { PostalAddress } from '../../orders/entities/order.enums';

export const LOCATION_TYPES = ['warehouse', 'store', 'dark_store'] as const;
export type LocationType = (typeof LOCATION_TYPES)[number];

/**
 * Ship-from location stub (P1-09, Build Spec 1 §9 master data). The warehouse service will own
 * locations once its persistence is designed; until then the OMS keeps this minimal copy.
 */
@Entity({ name: 'locations' })
@Index('uq_locations_org_code', ['organisationId', 'code'], { unique: true })
export class Location {
  @PrimaryGeneratedColumn('uuid') id!: string;

  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;

  @Column({ type: 'varchar', length: 32 }) code!: string;
  @Column({ type: 'varchar', length: 255 }) name!: string;
  @Column({ type: 'varchar', length: 16 }) type!: LocationType;
  @Column({ type: 'jsonb' }) address!: PostalAddress;
  @Column({ type: 'char', length: 6 }) pincode!: string;
  @Column({ type: 'varchar', length: 15, nullable: true }) gstin!: string | null;
  @Column({ name: 'is_active', type: 'boolean', default: true }) isActive!: boolean;
  /** Pickup contact the courier calls (pickup addresses per brand, 11 Dec 2026). */
  @Column({ name: 'contact_name', type: 'varchar', length: 120, nullable: true })
  contactName!: string | null;
  @Column({ name: 'contact_phone', type: 'varchar', length: 20, nullable: true })
  contactPhone!: string | null;
  @Column({ name: 'contact_email', type: 'varchar', length: 160, nullable: true })
  contactEmail!: string | null;
  /** The brand's default pickup location (at most one per organisation). */
  @Column({ name: 'is_default', type: 'boolean', default: false }) isDefault!: boolean;
  /** SLA calendar (Phase 5, §10): IANA timezone, business hours, holidays (`YYYY-MM-DD`). */
  @Column({ type: 'varchar', length: 64, default: 'Asia/Kolkata' }) timezone!: string;
  @Column({ name: 'business_hours', type: 'jsonb' }) businessHours!: BusinessHours;
  @Column({ type: 'date', array: true, default: () => "'{}'" }) holidays!: string[];
  /** Allocation tie-break: lower ranks first (§8.8 "location priority"). */
  @Column({ type: 'integer', default: 100 }) priority!: number;

  @VersionColumn({ default: 1 }) version!: number;
  @Column({ name: 'created_by', type: 'varchar', length: 128, nullable: true })
  createdBy!: string | null;
  @Column({ name: 'updated_by', type: 'varchar', length: 128, nullable: true })
  updatedBy!: string | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt!: Date;
}
