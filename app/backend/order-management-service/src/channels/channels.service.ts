import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { randomBytes, randomUUID } from 'node:crypto';
import { DataSource, Repository } from 'typeorm';
import { CredentialsCipher } from '../couriers/credentials-cipher';
import { OrderRecordService } from '../orders/record/order-record.service';
import { OrdersService } from '../orders/orders.service';
import type { ChangeActor } from '../orders/status/order-status';
import {
  AdapterContext,
  ChannelAdapter,
  ChannelListingInput,
  ChannelOrder,
  WebhookSignatureError,
} from './adapters/channel-adapter';
import { parsePortalCsv } from './adapters/file.adapter';
import { adapterFor, CHANNEL_CREDENTIAL_FIELDS, FILE_PROVIDERS } from './adapters/registry';
import { SandboxAdapter, SandboxCatalog } from './adapters/sandbox.adapter';
import {
  CHANNEL_PROVIDERS,
  ChannelConnection,
  ChannelOrderLink,
  ChannelSettings,
  ChannelProvider,
  ChannelSyncRun,
  ConnectionHealth,
  WebhookReceipt,
} from './channel.entities';
import { resolveLine, toCreateOrderDto } from './channel-order-mapper';
import { describeChange, diffChannelOrder, ExistingLine, LOCKED_AFTER_PACKED } from './order-diff';
import { CreateConnectionDto, UpdateConnectionDto } from './dto/channels.dto';

const SYSTEM: ChangeActor = { source: 'channel', by: null };
/** Webhooks older than this are refused as replays (Shopify retries for 48 h). */
export const REPLAY_WINDOW_S = 48 * 3600;
/** Hold note marker so mapping the listing can release the hold it caused. */
export const UNMAPPED_HOLD_NOTE = 'Unmapped channel SKU';

export type IngestOutcome = 'created' | 'updated' | 'unchanged' | 'skipped' | 'exception';

export interface ConnectionView {
  id: string;
  provider: ChannelProvider;
  name: string;
  storeId: string | null;
  status: string;
  health: ConnectionHealth;
  lastError: string | null;
  lastSuccessAt: Date | null;
  lastOrderSyncAt: Date | null;
  lastInventoryPushAt: Date | null;
  autoConfirm: boolean;
  fulfilmentDefault: string;
  defaultLocationId: string | null;
  settings: Record<string, unknown>;
  hasCredentials: boolean;
  credentialFields: string[];
  webhookUrl: string | null;
  ordersToday: number;
  listingsMapped: number;
  listingsUnmapped: number;
  inventoryPushStatus: 'off' | 'ok' | 'errors' | 'never';
  stats: {
    ordersToday: number;
    ordersTotal: number;
    listingsMapped: number;
    listingsUnmapped: number;
    pushErrors: number;
    lastRun: Pick<ChannelSyncRun, 'kind' | 'startedAt' | 'created' | 'updated' | 'failed'> | null;
  };
  version: number;
}

/**
 * Channel connections, order ingestion (pull, webhook, file upload), diffs and write-back
 * (Build Spec 1 §8.1, §10, §13; design note 11). Orders go through `OrdersService.create`, which
 * dedupes on (channel, channel order id) and runs risk, SLA and expected values.
 */
@Injectable()
export class ChannelsService {
  private readonly logger = new Logger(ChannelsService.name);

  constructor(
    private readonly dataSource: DataSource,
    @InjectRepository(ChannelConnection)
    private readonly connections: Repository<ChannelConnection>,
    @InjectRepository(ChannelOrderLink) private readonly links: Repository<ChannelOrderLink>,
    @InjectRepository(ChannelSyncRun) private readonly runs: Repository<ChannelSyncRun>,
    @InjectRepository(WebhookReceipt) private readonly receipts: Repository<WebhookReceipt>,
    private readonly cipher: CredentialsCipher,
    private readonly orders: OrdersService,
    private readonly record: OrderRecordService,
  ) {}

  // ------------------------------------------------------------------ connections

  async list(organisationId: string): Promise<{ items: ConnectionView[]; total: number }> {
    const rows = await this.connections.find({
      where: { organisationId },
      order: { createdAt: 'ASC' },
    });
    const items = await Promise.all(
      rows.filter((r) => r.status !== 'disconnected').map((r) => this.view(r)),
    );
    return { items, total: items.length };
  }

  async get(organisationId: string, id: string): Promise<ConnectionView> {
    return this.view(await this.load(organisationId, id));
  }

