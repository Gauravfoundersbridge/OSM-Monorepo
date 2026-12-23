import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { ChannelsService, UNMAPPED_HOLD_NOTE } from '../channels/channels.service';
import { parseCsv } from '../orders/import/csv';
import { OrdersService } from '../orders/orders.service';
import type { ChangeActor } from '../orders/status/order-status';
import { InventorySyncService } from '../inventory-sync/inventory-sync.service';

export type ListingTab = 'all' | 'unmapped' | 'mapped' | 'errors';

export interface ListingPatch {
  buffer?: number | null;
  syncEnabled?: boolean;
  fulfilmentType?: 'self' | 'fba' | 'fbf' | 'ppmp';
  status?: 'active' | 'inactive' | 'suppressed';
}

const TAB_SQL: Record<ListingTab, string> = {
  all: 'true',
  unmapped: 'l.master_sku IS NULL',
  mapped: 'l.master_sku IS NOT NULL',
  errors: 'l.last_error IS NOT NULL',
};

/**
 * Channel listings and SKU mapping (Build Spec 1 §8.2). Mapping a listing releases the orders it
 * held in Exceptions (`unmapped_sku`): their lines get the master SKU, the exception clears when
 * no other line is unmapped, and the unmapped-SKU hold is released.
 */
@Injectable()
export class ListingsService {
  private readonly logger = new Logger(ListingsService.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly channels: ChannelsService,
    private readonly orders: OrdersService,
    private readonly inventory: InventorySyncService,
  ) {}

  async list(
    organisationId: string,
    q: { tab?: string; connectionId?: string; q?: string; cursor?: string; limit?: number },
  ) {
    const tab = (Object.keys(TAB_SQL) as ListingTab[]).includes(q.tab as ListingTab)
      ? (q.tab as ListingTab)
      : 'all';
    const params: unknown[] = [organisationId];
    let where = `l.organisation_id = $1 AND c.status <> 'disconnected'`;
    if (q.connectionId && /^[0-9a-f-]{36}$/i.test(q.connectionId)) {
      params.push(q.connectionId);
      where += ` AND l.connection_id = $${params.length}`;
    }
    if (q.q) {
      params.push(`%${q.q}%`);
      where += ` AND (l.channel_sku ILIKE $${params.length} OR l.title ILIKE $${params.length} OR l.master_sku ILIKE $${params.length} OR l.listing_id ILIKE $${params.length})`;
    }
    const [facet] = await this.dataSource.query(
      `SELECT count(*)::int AS all,
              count(*) FILTER (WHERE l.master_sku IS NULL)::int AS unmapped,
              count(*) FILTER (WHERE l.master_sku IS NOT NULL)::int AS mapped,
              count(*) FILTER (WHERE l.last_error IS NOT NULL)::int AS errors
         FROM channel_listings l JOIN channel_connections c ON c.id = l.connection_id WHERE ${where}`,
      params,
    );
    const offset = q.cursor ? Number(Buffer.from(q.cursor, 'base64url').toString()) || 0 : 0;
    const limit = Math.min(Math.max(q.limit ?? 50, 1), 200);
    const rows = await this.dataSource.query(
      `SELECT l.id, l.connection_id AS "connectionId", c.name AS "connectionName", c.provider AS channel,
              l.channel_sku AS "channelSku", l.listing_id AS "listingId", l.title, l.barcode,
              l.master_sku AS "masterSku", l.status, l.selling_price_paise::bigint AS "sellingPricePaise",
              l.mrp_paise::bigint AS "mrpPaise", l.buffer, l.sync_enabled AS "syncEnabled",
              l.fulfilment_type AS "fulfilmentType", l.last_pushed_qty AS "lastPushedQty",
              l.last_pushed_at AS "lastPushedAt", l.last_error AS "lastError", l.mapped_at AS "mappedAt",
              (SELECT count(*)::int FROM order_lines ol JOIN channel_order_links ll ON ll.order_id = ol.order_id
                 JOIN orders o ON o.id = ol.order_id
                WHERE ll.connection_id = l.connection_id AND ol.channel_sku = l.channel_sku
                  AND 'unmapped_sku' = ANY(o.exceptions)) AS "ordersWaiting"
         FROM channel_listings l JOIN channel_connections c ON c.id = l.connection_id
        WHERE ${where} AND ${TAB_SQL[tab]}
        ORDER BY (l.master_sku IS NULL) DESC, c.name, l.channel_sku
        OFFSET ${offset} LIMIT ${limit + 1}`,
      params,
    );
    const more = rows.length > limit;
    return {
      items: rows.slice(0, limit).map((r: Record<string, unknown>) => ({
        ...r,
        sellingPricePaise: r.sellingPricePaise === null ? null : Number(r.sellingPricePaise),
        mrpPaise: r.mrpPaise === null ? null : Number(r.mrpPaise),
      })),
      nextCursor: more ? Buffer.from(String(offset + limit)).toString('base64url') : null,
      total: facet?.[tab] ?? 0,
      facets: { tab: facet ?? { all: 0, unmapped: 0, mapped: 0, errors: 0 } },
    };
  }

