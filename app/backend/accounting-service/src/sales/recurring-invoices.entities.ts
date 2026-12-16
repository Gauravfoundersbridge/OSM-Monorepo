import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
  VersionColumn,
} from 'typeorm';
import { paiseTransformer } from '../common/money';
import { InvoiceLineDto } from '../invoices/invoice.dto';
import { Frequency } from '../recurring/recurrence';

export type RecurringInvoiceStatus = 'active' | 'paused' | 'ended';

/**
 * A recurring invoice (Zoho "Recurring Invoices"): the customer, lines and a schedule. The
 * scheduler makes one invoice per run date, as a draft or posted (`action`).
 */
@Entity({ schema: 'books', name: 'recurring_invoices' })
export class RecurringInvoice {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'entity_id', type: 'uuid' }) entityId!: string;
  @Column({ type: 'varchar', length: 120 }) name!: string;
  @Column({ name: 'customer_id', type: 'uuid' }) customerId!: string;
  @Column({ name: 'gst_registration_id', type: 'uuid', nullable: true })
  gstRegistrationId!: string | null;
  @Column({ type: 'varchar', length: 12 }) frequency!: Frequency;
  @Column({ type: 'integer' }) every!: number;
  @Column({ name: 'start_date', type: 'date' }) startDate!: string;
  @Column({ name: 'end_date', type: 'date', nullable: true }) endDate!: string | null;
  @Column({ name: 'next_run_date', type: 'date', nullable: true }) nextRunDate!: string | null;
  @Column({ name: 'last_run_date', type: 'date', nullable: true }) lastRunDate!: string | null;
  /** Run dates used up (made or skipped while paused); the next one is occurrence n. */
  @Column({ name: 'runs_count', type: 'integer' }) runsCount!: number;
  @Column({ type: 'varchar', length: 10 }) status!: RecurringInvoiceStatus;
  /** `draft`: invoices wait for a check; `post`: posted at once (draft if posting is refused). */
  @Column({ type: 'varchar', length: 8 }) action!: 'draft' | 'post';
  @Column({ name: 'payment_terms_days', type: 'integer', nullable: true })
  paymentTermsDays!: number | null;
  @Column({ name: 'reference_no', type: 'varchar', length: 64, nullable: true })
  referenceNo!: string | null;
  @Column({ name: 'place_of_supply', type: 'char', length: 2, nullable: true })
  placeOfSupply!: string | null;
  @Column({ name: 'overall_discount_paise', type: 'bigint', transformer: paiseTransformer })
  overallDiscountPaise!: number;
  @Column({ name: 'customer_notes', type: 'text', nullable: true }) customerNotes!: string | null;
  @Column({ type: 'text', nullable: true }) terms!: string | null;
  @Column({ type: 'jsonb' }) lines!: InvoiceLineDto[];
  /** Total of one invoice when the schedule was saved (rates can change later). */
  @Column({ name: 'total_paise', type: 'bigint', transformer: paiseTransformer })
  totalPaise!: number;
  @Column({ name: 'last_error', type: 'text', nullable: true }) lastError!: string | null;
  @Column({ name: 'created_by', type: 'varchar', length: 128 }) createdBy!: string;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt!: Date;
  @VersionColumn() version!: number;
}