  async create(organisationId: string, dto: CreateConnectionDto, actor: ChangeActor) {
    if (!(CHANNEL_PROVIDERS as readonly string[]).includes(dto.provider))
      throw new BadRequestException(`Unknown provider ${dto.provider}.`);
    const id = randomUUID();
    const { credentials, secret } = this.splitSecret(dto.provider, dto.credentials ?? {});
    const row = this.connections.create({
      id,
      organisationId,
      provider: dto.provider,
      name: dto.name.trim(),
      storeId: dto.storeId ?? credentials.shopDomain ?? null,
      defaultLocationId:
        dto.defaultLocationId ?? (dto.settings?.defaultLocationId as string | undefined) ?? null,
      autoConfirm: dto.autoConfirm ?? (dto.settings?.autoConfirm as boolean | undefined) ?? true,
      fulfilmentDefault: dto.fulfilmentDefault ?? 'self',
      settings: {
        writeBack: { confirm: true, ship: true, cancel: true },
        inventoryPush: true,
        bufferDefault: 0,
        maxPush: null,
        ...(dto.settings ?? {}),
      } as ChannelSettings,
      status: 'active',
      health: 'unknown',
      createdBy: actor.by ?? null,
    });
    row.credentials = Object.keys(credentials).length
      ? this.cipher.encrypt(credentials, this.binding(organisationId, id))
      : null;
    // Sandbox / file connections get a generated secret so signed test webhooks work.
    const webhookSecret = secret ?? randomBytes(24).toString('base64url');
    row.webhookSecret = this.cipher.encrypt(
      { secret: webhookSecret },
      this.binding(organisationId, id),
    );
    try {
      await this.connections.insert(row as never);
    } catch (error) {
      if ((error as { code?: string }).code === '23505')
        throw new ConflictException(`A channel called "${dto.name}" already exists.`);
      throw error;
    }
    const view = await this.get(organisationId, id);
    // The secret is shown once, at creation, for providers where we generated it.
    return secret ? view : { ...view, webhookSecret };
  }

  async update(organisationId: string, id: string, dto: UpdateConnectionDto) {
    const row = await this.load(organisationId, id);
    if (dto.version !== undefined && dto.version !== row.version)
      throw new ConflictException('The channel changed meanwhile; reload and try again.');
    const patch: Partial<ChannelConnection> = { updatedAt: new Date() };
    if (dto.name !== undefined) patch.name = dto.name.trim();
    if (dto.storeId !== undefined) patch.storeId = dto.storeId;
    if (dto.defaultLocationId !== undefined) patch.defaultLocationId = dto.defaultLocationId;
    if (dto.autoConfirm !== undefined) patch.autoConfirm = dto.autoConfirm;
    if (dto.fulfilmentDefault !== undefined) patch.fulfilmentDefault = dto.fulfilmentDefault;
    if (dto.settings !== undefined) {
      patch.settings = { ...row.settings, ...dto.settings } as ChannelSettings;
      if (
        typeof dto.settings.defaultLocationId === 'string' ||
        dto.settings.defaultLocationId === null
      )
        patch.defaultLocationId = dto.settings.defaultLocationId as string | null;
      if (typeof dto.settings.autoConfirm === 'boolean')
        patch.autoConfirm = dto.settings.autoConfirm;
    }
    if (dto.credentials !== undefined && Object.keys(dto.credentials).length) {
      const { credentials, secret } = this.splitSecret(row.provider, dto.credentials);
      patch.credentials = this.cipher.encrypt(credentials, this.binding(organisationId, id));
      if (secret)
        patch.webhookSecret = this.cipher.encrypt({ secret }, this.binding(organisationId, id));
    }
    await this.connections.update({ id, organisationId }, {
      ...patch,
      version: row.version + 1,
    } as never);
    return this.get(organisationId, id);
  }

  async setStatus(
    organisationId: string,
    id: string,
    status: 'active' | 'paused' | 'disconnected',
  ) {
    const row = await this.load(organisationId, id);
    if (row.status === 'disconnected' && status !== 'disconnected')
      throw new ConflictException('This channel is disconnected; add it again to reconnect.');
    await this.connections.update(
      { id, organisationId },
      {
        status,
        updatedAt: new Date(),
        version: row.version + 1,
        ...(status === 'disconnected' ? { credentials: null } : {}),
      },
    );
    return this.get(organisationId, id);
  }

  /**
   * `POST /channels/:id/test` — the "verify" step of Add channel (§8.1): credentials check, the
   * last 50 orders the channel would send (nothing is created) and the listing count.
   */
  async test(organisationId: string, id: string) {
    const ctx = await this.context(organisationId, id);
    if (ctx.connection.provider === 'sandbox') await this.primeSandbox(organisationId);
    const adapter = this.adapter(ctx);
    try {
      const verified = await adapter.verify(ctx);
      const since = new Date(Date.now() - 30 * 86_400_000);
      const orders = FILE_PROVIDERS.includes(ctx.connection.provider)
        ? []
        : (await adapter.fetchOrders(ctx, since)).slice(0, 50);
      let listingCount: number;
      if (adapter.fetchListings) listingCount = (await adapter.fetchListings(ctx)).length;
      else
        listingCount = (
          await this.dataSource.query(
            `SELECT count(*)::int AS n FROM channel_listings WHERE connection_id = $1`,
            [id],
          )
        )[0].n;
      await this.health(ctx.connection, true);
      return {
        ok: verified.ok,
        message: verified.detail,
        orders: orders.map((o) => ({
          channelOrderId: o.externalId,
          orderNo: o.orderNo,
          createdAt: o.orderDate,
          totalPaise:
            o.lines.reduce((t, l) => t + l.unitPricePaise * l.qty - l.discountPaise, 0) +
            o.shippingPaise +
            o.codChargePaise -
            o.discountPaise,
        })),
        listingCount,
      };
    } catch (error) {
      await this.health(ctx.connection, false, (error as Error).message);
      return { ok: false, message: (error as Error).message, orders: [], listingCount: 0 };
    }
  }

