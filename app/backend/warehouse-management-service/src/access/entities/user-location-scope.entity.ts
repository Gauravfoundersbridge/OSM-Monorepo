import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
  VersionColumn,
} from 'typeorm';
import { WmsRole } from '@oms/shared-types';

/**
 * A user's role at a location (task.md D-05). `location_id = null` means every location
 * (ops head, finance, admin, owner). `user_id` is the auth-service user id.
 */
@Entity({ schema: 'wms', name: 'user_location_scopes' })
export class UserLocationScope {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'user_id', type: 'uuid' }) userId!: string;
  @Column({ name: 'employee_code', type: 'text' }) employeeCode!: string;
  @Column({ name: 'display_name', type: 'text' }) displayName!: string;
  @Column({ name: 'role_code', type: 'text' }) roleCode!: WmsRole;
  @Column({ name: 'location_id', type: 'uuid', nullable: true }) locationId!: string | null;
  @Column({ name: 'approval_limit_paise', type: 'bigint', nullable: true })
  approvalLimitPaise!: string | null;
  @Column({ name: 'pin_hash', type: 'text', nullable: true, select: false })
  pinHash!: string | null;
  @Column({ name: 'pin_failed_count', type: 'int', default: 0 }) pinFailedCount!: number;
  @Column({ name: 'locked_until', type: 'timestamptz', nullable: true }) lockedUntil!: Date | null;
  @Column({ name: 'pin_set_at', type: 'timestamptz', nullable: true }) pinSetAt!: Date | null;
  @Column({ name: 'is_active', type: 'boolean', default: true }) isActive!: boolean;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  @Column({ name: 'created_by', type: 'uuid', nullable: true }) createdBy!: string | null;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt!: Date;
  @Column({ name: 'updated_by', type: 'uuid', nullable: true }) updatedBy!: string | null;
  @VersionColumn() version!: number;
}
