import { Column, Entity, PrimaryColumn, UpdateDateColumn } from 'typeorm';

export const PINCODE_ZONES = ['north', 'south', 'east', 'west', 'north_east'] as const;
export type PincodeZone = (typeof PINCODE_ZONES)[number];

/**
 * India pincode master (Build Spec 1 §13 "Pincode master"). Platform-wide reference data, so it
 * has no organisation_id. `state_code` is the two-digit GST state code (e.g. 27 Maharashtra).
 */
@Entity({ name: 'pincodes' })
export class Pincode {
  @PrimaryColumn({ type: 'char', length: 6 }) pincode!: string;
  @Column({ type: 'varchar', length: 128 }) city!: string;
  @Column({ type: 'varchar', length: 128 }) district!: string;
  @Column({ type: 'varchar', length: 64 }) state!: string;
  @Column({ name: 'state_code', type: 'char', length: 2 }) stateCode!: string;
  @Column({ type: 'varchar', length: 16 }) zone!: PincodeZone;
  @Column({ name: 'is_metro', type: 'boolean', default: false }) isMetro!: boolean;
  @Column({ name: 'is_serviceable_hint', type: 'boolean', default: true })
  isServiceableHint!: boolean;
  @Column({ type: 'numeric', precision: 9, scale: 6, nullable: true }) lat!: string | null;
  @Column({ type: 'numeric', precision: 9, scale: 6, nullable: true }) lng!: string | null;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt!: Date;
}
