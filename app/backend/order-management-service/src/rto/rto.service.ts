import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { SqlRow } from '../common/sql-row';
import { DataSource, EntityManager } from 'typeorm';
import { addOutboxEvent } from '../outbox/outbox';
import { OrderSettingsService } from '../settings/order-settings.service';
import { NDR_REASON_LABELS, NdrReason } from '../tracking/status-maps/ndr-reasons';
import { RtoCase, RtoDisposition } from './rto.entities';
import { syncRtoFromShipment } from './rto-sync';

export const RTO_TABS = [
  'in_transit',
  'delivered_not_received',
  'received',
  'overdue',
  'claims',
  'all',
] as const;
export type RtoTab = (typeof RTO_TABS)[number];

export interface RtoActor {
  source: 'user' | 'system' | 'wms';
  by: string | null;
  requestId?: string | null;
}

export interface RtoListQuery {
  tab?: string;
  courierAccountId?: string;
  reason?: string;
  from?: string;
  to?: string;
  q?: string;
  limit?: number | string;
  cursor?: string;
}

/**
 * RTO tracker (Phase 7, Build Spec 1 §7.3; design note 08; ClickPost RTO): cases opened by the
 * shipment hook, receipt with disposition (WMS stand-in), and lost-in-RTO claim drafts for Recon.
 */
@Injectable()
export class RtoService {
  private readonly logger = new Logger(RtoService.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly settings: OrderSettingsService,
  ) {}

  private tabWhere(tab: RtoTab, claimAfterDays: number): string {
    switch (tab) {
      case 'in_transit':
        return 'c.delivered_at IS NULL AND c.received_at IS NULL';
      case 'delivered_not_received':
        return 'c.delivered_at IS NOT NULL AND c.received_at IS NULL';
      case 'received':
        return 'c.received_at IS NOT NULL';
      case 'overdue':
        return `c.received_at IS NULL AND c.expected_arrival_date + ${claimAfterDays} < (now() AT TIME ZONE 'Asia/Kolkata')::date`;
      case 'claims':
        return 'c.claim_status IS NOT NULL';
      default:
        return 'TRUE';
    }
  }

  async list(organisationId: string, query: RtoListQuery) {
    const tab = (query.tab ?? 'in_transit') as RtoTab;
    if (!RTO_TABS.includes(tab))
      throw new BadRequestException(`tab must be one of ${RTO_TABS.join(', ')}`);
    const { claimAfterDays } = (await this.settings.get(organisationId)).rto;
    const limit = Math.min(Math.max(Number(query.limit) || 50, 1), 200);
    const where: string[] = ['c.organisation_id = $1'];
    const params: unknown[] = [organisationId];
    const add = (sql: string, value: unknown) => {
      params.push(value);
      where.push(sql.replace(/\?/g, `$${params.length}`));
    };
    if (query.courierAccountId) add('c.courier_account_id = ?', query.courierAccountId);
    if (query.reason) add('c.reason = ?', query.reason);
    if (query.from) add('c.initiated_at >= ?::date', query.from);
    if (query.to) add(`c.initiated_at < ?::date + interval '1 day'`, query.to);
    if (query.q?.trim()) add('(c.awb ILIKE ? OR o.order_no ILIKE ?)', `%${query.q.trim()}%`);
    const base = where.join(' AND ');
    const offset = query.cursor
      ? Math.max(0, Number(Buffer.from(query.cursor, 'base64url').toString()) || 0)
      : 0;
    const from = `FROM rto_cases c JOIN orders o ON o.id = c.order_id`;
    const [rows, total, ...counts] = await Promise.all([
      this.dataSource.query(
        `${this.select()} ${from} JOIN shipments s ON s.id = c.shipment_id
          LEFT JOIN courier_accounts a ON a.id = c.courier_account_id
          WHERE ${base} AND ${this.tabWhere(tab, claimAfterDays)}
          ORDER BY c.initiated_at DESC, c.id DESC LIMIT ${limit + 1} OFFSET ${offset}`,
        params,
      ),
      this.dataSource.query(
        `SELECT count(*)::int AS n ${from} WHERE ${base} AND ${this.tabWhere(tab, claimAfterDays)}`,
        params,
      ),
      ...RTO_TABS.map((t) =>
        this.dataSource.query(
          `SELECT count(*)::int AS n ${from} WHERE ${base} AND ${this.tabWhere(t, claimAfterDays)}`,
          params,
        ),
      ),
    ]);
    return {
      items: rows.slice(0, limit).map((r: SqlRow) => this.row(r, claimAfterDays)),
      nextCursor:
        rows.length > limit ? Buffer.from(String(offset + limit)).toString('base64url') : null,
      total: total[0]?.n ?? 0,
      facets: { tab: Object.fromEntries(RTO_TABS.map((t, i) => [t, counts[i][0]?.n ?? 0])) },
    };
  }

