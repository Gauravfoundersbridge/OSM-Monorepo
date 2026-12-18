import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import {
  addBusinessHours,
  DEFAULT_CALENDAR,
  pickSlaDefinition,
  type LocationCalendar,
  type SlaKind,
} from '@oms/oms-domain';
import { DataSource, EntityManager, In } from 'typeorm';
import { Location } from '../master-data/entities/location.entity';
import { DEFAULT_SLA_SETTINGS } from '../settings/order-settings.defaults';
import { mergeOrderSettings } from '../settings/order-settings.service';
import { addOutboxEvent } from '../outbox/outbox';
import { DueItem, OpenBreach, planBreaches } from './breach-plan';
import { SlaDefinition } from './entities/sla.entities';
import { calendarView } from './sla-config.service';
import { refreshBreachFlags } from './sla.service';

export interface SlaJobResult {
  skipped: boolean;
  due: number;
  opened: number;
  closed: number;
}

const JOB_LOCK = 'oms.sla.breach_job';

interface DueRow {
  organisation_id: string;
  order_id: string;
  shipment_id: string | null;
  kind: SlaKind;
  due_at: Date;
}

/** `oms.sla.breached` payload. */
export function breachedPayload(row: DueRow & { id: string }): Record<string, unknown> {
  return {
    breachId: row.id,
    orderId: row.order_id,
    shipmentId: row.shipment_id,
    kind: row.kind,
    dueAt: new Date(row.due_at).toISOString(),
  };
}

/**
 * SLA breach job (Build Spec 1 §10 "breaches computed by a job every 5 minutes"): opens a breach
 * for every overdue confirm / ship / pickup / deliver / NDR response, closes breaches that are no
 * longer overdue (by the system, reason left for the desk) and sets / clears
 * `orders.sla_breached`. Off in tests and when `SLA_JOB=false`; runs in-process until the
 * cron-scheduler owns it. One run at a time across instances (Postgres advisory lock).
 */
