import { Column, Entity, PrimaryGeneratedColumn, VersionColumn } from 'typeorm';
import { bigintToNumber } from '../orders/entities/order.enums';

export const CHANNEL_PROVIDERS = [
  'shopify',
  'amazon',
  'flipkart',
  'myntra',
  'nykaa',
  'meesho',
  'file',
  'sandbox',
] as const;
export type ChannelProvider = (typeof CHANNEL_PROVIDERS)[number];
export type ConnectionStatus = 'active' | 'paused' | 'error' | 'disconnected';
export type ConnectionHealth = 'unknown' | 'ok' | 'degraded' | 'down';
export type ListingFulfilment = 'self' | 'fba' | 'fbf' | 'ppmp';

/**
 * Channel settings per connection (Build Spec 1 §8.1). Free-form jsonb with these known keys;
 * unknown keys are kept.
 */
export interface ChannelSettings {
  /** Buffer for listings without their own (falls back to 0). */
  bufferDefault?: number;
  /** Legacy name of `bufferDefault`. */
  buffer?: number;
  /** Push inventory to this channel at all. */
  inventoryPush?: boolean;
  /** First order date pulled on the first sync (backfill). */
  backfillFrom?: string | null;
  defaultLocationId?: string | null;
  autoConfirm?: boolean;
  /** Cap on the quantity pushed per listing; null = no cap. */
  maxPush?: number | null;
  /** Write status back to the channel (confirm, ship with AWB, cancel). */
  writeBack?: boolean | { confirm?: boolean; ship?: boolean; cancel?: boolean };
  /** Marketplace invoices on our behalf (Amazon Easy Ship). */
  marketplaceInvoices?: boolean;
  taxCollector?: 'seller' | 'marketplace';
  /** Shopify: location id for inventory_levels/set. */
  shopifyLocationId?: string;
  /** Amazon: marketplace id (A21TJRUUN4KGV = amazon.in). */
  marketplaceId?: string;
  /** Sandbox: orders generated per sync. */
  sandboxOrdersPerSync?: number;
  /** File portals: CSV header → our field. */
  fileMapping?: Record<string, string>;
  [key: string]: unknown;
}

@Entity({ name: 'channel_connections' })
export class ChannelConnection {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ type: 'varchar', length: 16 }) provider!: ChannelProvider;
  @Column({ type: 'varchar', length: 120 }) name!: string;
  @Column({ name: 'store_id', type: 'varchar', length: 160, nullable: true }) storeId!:
    string | null;
  @Column({ name: 'entity_id', type: 'uuid', nullable: true }) entityId!: string | null;
  @Column({ name: 'default_location_id', type: 'uuid', nullable: true })
  defaultLocationId!: string | null;
  @Column({ type: 'varchar', length: 16, default: 'active' }) status!: ConnectionStatus;
  @Column({ type: 'varchar', length: 10, default: 'unknown' }) health!: ConnectionHealth;
  @Column({ name: 'last_error', type: 'varchar', length: 500, nullable: true })
  lastError!: string | null;
  @Column({ name: 'last_error_at', type: 'timestamptz', nullable: true })
  lastErrorAt!: Date | null;
  @Column({ name: 'last_success_at', type: 'timestamptz', nullable: true })
  lastSuccessAt!: Date | null;
  @Column({ name: 'last_order_sync_at', type: 'timestamptz', nullable: true })
  lastOrderSyncAt!: Date | null;
  @Column({ name: 'last_inventory_push_at', type: 'timestamptz', nullable: true })
  lastInventoryPushAt!: Date | null;
  @Column({ name: 'auto_confirm', type: 'boolean', default: true }) autoConfirm!: boolean;
  @Column({ name: 'fulfilment_default', type: 'varchar', length: 8, default: 'self' })
  fulfilmentDefault!: ListingFulfilment;
  @Column({ type: 'jsonb', default: () => "'{}'" }) settings!: ChannelSettings;
  /** Encrypted (`CredentialsCipher`), never returned. */
  @Column({ type: 'text', nullable: true, select: false }) credentials!: string | null;
  /** Encrypted webhook signing secret, never returned. */
  @Column({ name: 'webhook_secret', type: 'text', nullable: true, select: false })
  webhookSecret!: string | null;
  @Column({ name: 'created_by', type: 'varchar', length: 128, nullable: true })
  createdBy!: string | null;
  @Column({ name: 'created_at', type: 'timestamptz', default: () => 'now()' }) createdAt!: Date;
  @Column({ name: 'updated_at', type: 'timestamptz', default: () => 'now()' }) updatedAt!: Date;
  @VersionColumn({ default: 1 }) version!: number;
}

