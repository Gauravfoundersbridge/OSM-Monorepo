import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import type { IdentityKind } from '../customer-identity';
import { Customer } from './customer.entity';

/** One phone or email of a customer, stored only as a peppered hash plus a masked form (§14). */
@Entity({ name: 'customer_identities' })
@Index('uq_customer_identities_org_kind_hash', ['organisationId', 'kind', 'valueHash'], {
  unique: true,
})
@Index('ix_customer_identities_customer', ['customerId'])
export class CustomerIdentity {
  @PrimaryGeneratedColumn('uuid') id!: string;

  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;

  @Column({ name: 'customer_id', type: 'uuid' }) customerId!: string;

  @ManyToOne(() => Customer, (customer) => customer.identities, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'customer_id', foreignKeyConstraintName: 'fk_customer_identities_customer' })
  customer!: Customer;

  @Column({ type: 'varchar', length: 8 }) kind!: IdentityKind;
  @Column({ name: 'value_hash', type: 'char', length: 64 }) valueHash!: string;
  @Column({ type: 'varchar', length: 64 }) masked!: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
}
