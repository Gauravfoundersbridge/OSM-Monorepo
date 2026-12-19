import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { AuditService } from '../audit/audit.service';
import { parseCsv } from '../common/csv';
import { WmsError } from '../common/errors/wms-error';
import { parseListQuery, toListResponse } from '../common/pagination/list-query';
import { assertLocationInScope, Ctx, scopedLocations } from '../common/request-context';
import { requireReason, userName } from '../inventory/operations/ops-support';
import { OutboxService } from '../outbox/outbox.service';
import {
  AppointmentDto,
  CloseExpectationDto,
  CreateExpectationDto,
  ImportExpectationsDto,
  ListExpectationsQuery,
  PurchaseOrderApprovedDto,
} from './inbound.dto';
import { loadWarehouse, nextInboundNo, updatedRows } from './inbound-support';

export type Source = { kind: 'manual' | 'csv' | 'books' | 'transfer'; id?: string | null };

export interface ImportRowProblem {
  row: number;
  referenceNo: string;
  message: string;
}

/**
 * Expected receipts (task.md §7.6, P5-BE-01): the light PO / ASN record that GRNs receive
 * against. Created by hand, by CSV import or from Books (`books.purchase_order.approved`,
 * stubbed until Books exists). Closing short needs a reason; an hourly job marks overdue ones.
 */