  // ------------------------------------------------------------------ sync

  /** `POST /channels/:id/sync`: pull orders since the last sync (or `since`). */
  async sync(organisationId: string, id: string, since?: string) {
    const ctx = await this.context(organisationId, id);
    if (ctx.connection.status !== 'active')
      throw new ConflictException(`The channel is ${ctx.connection.status}; resume it first.`);
    if (FILE_PROVIDERS.includes(ctx.connection.provider))
      throw new BadRequestException('This channel syncs by file upload: upload the portal export.');
    const from = since
      ? new Date(since)
      : (ctx.connection.lastOrderSyncAt ??
        (ctx.connection.settings.backfillFrom
          ? new Date(ctx.connection.settings.backfillFrom)
          : new Date(Date.now() - 7 * 86_400_000)));
    if (Number.isNaN(from.getTime())) throw new BadRequestException('since must be a date.');
    const run = await this.startRun(ctx.connection, 'orders');
    const startedAt = new Date();
    try {
      const fetched = await this.adapter(ctx).fetchOrders(ctx, from);
      await this.ingestBatch(ctx.connection, fetched, run);
      await this.connections.update({ id }, { lastOrderSyncAt: startedAt });
      await this.health(ctx.connection, run.failed === 0, run.errors[0]?.error);
    } catch (error) {
      run.failed += 1;
      run.errors.push({ ref: 'fetch', error: (error as Error).message.slice(0, 300) });
      await this.health(ctx.connection, false, (error as Error).message);
    }
    return this.finishRun(run);
  }

  /** `POST /channels/:id/listings/sync`: pull listings into `channel_listings`. */
  async syncListings(organisationId: string, id: string) {
    const ctx = await this.context(organisationId, id);
    const run = await this.startRun(ctx.connection, 'listings');
    const adapter = this.adapter(ctx);
    if (!adapter.fetchListings) {
      await this.runs.delete({ id: run.id });
      throw new BadRequestException('This channel has no listings API.');
    }
    try {
      const items = await adapter.fetchListings(ctx);
      run.fetched = items.length;
      run.created = await this.upsertListings(ctx.connection, items);
    } catch (error) {
      run.failed += 1;
      run.errors.push({ ref: 'listings', error: (error as Error).message.slice(0, 300) });
    }
    return this.finishRun(run);
  }

  /** `POST /channels/:id/upload`: the portal's CSV order export (file providers). */
  async upload(organisationId: string, id: string, csv: string) {
    const conn = await this.load(organisationId, id);
    if (conn.status !== 'active') throw new ConflictException(`The channel is ${conn.status}.`);
    const parsed = parsePortalCsv(
      csv,
      (conn.settings.fileMapping as Record<string, string>) ?? {},
      conn.provider,
    );
    const run = await this.startRun(conn, 'upload');
    for (const e of parsed.errors) {
      run.failed += 1;
      run.errors.push({ ref: `line ${e.line}`, error: e.error });
    }
    await this.ingestBatch(conn, parsed.orders, run);
    await this.connections.update({ id }, { lastOrderSyncAt: new Date() });
    return this.finishRun(run);
  }

  async syncRuns(organisationId: string, id: string) {
    await this.load(organisationId, id);
    const items = await this.runs.find({
      where: { organisationId, connectionId: id },
      order: { startedAt: 'DESC' },
      take: 50,
    });
    return { items, total: items.length };
  }

  // ------------------------------------------------------------------ webhooks

