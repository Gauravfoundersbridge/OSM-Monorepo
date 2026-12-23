import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

/** Brand API key (Build Spec 1 §11 public API, §14 "API keys scoped and rate-limited"). */
@Entity({ name: 'api_keys' })
export class ApiKey {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ type: 'varchar', length: 80 }) name!: string;
  /** First characters of the key, shown in lists so a brand can tell keys apart. */
  @Column({ type: 'varchar', length: 20 }) prefix!: string;
  /** SHA-256 of the full key; the key itself is never stored. */
  @Column({ name: 'key_hash', type: 'char', length: 64, select: false }) keyHash!: string;
  @Column({ type: 'text', array: true, default: () => "'{}'" }) scopes!: string[];
  @Column({ name: 'rate_limit_per_min', type: 'integer', default: 120 }) rateLimitPerMin!: number;
  @Column({ name: 'created_at', type: 'timestamptz', default: () => 'now()' }) createdAt!: Date;
  @Column({ name: 'created_by', type: 'varchar', length: 128, nullable: true })
  createdBy!: string | null;
  @Column({ name: 'last_used_at', type: 'timestamptz', nullable: true }) lastUsedAt!: Date | null;
  @Column({ name: 'revoked_at', type: 'timestamptz', nullable: true }) revokedAt!: Date | null;
}
