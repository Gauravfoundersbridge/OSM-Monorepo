import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
  VersionColumn,
} from 'typeorm';
import { ItemStatus } from './close-rules';

/** The month-end checklist of one company and period (Spec 3 §8.3, `close_checklists`). */
@Entity({ schema: 'books', name: 'close_checklists' })
export class CloseChecklist {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'entity_id', type: 'uuid' }) entityId!: string;
  @Column({ name: 'period_id', type: 'uuid' }) periodId!: string;
  @Column({ type: 'text', nullable: true }) notes!: string | null;
  @Column({ name: 'created_by', type: 'varchar', length: 128 }) createdBy!: string;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt!: Date;
  @VersionColumn() version!: number;
}

/** Owner, status and note of one checklist item; auto items are evaluated live. */
@Entity({ schema: 'books', name: 'close_items' })
export class CloseItem {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'checklist_id', type: 'uuid' }) checklistId!: string;
  @Column({ type: 'varchar', length: 48 }) key!: string;
  @Column({ type: 'varchar', length: 128, nullable: true }) owner!: string | null;
  @Column({ type: 'varchar', length: 16 }) status!: ItemStatus;
  @Column({ type: 'text', nullable: true }) note!: string | null;
  @Column({ name: 'done_by', type: 'varchar', length: 128, nullable: true }) doneBy!: string | null;
  @Column({ name: 'done_at', type: 'timestamptz', nullable: true }) doneAt!: Date | null;
  @Column({ name: 'created_by', type: 'varchar', length: 128 }) createdBy!: string;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt!: Date;
  @VersionColumn() version!: number;
}

export const CLOSE_ENTITIES = [CloseChecklist, CloseItem];