  /**
   * `POST /v1/channels/webhooks/:provider/:connectionId` (no login). Signature verified with the
   * connection's secret; a webhook id seen before is acknowledged without re-processing; one older
   * than the replay window is refused.
   */
  async webhook(
    provider: string,
    connectionId: string,
    headers: Record<string, string | string[] | undefined>,
    rawBody: Buffer,
    body: unknown,
    now = Date.now(),
  ) {
    if (!/^[0-9a-f-]{36}$/i.test(connectionId)) throw new NotFoundException('Unknown channel.');
    const conn = await this.connections
      .createQueryBuilder('c')
      .addSelect('c.webhookSecret')
      .addSelect('c.credentials')
      .where('c.id = :connectionId', { connectionId })
      .getOne();
    if (!conn || conn.provider !== provider) throw new NotFoundException('Unknown channel.');
    if (conn.status === 'disconnected')
      throw new ForbiddenException('The channel is disconnected.');
    const adapter = adapterFor(conn.provider);
    if (!adapter.parseWebhook)
      throw new BadRequestException('This channel does not send webhooks.');
    const secret = conn.webhookSecret
      ? this.cipher.decrypt(conn.webhookSecret, this.binding(conn.organisationId, conn.id)).secret
      : null;
    let parsed;
    try {
      parsed = adapter.parseWebhook({ headers, rawBody, body }, secret);
    } catch (error) {
      if (error instanceof WebhookSignatureError) throw new UnauthorizedException(error.message);
      throw new BadRequestException(`Payload not understood: ${(error as Error).message}`);
    }
    if (parsed.sentAt && now / 1000 - parsed.sentAt > REPLAY_WINDOW_S)
      throw new ConflictException('Webhook is outside the replay window.');
    const inserted = await this.receipts
      .createQueryBuilder()
      .insert()
      .values({
        organisationId: conn.organisationId,
        connectionId: conn.id,
        provider,
        externalId: parsed.externalId.slice(0, 160),
        topic: parsed.topic.slice(0, 64),
      })
      .orIgnore()
      .execute();
    if (!inserted.identifiers.length || !inserted.identifiers[0])
      return { status: 'duplicate', externalId: parsed.externalId };
    if (parsed.ignored || !parsed.order) return { status: 'ignored', topic: parsed.topic };
    if (conn.status === 'paused') return { status: 'paused' };
    const run = await this.startRun(conn, 'webhook');
    const outcome = await this.ingestBatch(conn, [parsed.order], run);
    await this.finishRun(run);
    return { status: outcome[0] ?? 'skipped', topic: parsed.topic };
  }

  // ------------------------------------------------------------------ ingestion

  private async ingestBatch(
    conn: ChannelConnection,
    orders: ChannelOrder[],
    run: ChannelSyncRun,
  ): Promise<IngestOutcome[]> {
    run.fetched += orders.length;
    const outcomes: IngestOutcome[] = [];
    for (const o of orders) {
      try {
        const outcome = await this.ingest(conn, o);
        outcomes.push(outcome);
        if (outcome === 'created') run.created += 1;
        else if (outcome === 'updated' || outcome === 'exception') run.updated += 1;
        else run.skipped += 1;
      } catch (error) {
        run.failed += 1;
        run.errors.push({ ref: o.externalId, error: (error as Error).message.slice(0, 300) });
        this.logger.warn(`Channel order ${o.externalId} not ingested: ${(error as Error).message}`);
      }
    }
    return outcomes;
  }

  /** One channel order: create, or apply as a diff to the order we already have. */
  async ingest(conn: ChannelConnection, o: ChannelOrder): Promise<IngestOutcome> {
    const org = conn.organisationId;
    await this.upsertListings(
      conn,
      o.lines.map((l) => ({
        channelSku: l.channelSku,
        listingId: l.listingId,
        title: l.title,
        fulfilment: o.fulfilment,
      })),
    );
    const link = await this.links.findOne({
      where: { connectionId: conn.id, externalId: o.externalId },
    });
    if (link) return this.applyUpdate(conn, link, o);
    if (o.cancelled) return 'skipped';

    const ctx = await this.mapContext(conn, o);
    const { dto, unmapped } = toCreateOrderDto(o, ctx);
    if (!dto.lines.length) return 'skipped';
    const { order, duplicate } = await this.orders.create(org, dto, SYSTEM);
    await this.links
      .createQueryBuilder()
      .insert()
      .values({
        organisationId: org,
        connectionId: conn.id,
        orderId: order.id,
        externalId: o.externalId,
        externalUpdatedAt: o.updatedAt ? new Date(o.updatedAt) : null,
      })
      .orIgnore()
      .execute();
    if (duplicate) {
      const fresh = await this.links.findOne({
        where: { connectionId: conn.id, externalId: o.externalId },
      });
      return fresh ? this.applyUpdate(conn, fresh, o) : 'unchanged';
    }
    if (o.fulfilment === 'fba' || o.fulfilment === 'fbf')
      await this.dataSource.query(
        `UPDATE orders SET fulfilment_type = $3, tags = array(SELECT DISTINCT unnest(tags || $4::text[]))
          WHERE id = $1 AND organisation_id = $2`,
        [order.id, org, o.fulfilment, [o.fulfilment.toUpperCase()]],
      );
    if (unmapped.length) await this.flagUnmapped(org, order.id, unmapped);
    return 'created';
  }

