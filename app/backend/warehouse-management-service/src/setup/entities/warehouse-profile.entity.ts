import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryColumn,
  UpdateDateColumn,
  VersionColumn,
} from 'typeorm';

/** One per warehouse location: operating settings and thresholds (task.md §6.1). */
@Entity({ schema: 'wms', name: 'warehouse_profiles' })
export class WarehouseProfile {
  @PrimaryColumn({ name: 'location_id', type: 'uuid' }) locationId!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'operating_hours', type: 'jsonb', default: () => "'{}'::jsonb" })
  operatingHours!: Record<string, unknown>;
  @Column({ type: 'date', array: true, default: () => "'{}'" }) holidays!: string[];
  @Column({ name: 'courier_cutoffs', type: 'jsonb', default: () => "'{}'::jsonb" })
  courierCutoffs!: Record<string, unknown>;
  @Column({ name: 'receiving_bin_id', type: 'uuid', nullable: true }) receivingBinId!:
    string | null;
  @Column({ name: 'qc_policy', type: 'text', default: 'by_item_class' }) qcPolicy!:
    'none' | 'by_item_class' | 'all';
  @Column({ name: 'putaway_strategy_id', type: 'uuid', nullable: true }) putawayStrategyId!:
    string | null;
  @Column({ name: 'pick_strategy_id', type: 'uuid', nullable: true }) pickStrategyId!:
    string | null;
  @Column({ name: 'count_policy', type: 'jsonb', default: () => "'{}'::jsonb" })
  countPolicy!: Record<string, unknown>;
  @Column({ name: 'weight_tolerance_pct', type: 'numeric', precision: 5, scale: 2, default: 5 })
  weightTolerancePct!: string;
  @Column({ name: 'photo_required', type: 'boolean', default: true }) photoRequired!: boolean;
  @Column({ name: 'manual_qty_threshold', type: 'int', default: 10 }) manualQtyThreshold!: number;
  @Column({ name: 'adjustment_approval_paise', type: 'bigint', default: 500000 })
  adjustmentApprovalPaise!: string;
  @Column({ name: 'adjustment_owner_approval_paise', type: 'bigint', default: 5000000 })
  adjustmentOwnerApprovalPaise!: string;
  @Column({ name: 'count_variance_pct', type: 'numeric', precision: 5, scale: 2, default: 2 })
  countVariancePct!: string;
  @Column({ name: 'reservation_expiry_hours', type: 'int', default: 24 })
  reservationExpiryHours!: number;
  @Column({ name: 'strict_fefo', type: 'boolean', default: false }) strictFefo!: boolean;
  /** P5: receipts above expected by more than this need Manager approval (task.md §7.6). */
  @Column({
    name: 'receipt_excess_tolerance_pct',
    type: 'numeric',
    precision: 5,
    scale: 2,
    default: 5,
  })
  receiptExcessTolerancePct!: string;
  /** P5: put-away tasks open longer than this raise the dashboard alert. */
  @Column({ name: 'putaway_ageing_hours', type: 'int', default: 24 }) putawayAgeingHours!: number;
  @Column({ type: 'jsonb', default: () => "'{}'::jsonb" }) settings!: Record<string, unknown>;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  @Column({ name: 'created_by', type: 'uuid', nullable: true }) createdBy!: string | null;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt!: Date;
  @Column({ name: 'updated_by', type: 'uuid', nullable: true }) updatedBy!: string | null;
  @VersionColumn() version!: number;
}
