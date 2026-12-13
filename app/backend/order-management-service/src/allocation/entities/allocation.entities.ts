import type { AllocationConditions, RuleOutcome } from '@oms/oms-domain';
import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

/** Ordered courier allocation rule (Build Spec 1 §8.7, §9 `allocation_rules`). */
@Entity({ name: 'allocation_rules' })
export class AllocationRule {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ type: 'varchar', length: 120 }) name!: string;
  /** 1 = evaluated first. NULL once the rule is deleted (kept for the decision log). */
  @Column({ type: 'integer', nullable: true }) priority!: number | null;
  @Column({ type: 'jsonb', default: () => "'{}'::jsonb" }) conditions!: AllocationConditions;
  @Column({ type: 'jsonb' }) outcome!: RuleOutcome;
  @Column({ name: 'is_active', type: 'boolean', default: true }) isActive!: boolean;
  /** Bumped by the service on every change; snapshot kept in `allocation_rule_versions`. */
  @Column({ type: 'integer', default: 1 }) version!: number;
  @Column({ name: 'created_by', type: 'varchar', length: 128, nullable: true })
  createdBy!: string | null;
  @Column({ name: 'updated_by', type: 'varchar', length: 128, nullable: true })
  updatedBy!: string | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt!: Date;
}

export interface RuleSnapshot {
  name: string;
  priority: number | null;
  conditions: AllocationConditions;
  outcome: RuleOutcome;
  isActive: boolean;
}

/** One saved version of a rule, so `allocations.rule_version` always resolves. */
@Entity({ name: 'allocation_rule_versions' })
export class AllocationRuleVersion {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'rule_id', type: 'uuid' }) ruleId!: string;
  @Column({ type: 'integer' }) version!: number;
  @Column({ type: 'jsonb' }) snapshot!: RuleSnapshot;
  @Column({ name: 'changed_by', type: 'varchar', length: 128, nullable: true })
  changedBy!: string | null;
  @CreateDateColumn({ name: 'changed_at', type: 'timestamptz' }) changedAt!: Date;
}

export const ALLOCATION_STATUSES = ['active', 'released', 'superseded'] as const;
export type AllocationStatus = (typeof ALLOCATION_STATUSES)[number];

export interface LocationCandidate {
  locationId: string;
  code: string;
  name: string;
  fullStock: boolean;
  distanceClass: string;
  channelAllowed: boolean;
  rank: number;
  lines: { orderLineId: string; skuCode: string; qty: number; available: number }[];
}

export interface CourierCandidate {
  courierAccountId: string;
  courierName: string;
  mode: string | null;
  serviceable: boolean;
  reason?: string;
  costPaise: number | null;
  tatDays: number | null;
  score: number | null;
  rank: number | null;
  deliveredRate: number;
  rtoRate: number;
  blockedByRule?: boolean;
}

export interface Recommended {
  locationId: string | null;
  courierAccountId: string | null;
  mode: string | null;
}

/** Allocation decision log row (Build Spec 1 §9 `allocations`, Spec 0 §17). */
@Entity({ name: 'allocations' })
@Index('ix_allocations_org_order_decided', ['organisationId', 'orderId', 'decidedAt'])
export class Allocation {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'order_id', type: 'uuid' }) orderId!: string;
  @Column({ name: 'location_id', type: 'uuid' }) locationId!: string;
  @Column({ name: 'courier_account_id', type: 'uuid', nullable: true })
  courierAccountId!: string | null;
  @Column({ type: 'varchar', length: 16, nullable: true }) mode!: string | null;
  @Column({ name: 'decided_by', type: 'varchar', length: 8 }) decidedBy!: 'auto' | 'user';
  @Column({ name: 'rule_id', type: 'uuid', nullable: true }) ruleId!: string | null;
  @Column({ name: 'rule_version', type: 'integer', nullable: true }) ruleVersion!: number | null;
  @Column({ type: 'varchar', length: 32, nullable: true }) strategy!: string | null;
  @Column({ type: 'jsonb', default: () => "'{}'::jsonb" })
  candidates!: { locations: LocationCandidate[]; couriers: CourierCandidate[] };
  @Column({ type: 'jsonb', nullable: true }) recommended!: Recommended | null;
  @Column({ name: 'is_override', type: 'boolean', default: false }) isOverride!: boolean;
  @Column({ type: 'text', nullable: true }) reason!: string | null;
  @Column({ name: 'reservation_ids', type: 'uuid', array: true, default: () => "'{}'" })
  reservationIds!: string[];
  @Column({ type: 'varchar', length: 12, default: 'active' }) status!: AllocationStatus;
  @CreateDateColumn({ name: 'decided_at', type: 'timestamptz' }) decidedAt!: Date;
  @Column({ type: 'varchar', length: 128, nullable: true }) actor!: string | null;
}

/** Channel → allowed ship-from locations (no row for a channel = every location allowed). */
@Entity({ name: 'location_channel_rules' })
export class LocationChannelRule {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ type: 'varchar', length: 32 }) channel!: string;
  @Column({ name: 'location_id', type: 'uuid' }) locationId!: string;
  @Column({ type: 'integer', default: 100 }) priority!: number;
  /** Destination states this row applies to (empty = any). */
  @Column({ type: 'text', array: true, default: () => "'{}'" }) states!: string[];
  /** SKU group: applies when the order has any of these SKUs (empty = any). */
  @Column({ name: 'sku_codes', type: 'text', array: true, default: () => "'{}'" })
  skuCodes!: string[];
  /** Default ship-from for the channel when no specific row matches. */
  @Column({ name: 'is_default', type: 'boolean', default: false }) isDefault!: boolean;
}

/** WMS stand-in: stock per location and SKU. Dropped when the WMS stock API lands. */
@Entity({ name: 'wms_stub_stock' })
export class WmsStubStock {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'location_id', type: 'uuid' }) locationId!: string;
  @Column({ name: 'sku_id', type: 'uuid' }) skuId!: string;
  @Column({ name: 'on_hand', type: 'integer', default: 0 }) onHand!: number;
  @Column({ type: 'integer', default: 0 }) reserved!: number;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt!: Date;
}

/** WMS stand-in: one reservation per order line. Dropped when the WMS stock API lands. */
@Entity({ name: 'wms_stub_reservations' })
export class WmsStubReservation {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'order_line_id', type: 'uuid' }) orderLineId!: string;
  @Column({ name: 'sku_id', type: 'uuid' }) skuId!: string;
  @Column({ name: 'location_id', type: 'uuid' }) locationId!: string;
  @Column({ type: 'integer' }) qty!: number;
  @Column({ type: 'varchar', length: 12, default: 'reserved' }) status!:
    'reserved' | 'released' | 'consumed';
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  @Column({ name: 'released_at', type: 'timestamptz', nullable: true }) releasedAt!: Date | null;
}

export const ALLOCATION_ENTITIES = [
  AllocationRule,
  AllocationRuleVersion,
  Allocation,
  LocationChannelRule,
  WmsStubStock,
  WmsStubReservation,
];