  private select() {
    return `SELECT c.*, to_char(c.expected_arrival_date, 'YYYY-MM-DD') AS expected_arrival, o.order_no, o.channel, o.customer_name, o.total_paise, o.payment_mode,
                   s.shipment_no, s.status AS shipment_status, s.last_event_status, s.last_event_at,
                   s.destination_city, s.courier_code, a.label AS courier_label`;
  }

  private row(r: SqlRow, claimAfterDays: number) {
    const expected = new Date(`${r.expected_arrival}T23:59:59+05:30`);
    const overdue = !r.received_at && Date.now() > expected.getTime() + claimAfterDays * 86_400_000;
    return {
      id: r.id,
      shipmentId: r.shipment_id,
      shipmentNo: r.shipment_no,
      orderId: r.order_id,
      orderNo: r.order_no,
      channel: r.channel,
      customerName: r.customer_name,
      orderValuePaise: Number(r.total_paise),
      paymentMode: r.payment_mode,
      awb: r.awb,
      courierAccountId: r.courier_account_id,
      courierName: r.courier_label ?? r.courier_code,
      reason: r.reason,
      reasonLabel: NDR_REASON_LABELS[r.reason as NdrReason] ?? r.reason.replace(/_/g, ' '),
      initiatedAt: r.initiated_at,
      expectedArrivalDate: r.expected_arrival as string,
      deliveredAt: r.delivered_at,
      receivedAt: r.received_at,
      disposition: r.disposition,
      dispositionNotes: r.disposition_notes,
      claimStatus: r.claim_status,
      claimRaisedAt: r.claim_raised_at,
      expectedRtoPaise: Number(r.expected_rto_paise),
      shipmentStatus: r.shipment_status,
      lastEventStatus: r.last_event_status,
      lastEventAt: r.last_event_at,
      destinationCity: r.destination_city,
      overdue,
      ageDays: Math.floor((Date.now() - new Date(r.initiated_at).getTime()) / 86_400_000),
      version: r.version,
    };
  }

  async record(organisationId: string, id: string) {
    const { claimAfterDays } = (await this.settings.get(organisationId)).rto;
    const [r] = await this.dataSource.query(
      `${this.select()} FROM rto_cases c JOIN orders o ON o.id = c.order_id JOIN shipments s ON s.id = c.shipment_id
        LEFT JOIN courier_accounts a ON a.id = c.courier_account_id
        WHERE c.organisation_id = $1 AND c.id = $2`,
      [organisationId, id],
    );
    if (!r) throw new NotFoundException(`RTO ${id} not found`);
    const scans = await this.dataSource
      .query(
        `SELECT mapped_status AS status, courier_status_text AS text, location, event_at FROM shipment_tracking_events
        WHERE shipment_id = $1 ORDER BY event_at DESC LIMIT 50`,
        [r.shipment_id],
      )
      .catch(() => []);
    return { ...this.row(r, claimAfterDays), scans };
  }

