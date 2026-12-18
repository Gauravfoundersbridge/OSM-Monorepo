import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  OneToMany,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
  VersionColumn,
} from 'typeorm';
import { bigintToNumber } from '../../orders/entities/order.enums';
import { CustomerIdentity } from './customer-identity.entity';

/**
 * A customer party (Build Spec 1 §7.5). Holds no raw phone or email: identities are hashed and
 * masked in `customer_identities`. Counters are kept up to date as orders arrive.
 */
@Entity({ name: 'customers' })
@Index('ix_customers_org_last_order', ['organisationId', 'lastOrderAt'])
export class Customer {
  @PrimaryGeneratedColumn('uuid') id!: string;

  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;

  @Column({ name: 'display_name', type: 'varchar', length: 255 }) displayName!: string;
  @Column({ name: 'first_order_at', type: 'timestamptz', nullable: true })
  firstOrderAt!: Date | null;
  @Column({ name: 'last_order_at', type: 'timestamptz', nullable: true })
  lastOrderAt!: Date | null;
  @Column({ name: 'orders_count', type: 'integer', default: 0 }) ordersCount!: number;
  @Column({
    name: 'lifetime_value_paise',
    type: 'bigint',
    default: 0,
    transformer: bigintToNumber,
  })
  lifetimeValuePaise!: number;
  @Column({ name: 'rto_count', type: 'integer', default: 0 }) rtoCount!: number;
  @Column({ type: 'text', array: true, default: () => "'{}'" }) tags!: string[];
  @Column({ type: 'boolean', default: false }) blocked!: boolean;
  @Column({ name: 'block_scope', type: 'varchar', length: 8, nullable: true })
  blockScope!: 'cod' | 'all' | null;
  @Column({ name: 'block_reason', type: 'text', nullable: true }) blockReason!: string | null;
  @Column({ name: 'blocked_at', type: 'timestamptz', nullable: true }) blockedAt!: Date | null;
  @Column({ name: 'blocked_by', type: 'varchar', length: 128, nullable: true })
  blockedBy!: string | null;
  @Column({ name: 'whatsapp_consent', type: 'boolean', nullable: true })
  whatsappConsent!: boolean | null;
  @Column({ name: 'email_consent', type: 'boolean', nullable: true }) emailConsent!: boolean | null;
  @Column({ name: 'consent_updated_at', type: 'timestamptz', nullable: true })
  consentUpdatedAt!: Date | null;
  @Column({ name: 'returns_count', type: 'integer', default: 0 }) returnsCount!: number;
  @Column({
    name: 'credit_balance_paise',
    type: 'bigint',
    default: 0,
    transformer: bigintToNumber,
  })
  creditBalancePaise!: number;
  @Column({ type: 'text', nullable: true }) notes!: string | null;
  @Column({ name: 'merged_into_id', type: 'uuid', nullable: true }) mergedIntoId!: string | null;

  @OneToMany(() => CustomerIdentity, (identity) => identity.customer)
  identities!: CustomerIdentity[];

  @VersionColumn({ default: 1 }) version!: number;
  @Column({ name: 'created_by', type: 'varchar', length: 128, nullable: true })
  createdBy!: string | null;
  @Column({ name: 'updated_by', type: 'varchar', length: 128, nullable: true })
  updatedBy!: string | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt!: Date;
}
