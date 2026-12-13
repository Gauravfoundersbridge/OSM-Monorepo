import { Column, Entity } from 'typeorm';
import { StandardEntity } from '../../common/entity-columns';

/** A registered handheld (task.md §7.9). Secrets are stored only as SHA-256 hashes. */
@Entity({ schema: 'wms', name: 'floor_devices' })
export class FloorDevice extends StandardEntity {
  @Column({ name: 'location_id', type: 'uuid' }) locationId!: string;
  @Column({ name: 'station_id', type: 'uuid', nullable: true }) stationId!: string | null;
  @Column({ type: 'text' }) label!: string;
  @Column({ name: 'registration_code_hash', type: 'text', nullable: true, select: false })
  registrationCodeHash!: string | null;
  @Column({ name: 'registration_expires_at', type: 'timestamptz', nullable: true })
  registrationExpiresAt!: Date | null;
  @Column({ name: 'device_token_hash', type: 'text', nullable: true, select: false })
  deviceTokenHash!: string | null;
  @Column({ name: 'token_rotated_at', type: 'timestamptz', nullable: true })
  tokenRotatedAt!: Date | null;
  /** Token replaced by the last rotation, accepted until the new one is first used or this expires. */
  @Column({ name: 'previous_token_hash', type: 'text', nullable: true, select: false })
  previousTokenHash!: string | null;
  @Column({ name: 'previous_token_expires_at', type: 'timestamptz', nullable: true })
  previousTokenExpiresAt!: Date | null;
  @Column({ name: 'registered_at', type: 'timestamptz', nullable: true })
  registeredAt!: Date | null;
  @Column({ type: 'text', nullable: true }) os!: string | null;
  @Column({ type: 'text', nullable: true }) model!: string | null;
  @Column({ name: 'app_version', type: 'text', nullable: true }) appVersion!: string | null;
  @Column({ name: 'battery_pct', type: 'int', nullable: true }) batteryPct!: number | null;
  @Column({ name: 'pending_events', type: 'int', default: 0 }) pendingEvents!: number;
  @Column({ name: 'last_seen_at', type: 'timestamptz', nullable: true }) lastSeenAt!: Date | null;
  @Column({ name: 'last_sync_at', type: 'timestamptz', nullable: true }) lastSyncAt!: Date | null;
  @Column({ name: 'last_user_id', type: 'uuid', nullable: true }) lastUserId!: string | null;
  @Column({ type: 'boolean', default: true }) trusted!: boolean;
  @Column({ name: 'is_certified', type: 'boolean', default: false }) isCertified!: boolean;
  @Column({ name: 'revoked_at', type: 'timestamptz', nullable: true }) revokedAt!: Date | null;
  @Column({ name: 'revoked_by', type: 'uuid', nullable: true }) revokedBy!: string | null;
  @Column({ name: 'revoke_reason', type: 'text', nullable: true }) revokeReason!: string | null;
}