  async receive(
    organisationId: string,
    id: string,
    dto: { disposition: RtoDisposition; notes?: string; locationId?: string },
    actor: RtoActor,
  ) {
    await this.dataSource.transaction(async (manager) => {
      const c = await this.lock(manager, organisationId, id);
      if (c.receivedAt) throw new ConflictException('This RTO was already received.');
      await manager.update(
        RtoCase,
        { id },
        {
          receivedAt: new Date(),
          receivedLocationId: dto.locationId ?? null,
          disposition: dto.disposition,
          dispositionNotes: dto.notes ?? null,
          version: c.version + 1,
        },
      );
      await addOutboxEvent(manager, {
        organisationId,
        eventType: 'oms.rto.received',
        aggregateType: 'rto',
        aggregateId: c.shipmentId,
        requestId: actor.requestId ?? null,
        payload: {
          rtoId: id,
          shipmentId: c.shipmentId,
          orderId: c.orderId,
          awb: c.awb,
          disposition: dto.disposition,
        },
      });
      // Missing parcel: claim draft at once (§7.3).
      if (dto.disposition === 'missing' && !c.claimStatus)
        await this.draftClaim(manager, c, 'missing_in_rto', actor);
    });
    return this.record(organisationId, id);
  }

  async raiseClaim(organisationId: string, id: string, actor: RtoActor) {
    await this.dataSource.transaction(async (manager) => {
      const c = await this.lock(manager, organisationId, id);
      if (c.claimStatus) throw new ConflictException(`A claim is already ${c.claimStatus}.`);
      await this.draftClaim(manager, c, c.receivedAt ? 'damaged_in_rto' : 'lost_in_rto', actor);
    });
    return this.record(organisationId, id);
  }

  private async draftClaim(manager: EntityManager, c: RtoCase, reason: string, actor: RtoActor) {
    await manager.update(
      RtoCase,
      { id: c.id },
      { claimStatus: 'draft', claimRaisedAt: new Date() },
    );
    await addOutboxEvent(manager, {
      organisationId: c.organisationId,
      eventType: 'oms.claim.drafted',
      aggregateType: 'rto',
      aggregateId: c.shipmentId,
      requestId: actor.requestId ?? null,
      payload: {
        kind: 'rto',
        reason,
        rtoId: c.id,
        shipmentId: c.shipmentId,
        orderId: c.orderId,
        awb: c.awb,
        courierAccountId: c.courierAccountId,
        expectedArrivalDate: c.expectedArrivalDate,
      },
    });
  }

  /** Daily pass: not received by expected arrival + N days → lost-in-RTO claim draft. */
  async runClaims(now = new Date()): Promise<number> {
    const due = await this.dataSource.query<
      { id: string; organisation_id: string; settings: SqlRow | null }[]
    >(
      `SELECT c.id, c.organisation_id, os.settings FROM rto_cases c
         LEFT JOIN order_settings os ON os.organisation_id = c.organisation_id
        WHERE c.received_at IS NULL AND c.claim_status IS NULL
          AND c.expected_arrival_date + coalesce((os.settings->'rto'->>'claimAfterDays')::int, 7) < ($1::timestamptz AT TIME ZONE 'Asia/Kolkata')::date
        LIMIT 500`,
      [now.toISOString()],
    );
    for (const d of due)
      await this.dataSource.transaction(async (manager) => {
        const c = await this.lock(manager, d.organisation_id, d.id);
        if (!c.claimStatus && !c.receivedAt)
          await this.draftClaim(manager, c, 'lost_in_rto', { source: 'system', by: null });
      });
    return due.length;
  }

