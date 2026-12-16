import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
  VersionColumn,
} from 'typeorm';
import { AccountType, ControlKind } from './ledger.enums';

@Entity({ schema: 'books', name: 'accounts' })
export class Account {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'entity_id', type: 'uuid' }) entityId!: string;
  @Column({ type: 'varchar', length: 32 }) code!: string;
  @Column({ type: 'varchar', length: 200 }) name!: string;
  @Column({
    name: 'account_type',
    type: 'enum',
    enum: AccountType,
    enumName: 'account_type',
  })
  accountType!: AccountType;
  @Column({ name: 'parent_id', type: 'uuid', nullable: true }) parentId!: string | null;
  @Column({ name: 'schedule3_line', type: 'varchar', length: 64, nullable: true })
  schedule3Line!: string | null;
  @Column({ name: 'is_control', type: 'boolean' }) isControl!: boolean;
  @Column({
    name: 'control_kind',
    type: 'enum',
    enum: ControlKind,
    enumName: 'control_kind',
    nullable: true,
  })
  controlKind!: ControlKind | null;
  @Column({ type: 'char', length: 3, nullable: true }) currency!: string | null;
  @Column({ name: 'is_bank', type: 'boolean' }) isBank!: boolean;
  @Column({ name: 'is_active', type: 'boolean' }) isActive!: boolean;
  /** Seeded by the template; cannot be deleted, deactivated or retyped. */
  @Column({ name: 'is_system', type: 'boolean' }) isSystem!: boolean;
  /** Stable key that posting rules reference (`marketplace_receivable.amazon`). */
  @Column({ name: 'system_key', type: 'varchar', length: 64, nullable: true })
  systemKey!: string | null;
  @Column({ type: 'text', nullable: true }) description!: string | null;
  @Column({ name: 'created_by', type: 'varchar', length: 128 }) createdBy!: string;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt!: Date;
  @VersionColumn() version!: number;
}
