import { Column, Entity, PrimaryColumn } from 'typeorm';

/**
 * Saved order settings per organisation (Build Spec 1 §9 `order_settings`, §8.8). Only the
 * sections a brand has changed are stored; `OrderSettingsService` merges them over the defaults.
 * `version` is the optimistic lock for `PATCH /settings/:section` (If-Match).
 */
@Entity({ name: 'order_settings' })
export class OrderSettingsRow {
  @PrimaryColumn({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ type: 'jsonb', default: () => "'{}'" }) settings!: Record<string, unknown>;
  @Column({ type: 'integer', default: 1 }) version!: number;
  @Column({ name: 'updated_by', type: 'varchar', length: 128, nullable: true })
  updatedBy!: string | null;
  @Column({ name: 'updated_at', type: 'timestamptz', default: () => 'now()' }) updatedAt!: Date;
}