  /** Opens cases for shipments that went RTO before Phase 7. */
  async backfill(organisationId: string | null = null): Promise<number> {
    const rows = await this.dataSource.query(
      `SELECT s.id, s.organisation_id AS "organisationId", s.order_id AS "orderId", s.awb,
              s.courier_account_id AS "courierAccountId", s.courier_code AS "courierCode",
              s.tat_days AS "tatDays", s.expected_rto_paise AS "expectedRtoPaise", s.status
         FROM shipments s LEFT JOIN rto_cases c ON c.shipment_id = s.id
        WHERE s.status IN ('rto_initiated', 'rto_in_transit', 'rto_delivered') AND c.id IS NULL
          AND s.direction = 'forward' AND ($1::uuid IS NULL OR s.organisation_id = $1)`,
      [organisationId],
    );
    for (const s of rows)
      await this.dataSource.transaction(async (manager) => {
        await syncRtoFromShipment(
          manager,
          {
            ...s,
            expectedRtoPaise: Number(s.expectedRtoPaise),
            status: s.status === 'rto_delivered' ? 'rto_delivered' : 'rto_initiated',
          },
          null,
          null,
        );
        // Backdate to the shipment's RTO timestamps so ages and expected arrival are right.
        await manager.query(
          `UPDATE rto_cases c SET initiated_at = coalesce(s.rto_initiated_at, s.status_changed_at),
                  expected_arrival_date = (coalesce(s.rto_initiated_at, s.status_changed_at) AT TIME ZONE 'Asia/Kolkata')::date
                                          + (c.expected_arrival_date - (c.created_at AT TIME ZONE 'Asia/Kolkata')::date),
                  delivered_at = CASE WHEN s.status = 'rto_delivered' THEN coalesce(s.rto_delivered_at, s.status_changed_at) END
             FROM shipments s WHERE c.shipment_id = s.id AND s.id = $1`,
          [s.id],
        );
      });
    if (rows.length) this.logger.log(`RTO backfill: ${rows.length} case(s) opened`);
    return rows.length;
  }

  async summary(organisationId: string) {
    const [c] = await this.dataSource.query(
      `SELECT count(*) FILTER (WHERE received_at IS NULL AND delivered_at IS NULL)::int AS in_transit,
              count(*) FILTER (WHERE delivered_at IS NOT NULL AND received_at IS NULL)::int AS awaiting_receipt,
              count(*) FILTER (WHERE claim_status IS NOT NULL)::int AS claims,
              coalesce(sum(expected_rto_paise), 0)::bigint AS rto_freight_paise
         FROM rto_cases WHERE organisation_id = $1`,
      [organisationId],
    );
    const [rate] = await this.dataSource.query(
      `SELECT count(*) FILTER (WHERE status LIKE 'rto%')::int AS rto,
              count(*) FILTER (WHERE status IN ('delivered') OR status LIKE 'rto%')::int AS closed
         FROM shipments WHERE organisation_id = $1 AND direction = 'forward' AND created_at > now() - interval '30 days'`,
      [organisationId],
    );
    const reasons = await this.dataSource.query(
      `SELECT reason, count(*)::int AS n FROM rto_cases WHERE organisation_id = $1 GROUP BY 1 ORDER BY 2 DESC LIMIT 8`,
      [organisationId],
    );
    const couriers = await this.dataSource.query(
      `SELECT coalesce(a.label, c.courier_account_id::text) AS courier, count(*)::int AS n
         FROM rto_cases c LEFT JOIN courier_accounts a ON a.id = c.courier_account_id
        WHERE c.organisation_id = $1 GROUP BY 1 ORDER BY 2 DESC LIMIT 8`,
      [organisationId],
    );
    return {
      inTransit: c.in_transit,
      awaitingReceipt: c.awaiting_receipt,
      claims: c.claims,
      rtoFreightPaise: Number(c.rto_freight_paise),
      rtoRate30d: rate.closed ? Math.round((rate.rto / rate.closed) * 1000) / 10 : 0,
      byReason: reasons.map((r: SqlRow) => ({
        reason: r.reason,
        label: NDR_REASON_LABELS[r.reason as NdrReason] ?? r.reason.replace(/_/g, ' '),
        count: r.n,
      })),
      byCourier: couriers,
    };
  }

  private async lock(manager: EntityManager, organisationId: string, id: string): Promise<RtoCase> {
    const c = await manager
      .getRepository(RtoCase)
      .createQueryBuilder('c')
      .setLock('pessimistic_write')
      .where('c.id = :id AND c.organisation_id = :organisationId', { id, organisationId })
      .getOne();
    if (!c) throw new NotFoundException(`RTO ${id} not found`);
    return c;
  }
}
