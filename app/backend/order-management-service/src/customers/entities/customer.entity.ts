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