@Injectable()
export class ExpectationsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ExpectationsService.name);
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly dataSource: DataSource,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
  ) {}

  onModuleInit(): void {
    if (process.env.NODE_ENV === 'test') return;
    // In-process until cron-scheduler wiring lands (like the invariant check).
    this.timer = setInterval(
      () => void this.markOverdue().catch((e) => this.logger.error(e)),
      3_600_000,
    );
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async list(ctx: Ctx, query: ListExpectationsQuery) {
    const parsed = parseListQuery(
      query,
      ['expected_on', 'expectation_no', 'status', 'created_at'] as const,
      'ASC',
    );
    if (query.location_id) assertLocationInScope(ctx, query.location_id);
    const params: unknown[] = [
      ctx.organisationId,
      query.location_id ? [query.location_id] : scopedLocations(ctx),
    ];
    const where = ['e.organisation_id = $1', '($2::uuid[] IS NULL OR e.location_id = ANY($2))'];
    const add = (sql: string, v: unknown): void => {
      params.push(v);
      where.push(sql.replace(/\?/g, `$${params.length}`));
    };
    if (query.status) add('e.status = ?', query.status);
    if (query.kind) add('e.kind = ?', query.kind);
    if (query.state_group === 'open')
      where.push(`e.status IN ('expected', 'overdue', 'partially_received')`);
    if (query.state_group === 'closed')
      where.push(`e.status IN ('received', 'closed', 'cancelled')`);
    if (query.due === 'today') where.push('e.expected_on = current_date');
    if (query.due === 'overdue') where.push(`e.status = 'overdue'`);
    if (query.due === 'week') where.push(`e.expected_on BETWEEN current_date AND current_date + 7`);
    if (parsed.q)
      add(
        '(e.expectation_no ILIKE ? OR e.reference_no ILIKE ? OR e.vendor_name ILIKE ?)',
        `%${parsed.q}%`,
      );
    const order = {
      expected_on: 'e.expected_on',
      expectation_no: 'e.expectation_no',
      status: 'e.status',
      created_at: 'e.created_at',
    }[parsed.sort.field];
    const from = `FROM wms.inbound_expectations e JOIN wms.locations l ON l.id = e.location_id
       CROSS JOIN LATERAL (SELECT count(*)::int AS lines, coalesce(sum(el.expected_qty), 0)::float AS expected_qty,
                                  coalesce(sum(el.received_qty), 0)::float AS received_qty
                             FROM wms.inbound_expectation_lines el WHERE el.expectation_id = e.id) x
      WHERE ${where.join(' AND ')}`;
    const [{ total }] = await this.dataSource.query(
      `SELECT count(*)::int AS total ${from}`,
      params,
    );
    const rows = await this.dataSource.query(
      `SELECT e.id, e.expectation_no AS "expectationNo", e.kind, e.reference_no AS "referenceNo", e.source_kind AS "sourceKind",
              e.vendor_name AS "vendorName", e.expected_on::text AS "expectedOn", e.appointment_at AS "appointmentAt", e.dock,
              e.status, e.location_id AS "locationId", l.code AS "locationCode", e.close_reason AS "closeReason",
              x.lines, x.expected_qty AS "expectedQty", x.received_qty AS "receivedQty",
              (SELECT count(*)::int FROM wms.grns g WHERE g.expectation_id = e.id AND g.status <> 'cancelled') AS "grnCount",
              e.created_at AS "createdAt", e.version
       ${from}
       ORDER BY ${order} ${parsed.sort.direction} NULLS LAST, e.expectation_no LIMIT ${parsed.take} OFFSET ${parsed.skip}`,
      params,
    );
    return toListResponse(rows, total, parsed);
  }

  async get(ctx: Ctx, id: string) {
    const [e] = await this.dataSource.query(
      `SELECT e.id, e.expectation_no AS "expectationNo", e.kind, e.reference_no AS "referenceNo", e.source_kind AS "sourceKind",
              e.source_id AS "sourceId", e.vendor_party_id AS "vendorPartyId", e.vendor_name AS "vendorName",
              e.expected_on::text AS "expectedOn", e.appointment_at AS "appointmentAt", e.dock, e.status, e.notes,
              e.location_id AS "locationId", l.code AS "locationCode", e.close_reason AS "closeReason", e.close_note AS "closeNote",
              e.closed_at AS "closedAt", ${userName('e.closed_by')} AS "closedByName",
              e.created_at AS "createdAt", ${userName('e.created_by')} AS "createdByName", e.version
         FROM wms.inbound_expectations e JOIN wms.locations l ON l.id = e.location_id
        WHERE e.id = $1 AND e.organisation_id = $2`,
      [id, ctx.organisationId],
    );
    if (!e) throw new NotFoundException(`Expected receipt ${id} not found`);
    assertLocationInScope(ctx, e.locationId);
    const lines = await this.dataSource.query(
      `SELECT el.id, el.line_no AS "lineNo", el.sku_id AS "skuId", s.code AS "skuCode", s.name AS "skuName",
              s.is_batch_tracked AS "isBatchTracked", s.is_expiry_tracked AS "isExpiryTracked",
              el.expected_qty::float AS "expectedQty", el.received_qty::float AS "receivedQty",
              greatest(el.expected_qty - el.received_qty, 0)::float AS "openQty",
              el.unit_cost_paise AS "unitCostPaise", el.batch_required AS "batchRequired", el.note
         FROM wms.inbound_expectation_lines el JOIN wms.skus s ON s.id = el.sku_id
        WHERE el.expectation_id = $1 ORDER BY el.line_no`,
      [id],
    );
    const grns = await this.dataSource.query(
      `SELECT g.id, g.grn_no AS "grnNo", g.status, g.is_blind AS "isBlind", g.started_at AS "startedAt",
              g.posted_at AS "postedAt", (SELECT coalesce(sum(gl.received_qty), 0)::float FROM wms.grn_lines gl WHERE gl.grn_id = g.id) AS "receivedQty"
         FROM wms.grns g WHERE g.expectation_id = $1 ORDER BY g.started_at`,
      [id],
    );
    return { ...e, lines, grns };
  }

  async create(ctx: Ctx, dto: CreateExpectationDto, source: Source = { kind: 'manual' }) {
    assertLocationInScope(ctx, dto.locationId);
    return this.dataSource.transaction((m) => this.insert(m, ctx, dto, source));
  }

  async insert(m: EntityManager, ctx: Ctx, dto: CreateExpectationDto, source: Source) {
    const location = await loadWarehouse(m, ctx.organisationId, dto.locationId);
    const skuIds = dto.lines.map((l) => l.skuId);
    if (new Set(skuIds).size !== skuIds.length)
      throw new BadRequestException('Each SKU may appear on only one line');
    const skus: { id: string; status: string; is_batch_tracked: boolean; code: string }[] =
      await m.query(
        `SELECT id, code, status, is_batch_tracked FROM wms.skus WHERE organisation_id = $1 AND id = ANY($2)`,
        [ctx.organisationId, skuIds],
      );
    const byId = new Map(skus.map((s) => [s.id, s]));
    for (const id of skuIds) {
      const sku = byId.get(id);
      if (!sku) throw new NotFoundException(`SKU ${id} not found`);
      if (sku.status !== 'active') throw new BadRequestException(`SKU ${sku.code} is inactive`);
    }
    const expectationNo = await nextInboundNo(m, 'expectation_no_seq', 'IE', location.code);
    let header: { id: string };
    try {
      [header] = await m.query(
        `INSERT INTO wms.inbound_expectations (organisation_id, expectation_no, location_id, kind, reference_no, source_kind,
            source_id, vendor_party_id, vendor_name, expected_on, appointment_at, dock, status, notes, created_by, updated_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12,
                 CASE WHEN $10::date < current_date THEN 'overdue' ELSE 'expected' END, $13, $14, $14)
         RETURNING id`,
        [
          ctx.organisationId,
          expectationNo,
          dto.locationId,
          dto.kind,
          dto.referenceNo,
          source.kind,
          source.id ?? null,
          dto.vendorPartyId ?? null,
          dto.vendorName ?? null,
          dto.expectedOn,
          dto.appointmentAt ?? null,
          dto.dock ?? null,
          dto.notes ?? null,
          ctx.actor.userId,
        ],
      );
    } catch (error) {
      if ((error as { code?: string }).code === '23505' && source.id)
        throw new WmsError('DUPLICATE_CODE', `Source document ${source.id} was already received`);
      throw error;
    }
    for (const [i, line] of dto.lines.entries())
      await m.query(
        `INSERT INTO wms.inbound_expectation_lines (organisation_id, expectation_id, line_no, sku_id, expected_qty,
            unit_cost_paise, batch_required, note)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          ctx.organisationId,
          header.id,
          i + 1,
          line.skuId,
          line.expectedQty,
          line.unitCostPaise ?? null,
          line.batchRequired ?? byId.get(line.skuId)!.is_batch_tracked,
          line.note ?? null,
        ],
      );
    await this.audit.record(m, {
      organisationId: ctx.organisationId,
      locationId: dto.locationId,
      action: 'expectation.created',
      subjectKind: 'inbound_expectation',
      subjectId: header.id,
      actorUserId: ctx.actor.userId,
      after: { expectationNo, referenceNo: dto.referenceNo, lines: dto.lines.length, source },
    });
    await this.outbox.enqueue(m, {
      organisationId: ctx.organisationId,
      eventType: 'wms.expectation.created',
      aggregateKind: 'inbound_expectation',
      aggregateId: header.id,
      payload: {
        expectationNo,
        referenceNo: dto.referenceNo,
        kind: dto.kind,
        locationId: dto.locationId,
        expectedOn: dto.expectedOn,
      },
    });
    return { id: header.id, expectationNo };
  }

  /**
   * CSV import: one expectation per reference_no. Columns: reference_no, kind (po/asn),
   * vendor, expected_on (YYYY-MM-DD), sku_code, expected_qty, unit_cost_paise. All rows are
   * validated first; nothing is written if any row fails or on a dry run.
   */
  async import(ctx: Ctx, dto: ImportExpectationsDto) {
    assertLocationInScope(ctx, dto.locationId);
    const { headers, rows } = parseCsv(dto.csv);
    for (const required of ['reference_no', 'expected_on', 'sku_code', 'expected_qty'])
      if (!headers.includes(required))
        throw new BadRequestException(`CSV is missing the "${required}" column`);
    if (rows.length > 5000) throw new BadRequestException('CSV may hold at most 5,000 rows');
    const skuRows: { id: string; code: string }[] = await this.dataSource.query(
      `SELECT id, code FROM wms.skus WHERE organisation_id = $1 AND status = 'active' AND code = ANY($2)`,
      [ctx.organisationId, [...new Set(rows.map((r) => r.sku_code))]],
    );
    const skuByCode = new Map(skuRows.map((s) => [s.code, s.id]));
    const [existing] = await this.dataSource.query(
      `SELECT array_agg(reference_no) AS refs FROM wms.inbound_expectations
        WHERE organisation_id = $1 AND location_id = $2 AND status <> 'cancelled'`,
      [ctx.organisationId, dto.locationId],
    );
    const known = new Set<string>(existing?.refs ?? []);
    const problems: ImportRowProblem[] = [];
    const groups = new Map<string, CreateExpectationDto>();
    rows.forEach((r, index) => {
      const row = index + 2;
      const ref = r.reference_no;
      const fail = (message: string): void => {
        problems.push({ row, referenceNo: ref, message });
      };
      if (!ref) return fail('reference_no is empty');
      if (known.has(ref)) return fail(`reference ${ref} already exists at this warehouse`);
      const kind = (r.kind || 'po').toLowerCase();
      if (!['po', 'asn', 'transfer', 'return'].includes(kind))
        return fail(`unknown kind "${kind}"`);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(r.expected_on)) return fail('expected_on must be YYYY-MM-DD');
      const skuId = skuByCode.get(r.sku_code);
      if (!skuId) return fail(`unknown or inactive SKU "${r.sku_code}"`);
      const qty = Number(r.expected_qty);
      if (!(qty > 0)) return fail('expected_qty must be a positive number');
      const cost = r.unit_cost_paise;
      if (cost && !/^\d+$/.test(cost)) return fail('unit_cost_paise must be whole paise');
      const group = groups.get(ref) ?? {
        locationId: dto.locationId,
        kind: kind as CreateExpectationDto['kind'],
        referenceNo: ref,
        vendorName: r.vendor || undefined,
        expectedOn: r.expected_on,
        lines: [],
      };
      if (group.lines.some((l) => l.skuId === skuId))
        return fail(`${r.sku_code} appears twice on ${ref}`);
      group.lines.push({ skuId, expectedQty: qty, unitCostPaise: cost || undefined });
      groups.set(ref, group);
    });
    const report = {
      rows: rows.length,
      expectations: groups.size,
      lines: [...groups.values()].reduce((s, g) => s + g.lines.length, 0),
      problems,
    };
    if (dto.dryRun || problems.length > 0) return { ...report, created: [] };
    const created = await this.dataSource.transaction(async (m) => {
      const out: { id: string; expectationNo: string }[] = [];
      for (const group of groups.values())
        out.push(await this.insert(m, ctx, group, { kind: 'csv' }));
      return out;
    });
    return { ...report, created };
  }

  async appointment(ctx: Ctx, id: string, dto: AppointmentDto) {
    return this.dataSource.transaction(async (m) => {
      const e = await this.lock(m, ctx, id);
      if (!['expected', 'overdue', 'partially_received'].includes(e.status))
        throw new WmsError('INVALID_STATUS', `${e.expectation_no} is ${e.status}`);
      await m.query(
        `UPDATE wms.inbound_expectations SET appointment_at = $2, dock = coalesce($3, dock), updated_by = $4,
                updated_at = now(), version = version + 1 WHERE id = $1`,
        [id, dto.appointmentAt, dto.dock ?? null, ctx.actor.userId],
      );
      await this.audit.record(m, {
        organisationId: ctx.organisationId,
        locationId: e.location_id,
        action: 'expectation.appointment',
        subjectKind: 'inbound_expectation',
        subjectId: id,
        actorUserId: ctx.actor.userId,
        after: { appointmentAt: dto.appointmentAt, dock: dto.dock ?? null },
      });
      return { id, appointmentAt: dto.appointmentAt, dock: dto.dock ?? null };
    });
  }

  /** Close short with a reason (task.md P5-BE-01). A later GRN against it is blind. */
  async close(ctx: Ctx, id: string, dto: CloseExpectationDto) {
    return this.dataSource.transaction(async (m) => {
      const e = await this.lock(m, ctx, id);
      if (!['expected', 'overdue', 'partially_received'].includes(e.status))
        throw new WmsError('INVALID_STATUS', `${e.expectation_no} is ${e.status}`);
      const [{ open }] = await m.query(
        `SELECT count(*)::int AS open FROM wms.grns WHERE expectation_id = $1 AND status IN ('open', 'counting')`,
        [id],
      );
      if (open > 0)
        throw new WmsError(
          'INVALID_STATUS',
          `${e.expectation_no} has a GRN still counting: finish or cancel it first`,
        );
      const label = await requireReason(m, ctx.organisationId, ['close_short'], dto.reasonCode);
      const short: { sku_id: string; short: number }[] = await m.query(
        `SELECT sku_id, greatest(expected_qty - received_qty, 0)::float AS short
           FROM wms.inbound_expectation_lines WHERE expectation_id = $1 AND expected_qty > received_qty`,
        [id],
      );
      await m.query(
        `UPDATE wms.inbound_expectations SET status = 'closed', close_reason = $2, close_note = $3, closed_by = $4,
                closed_at = now(), updated_by = $4, updated_at = now(), version = version + 1 WHERE id = $1`,
        [id, dto.reasonCode, dto.note ?? null, ctx.actor.userId],
      );
      await this.audit.record(m, {
        organisationId: ctx.organisationId,
        locationId: e.location_id,
        action: 'expectation.closed_short',
        subjectKind: 'inbound_expectation',
        subjectId: id,
        actorUserId: ctx.actor.userId,
        reason: dto.reasonCode,
        after: { shortLines: short.length, note: dto.note ?? null },
      });
      await this.outbox.enqueue(m, {
        organisationId: ctx.organisationId,
        eventType: 'wms.expectation.closed',
        aggregateKind: 'inbound_expectation',
        aggregateId: id,
        payload: {
          expectationNo: e.expectation_no,
          referenceNo: e.reference_no,
          reasonCode: dto.reasonCode,
          shortLines: short.map((s) => ({ skuId: s.sku_id, shortQty: s.short })),
        },
      });
      return { id, status: 'closed' as const, reasonLabel: label, shortLines: short.length };
    });
  }

  /** Expected receipts whose date has passed and nothing arrived (hourly job + seed). */
  async markOverdue(organisationId?: string): Promise<number> {
    const rows = await this.dataSource.query(
      `UPDATE wms.inbound_expectations SET status = 'overdue', updated_at = now()
        WHERE status = 'expected' AND expected_on < current_date AND ($1::uuid IS NULL OR organisation_id = $1)
          -- Arrived late but being received: not overdue.
          AND NOT EXISTS (SELECT 1 FROM wms.grns g WHERE g.expectation_id = inbound_expectations.id
                            AND g.status <> 'cancelled')
        RETURNING id`,
      [organisationId ?? null],
    );
    return updatedRows(rows).length;
  }

  /** Books stub (P5-INT-01): a PO approved in Books becomes an expected receipt, once. */
  async onPurchaseOrderApproved(ctx: Ctx, dto: PurchaseOrderApprovedDto) {
    const [existing] = await this.dataSource.query(
      `SELECT id, expectation_no AS "expectationNo" FROM wms.inbound_expectations
        WHERE organisation_id = $1 AND source_kind = 'books' AND source_id = $2`,
      [ctx.organisationId, dto.eventId],
    );
    if (existing) return { ...existing, duplicate: true };
    const [location] = await this.dataSource.query(
      `SELECT id FROM wms.locations WHERE organisation_id = $1 AND code = $2`,
      [ctx.organisationId, dto.locationCode],
    );
    if (!location) throw new NotFoundException(`Location ${dto.locationCode} not found`);
    const skus: { id: string; code: string }[] = await this.dataSource.query(
      `SELECT id, code FROM wms.skus WHERE organisation_id = $1 AND code = ANY($2)`,
      [ctx.organisationId, dto.lines.map((l) => l.skuCode)],
    );
    const byCode = new Map(skus.map((s) => [s.code, s.id]));
    const missing = dto.lines.filter((l) => !byCode.has(l.skuCode)).map((l) => l.skuCode);
    if (missing.length) throw new NotFoundException(`Unknown SKU(s): ${missing.join(', ')}`);
    const created = await this.create(
      ctx,
      {
        locationId: location.id,
        kind: 'po',
        referenceNo: dto.poNumber,
        vendorPartyId: dto.vendorPartyId,
        vendorName: dto.vendorName,
        expectedOn: dto.expectedOn,
        lines: dto.lines.map((l) => ({
          skuId: byCode.get(l.skuCode)!,
          expectedQty: l.qty,
          unitCostPaise: l.unitCostPaise,
        })),
      },
      { kind: 'books', id: dto.eventId },
    );
    return { ...created, duplicate: false };
  }

  /**
   * Recomputes received quantities from booked GRN lines (counting finished, not cancelled)
   * and moves the expectation to partially_received / received unless it is closed.
   */
  async recomputeReceived(m: EntityManager, expectationId: string): Promise<void> {
    await m.query(
      `UPDATE wms.inbound_expectation_lines el SET received_qty = coalesce(x.qty, 0)
         FROM wms.inbound_expectation_lines el2
         LEFT JOIN (SELECT gl.expectation_line_id AS id, sum(gl.received_qty) AS qty
                      FROM wms.grn_lines gl JOIN wms.grns g ON g.id = gl.grn_id
                     WHERE g.expectation_id = $1 AND g.status NOT IN ('open', 'counting', 'cancelled')
                     GROUP BY gl.expectation_line_id) x ON x.id = el2.id
        WHERE el.id = el2.id AND el.expectation_id = $1`,
      [expectationId],
    );
    await m.query(
      `UPDATE wms.inbound_expectations e SET status = CASE
           WHEN x.received >= x.lines THEN 'received'
           WHEN x.any_received THEN 'partially_received'
           ELSE e.status END, updated_at = now()
         FROM (SELECT count(*) FILTER (WHERE received_qty >= expected_qty) AS received, count(*) AS lines,
                      bool_or(received_qty > 0) AS any_received
                 FROM wms.inbound_expectation_lines WHERE expectation_id = $1) x
        WHERE e.id = $1 AND e.status IN ('expected', 'overdue', 'partially_received')`,
      [expectationId],
    );
  }

  private async lock(m: EntityManager, ctx: Ctx, id: string) {
    const [e] = await m.query(
      `SELECT id, expectation_no, reference_no, location_id, status FROM wms.inbound_expectations
        WHERE id = $1 AND organisation_id = $2 FOR UPDATE`,
      [id, ctx.organisationId],
    );
    if (!e) throw new NotFoundException(`Expected receipt ${id} not found`);
    assertLocationInScope(ctx, e.location_id);
    return e as {
      id: string;
      expectation_no: string;
      reference_no: string;
      location_id: string;
      status: string;
    };
  }
}
