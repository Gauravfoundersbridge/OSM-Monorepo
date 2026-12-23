import { Injectable, Logger } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { ChannelsService } from '../channels/channels.service';
import { effectiveBuffer, PushExclusion, pushExclusion, sellableQty } from './push-calc';

export interface InventoryRow {
  listingId: string;
  connectionId: string;
  connectionName: string;
  channel: string;
  channelSku: string;
  channelListingId: string | null;
  masterSku: string | null;
  title: string;
  fulfilmentType: string;
  onHand: number;
  reserved: number;
  available: number;
  buffer: number;
  maxPush: number | null;
  sellable: number;
  lastPushedQty: number | null;
  lastPushedAt: Date | null;
  pending: boolean;
  error: string | null;
  excluded: PushExclusion | null;
}

export type PushTrigger = 'change' | 'hourly' | 'manual' | 'buffer';

interface ListingRow {
  id: string;
  organisation_id: string;
  connection_id: string;
  connection_name: string;
  provider: string;
  connection_status: string;
  settings: Record<string, unknown>;
  channel_sku: string;
  listing_id: string | null;
  master_sku: string | null;
  title: string;
  fulfilment_type: string;
  buffer: number | null;
  sync_enabled: boolean;
  last_pushed_qty: number | null;
  last_pushed_at: Date | null;
  last_error: string | null;
}

/**
 * Inventory sync per channel × listing (Build Spec 1 §8.3, §10). Available comes from the WMS
 * stand-in (`wms_stub_stock`, P5) over the locations assigned to the channel
 * (`location_channel_rules`, else every active location) until WMS `InventoryQuery` is wired
 * (roadmap step 3). Every push is logged with before / after and the channel's response.
 */
@Injectable()
export class InventorySyncService {
  private readonly logger = new Logger(InventorySyncService.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly channels: ChannelsService,
  ) {}

  async rows(
    organisationId: string,
    q: { connectionId?: string; q?: string; status?: string; cursor?: string; limit?: number } = {},
  ) {
    const listings = await this.listings(organisationId, q.connectionId, undefined, q.q);
    let rows = await this.compute(organisationId, listings);
    if (q.status === 'pending') rows = rows.filter((r) => r.pending && !r.excluded);
    if (q.status === 'errors') rows = rows.filter((r) => r.error);
    if (q.status === 'excluded') rows = rows.filter((r) => r.excluded);
    const offset = q.cursor ? Number(Buffer.from(q.cursor, 'base64url').toString()) || 0 : 0;
    const limit = Math.min(Math.max(q.limit ?? 50, 1), 200);
    const page = rows.slice(offset, offset + limit);
    return {
      items: page,
      nextCursor:
        offset + limit < rows.length
          ? Buffer.from(String(offset + limit)).toString('base64url')
          : null,
      total: rows.length,
      facets: {
        status: {
          all: rows.length,
          pending: rows.filter((r) => r.pending && !r.excluded).length,
          errors: rows.filter((r) => r.error).length,
          excluded: rows.filter((r) => r.excluded).length,
        },
      },
    };
  }

  /** Eligible listings for a push (for the `{ queued }` answer). */
  async eligible(organisationId: string, connectionId?: string, listingIds?: string[]) {
    const rows = await this.compute(
      organisationId,
      await this.listings(organisationId, connectionId, listingIds),
    );
    return rows.filter((r) => !r.excluded);
  }

