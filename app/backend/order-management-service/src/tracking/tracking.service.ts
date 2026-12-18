import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { ShipmentStatus } from '@oms/oms-domain';
import { DataSource, In } from 'typeorm';
import { clampLimit, decodeCursor, encodeCursor, ListResult } from '../common/list';
import { CourierAccount } from '../couriers/courier-account.entity';
import { Location } from '../master-data/entities/location.entity';
import { Shipment } from '../shipments/entities/shipment.entity';
import { ShipmentTrackingEvent } from '../shipments/entities/tracking.entity';
import { CourierAdapterRegistry } from '../shipping/adapters/courier-adapter.registry';
import type { RawCourierScan } from '../shipping/adapters/courier-adapter';
import { MOVING_STATUSES, isTerminal } from './derive';
import { IngestResult, TrackingIngestService } from './tracking-ingest.service';
import { pageShipmentRows, ShipmentRow } from './shipment-rows';
import { buildScanScript, isNdrReason, SIMULATABLE } from './simulator/scan-script';
import { parseDelhiveryWebhook } from './status-maps';

export const BOARD_TABS = ['active', 'delayed', 'stuck', 'ofd', 'ndr', 'delivered_today'] as const;
export type BoardTab = (typeof BOARD_TABS)[number];

const MOVING_SQL = `s.status IN (${MOVING_STATUSES.map((s) => `'${s}'`).join(', ')})`;
const TODAY_IST = `(s.delivered_at AT TIME ZONE 'Asia/Kolkata')::date = (now() AT TIME ZONE 'Asia/Kolkata')::date`;
const TAB_SQL: Record<BoardTab, string> = {
  active: MOVING_SQL,
  delayed: 's.is_delayed',
  stuck: 's.is_stuck',
  ofd: `s.status = 'out_for_delivery'`,
  ndr: `s.status = 'ndr'`,
  delivered_today: `s.status = 'delivered' AND ${TODAY_IST}`,
};

export interface TrackingEventView {
  id: string;
  eventAt: string;
  receivedAt: string;
  courierStatusCode: string;
  courierStatusText: string | null;
  mappedStatus: string | null;
  clickpostStatusCode: number | null;
  ndrReason: string | null;
  location: string | null;
  source: string;
}

export interface NotificationRow {
  id: string;
  shipmentId: string;
  awb: string | null;
  orderNo: string;
  trigger: string;
  channel: string;
  recipientMasked: string | null;
  template: string;
  status: string;
  skipReason: string | null;
  createdAt: string;
  sentAt: string | null;
}

export function toEventView(e: ShipmentTrackingEvent): TrackingEventView {
  return {
    id: e.id,
    eventAt: e.eventAt.toISOString(),
    receivedAt: e.receivedAt.toISOString(),
    courierStatusCode: e.courierStatusCode,
    courierStatusText: e.courierStatusText,
    mappedStatus: e.mappedStatus,
    clickpostStatusCode: e.clickpostStatusCode,
    ndrReason: e.ndrReason,
    location: e.location,
    source: e.source,
  };
}

/** Tracking board, events, refresh, webhooks, simulator and the poller's work (P4, §6.5). */
@Injectable()
export class TrackingService {
  private readonly logger = new Logger(TrackingService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly ingestService: TrackingIngestService,
    private readonly adapters: CourierAdapterRegistry,
  ) {}