  /**
   * Suggestions for an unmapped listing (§8.2): exact code, then barcode, then title similarity
   * (pg_trgm), then SKUs this channel SKU was mapped to before on another connection. Score 0–1.
   */
  async suggestions(organisationId: string, id: string) {
    const listing = await this.load(organisationId, id);
    const out = new Map<
      string,
      { skuCode: string; title: string; score: number; reason: string }
    >();
    const add = (rows: { code: string; title: string; score: number }[], reason: string) => {
      for (const r of rows)
        if (!out.has(r.code) || out.get(r.code)!.score < Number(r.score))
          out.set(r.code, {
            skuCode: r.code,
            title: r.title,
            score: Math.round(Number(r.score) * 100) / 100,
            reason,
          });
    };
    add(
      await this.dataSource.query(
        `SELECT code, title, 1.0 AS score FROM skus WHERE organisation_id = $1 AND is_active AND lower(code) = lower($2)`,
        [organisationId, listing.channel_sku],
      ),
      'Same code',
    );
    if (listing.barcode)
      add(
        await this.dataSource.query(
          `SELECT code, title, 0.95 AS score FROM skus WHERE organisation_id = $1 AND is_active AND lower(code) = lower($2)`,
          [organisationId, listing.barcode],
        ),
        'Barcode matches the SKU code',
      );
    add(
      await this.dataSource.query(
        `SELECT DISTINCT l.master_sku AS code, k.title, 0.9 AS score
           FROM channel_listings l JOIN skus k ON k.organisation_id = l.organisation_id AND k.code = l.master_sku
          WHERE l.organisation_id = $1 AND l.channel_sku = $2 AND l.master_sku IS NOT NULL AND l.id <> $3`,
        [organisationId, listing.channel_sku, id],
      ),
      'Mapped this way on another channel',
    );
    if (listing.title)
      add(
        await this.dataSource.query(
          `SELECT code, title, similarity(title, $2) AS score FROM skus
            WHERE organisation_id = $1 AND is_active AND similarity(title, $2) > 0.2
            ORDER BY score DESC LIMIT 5`,
          [organisationId, listing.title],
        ),
        'Similar title',
      );
    add(
      await this.dataSource.query(
        `SELECT code, title, similarity(code, $2) * 0.8 AS score FROM skus
          WHERE organisation_id = $1 AND is_active AND similarity(code, $2) > 0.3
          ORDER BY score DESC LIMIT 3`,
        [organisationId, listing.channel_sku],
      ),
      'Similar code',
    );
    return [...out.values()].sort((a, b) => b.score - a.score).slice(0, 8);
  }

  async map(organisationId: string, id: string, masterSku: string, actor: ChangeActor) {
    const listing = await this.load(organisationId, id);
    const [sku] = await this.dataSource.query(
      `SELECT code FROM skus WHERE organisation_id = $1 AND code = $2`,
      [organisationId, masterSku?.trim()],
    );
    if (!sku) throw new BadRequestException(`SKU ${masterSku} is not in the SKU master.`);
    await this.dataSource.query(
      `UPDATE channel_listings SET master_sku = $2, mapped_by = $3, mapped_at = now(), updated_at = now() WHERE id = $1`,
      [id, sku.code, actor.by ?? null],
    );
    const released = await this.releaseOrders(
      organisationId,
      listing.connection_id,
      listing.channel_sku,
      sku.code,
    );
    return { ...(await this.get(organisationId, id)), ordersReleased: released };
  }

