import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

/** A brand's outbound webhook subscription (Build Spec 1 §11 "every event can be subscribed"). */
@Entity({ name: 'webhook_subscriptions' })
export class WebhookSubscription {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ type: 'varchar', length: 500 }) url!: string;
  @Column({ type: 'varchar', length: 200, nullable: true }) description!: string | null;
  /** Exact event types, `prefix.*` wildcards, or `*` for every event. */
  @Column({ name: 'event_types', type: 'text', array: true }) eventTypes!: string[];
  /** Signing secret, AES-256-GCM (never returned after creation). */
  @Column({ name: 'secret_enc', type: 'text', select: false }) secretEnc!: string;
  @Column({ type: 'boolean', default: true }) active!: boolean;
  @Column({ name: 'consecutive_failures', type: 'integer', default: 0 })
  consecutiveFailures!: number;
  @Column({ name: 'last_delivery_at', type: 'timestamptz', nullable: true })
  lastDeliveryAt!: Date | null;
  @Column({ name: 'created_at', type: 'timestamptz', default: () => 'now()' }) createdAt!: Date;
  @Column({ name: 'updated_at', type: 'timestamptz', default: () => 'now()' }) updatedAt!: Date;
  @Column({ name: 'created_by', type: 'varchar', length: 128, nullable: true })
  createdBy!: string | null;
}

export type DeliveryStatus = 'pending' | 'delivered' | 'failed' | 'dead';

/** One event to one subscription, with its attempts (delivery log). */
@Entity({ name: 'webhook_deliveries' })
export class WebhookDelivery {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'subscription_id', type: 'uuid' }) subscriptionId!: string;
  @Column({ name: 'event_id', type: 'uuid' }) eventId!: string;
  @Column({ name: 'event_type', type: 'varchar', length: 80 }) eventType!: string;
  @Column({ type: 'jsonb' }) payload!: Record<string, unknown>;
  @Column({ type: 'integer', default: 0 }) attempt!: number;
  @Column({ type: 'varchar', length: 10, default: 'pending' }) status!: DeliveryStatus;
  @Column({ name: 'response_code', type: 'integer', nullable: true }) responseCode!: number | null;
  @Column({ name: 'response_body', type: 'varchar', length: 500, nullable: true })
  responseBody!: string | null;
  @Column({ type: 'varchar', length: 500, nullable: true }) error!: string | null;
  @Column({ name: 'next_attempt_at', type: 'timestamptz', default: () => 'now()' })
  nextAttemptAt!: Date;
  @Column({ name: 'delivered_at', type: 'timestamptz', nullable: true }) deliveredAt!: Date | null;
  @Column({ name: 'created_at', type: 'timestamptz', default: () => 'now()' }) createdAt!: Date;
}