  /**
   * Pushes the sellable quantity. `onlyChanged` skips listings whose last pushed quantity is the
   * same (the 30-second change pass); the hourly and manual pushes send everything eligible.
   */
  async push(
    organisationId: string,
    opts: {
      connectionId?: string;
      listingIds?: string[];
      trigger: PushTrigger;
      onlyChanged?: boolean;
    },
  ): Promise<{ pushed: number; failed: number; skipped: number }> {
    const result = { pushed: 0, failed: 0, skipped: 0 };
    const rows = (await this.eligible(organisationId, opts.connectionId, opts.listingIds)).filter(
      (r) => !opts.onlyChanged || r.lastPushedQty !== r.sellable,
    );
    const byConnection = new Map<string, InventoryRow[]>();
    for (const r of rows)
      byConnection.set(r.connectionId, [...(byConnection.get(r.connectionId) ?? []), r]);

    for (const [connectionId, items] of byConnection) {
      const ctx = await this.channels.context(organisationId, connectionId);
      const adapter = this.channels.adapter(ctx);
      const needsCredentials = ['shopify', 'amazon', 'flipkart'].includes(ctx.connection.provider);
      if (!adapter.pushInventory || (needsCredentials && !Object.keys(ctx.credentials).length)) {
        for (const r of items)
          await this.log(organisationId, r, opts.trigger, 'skipped', {
            reason: 'No credentials or no inventory API for this channel.',
          });
        result.skipped += items.length;
        continue;
      }
      for (let i = 0; i < items.length; i += 50) {
        const chunk = items.slice(i, i + 50);
        let responses;
        try {
          responses = await adapter.pushInventory(
            ctx,
            chunk.map((r) => ({
              channelSku: r.channelSku,
              listingId: r.channelListingId,
              qty: r.sellable,
            })),
          );
        } catch (error) {
          responses = chunk.map((r) => ({
            channelSku: r.channelSku,
            ok: false,
            response: { error: (error as Error).message },
          }));
        }
        const bySku = new Map(responses.map((p) => [p.channelSku, p]));
        for (const r of chunk) {
          const res = bySku.get(r.channelSku) ?? {
            ok: false,
            response: { error: 'No answer from the channel' },
          };
          await this.log(
            organisationId,
            r,
            opts.trigger,
            res.ok ? 'pushed' : 'failed',
            res.response,
          );
          if (res.ok) result.pushed += 1;
          else result.failed += 1;
        }
      }
      await this.dataSource.query(
        `UPDATE channel_connections SET last_inventory_push_at = now() WHERE id = $1`,
        [connectionId],
      );
    }
    return result;
  }