  async unmap(organisationId: string, id: string) {
    await this.load(organisationId, id);
    await this.dataSource.query(
      `UPDATE channel_listings SET master_sku = NULL, mapped_by = NULL, mapped_at = NULL, updated_at = now() WHERE id = $1`,
      [id],
    );
    return this.get(organisationId, id);
  }

  async patch(organisationId: string, id: string, dto: ListingPatch) {
    const before = await this.load(organisationId, id);
    const sets: string[] = [];
    const params: unknown[] = [id];
    const set = (col: string, v: unknown) => {
      params.push(v);
      sets.push(`${col} = $${params.length}`);
    };
    if (dto.buffer !== undefined) {
      if (dto.buffer !== null && (!Number.isInteger(dto.buffer) || dto.buffer < 0))
        throw new BadRequestException('buffer must be a whole number of 0 or more.');
      set('buffer', dto.buffer);
    }
    if (dto.syncEnabled !== undefined) set('sync_enabled', !!dto.syncEnabled);
    if (dto.fulfilmentType !== undefined) {
      if (!['self', 'fba', 'fbf', 'ppmp'].includes(dto.fulfilmentType))
        throw new BadRequestException('fulfilmentType must be self, fba, fbf or ppmp.');
      set('fulfilment_type', dto.fulfilmentType);
    }
    if (dto.status !== undefined) {
      if (!['active', 'inactive', 'suppressed'].includes(dto.status))
        throw new BadRequestException('status must be active, inactive or suppressed.');
      set('status', dto.status);
    }
    if (sets.length)
      await this.dataSource.query(
        `UPDATE channel_listings SET ${sets.join(', ')}, updated_at = now() WHERE id = $1`,
        params,
      );
    // §8.3: a buffer change pushes immediately.
    if (dto.buffer !== undefined && dto.buffer !== before.buffer)
      void this.inventory
        .push(organisationId, { listingIds: [id], trigger: 'buffer' })
        .catch((e: Error) => this.logger.warn(`Buffer push for ${id}: ${e.message}`));
    return this.get(organisationId, id);
  }

  /**
   * Bulk map (§8.2 "bulk map by CSV"): columns `channel_sku, master_sku` and optionally
   * `connection_id` / `channel` (provider) to disambiguate; or the same as JSON rows.
   */
  async bulkMap(
    organisationId: string,
    input: {
      csv?: string;
      rows?: { connectionId?: string; channel?: string; channelSku: string; masterSku: string }[];
    },
    actor: ChangeActor,
  ) {
    let rows = input.rows ?? [];
    const errors: { line: number; error: string }[] = [];
    if (input.csv) {
      const parsed = parseCsv(input.csv);
      const header = (parsed[0]?.cells ?? []).map((h) =>
        h.trim().toLowerCase().replace(/\s+/g, '_'),
      );
      const at = (n: string) => header.indexOf(n);
      if (at('channel_sku') < 0 || at('master_sku') < 0)
        throw new BadRequestException('The file needs channel_sku and master_sku columns.');
      rows = parsed.slice(1).map((r) => ({
        channelSku: (r.cells[at('channel_sku')] ?? '').trim(),
        masterSku: (r.cells[at('master_sku')] ?? '').trim(),
        connectionId:
          at('connection_id') >= 0
            ? (r.cells[at('connection_id')] ?? '').trim() || undefined
            : undefined,
        channel:
          at('channel') >= 0
            ? (r.cells[at('channel')] ?? '').trim().toLowerCase() || undefined
            : undefined,
      }));
    }
    let mapped = 0;
    for (const [i, r] of rows.entries()) {
      const line = i + 2;
      if (!r.channelSku || !r.masterSku) {
        errors.push({ line, error: 'channel_sku and master_sku are required.' });
        continue;
      }
      const params: unknown[] = [organisationId, r.channelSku];
      let where = `l.organisation_id = $1 AND l.channel_sku = $2 AND c.status <> 'disconnected'`;
      if (r.connectionId) {
        params.push(r.connectionId);
        where += ` AND l.connection_id::text = $${params.length}`;
      }
      if (r.channel) {
        params.push(r.channel);
        where += ` AND c.provider = $${params.length}`;
      }
      const hits: { id: string }[] = await this.dataSource.query(
        `SELECT l.id FROM channel_listings l JOIN channel_connections c ON c.id = l.connection_id WHERE ${where}`,
        params,
      );
      if (!hits.length) {
        errors.push({ line, error: `No listing with channel SKU ${r.channelSku}.` });
        continue;
      }
      try {
        for (const h of hits) await this.map(organisationId, h.id, r.masterSku, actor);
        mapped += hits.length;
      } catch (error) {
        errors.push({ line, error: (error as Error).message });
      }
    }
    return { mapped, failed: errors.length, errors };
  }

