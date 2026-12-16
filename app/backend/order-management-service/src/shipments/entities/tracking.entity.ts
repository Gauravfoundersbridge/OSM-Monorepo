import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryColumn,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import type { ShipmentStatus } from '@oms/oms-domain';

export const TRACKING_SOURCES = ['webhook', 'poll', 'manual', 'simulator'] as const;
export type TrackingSource = (typeof TRACKING_SOURCES)[number];

/** Every raw courier scan, mapped to our status (Build Spec 1 §6.5, §9). */
@Entity({ name: 'shipment_tracking_events' })
export class ShipmentTrackingEvent {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'shipment_id', type: 'uuid' }) shipmentId!: string;
  @Column({ type: 'varchar', length: 64 }) awb!: string;
  @Column({ name: 'courier_status_code', type: 'varchar', length: 64 })
  courierStatusCode!: string;
  @Column({ name: 'courier_status_text', type: 'varchar', length: 255, nullable: true })
  courierStatusText!: string | null;
  @Column({ name: 'mapped_status', type: 'varchar', length: 24, nullable: true })
  mappedStatus!: ShipmentStatus | null;
  @Column({ name: 'clickpost_status_code', type: 'integer', nullable: true })
  clickpostStatusCode!: number | null;
  @Column({ name: 'ndr_reason', type: 'varchar', length: 64, nullable: true })
  ndrReason!: string | null;
  @Column({ type: 'varchar', length: 120, nullable: true }) location!: string | null;
  @Column({ name: 'event_at', type: 'timestamptz' }) eventAt!: Date;
  @CreateDateColumn({ name: 'received_at', type: 'timestamptz' }) receivedAt!: Date;
  @Column({ type: 'varchar', length: 16 }) source!: TrackingSource;
  @Column({ type: 'jsonb', default: () => "'{}'::jsonb" }) raw!: Record<string, unknown>;
}

export const NOTIFICATION_TRIGGERS = [
  'shipped',
  'out_for_delivery',
  'delivered',
  'ndr',
  'rto',
  'delayed',
] as const;
export type NotificationTrigger = (typeof NOTIFICATION_TRIGGERS)[number];
export const NOTIFICATION_CHANNELS = ['whatsapp', 'email', 'sms'] as const;
export type NotificationChannel = (typeof NOTIFICATION_CHANNELS)[number];
export const NOTIFICATION_STATUSES = [
  'queued',
  'sent',
  'delivered',
  'read',
  'failed',
  'skipped',
] as const;
export type NotificationStatus = (typeof NOTIFICATION_STATUSES)[number];

/** Customer messages on shipped, out for delivery, delivered, NDR and RTO (§6.5). */
@Entity({ name: 'shipment_notifications' })
export class ShipmentNotification {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'shipment_id', type: 'uuid' }) shipmentId!: string;
  @Column({ name: 'order_id', type: 'uuid' }) orderId!: string;
  @Column({ type: 'varchar', length: 24 }) trigger!: NotificationTrigger;
  @Column({ type: 'varchar', length: 16 }) channel!: NotificationChannel;
  @Column({ name: 'recipient_masked', type: 'varchar', length: 120, nullable: true })
  recipientMasked!: string | null;
  @Column({ type: 'varchar', length: 64 }) template!: string;
  @Column({ type: 'varchar', length: 16 }) status!: NotificationStatus;
  @Column({ name: 'skip_reason', type: 'varchar', length: 120, nullable: true })
  skipReason!: string | null;
  @Column({ type: 'varchar', length: 500, nullable: true }) error!: string | null;
  @Column({ name: 'provider_message_id', type: 'varchar', length: 120, nullable: true })
  providerMessageId!: string | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  @Column({ name: 'sent_at', type: 'timestamptz', nullable: true }) sentAt!: Date | null;
}

/** Branded public tracking page (`/track/{slug}/{awb or order no}`) and notification policy. */
@Entity({ name: 'tracking_page_settings' })
export class TrackingPageSettings {
  @PrimaryColumn({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ type: 'varchar', length: 64 }) slug!: string;
  @Column({ name: 'brand_name', type: 'varchar', length: 120 }) brandName!: string;
  @Column({ name: 'logo_url', type: 'varchar', length: 500, nullable: true })
  logoUrl!: string | null;
  @Column({ name: 'primary_color', type: 'varchar', length: 16 }) primaryColor!: string;
  @Column({ name: 'support_email', type: 'varchar', length: 160, nullable: true })
  supportEmail!: string | null;
  @Column({ name: 'support_phone', type: 'varchar', length: 32, nullable: true })
  supportPhone!: string | null;
  @Column({ name: 'help_url', type: 'varchar', length: 500, nullable: true })
  helpUrl!: string | null;
  @Column({ name: 'notify_whatsapp', type: 'boolean', default: true }) notifyWhatsapp!: boolean;
  @Column({ name: 'notify_email', type: 'boolean', default: true }) notifyEmail!: boolean;
  @Column({ name: 'notify_sms', type: 'boolean', default: false }) notifySms!: boolean;
  @Column({ name: 'stuck_after_hours', type: 'integer', default: 48 }) stuckAfterHours!: number;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt!: Date;
}
