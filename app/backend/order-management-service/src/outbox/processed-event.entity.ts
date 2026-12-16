import { Column, Entity, PrimaryColumn } from 'typeorm';

/**
 * One row per (event, consumer) that has already been applied. Consumers are idempotent on
 * event id (Build Spec 1 §12); see `runOnce` in `run-once.ts`.
 */
@Entity({ name: 'processed_events' })
export class ProcessedEvent {
  @PrimaryColumn({ name: 'event_id', type: 'uuid' }) eventId!: string;
  @PrimaryColumn({ type: 'varchar', length: 64 }) consumer!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'processed_at', type: 'timestamptz', default: () => 'now()' })
  processedAt!: Date;
}