  /** Rewrites waiting orders' lines to the master SKU; clears `unmapped_sku`; releases the hold. */
  async releaseOrders(org: string, connectionId: string, channelSku: string, masterSku: string) {
    const waiting: { order_id: string }[] = await this.dataSource.query(
      `SELECT DISTINCT ol.order_id FROM order_lines ol
         JOIN channel_order_links ll ON ll.order_id = ol.order_id AND ll.connection_id = $2
         JOIN orders o ON o.id = ol.order_id AND o.organisation_id = $1
        WHERE ol.channel_sku = $3 AND 'unmapped_sku' = ANY(o.exceptions)`,
      [org, connectionId, channelSku],
    );
    let released = 0;
    for (const { order_id } of waiting) {
      await this.dataSource.query(
        `UPDATE order_lines SET sku = $3 WHERE order_id = $1 AND channel_sku = $2`,
        [order_id, channelSku, masterSku],
      );
      const [still] = await this.dataSource.query(
        `SELECT count(*)::int AS n FROM order_lines ol
          WHERE ol.order_id = $1 AND ol.status <> 'cancelled' AND ol.channel_sku IS NOT NULL
            AND NOT EXISTS (SELECT 1 FROM channel_listings l WHERE l.connection_id = $2
                             AND l.channel_sku = ol.channel_sku AND l.master_sku IS NOT NULL)`,
        [order_id, connectionId],
      );
      await this.channels.note(
        org,
        order_id,
        `Listing ${channelSku} mapped to ${masterSku}; order lines updated.`,
      );
      if (still.n > 0) continue;
      await this.dataSource.query(
        `UPDATE orders SET exceptions = array_remove(exceptions, 'unmapped_sku') WHERE id = $1 AND organisation_id = $2`,
        [order_id, org],
      );
      const [hold] = await this.dataSource.query(
        `SELECT o.status, h.note FROM orders o
           LEFT JOIN order_holds h ON h.order_id = o.id AND h.released_at IS NULL
          WHERE o.id = $1 ORDER BY h.placed_at DESC NULLS LAST LIMIT 1`,
        [order_id],
      );
      if (hold?.status === 'on_hold' && String(hold.note ?? '').startsWith(UNMAPPED_HOLD_NOTE))
        await this.orders
          .transition(
            org,
            order_id,
            'release',
            { note: 'Every line is mapped now.' },
            { source: 'channel', by: null },
          )
          .catch((e: Error) => this.logger.warn(`Release ${order_id}: ${e.message}`));
      released += 1;
    }
    return released;
  }

  private async get(organisationId: string, id: string) {
    const page = await this.dataSource.query(
      `SELECT l.id, l.connection_id AS "connectionId", c.name AS "connectionName", c.provider AS channel,
              l.channel_sku AS "channelSku", l.listing_id AS "listingId", l.title, l.master_sku AS "masterSku",
              l.status, l.buffer, l.sync_enabled AS "syncEnabled", l.fulfilment_type AS "fulfilmentType",
              l.last_pushed_qty AS "lastPushedQty", l.last_pushed_at AS "lastPushedAt", l.last_error AS "lastError"
         FROM channel_listings l JOIN channel_connections c ON c.id = l.connection_id
        WHERE l.id = $1 AND l.organisation_id = $2`,
      [id, organisationId],
    );
    return page[0];
  }

  private async load(organisationId: string, id: string) {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new NotFoundException(`Listing ${id} not found`);
    const [row] = await this.dataSource.query(
      `SELECT id, connection_id, channel_sku, title, barcode, buffer FROM channel_listings
        WHERE id = $1 AND organisation_id = $2`,
      [id, organisationId],
    );
    if (!row) throw new NotFoundException(`Listing ${id} not found`);
    return row as {
      id: string;
      connection_id: string;
      channel_sku: string;
      title: string;
      barcode: string | null;
      buffer: number | null;
    };
  }
}