  /** §10: unmapped line → Exceptions; an order the risk rules already moved on is held. */
  private async flagUnmapped(org: string, orderId: string, skus: string[]) {
    await this.addExceptions(org, orderId, ['unmapped_sku']);
    const [row] = await this.dataSource.query(
      `SELECT status FROM orders WHERE id = $1 AND organisation_id = $2`,
      [orderId, org],
    );
    if (row && ['pending_confirmation', 'confirmed'].includes(row.status))
      await this.orders
        .transition(
          org,
          orderId,
          'hold',
          { reasonCode: 'other', note: `${UNMAPPED_HOLD_NOTE}: ${skus.join(', ')}` },
          SYSTEM,
        )
        .catch((e: Error) => this.logger.warn(`Unmapped hold on ${orderId}: ${e.message}`));
    await this.note(
      org,
      orderId,
      `${UNMAPPED_HOLD_NOTE}: ${skus.join(', ')}. Map the listing to release the order.`,
    );
  }

  private async applyUpdate(
    conn: ChannelConnection,
    link: ChannelOrderLink,
    o: ChannelOrder,
  ): Promise<IngestOutcome> {
    const org = conn.organisationId;
    if (link.externalUpdatedAt && o.updatedAt && new Date(o.updatedAt) <= link.externalUpdatedAt)
      return 'unchanged';
    const [order] = await this.dataSource.query(
      `SELECT id, status, version, shipping_address FROM orders WHERE id = $1 AND organisation_id = $2`,
      [link.orderId, org],
    );
    if (!order) return 'skipped';
    const lines: (ExistingLine & { hsn_code: string | null; weight_g: number | null })[] = (
      await this.dataSource.query(
        `SELECT id, sku, channel_sku AS "channelSku", title_snapshot AS title, qty_ordered AS qty,
                unit_price_paise::bigint AS "unitPricePaise", discount_paise::bigint AS "discountPaise",
                tax_rate::float AS "taxRate", status, hsn_code, weight_g
           FROM order_lines WHERE order_id = $1 ORDER BY line_no`,
        [order.id],
      )
    ).map((l: ExistingLine & { unitPricePaise: string; discountPaise: string }) => ({
      ...l,
      unitPricePaise: Number(l.unitPricePaise),
      discountPaise: Number(l.discountPaise),
    }));
    const diff = diffChannelOrder(
      { lines, address: order.shipping_address ?? {} },
      { lines: o.lines, address: o.shipping, cancelled: o.cancelled },
    );
    await this.links.update(
      { id: link.id },
      { externalUpdatedAt: o.updatedAt ? new Date(o.updatedAt) : new Date() },
    );
    if (!diff.changes.length) return 'unchanged';

    const summary = diff.changes.map(describeChange).join('; ');
    if (LOCKED_AFTER_PACKED.has(order.status)) {
      await this.addExceptions(org, order.id, ['channel_update_after_packed']);
      await this.note(
        org,
        order.id,
        `${summary} — the order is ${order.status}, so nothing was changed. Check with the channel.`,
      );
      return 'exception';
    }
    try {
      if (diff.changes.some((c) => c.kind === 'order_cancelled')) {
        await this.orders.transition(
          org,
          order.id,
          'cancel',
          { reasonCode: 'channel_cancelled', note: summary },
          SYSTEM,
        );
        return 'updated';
      }
      const address = diff.changes.find((c) => c.kind === 'address_changed');
      if (address && address.kind === 'address_changed')
        await this.record.updateShippingAddress(
          org,
          order.id,
          {
            line1: o.shipping.line1,
            line2: o.shipping.line2,
            landmark: o.shipping.landmark,
            city: o.shipping.city,
            state: o.shipping.state,
            pincode: o.shipping.pincode,
          },
          undefined as unknown as number,
          SYSTEM,
        );
      if (diff.changes.some((c) => c.kind !== 'address_changed')) {
        const ctx = await this.mapContext(conn, o);
        const added = o.lines
          .filter(
            (l) =>
              !l.cancelled &&
              l.qty > 0 &&
              !lines.some(
                (x) => (x.channelSku ?? x.sku) === l.channelSku && x.status !== 'cancelled',
              ),
          )
          .map((l) => {
            const r = resolveLine(l, ctx);
            return {
              sku: r.master ?? l.channelSku,
              title: l.title,
              channelSku: l.channelSku,
              qty: l.qty,
              unitPricePaise: r.unit,
              discountPaise: r.discount,
              taxRate: r.rate,
            };
          });
        const kept = (diff.lines as ((typeof lines)[number] & { newQty: number })[]).map((l) => ({
          id: l.id,
          sku: l.sku,
          title: l.title,
          channelSku: l.channelSku ?? undefined,
          hsnCode: l.hsn_code ?? undefined,
          qty: l.newQty,
          unitPricePaise: l.unitPricePaise,
          discountPaise: Math.min(l.discountPaise, l.unitPricePaise * l.newQty),
          taxRate: l.taxRate,
          weightG: l.weight_g ?? undefined,
        }));
        if (kept.length + added.length)
          await this.record.replaceLines(
            org,
            order.id,
            { lines: [...kept, ...added] },
            undefined as unknown as number,
            SYSTEM,
          );
      }
      await this.note(org, order.id, summary);
      return 'updated';
    } catch (error) {
      await this.addExceptions(org, order.id, ['channel_update_rejected']);
      await this.note(org, order.id, `${summary} — not applied: ${(error as Error).message}`);
      return 'exception';
    }
  }

