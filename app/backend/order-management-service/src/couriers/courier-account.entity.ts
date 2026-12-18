import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import type { CourierMode, CourierService, ProviderKind } from './providers';

export const CREDENTIALS_STATUSES = ['missing', 'untested', 'ok', 'failed', 'inherited'] as const;
export type CredentialsStatus = (typeof CREDENTIALS_STATUSES)[number];

export const ACCOUNT_STATUSES = ['active', 'paused', 'disabled'] as const;
export type CourierAccountStatus = (typeof ACCOUNT_STATUSES)[number];

export const LABEL_FORMATS = ['a4', 'thermal_4x6'] as const;
export type LabelFormat = (typeof LABEL_FORMATS)[number];

export const TRACKING_METHODS = ['webhook', 'polling'] as const;
export type TrackingMethod = (typeof TRACKING_METHODS)[number];

export const LOCATION_REGISTRATION_STATUSES = ['pending', 'registered', 'failed'] as const;

export interface RegisteredLocation {
  locationId: string;
  /** The pickup location's name/code at the courier (e.g. Delhivery warehouse name). */
  courierCode: string | null;
  status: (typeof LOCATION_REGISTRATION_STATUSES)[number];
  registeredAt: string | null;
}

/** BIGINT columns come back from pg as strings; money/limits are paise numbers in the app. */
export const nullableBigint = {
  to: (value: number | null | undefined) => (value === undefined ? undefined : value),
  from: (value: string | null) => (value === null ? null : Number(value)),
};

/**
 * A courier account (Build Spec 1 §8.4, §9 `courier_accounts`). A brand may have several per
 * provider (one per entity). Aggregator couriers are child rows with `parent_account_id`.
 * `credentials_enc` is AES-256-GCM ciphertext and is never selected unless asked for.
 */
@Entity({ name: 'courier_accounts' })
@Index('uq_courier_accounts_org_label', ['organisationId', 'label'], { unique: true })
export class CourierAccount {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;

  @Column({ type: 'varchar', length: 32 }) provider!: string;
  @Column({ type: 'varchar', length: 16 }) kind!: ProviderKind;
  @Column({ name: 'parent_account_id', type: 'uuid', nullable: true })
  parentAccountId!: string | null;
  /** The aggregator's own id for this courier (Shiprocket courier_company_id …). */
  @Column({ name: 'aggregator_courier_id', type: 'varchar', length: 64, nullable: true })
  aggregatorCourierId!: string | null;
  /** Reserved for the §9 `connection_id` once connections exist (P8). */
  @Column({ name: 'connection_id', type: 'uuid', nullable: true }) connectionId!: string | null;

  @Column({ type: 'varchar', length: 100 }) label!: string;
  @Column({ name: 'entity_id', type: 'varchar', length: 64, nullable: true })
  entityId!: string | null;
  @Column({ type: 'text', array: true }) modes!: CourierMode[];
  @Column({ type: 'text', array: true }) services!: CourierService[];
  @Column({ name: 'label_format', type: 'varchar', length: 16 }) labelFormat!: LabelFormat;
  @Column({ name: 'tracking_method', type: 'varchar', length: 16 })
  trackingMethod!: TrackingMethod;
  @Column({ name: 'volumetric_divisor', type: 'integer' }) volumetricDivisor!: number;
  @Column({ name: 'registered_locations', type: 'jsonb', default: () => "'[]'::jsonb" })
  registeredLocations!: RegisteredLocation[];

  @Column({ name: 'credentials_enc', type: 'text', nullable: true, select: false })
  credentialsEnc?: string | null;
  @Column({ name: 'credentials_status', type: 'varchar', length: 16 })
  credentialsStatus!: CredentialsStatus;
  @Column({ name: 'last_tested_at', type: 'timestamptz', nullable: true })
  lastTestedAt!: Date | null;
  @Column({ name: 'last_test_error', type: 'varchar', length: 500, nullable: true })
  lastTestError!: string | null;

  @Column({ type: 'varchar', length: 16 }) status!: CourierAccountStatus;
  @Column({ name: 'last_label_at', type: 'timestamptz', nullable: true })
  lastLabelAt!: Date | null;
  @Column({ name: 'failures_today', type: 'integer', default: 0 }) failuresToday!: number;
  /** Connection health (design note 09): `unknown` until the first live call. */
  @Column({ type: 'varchar', length: 10, default: 'unknown' })
  health!: 'unknown' | 'ok' | 'degraded' | 'down';
  @Column({ name: 'health_changed_at', type: 'timestamptz', nullable: true })
  healthChangedAt!: Date | null;
  @Column({ name: 'last_success_at', type: 'timestamptz', nullable: true })
  lastSuccessAt!: Date | null;
  @Column({ name: 'last_error', type: 'varchar', length: 500, nullable: true })
  lastError!: string | null;
  @Column({ name: 'last_error_at', type: 'timestamptz', nullable: true }) lastErrorAt!: Date | null;
  @Column({ name: 'consecutive_failures', type: 'integer', default: 0 })
  consecutiveFailures!: number;
  @Column({ name: 'max_cod_paise', type: 'bigint', nullable: true, transformer: nullableBigint })
  maxCodPaise!: number | null;
  @Column({ name: 'max_weight_g', type: 'integer', nullable: true }) maxWeightG!: number | null;
  /** Value and dimension limits (§6.1 panel, addendum A6). */
  @Column({
    name: 'max_declared_value_paise',
    type: 'bigint',
    nullable: true,
    transformer: nullableBigint,
  })
  maxDeclaredValuePaise!: number | null;
  @Column({ name: 'max_length_mm', type: 'integer', nullable: true }) maxLengthMm!: number | null;
  @Column({ name: 'max_width_mm', type: 'integer', nullable: true }) maxWidthMm!: number | null;
  @Column({ name: 'max_height_mm', type: 'integer', nullable: true }) maxHeightMm!: number | null;

  /** Optimistic version for PATCH (If-Match); bumped explicitly by the service. */
  @Column({ type: 'integer', default: 1 }) version!: number;
  @Column({ name: 'created_by', type: 'varchar', length: 128, nullable: true })
  createdBy!: string | null;
  @Column({ name: 'updated_by', type: 'varchar', length: 128, nullable: true })
  updatedBy!: string | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt!: Date;
}