  async board(
    organisationId: string,
    query: { tab?: string; courierAccountId?: string; q?: string; cursor?: string; limit?: number },
  ): Promise<ListResult<ShipmentRow>> {
    const tab = (query.tab ?? 'active') as BoardTab;
    if (!BOARD_TABS.includes(tab))
      throw new BadRequestException(`tab must be one of: ${BOARD_TABS.join(', ')}`);
    const params: unknown[] = [organisationId];
    const filters = ['s.organisation_id = $1'];
    if (query.courierAccountId) {
      params.push(query.courierAccountId);
      filters.push(`s.courier_account_id = $${params.length}::uuid`);
    }
    if (query.q?.trim()) {
      params.push(`%${query.q.trim().replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
      const p = `$${params.length}`;
      filters.push(`(s.awb ILIKE ${p} OR s.shipment_no ILIKE ${p} OR o.order_no ILIKE ${p})`);
    }
    const base = filters.join(' AND ');
    const page = await pageShipmentRows(this.dataSource, `${base} AND ${TAB_SQL[tab]}`, params, {
      cursor: query.cursor,
      limit: clampLimit(query.limit),
    });
    const counts = (await this.dataSource.query(
      `SELECT ${BOARD_TABS.map((t) => `COUNT(*) FILTER (WHERE ${TAB_SQL[t]})::int AS "${t}"`).join(', ')}
       FROM shipments s JOIN orders o ON o.id = s.order_id WHERE ${base}`,
      params,
    )) as Record<BoardTab, number>[];
    const tabs = counts[0] ?? ({} as Record<BoardTab, number>);
    return { ...page, total: Number(tabs[tab] ?? 0), facets: { tabs } };
  }

  async events(organisationId: string, shipmentId: string): Promise<TrackingEventView[]> {
    await this.shipment(organisationId, shipmentId);
    const rows = await this.dataSource.getRepository(ShipmentTrackingEvent).find({
      where: { organisationId, shipmentId },
      order: { eventAt: 'DESC', receivedAt: 'DESC' },
    });
    return rows.map(toEventView);
  }

  async notifications(
    organisationId: string,
    query: {
      trigger?: string;
      channel?: string;
      status?: string;
      shipmentId?: string;
      cursor?: string;
      limit?: number;
    },
  ): Promise<ListResult<NotificationRow>> {
    const params: unknown[] = [organisationId];
    const filters = ['n.organisation_id = $1'];
    for (const key of ['trigger', 'channel', 'status'] as const) {
      if (query[key]) {
        params.push(query[key]);
        filters.push(`n."${key}" = $${params.length}`);
      }
    }
    if (query.shipmentId) {
      params.push(query.shipmentId);
      filters.push(`n.shipment_id = $${params.length}::uuid`);
    }
    const where = filters.join(' AND ');
    const facetRows = (await this.dataSource.query(
      `SELECT n.status AS key, COUNT(*)::int AS count FROM shipment_notifications n WHERE ${where} GROUP BY n.status`,
      params,
    )) as { key: string; count: number }[];
    const limit = clampLimit(query.limit);
    const args = [...params];
    let cursorSql = '';
    if (query.cursor) {
      const c = decodeCursor(query.cursor);
      args.push(c.v, c.id);
      cursorSql = ` AND (n.created_at, n.id) < ($${args.length - 1}::timestamptz, $${args.length}::uuid)`;
    }
    args.push(limit + 1);
    const rows = (await this.dataSource.query(
      `SELECT n.id, n.shipment_id AS "shipmentId", s.awb, o.order_no AS "orderNo", n.trigger, n.channel,
              n.recipient_masked AS "recipientMasked", n.template, n.status, n.skip_reason AS "skipReason",
              n.created_at AS "createdAt", n.sent_at AS "sentAt"
       FROM shipment_notifications n
       JOIN shipments s ON s.id = n.shipment_id
       JOIN orders o ON o.id = n.order_id
       WHERE ${where}${cursorSql}
       ORDER BY n.created_at DESC, n.id DESC LIMIT $${args.length}`,
      args,
    )) as (Omit<NotificationRow, 'createdAt' | 'sentAt'> & {
      createdAt: Date;
      sentAt: Date | null;
    })[];
    const items = rows.slice(0, limit);
    const last = items[items.length - 1];
    const total = facetRows.reduce((sum, r) => sum + Number(r.count), 0);
    return {
      items: items.map((r) => ({
        ...r,
        createdAt: new Date(r.createdAt).toISOString(),
        sentAt: r.sentAt ? new Date(r.sentAt).toISOString() : null,
      })),
      nextCursor:
        rows.length > limit && last
          ? encodeCursor({ k: 'created', v: new Date(last.createdAt).toISOString(), id: last.id })
          : null,
      total,
      facets: { status: Object.fromEntries(facetRows.map((r) => [r.key, Number(r.count)])) },
    };
  }

  /** Force poll one shipment (POST /shipments/:id/refresh-tracking). */
  async refresh(organisationId: string, shipmentId: string): Promise<IngestResult> {
    const shipment = await this.shipment(organisationId, shipmentId);
    if (!shipment.awb)
      throw new BadRequestException('The shipment has no AWB yet; generate the label first.');
    const account = await this.account(organisationId, shipment.courierAccountId);
    const adapter = await this.adapters.forAccount(account);
    const scans = await adapter.track(account, [shipment.awb]);
    const result = await this.ingestService.ingest(shipment.id, organisationId, scans, 'poll');
    await this.dataSource
      .getRepository(Shipment)
      .update({ id: shipment.id }, { lastPolledAt: new Date() });
    return result;
  }

  /** Courier webhook: `/v1/webhooks/in/:courier/:connectionId` (connection = courier account id). */
  async webhook(
    courier: string,
    connectionId: string,
    body: unknown,
    token: string | undefined,
  ): Promise<{ accepted: number; unknownAwbs: string[]; results: IngestResult[] }> {
    if (!/^[0-9a-f-]{36}$/i.test(connectionId)) throw new NotFoundException('Unknown connection');
    const account = await this.dataSource
      .getRepository(CourierAccount)
      .findOne({ where: { id: connectionId } });
    if (!account || account.provider !== courier) throw new NotFoundException('Unknown connection');
    const expected = process.env.COURIER_WEBHOOK_TOKEN;
    if (expected && token !== expected) throw new UnauthorizedException('Invalid webhook token');
    // Sandbox payloads (`SBX:` codes) keep working in development; real courier payloads use
    // the courier's own parser even before credentials exist.
    const parsed = this.adapters.parserFor(account).parseWebhook(body);
    const scans = parsed.length
      ? parsed
      : courier === 'delhivery'
        ? parseDelhiveryWebhook(body)
        : (await this.adapters.forAccount(account)).parseWebhook(body);
    // An aggregator's webhook also covers shipments booked through its child accounts (P8).
    const children =
      account.kind === 'aggregator'
        ? (
            await this.dataSource.getRepository(CourierAccount).find({
              where: { organisationId: account.organisationId, parentAccountId: account.id },
              select: { id: true },
            })
          ).map((c) => c.id)
        : [];
    return this.ingestByAwb(account.organisationId, scans, 'webhook', [account.id, ...children]);
  }

  /** Groups scans by AWB and ingests each shipment in its own transaction. */
  async ingestByAwb(
    organisationId: string,
    scans: RawCourierScan[],
    source: 'webhook' | 'poll',
    courierAccountIds?: string | string[],
  ): Promise<{ accepted: number; unknownAwbs: string[]; results: IngestResult[] }> {
    const accountIds =
      courierAccountIds === undefined ? undefined : ([] as string[]).concat(courierAccountIds);
    const byAwb = new Map<string, RawCourierScan[]>();
    for (const scan of scans) byAwb.set(scan.awb, [...(byAwb.get(scan.awb) ?? []), scan]);
    const results: IngestResult[] = [];
    const unknownAwbs: string[] = [];
    for (const [awb, list] of byAwb) {
      const shipment = await this.dataSource.getRepository(Shipment).findOne({
        where: { organisationId, awb, ...(accountIds ? { courierAccountId: In(accountIds) } : {}) },
      });
      if (!shipment) {
        unknownAwbs.push(awb);
        continue;
      }
      results.push(await this.ingestService.ingest(shipment.id, organisationId, list, source));
    }
    return { accepted: scans.length, unknownAwbs, results };
  }

  /** Development: play the courier scans that bring a shipment to `to`. */
  async simulate(
    organisationId: string,
    shipmentId: string,
    body: { to?: string; ndrReason?: string; receiverName?: string },
  ): Promise<IngestResult> {
    if (process.env.NODE_ENV === 'production')
      throw new ForbiddenException('The tracking simulator is disabled in production.');
    const to = body.to as ShipmentStatus;
    if (!SIMULATABLE.includes(to))
      throw new BadRequestException(`to must be one of: ${SIMULATABLE.join(', ')}`);
    const shipment = await this.shipment(organisationId, shipmentId);
    if (!shipment.awb) throw new BadRequestException('Generate the label first (no AWB).');
    if (isTerminal(shipment.status))
      throw new BadRequestException(
        `The shipment is already ${shipment.status.replace(/_/g, ' ')}.`,
      );
    const origin = await this.dataSource
      .getRepository(Location)
      .findOne({ where: { id: shipment.shipFromLocationId } });
    const scans = buildScanScript({
      awb: shipment.awb,
      provider: shipment.courierCode,
      to,
      current: shipment.status,
      originCity: origin?.address?.city ?? null,
      destinationCity: shipment.destinationCity,
      destinationState: shipment.destinationState,
      start: shipment.lastEventAt ?? shipment.labelGeneratedAt ?? shipment.createdAt,
      ndrReason: isNdrReason(body.ndrReason) ? body.ndrReason : undefined,
      receiverName: body.receiverName ?? shipment.shipToAddress?.name ?? null,
    });
    return this.ingestService.ingest(shipment.id, organisationId, scans, 'simulator');
  }

  /**
   * Poller work (§6.5 `integrations.sync`): polls non-terminal shipments with no scan for 6 hours,
   * then recomputes delayed/stuck flags for every moving shipment.
   */
  async pollDue(limit = 200): Promise<{ polled: number; flagsUpdated: number }> {
    const due = await this.dataSource
      .getRepository(Shipment)
      .createQueryBuilder('s')
      .where('s.awb IS NOT NULL')
      .andWhere(`s.status IN (:...statuses)`, {
        statuses: ['label_generated', 'manifested', ...MOVING_STATUSES],
      })
      .andWhere(`COALESCE(s.last_event_at, s.created_at) < now() - interval '6 hours'`)
      .andWhere(`(s.last_polled_at IS NULL OR s.last_polled_at < now() - interval '1 hour')`)
      .orderBy('s.last_polled_at', 'ASC', 'NULLS FIRST')
      .limit(limit)
      .getMany();
    let polled = 0;
    const byAccount = new Map<string, Shipment[]>();
    for (const s of due)
      byAccount.set(s.courierAccountId, [...(byAccount.get(s.courierAccountId) ?? []), s]);
    for (const [accountId, shipments] of byAccount) {
      try {
        const account = await this.account(shipments[0].organisationId, accountId);
        const adapter = await this.adapters.forAccount(account);
        for (let i = 0; i < shipments.length; i += 50) {
          const batch = shipments.slice(i, i + 50);
          const scans = await adapter.track(
            account,
            batch.map((s) => s.awb!),
          );
          await this.ingestByAwb(account.organisationId, scans, 'poll', accountId);
          await this.dataSource.getRepository(Shipment).update(
            batch.map((s) => s.id),
            { lastPolledAt: new Date() },
          );
          polled += batch.length;
        }
      } catch (error) {
        this.logger.warn(`Tracking poll failed for account ${accountId}: ${String(error)}`);
      }
    }
    return { polled, flagsUpdated: await this.recomputeFlags() };
  }

  /** `is_delayed` and `is_stuck` for all shipments (cheap set-based UPDATE). */
  async recomputeFlags(): Promise<number> {
    const result = (await this.dataSource.query(
      `UPDATE shipments s SET
         is_stuck = (${MOVING_SQL} AND s.last_event_at IS NOT NULL
                     AND s.last_event_at < now() - make_interval(hours => COALESCE(t.stuck_after_hours, 48))),
         is_delayed = (s.status NOT IN ('delivered','rto_initiated','rto_in_transit','rto_delivered','lost','damaged','cancelled')
                       AND s.expected_delivery_date IS NOT NULL
                       AND s.expected_delivery_date < (now() AT TIME ZONE 'Asia/Kolkata')::date)
       FROM shipments s2 LEFT JOIN tracking_page_settings t ON t.organisation_id = s2.organisation_id
       WHERE s2.id = s.id
         AND (s.is_stuck IS DISTINCT FROM (${MOVING_SQL} AND s.last_event_at IS NOT NULL
                     AND s.last_event_at < now() - make_interval(hours => COALESCE(t.stuck_after_hours, 48)))
          OR s.is_delayed IS DISTINCT FROM (s.status NOT IN ('delivered','rto_initiated','rto_in_transit','rto_delivered','lost','damaged','cancelled')
                       AND s.expected_delivery_date IS NOT NULL
                       AND s.expected_delivery_date < (now() AT TIME ZONE 'Asia/Kolkata')::date))`,
    )) as [unknown, number] | unknown[];
    return Array.isArray(result) && typeof result[1] === 'number' ? result[1] : 0;
  }

  private async shipment(organisationId: string, id: string): Promise<Shipment> {
    const shipment = await this.dataSource
      .getRepository(Shipment)
      .findOne({ where: { id, organisationId } });
    if (!shipment) throw new NotFoundException('Shipment not found');
    return shipment;
  }

  private async account(organisationId: string, id: string): Promise<CourierAccount> {
    const account = await this.dataSource
      .getRepository(CourierAccount)
      .findOne({ where: { id, organisationId } });
    if (!account) throw new NotFoundException('Courier account not found');
    return account;
  }
}