  // ------------------------------------------------------------------ write-back

  /**
   * Ship confirmations back to the channel (§8.1 "order status write-back: ship with AWB"). Runs
   * from the channel job: shipped orders from active connections with write-back on.
   */
  async runWriteBack(limit = 50): Promise<{ done: number; failed: number }> {
    const rows: {
      link_id: string;
      organisation_id: string;
      connection_id: string;
      external_id: string;
      order_id: string;
      awb: string;
      courier: string;
    }[] = await this.dataSource.query(
      `SELECT l.id AS link_id, l.organisation_id, l.connection_id, l.external_id, l.order_id,
                s.awb, COALESCE(s.sub_courier, s.courier_code) AS courier
           FROM channel_order_links l
           JOIN channel_connections c ON c.id = l.connection_id AND c.status = 'active'
           JOIN orders o ON o.id = l.order_id AND o.status IN ('shipped', 'delivered')
           JOIN LATERAL (SELECT awb, sub_courier, courier_code FROM shipments
                          WHERE order_id = o.id AND direction = 'forward' AND awb IS NOT NULL
                          ORDER BY created_at LIMIT 1) s ON true
          WHERE l.write_back_status IN ('none', 'failed', 'pending')
            AND CASE jsonb_typeof(c.settings->'writeBack')
                  WHEN 'object' THEN COALESCE((c.settings->'writeBack'->>'ship')::boolean, true)
                  WHEN 'boolean' THEN (c.settings->>'writeBack')::boolean
                  ELSE true END
            AND o.fulfilment_type = 'self'
          LIMIT $1`,
      [limit],
    );
    const result = { done: 0, failed: 0 };
    for (const r of rows) {
      try {
        const ctx = await this.context(r.organisation_id, r.connection_id);
        const adapter = this.adapter(ctx);
        if (!adapter.writeBackShipment) {
          await this.links.update(
            { id: r.link_id },
            { writeBackStatus: 'skipped', writeBackAt: new Date() },
          );
          continue;
        }
        const lines: { channel_sku: string; qty: number }[] = await this.dataSource.query(
          `SELECT channel_sku, qty_ordered - qty_cancelled AS qty FROM order_lines WHERE order_id = $1`,
          [r.order_id],
        );
        await adapter.writeBackShipment(ctx, {
          externalId: r.external_id,
          awb: r.awb,
          courier: r.courier,
          lines: lines.map((l) => ({ externalLineId: l.channel_sku, qty: Number(l.qty) })),
        });
        await this.links.update(
          { id: r.link_id },
          {
            writeBackStatus: 'done',
            writtenBackAwb: r.awb,
            writeBackAt: new Date(),
            writeBackError: null,
          },
        );
        result.done += 1;
      } catch (error) {
        await this.links.update(
          { id: r.link_id },
          {
            writeBackStatus: 'failed',
            writeBackAt: new Date(),
            writeBackError: (error as Error).message.slice(0, 500),
          },
        );
        result.failed += 1;
      }
    }
    return result;
  }

  /** Pull sync for active API channels every job tick when `settings.autoSyncMinutes` is due. */
  async runAutoSync(): Promise<number> {
    const due: { id: string; organisation_id: string }[] = await this.dataSource.query(
      `SELECT id, organisation_id FROM channel_connections
        WHERE status = 'active' AND provider IN ('shopify', 'amazon', 'flipkart')
          AND credentials IS NOT NULL AND (settings->>'autoSyncMinutes') IS NOT NULL
          AND COALESCE(last_order_sync_at, 'epoch') < now() - make_interval(mins => (settings->>'autoSyncMinutes')::int)`,
    );
    for (const c of due) await this.sync(c.organisation_id, c.id).catch(() => undefined);
    return due.length;
  }

  // ------------------------------------------------------------------ helpers (also used by listings / inventory)

  async context(organisationId: string, id: string): Promise<AdapterContext> {
    const connection = await this.connections
      .createQueryBuilder('c')
      .addSelect('c.credentials')
      .where('c.id = :id AND c.organisation_id = :organisationId', { id, organisationId })
      .getOne();
    if (!connection) throw new NotFoundException(`Channel ${id} not found`);
    const credentials = connection.credentials
      ? this.cipher.decrypt(connection.credentials, this.binding(organisationId, id))
      : {};
    connection.credentials = null;
    return { connection, credentials };
  }