@Entity({ name: 'channel_listings' })
export class ChannelListing {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'connection_id', type: 'uuid' }) connectionId!: string;
  @Column({ name: 'channel_sku', type: 'varchar', length: 128 }) channelSku!: string;
  @Column({ name: 'listing_id', type: 'varchar', length: 128, nullable: true }) listingId!:
    string | null;
  @Column({ type: 'varchar', length: 255, default: '' }) title!: string;
  @Column({ type: 'varchar', length: 64, nullable: true }) barcode!: string | null;
  @Column({ name: 'master_sku', type: 'varchar', length: 64, nullable: true }) masterSku!:
    string | null;
  @Column({ type: 'varchar', length: 12, default: 'active' }) status!:
    'active' | 'inactive' | 'suppressed';
  @Column({
    name: 'selling_price_paise',
    type: 'bigint',
    nullable: true,
    transformer: bigintToNumber,
  })
  sellingPricePaise!: number | null;
  @Column({ name: 'mrp_paise', type: 'bigint', nullable: true, transformer: bigintToNumber })
  mrpPaise!: number | null;
  @Column({ type: 'integer', nullable: true }) buffer!: number | null;
  @Column({ name: 'sync_enabled', type: 'boolean', default: true }) syncEnabled!: boolean;
  @Column({ name: 'fulfilment_type', type: 'varchar', length: 8, default: 'self' })
  fulfilmentType!: ListingFulfilment;
  @Column({ name: 'last_pushed_qty', type: 'integer', nullable: true }) lastPushedQty!:
    number | null;
  @Column({ name: 'last_pushed_at', type: 'timestamptz', nullable: true })
  lastPushedAt!: Date | null;
  @Column({ name: 'last_error', type: 'varchar', length: 500, nullable: true })
  lastError!: string | null;
  @Column({ name: 'last_error_at', type: 'timestamptz', nullable: true })
  lastErrorAt!: Date | null;
  @Column({ name: 'mapped_by', type: 'varchar', length: 128, nullable: true }) mappedBy!:
    string | null;
  @Column({ name: 'mapped_at', type: 'timestamptz', nullable: true }) mappedAt!: Date | null;
  @Column({ name: 'created_at', type: 'timestamptz', default: () => 'now()' }) createdAt!: Date;
  @Column({ name: 'updated_at', type: 'timestamptz', default: () => 'now()' }) updatedAt!: Date;
}

@Entity({ name: 'channel_order_links' })
export class ChannelOrderLink {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'connection_id', type: 'uuid' }) connectionId!: string;
  @Column({ name: 'order_id', type: 'uuid' }) orderId!: string;
  @Column({ name: 'external_id', type: 'varchar', length: 128 }) externalId!: string;
  @Column({ name: 'external_updated_at', type: 'timestamptz', nullable: true })
  externalUpdatedAt!: Date | null;
  @Column({ name: 'write_back_status', type: 'varchar', length: 12, default: 'none' })
  writeBackStatus!: 'none' | 'pending' | 'done' | 'failed' | 'skipped';
  @Column({ name: 'written_back_awb', type: 'varchar', length: 64, nullable: true })
  writtenBackAwb!: string | null;
  @Column({ name: 'write_back_at', type: 'timestamptz', nullable: true })
  writeBackAt!: Date | null;
  @Column({ name: 'write_back_error', type: 'varchar', length: 500, nullable: true })
  writeBackError!: string | null;
  @Column({ name: 'created_at', type: 'timestamptz', default: () => 'now()' }) createdAt!: Date;
}

@Entity({ name: 'channel_sync_runs' })
export class ChannelSyncRun {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'connection_id', type: 'uuid' }) connectionId!: string;
  @Column({ type: 'varchar', length: 16 }) kind!:
    'orders' | 'webhook' | 'listings' | 'inventory' | 'upload' | 'write_back';
  @Column({ name: 'started_at', type: 'timestamptz', default: () => 'now()' }) startedAt!: Date;
  @Column({ name: 'finished_at', type: 'timestamptz', nullable: true }) finishedAt!: Date | null;
  @Column({ type: 'integer', default: 0 }) fetched!: number;
  @Column({ type: 'integer', default: 0 }) created!: number;
  @Column({ type: 'integer', default: 0 }) updated!: number;
  @Column({ type: 'integer', default: 0 }) skipped!: number;
  @Column({ type: 'integer', default: 0 }) failed!: number;
  @Column({ type: 'jsonb', default: () => "'[]'" }) errors!: { ref: string; error: string }[];
}

@Entity({ name: 'webhook_receipts' })
export class WebhookReceipt {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'connection_id', type: 'uuid' }) connectionId!: string;
  @Column({ type: 'varchar', length: 16 }) provider!: string;
  @Column({ name: 'external_id', type: 'varchar', length: 160 }) externalId!: string;
  @Column({ type: 'varchar', length: 64, nullable: true }) topic!: string | null;
  @Column({ name: 'received_at', type: 'timestamptz', default: () => 'now()' })
  receivedAt!: Date;
  @Column({ type: 'varchar', length: 16, default: 'accepted' }) outcome!: string;
}

@Entity({ name: 'inventory_push_log' })
export class InventoryPushLog {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'connection_id', type: 'uuid' }) connectionId!: string;
  @Column({ name: 'listing_id', type: 'uuid' }) listingId!: string;
  @Column({ name: 'channel_sku', type: 'varchar', length: 128 }) channelSku!: string;
  @Column({ type: 'varchar', length: 12 }) trigger!: 'change' | 'hourly' | 'manual' | 'buffer';
  @Column({ type: 'integer' }) available!: number;
  @Column({ type: 'integer' }) buffer!: number;
  @Column({ name: 'before_qty', type: 'integer', nullable: true }) beforeQty!: number | null;
  @Column({ name: 'after_qty', type: 'integer' }) afterQty!: number;
  @Column({ type: 'varchar', length: 10 }) status!: 'pushed' | 'failed' | 'skipped';
  @Column({ type: 'jsonb', nullable: true }) response!: Record<string, unknown> | null;
  @Column({ name: 'pushed_at', type: 'timestamptz', default: () => 'now()' }) pushedAt!: Date;
}

export const CHANNEL_ENTITIES = [
  ChannelConnection,
  ChannelListing,
  ChannelOrderLink,
  ChannelSyncRun,
  WebhookReceipt,
  InventoryPushLog,
];