  async log(
    organisationId: string,
    r: InventoryRow,
    trigger: PushTrigger,
    status: 'pushed' | 'failed' | 'skipped',
    response: Record<string, unknown>,
  ) {
    await this.dataSource.query(
      `INSERT INTO inventory_push_log (organisation_id, connection_id, listing_id, channel_sku, trigger,
                                       available, buffer, before_qty, after_qty, status, response)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [
        organisationId,
        r.connectionId,
        r.listingId,
        r.channelSku,
        trigger,
        r.available,
        r.buffer,
        r.lastPushedQty,
        r.sellable,
        status,
        JSON.stringify(response ?? {}),
      ],
    );
    if (status === 'pushed')
      await this.dataSource.query(
        `UPDATE channel_listings SET last_pushed_qty = $2, last_pushed_at = now(), last_error = NULL, last_error_at = NULL WHERE id = $1`,
        [r.listingId, r.sellable],
      );
    else if (status === 'failed')
      await this.dataSource.query(
        `UPDATE channel_listings SET last_error = $2, last_error_at = now() WHERE id = $1`,
        [
          r.listingId,
          String((response as { error?: string })?.error ?? 'Push failed').slice(0, 500),
        ],
      );
  }

  async pushLog(
    organisationId: string,
    q: { connectionId?: string; listingId?: string; cursor?: string; limit?: number },
  ) {
    const limit = Math.min(Math.max(q.limit ?? 50, 1), 200);
    const params: unknown[] = [organisationId];
    let where = 'l.organisation_id = $1';
    if (q.connectionId) {
      params.push(q.connectionId);
      where += ` AND l.connection_id = $${params.length}`;
    }
    if (q.listingId) {
      params.push(q.listingId);
      where += ` AND l.listing_id = $${params.length}`;
    }
    if (q.cursor) {
      params.push(new Date(Buffer.from(q.cursor, 'base64url').toString()));
      where += ` AND l.pushed_at < $${params.length}`;
    }
    params.push(limit + 1);
    const rows = await this.dataSource.query(
      `SELECT l.id, l.connection_id AS "connectionId", c.name AS "connectionName", c.provider AS channel,
              l.listing_id AS "listingId", l.channel_sku AS "channelSku", l.trigger, l.available, l.buffer,
              l.before_qty AS "beforeQty", l.after_qty AS "afterQty", l.status, l.response, l.pushed_at AS "pushedAt"
         FROM inventory_push_log l JOIN channel_connections c ON c.id = l.connection_id
        WHERE ${where} ORDER BY l.pushed_at DESC LIMIT $${params.length}`,
      params,
    );
    const more = rows.length > limit;
    const items = rows.slice(0, limit);
    return {
      items,
      nextCursor: more
        ? Buffer.from(new Date(items[items.length - 1].pushedAt).toISOString()).toString(
            'base64url',
          )
        : null,
    };
  }

  /** The 30-second change pass and the hourly full push, across every brand. */
  async runAll(trigger: 'change' | 'hourly') {
    const orgs: { organisation_id: string }[] = await this.dataSource.query(
      `SELECT DISTINCT organisation_id FROM channel_connections WHERE status = 'active'`,
    );
    const total = { pushed: 0, failed: 0, skipped: 0 };
    for (const { organisation_id } of orgs) {
      const r = await this.push(organisation_id, {
        trigger,
        onlyChanged: trigger === 'change',
      }).catch((e: Error) => {
        this.logger.warn(`Inventory push for ${organisation_id}: ${e.message}`);
        return { pushed: 0, failed: 0, skipped: 0 };
      });
      total.pushed += r.pushed;
      total.failed += r.failed;
      total.skipped += r.skipped;
    }
    return total;
  }

  private async listings(
    organisationId: string,
    connectionId?: string,
    ids?: string[],
    search?: string,
  ) {
    const params: unknown[] = [organisationId];
    let where = `l.organisation_id = $1 AND c.status <> 'disconnected'`;
    if (connectionId) {
      params.push(connectionId);
      where += ` AND l.connection_id = $${params.length}`;
    }
    if (ids?.length) {
      params.push(ids);
      where += ` AND l.id = ANY($${params.length}::uuid[])`;
    }
    if (search) {
      params.push(`%${search}%`);
      where += ` AND (l.channel_sku ILIKE $${params.length} OR l.master_sku ILIKE $${params.length} OR l.title ILIKE $${params.length})`;
    }
    return this.dataSource.query<ListingRow[]>(
      `SELECT l.id, l.organisation_id, l.connection_id, c.name AS connection_name, c.provider,
              c.status AS connection_status, c.settings, l.channel_sku, l.listing_id, l.master_sku, l.title,
              l.fulfilment_type, l.buffer, l.sync_enabled, l.last_pushed_qty, l.last_pushed_at, l.last_error
         FROM channel_listings l JOIN channel_connections c ON c.id = l.connection_id
        WHERE ${where} ORDER BY c.name, l.channel_sku LIMIT 20000`,
      params,
    );
  }

  private async compute(organisationId: string, listings: ListingRow[]): Promise<InventoryRow[]> {
    if (!listings.length) return [];
    const stock = new Map<string, { onHand: number; reserved: number }>();
    for (const provider of [...new Set(listings.map((l) => l.provider))]) {
      const codes = [
        ...new Set(
          listings.filter((l) => l.provider === provider && l.master_sku).map((l) => l.master_sku!),
        ),
      ];
      if (!codes.length) continue;
      const rows: { code: string; on_hand: number; reserved: number }[] =
        await this.dataSource.query(
          `WITH locs AS (
           SELECT location_id FROM location_channel_rules WHERE organisation_id = $1 AND channel = $2
         ), allowed AS (
           SELECT id FROM locations
            WHERE organisation_id = $1 AND is_active
              AND (NOT EXISTS (SELECT 1 FROM locs) OR id IN (SELECT location_id FROM locs))
         )
         SELECT k.code, COALESCE(SUM(w.on_hand), 0)::int AS on_hand, COALESCE(SUM(w.reserved), 0)::int AS reserved
           FROM skus k
           LEFT JOIN wms_stub_stock w ON w.sku_id = k.id AND w.location_id IN (SELECT id FROM allowed)
          WHERE k.organisation_id = $1 AND k.code = ANY($3)
          GROUP BY k.code`,
          [organisationId, provider, codes],
        );
      for (const r of rows)
        stock.set(`${provider}:${r.code}`, { onHand: r.on_hand, reserved: r.reserved });
    }
    return listings.map((l) => {
      const s = (l.master_sku && stock.get(`${l.provider}:${l.master_sku}`)) || {
        onHand: 0,
        reserved: 0,
      };
      const settings = l.settings ?? {};
      const buffer = effectiveBuffer(
        l.buffer,
        (settings.bufferDefault as number | undefined) ?? (settings.buffer as number | undefined),
      );
      const maxPush = (settings.maxPush as number | null | undefined) ?? null;
      const available = Math.max(0, s.onHand - s.reserved);
      const sellable = sellableQty(available, buffer, maxPush);
      const excluded = pushExclusion({
        fulfilmentType: l.fulfilment_type,
        connectionStatus: l.connection_status,
        masterSku: l.master_sku,
        syncEnabled: l.sync_enabled,
        inventoryPush: settings.inventoryPush as boolean | undefined,
        provider: l.provider,
      });
      return {
        listingId: l.id,
        connectionId: l.connection_id,
        connectionName: l.connection_name,
        channel: l.provider,
        channelSku: l.channel_sku,
        channelListingId: l.listing_id,
        masterSku: l.master_sku,
        title: l.title,
        fulfilmentType: l.fulfilment_type,
        onHand: s.onHand,
        reserved: s.reserved,
        available,
        buffer,
        maxPush,
        sellable,
        lastPushedQty: l.last_pushed_qty,
        lastPushedAt: l.last_pushed_at,
        pending: l.last_pushed_qty !== sellable,
        error: l.last_error,
        excluded,
      };
    });
  }
}