  /** The adapter for a connection; sandbox gets the brand's catalogue to generate from. */
  adapter(ctx: AdapterContext): ChannelAdapter {
    if (ctx.connection.provider === 'sandbox')
      return new SandboxAdapter(
        this.catalogCache.get(ctx.connection.organisationId) ?? { skus: [], pincodes: [] },
        Number(ctx.connection.settings.sandboxOrdersPerSync ?? 5),
      );
    return adapterFor(ctx.connection.provider);
  }

  private readonly catalogCache = new Map<string, SandboxCatalog>();

  /** Loads the sandbox catalogue (SKUs + pincodes) for the org before a sandbox sync. */
  async primeSandbox(organisationId: string): Promise<void> {
    const skus = await this.dataSource.query(
      `SELECT code, title, mrp_paise::bigint AS mrp, tax_rate::float AS rate FROM skus
        WHERE organisation_id = $1 AND is_active ORDER BY code LIMIT 200`,
      [organisationId],
    );
    const pincodes = await this.dataSource.query(
      `SELECT pincode, city, state FROM pincodes WHERE city IS NOT NULL AND state IS NOT NULL ORDER BY pincode LIMIT 500`,
    );
    this.catalogCache.set(organisationId, {
      skus: skus.map((s: { code: string; title: string; mrp: string | null; rate: number }) => ({
        code: s.code,
        title: s.title,
        mrpPaise: s.mrp ? Number(s.mrp) : null,
        taxRate: s.rate ?? 0,
      })),
      pincodes,
    });
  }

  async upsertListings(conn: ChannelConnection, items: ChannelListingInput[]): Promise<number> {
    let created = 0;
    for (const i of items) {
      if (!i.channelSku) continue;
      const r = await this.dataSource.query(
        `INSERT INTO channel_listings (organisation_id, connection_id, channel_sku, listing_id, title, barcode,
                                       selling_price_paise, mrp_paise, status, fulfilment_type, master_sku)
         VALUES ($1, $2, $3::text, $4, $5, $6, $7, $8, $9, $10,
                 (SELECT code FROM skus WHERE organisation_id = $1 AND code = $3::text LIMIT 1))
         ON CONFLICT (connection_id, channel_sku) DO UPDATE SET
           listing_id = COALESCE(EXCLUDED.listing_id, channel_listings.listing_id),
           title = CASE WHEN EXCLUDED.title <> '' THEN EXCLUDED.title ELSE channel_listings.title END,
           barcode = COALESCE(EXCLUDED.barcode, channel_listings.barcode),
           selling_price_paise = COALESCE(EXCLUDED.selling_price_paise, channel_listings.selling_price_paise),
           mrp_paise = COALESCE(EXCLUDED.mrp_paise, channel_listings.mrp_paise),
           fulfilment_type = CASE WHEN EXCLUDED.fulfilment_type <> 'self' THEN EXCLUDED.fulfilment_type ELSE channel_listings.fulfilment_type END,
           updated_at = now()
         RETURNING (xmax = 0) AS inserted`,
        [
          conn.organisationId,
          conn.id,
          i.channelSku.slice(0, 128),
          i.listingId ?? null,
          (i.title ?? '').slice(0, 255),
          i.barcode ?? null,
          i.sellingPricePaise ?? null,
          i.mrpPaise ?? null,
          i.status ?? 'active',
          i.fulfilment ?? conn.fulfilmentDefault ?? 'self',
        ],
      );
      if (r[0]?.inserted) created += 1;
    }
    return created;
  }

  async addExceptions(org: string, orderId: string, codes: string[]) {
    await this.dataSource.query(
      `UPDATE orders SET exceptions = array(SELECT DISTINCT unnest(exceptions || $3::text[]))
        WHERE id = $1 AND organisation_id = $2`,
      [orderId, org, codes],
    );
  }

  async note(org: string, orderId: string, body: string) {
    await this.record
      .addNote(org, orderId, { body: body.slice(0, 2000) } as never, SYSTEM)
      .catch((e: Error) => this.logger.warn(`Note on ${orderId}: ${e.message}`));
  }

  private async mapContext(conn: ChannelConnection, o: ChannelOrder) {
    const skus = [...new Set(o.lines.map((l) => l.channelSku))];
    const listing: { channel_sku: string; master_sku: string }[] = await this.dataSource.query(
      `SELECT channel_sku, master_sku FROM channel_listings
        WHERE connection_id = $1 AND channel_sku = ANY($2) AND master_sku IS NOT NULL`,
      [conn.id, skus],
    );
    const listingMap = new Map(listing.map((l) => [l.channel_sku, l.master_sku]));
    const rates: { code: string; rate: number }[] = await this.dataSource.query(
      `SELECT code, tax_rate::float AS rate FROM skus WHERE organisation_id = $1 AND code = ANY($2)`,
      [conn.organisationId, [...listingMap.values()]],
    );
    return {
      channel: conn.provider,
      connectionId: conn.id,
      listingMap,
      skuTaxRates: new Map(rates.map((r) => [r.code, r.rate])),
      shipFromLocationId: conn.defaultLocationId,
    };
  }