@Injectable()
export class SlaJobService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SlaJobService.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(private readonly dataSource: DataSource) {}

  onModuleInit(): void {
    if (process.env.NODE_ENV === 'test' || process.env.SLA_JOB === 'false') return;
    const everyMs = Number(process.env.SLA_JOB_INTERVAL_MS ?? 300_000);
    setTimeout(() => void this.tick(), 20_000).unref();
    this.timer = setInterval(() => void this.tick(), everyMs);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const result = await this.run();
      if (!result.skipped)
        this.logger.log(
          `SLA job: ${result.due} overdue, ${result.opened} opened, ${result.closed} closed`,
        );
    } catch (error) {
      this.logger.error(`SLA job failed: ${String(error)}`);
    } finally {
      this.running = false;
    }
  }

  /** One evaluation, for every organisation or just one (recompute). */
  run(organisationId: string | null = null, now = new Date()): Promise<SlaJobResult> {
    return this.dataSource.transaction(async (manager) => {
      const lock = await manager.query<{ ok: boolean }[]>(
        `SELECT pg_try_advisory_xact_lock(hashtext($1)) AS ok`,
        [JOB_LOCK],
      );
      if (!lock[0]?.ok) return { skipped: true, due: 0, opened: 0, closed: 0 };

      const due = await this.dueItems(manager, organisationId, now);
      const open = await this.openBreaches(manager, organisationId);
      const plan = planBreaches(open, due);

      let opened = 0;
      if (plan.toOpen.length) {
        const rows = await manager.query<(DueRow & { id: string })[]>(
          `INSERT INTO sla_breaches (organisation_id, order_id, shipment_id, kind, due_at, breached_at)
           SELECT d.org, d.order_id, d.shipment_id, d.kind, d.due_at, $2
           FROM jsonb_to_recordset($1::jsonb)
             AS d(org uuid, order_id uuid, shipment_id uuid, kind text, due_at timestamptz)
           WHERE NOT EXISTS (
             SELECT 1 FROM sla_breaches b WHERE b.order_id = d.order_id
               AND b.shipment_id IS NOT DISTINCT FROM d.shipment_id
               AND b.kind = d.kind AND b.due_at = d.due_at)
           ON CONFLICT DO NOTHING
           RETURNING id, organisation_id, order_id, shipment_id, kind, due_at`,
          [
            JSON.stringify(
              plan.toOpen.map((d) => ({
                org: d.organisationId,
                order_id: d.orderId,
                shipment_id: d.shipmentId,
                kind: d.kind,
                due_at: d.dueAt.toISOString(),
              })),
            ),
            now,
          ],
        );
        opened = rows.length;
        // Ops alert (ClickPost parity C3): one event per opened breach, same transaction.
        for (const row of rows)
          await addOutboxEvent(manager, {
            organisationId: row.organisation_id,
            eventType: 'oms.sla.breached',
            aggregateType: 'order',
            aggregateId: row.order_id,
            payload: breachedPayload(row),
          });
      }
      if (plan.toClose.length)
        await manager.query(
          `UPDATE sla_breaches SET resolved_at = $2, resolved_by = 'system',
             note = COALESCE(note, 'Closed automatically: no longer overdue')
           WHERE id = ANY($1) AND resolved_at IS NULL`,
          [plan.toClose.map((b) => b.id), now],
        );
      await refreshBreachFlags(manager, organisationId);
      return { skipped: false, due: due.length, opened, closed: plan.toClose.length };
    });
  }

  private async openBreaches(
    manager: EntityManager,
    organisationId: string | null,
  ): Promise<OpenBreach[]> {
    const rows = await manager.query<
      { id: string; order_id: string; shipment_id: string | null; kind: SlaKind }[]
    >(
      `SELECT id, order_id, shipment_id, kind FROM sla_breaches
       WHERE resolved_at IS NULL AND ($1::uuid IS NULL OR organisation_id = $1)`,
      [organisationId],
    );
    return rows.map((r) => ({
      id: r.id,
      orderId: r.order_id,
      shipmentId: r.shipment_id,
      kind: r.kind,
    }));
  }

  /** Everything overdue right now. */
  async dueItems(
    manager: EntityManager,
    organisationId: string | null,
    now: Date,
  ): Promise<DueItem[]> {
    const rows = await manager.query<DueRow[]>(
      `SELECT organisation_id, id AS order_id, NULL::uuid AS shipment_id, 'confirm' AS kind,
              process_by AS due_at
       FROM orders
       WHERE status IN ('received', 'pending_confirmation') AND process_by < $1
         AND ($2::uuid IS NULL OR organisation_id = $2)
       UNION ALL
       SELECT organisation_id, id, NULL, 'ship', ship_by
       FROM orders
       WHERE status IN ('confirmed', 'on_hold', 'allocated', 'packed') AND ship_by < $1
         AND ($2::uuid IS NULL OR organisation_id = $2)
       UNION ALL
       SELECT s.organisation_id, s.order_id, s.id, 'pickup',
              COALESCE(s.expected_pickup_at, o.ship_by)
                + make_interval(hours => COALESCE((os.settings -> 'sla' ->> 'pickupGraceHours')::int, $3))
       FROM shipments s
       JOIN orders o ON o.id = s.order_id
       LEFT JOIN order_settings os ON os.organisation_id = s.organisation_id
       WHERE s.picked_up_at IS NULL AND s.direction = 'forward'
         AND s.status IN ('created', 'label_generated', 'manifested')
         AND COALESCE(s.expected_pickup_at, o.ship_by)
               + make_interval(hours => COALESCE((os.settings -> 'sla' ->> 'pickupGraceHours')::int, $3)) < $1
         AND ($2::uuid IS NULL OR s.organisation_id = $2)
       UNION ALL
       SELECT o.organisation_id, o.id, NULL, 'deliver',
              ((o.promise_date + 1)::timestamp AT TIME ZONE COALESCE(l.timezone, 'Asia/Kolkata'))
       FROM orders o
       LEFT JOIN locations l ON l.id = o.ship_from_location_id
       WHERE o.status = 'shipped' AND o.promise_date IS NOT NULL
         AND ((o.promise_date + 1)::timestamp AT TIME ZONE COALESCE(l.timezone, 'Asia/Kolkata')) < $1
         AND ($2::uuid IS NULL OR o.organisation_id = $2)`,
      [now, organisationId, DEFAULT_SLA_SETTINGS.pickupGraceHours],
    );
    const items: DueItem[] = rows.map((r) => ({
      organisationId: r.organisation_id,
      orderId: r.order_id,
      shipmentId: r.shipment_id,
      kind: r.kind,
      dueAt: new Date(r.due_at),
    }));
    return items.concat(await this.ndrDue(manager, organisationId, now));
  }

  /**
   * Open NDRs older than the NDR response SLA (most specific `ndr_response` definition, else the
   * settings default), counted in the location's business hours when the definition says so.
   */
  private async ndrDue(
    manager: EntityManager,
    organisationId: string | null,
    now: Date,
  ): Promise<DueItem[]> {
    const rows = await manager.query<
      {
        organisation_id: string;
        order_id: string;
        shipment_id: string;
        channel: string;
        location_id: string;
        since: Date;
        settings: Record<string, unknown> | null;
      }[]
    >(
      `SELECT s.organisation_id, s.order_id, s.id AS shipment_id, o.channel,
              s.ship_from_location_id AS location_id, s.status_changed_at AS since, os.settings
       FROM shipments s
       JOIN orders o ON o.id = s.order_id
       LEFT JOIN order_settings os ON os.organisation_id = s.organisation_id
       WHERE s.status = 'ndr' AND s.direction = 'forward' AND ($1::uuid IS NULL OR s.organisation_id = $1)`,
      [organisationId],
    );
    if (!rows.length) return [];
    const orgIds = [...new Set(rows.map((r) => r.organisation_id))];
    const [definitions, locations] = await Promise.all([
      manager.find(SlaDefinition, { where: { organisationId: In(orgIds), kind: 'ndr_response' } }),
      manager.find(Location, { where: { id: In([...new Set(rows.map((r) => r.location_id))]) } }),
    ]);
    const calendars = new Map<string, LocationCalendar>(
      locations.map((l) => [l.id, calendarView(l)]),
    );
    const items: DueItem[] = [];
    for (const r of rows) {
      const def = pickSlaDefinition(
        definitions.filter((d) => d.organisationId === r.organisation_id),
        { kind: 'ndr_response', channel: r.channel, locationId: r.location_id },
      );
      const hours = def?.hours ?? mergeOrderSettings(r.settings).sla.ndrResponseHours;
      const since = new Date(r.since);
      const dueAt = def?.businessHoursOnly
        ? addBusinessHours(since, hours, calendars.get(r.location_id) ?? DEFAULT_CALENDAR)
        : new Date(since.getTime() + hours * 3_600_000);
      if (dueAt.getTime() < now.getTime())
        items.push({
          organisationId: r.organisation_id,
          orderId: r.order_id,
          shipmentId: r.shipment_id,
          kind: 'ndr_response',
          dueAt,
        });
    }
    return items;
  }
}
