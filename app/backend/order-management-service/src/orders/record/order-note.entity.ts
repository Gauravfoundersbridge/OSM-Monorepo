import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/** Internal desk note on an order (Build Spec 1 §9 `order_notes`). Append-only. */
@Entity({ name: 'order_notes' })
@Index('ix_order_notes_order', ['orderId', 'createdAt'])
export class OrderNote {
  @PrimaryGeneratedColumn('uuid') id!: string;

  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'order_id', type: 'uuid' }) orderId!: string;
  @Column({ type: 'text' }) body!: string;
  /** User ids mentioned in the note; notifications for mentions come with login (B-14). */
  @Column({ type: 'uuid', array: true, default: () => "'{}'" }) mentions!: string[];
  /** File ids from the documents store (later phase). */
  @Column({ type: 'uuid', array: true, default: () => "'{}'" }) attachments!: string[];
  @Column({ type: 'boolean', default: false }) pinned!: boolean;
  /** User id once real login exists (B-14). */
  @Column({ name: 'created_by', type: 'varchar', length: 128, nullable: true })
  createdBy!: string | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
}