  private async load(organisationId: string, id: string) {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new NotFoundException(`Channel ${id} not found`);
    const row = await this.connections.findOne({ where: { id, organisationId } });
    if (!row) throw new NotFoundException(`Channel ${id} not found`);
    return row;
  }

  private async view(row: ChannelConnection): Promise<ConnectionView> {
    const [stats] = await this.dataSource.query(
      `SELECT
         (SELECT count(*)::int FROM channel_order_links l JOIN orders o ON o.id = l.order_id
           WHERE l.connection_id = $1 AND o.created_at >= date_trunc('day', now())) AS today,
         (SELECT count(*)::int FROM channel_order_links WHERE connection_id = $1) AS total,
         (SELECT count(*) FILTER (WHERE master_sku IS NOT NULL)::int FROM channel_listings WHERE connection_id = $1) AS mapped,
         (SELECT count(*) FILTER (WHERE master_sku IS NULL)::int FROM channel_listings WHERE connection_id = $1) AS unmapped,
         (SELECT count(*)::int FROM channel_listings WHERE connection_id = $1 AND last_error IS NOT NULL) AS push_errors,
         (SELECT credentials IS NOT NULL FROM channel_connections WHERE id = $1) AS has_creds`,
      [row.id],
    );
    const lastRun = await this.runs.findOne({
      where: { connectionId: row.id },
      order: { startedAt: 'DESC' },
    });
    const hasWebhooks = !!adapterFor(row.provider).parseWebhook;
    return {
      id: row.id,
      provider: row.provider,
      name: row.name,
      storeId: row.storeId,
      status: row.status,
      health: row.health,
      lastError: row.lastError,
      lastSuccessAt: row.lastSuccessAt,
      lastOrderSyncAt: row.lastOrderSyncAt,
      lastInventoryPushAt: row.lastInventoryPushAt,
      autoConfirm: row.autoConfirm,
      fulfilmentDefault: row.fulfilmentDefault,
      defaultLocationId: row.defaultLocationId,
      settings: row.settings,
      hasCredentials: !!stats?.has_creds,
      credentialFields: CHANNEL_CREDENTIAL_FIELDS[row.provider] ?? [],
      webhookUrl: hasWebhooks ? `/v1/channels/webhooks/${row.provider}/${row.id}` : null,
      ordersToday: stats?.today ?? 0,
      listingsMapped: stats?.mapped ?? 0,
      listingsUnmapped: stats?.unmapped ?? 0,
      inventoryPushStatus:
        row.settings.inventoryPush === false
          ? 'off'
          : (stats?.push_errors ?? 0) > 0
            ? 'errors'
            : row.lastInventoryPushAt
              ? 'ok'
              : 'never',
      stats: {
        ordersToday: stats?.today ?? 0,
        ordersTotal: stats?.total ?? 0,
        listingsMapped: stats?.mapped ?? 0,
        listingsUnmapped: stats?.unmapped ?? 0,
        pushErrors: stats?.push_errors ?? 0,
        lastRun: lastRun
          ? {
              kind: lastRun.kind,
              startedAt: lastRun.startedAt,
              created: lastRun.created,
              updated: lastRun.updated,
              failed: lastRun.failed,
            }
          : null,
      },
      version: row.version,
    };
  }

  private binding(org: string, id: string) {
    return `channel:${org}:${id}`;
  }

  /** Separates the webhook secret from API credentials; trims, drops empties. */
  private splitSecret(provider: string, raw: Record<string, string>) {
    const credentials: Record<string, string> = {};
    let secret: string | null = null;
    for (const [k, v] of Object.entries(raw ?? {})) {
      const value = String(v ?? '').trim();
      if (!value) continue;
      if (k === 'webhookSecret') secret = value;
      else credentials[k] = value;
    }
    void provider;
    return { credentials, secret };
  }

  private async health(conn: ChannelConnection, ok: boolean, error?: string) {
    await this.connections.update(
      { id: conn.id },
      ok
        ? { health: 'ok', lastSuccessAt: new Date() }
        : {
            health: 'degraded',
            lastError: (error ?? 'Unknown error').slice(0, 500),
            lastErrorAt: new Date(),
          },
    );
  }

  private async startRun(conn: ChannelConnection, kind: ChannelSyncRun['kind']) {
    if (conn.provider === 'sandbox') await this.primeSandbox(conn.organisationId);
    return this.runs.save(
      this.runs.create({
        organisationId: conn.organisationId,
        connectionId: conn.id,
        kind,
        errors: [],
      }),
    );
  }

  private async finishRun(run: ChannelSyncRun) {
    run.finishedAt = new Date();
    run.errors = run.errors.slice(0, 50);
    return this.runs.save(run);
  }
}
