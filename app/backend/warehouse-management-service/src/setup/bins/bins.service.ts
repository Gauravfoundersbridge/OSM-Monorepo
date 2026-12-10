import {
  BadRequestException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { AuditService } from '../../audit/audit.service';
import { parseCsv } from '../../common/csv';
import { WmsError } from '../../common/errors/wms-error';
import { parseListQuery, toListResponse } from '../../common/pagination/list-query';
import {
  assertLocationInScope,
  assertVersion,
  Ctx,
  rethrowUnique,
} from '../../common/request-context';
import { BinType } from '../entities/bin-type.entity';
import { Bin } from '../entities/bin.entity';
import { LabelTemplate } from '../entities/label-template.entity';
import { ReasonCode } from '../entities/reason-code.entity';
import { Zone } from '../entities/zone.entity';
import { WarehousesService } from '../warehouses/warehouses.service';
import { expandPattern, PatternBin } from './bin-pattern';
import {
  BinLabelsDto,
  BlockBinDto,
  BulkCreateBinsDto,
  CreateBinDto,
  ImportBinsDto,
  ListBinsQuery,
  UpdateBinDto,
} from './bins.dto';
import { code128Svg } from './code128';
import { omit } from '../../common/omit';

/** Utilisation % by the bin type's measure (task.md §7.1). */
export const UTIL_SQL = `(CASE bt.capacity_measure
  WHEN 'units' THEN b.used_units * 100.0 / nullif(b.capacity_units, 0)
  WHEN 'volume' THEN b.used_volume_cm3 * 100.0 / nullif(b.capacity_volume_cm3, 0)
  ELSE b.used_weight_g * 100.0 / nullif(b.capacity_weight_g, 0) END)`;

const BIN_SELECT = `
  b.id, b.location_id AS "locationId", b.zone_id AS "zoneId", z.code AS "zoneCode", z.kind AS "zoneKind",
  b.bin_type_id AS "binTypeId", bt.code AS "binTypeCode", bt.capacity_measure AS "capacityMeasure",
  b.code, b.barcode, b.aisle, b.rack, b.shelf, b.position, b.pick_sequence AS "pickSequence",
  b.capacity_units AS "capacityUnits", b.capacity_volume_cm3 AS "capacityVolumeCm3", b.capacity_weight_g AS "capacityWeightG",
  b.temperature_class AS "temperatureClass", b.allowed_item_classes AS "allowedItemClasses",
  b.is_pickable AS "isPickable", b.is_receivable AS "isReceivable",
  b.mixed_sku_allowed AS "mixedSkuAllowed", b.mixed_batch_allowed AS "mixedBatchAllowed",
  b.status, b.block_reason AS "blockReason", b.over_capacity AS "overCapacity", b.fixed_sku_id AS "fixedSkuId",
  b.last_counted_at AS "lastCountedAt", b.used_units::float AS "usedUnits", b.used_volume_cm3::float AS "usedVolumeCm3",
  b.used_weight_g::float AS "usedWeightG", round(coalesce(${UTIL_SQL}, 0), 1)::float AS "utilisationPct", b.version`;

export interface ImportRowError {
  row: number;
  field: string;
  message: string;
}

export interface TreeNode {
  key: string;
  label: string;
  level: 'zone' | 'aisle' | 'rack' | 'shelf' | 'bin';
  id?: string;
  binCount: number;
  blockedCount: number;
  fullCount: number;
  utilisationPct: number;
  status?: string;
  children?: TreeNode[];
}

@Injectable()
export class BinsService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly audit: AuditService,
    private readonly warehouses: WarehousesService,
  ) {}

  // ---------------------------------------------------------------- reads
  async list(ctx: Ctx, query: ListBinsQuery) {
    assertLocationInScope(ctx, query.location_id);
    const parsed = parseListQuery(query, [
      'pick_sequence',
      'code',
      'utilisation',
      'status',
      'zone',
    ] as const);
    const where: string[] = ['b.organisation_id = $1', 'b.location_id = $2'];
    const params: unknown[] = [ctx.organisationId, query.location_id];
    const add = (sql: string, value: unknown): void => {
      params.push(value);
      where.push(sql.replace('?', `$${params.length}`));
    };
    if (query.zone_id) add('b.zone_id = ?', query.zone_id);
    if (query.aisle) add('b.aisle = ?', query.aisle);
    if (query.rack) add('b.rack = ?', query.rack);
    if (query.shelf) add('b.shelf = ?', query.shelf);
    if (query.bin_type_id) add('b.bin_type_id = ?', query.bin_type_id);
    if (query.status) add('b.status = ?', query.status);
    if (query.pickable) add('b.is_pickable = ?', query.pickable === 'true');
    if (query.has_stock)
      where.push(query.has_stock === 'true' ? 'b.used_units > 0' : 'b.used_units = 0');
    if (parsed.q) add('(b.code ILIKE ? )', `%${parsed.q}%`);
    const util = `coalesce(${UTIL_SQL}, 0)`;
    if (query.util === 'empty') where.push('b.used_units = 0');
    if (query.util === 'lt80') where.push(`${util} < 80`);
    if (query.util === '80to99') where.push(`${util} >= 80 AND ${util} < 100`);
    if (query.util === 'full') where.push(`${util} >= 100`);
    if (query.util === 'over') where.push(`${util} > 100`);
    const order = {
      pick_sequence: 'b.pick_sequence',
      code: 'b.code',
      utilisation: util,
      status: 'b.status',
      zone: 'z.code',
    }[parsed.sort.field];
    const from = `FROM wms.bins b JOIN wms.zones z ON z.id = b.zone_id JOIN wms.bin_types bt ON bt.id = b.bin_type_id
                  WHERE ${where.join(' AND ')}`;
    const [{ total }] = await this.dataSource.query(
      `SELECT count(*)::int AS total ${from}`,
      params,
    );
    const rows = await this.dataSource.query(
      `SELECT ${BIN_SELECT},
         (SELECT count(DISTINCT i.sku_id)::int FROM wms.inventory_items i WHERE i.bin_id = b.id AND i.qty > 0) AS "skuCount"
       ${from} ORDER BY ${order} ${parsed.sort.direction}, b.code LIMIT ${parsed.take} OFFSET ${parsed.skip}`,
      params,
    );
    return toListResponse(rows, total, parsed);
  }

  async get(ctx: Ctx, id: string) {
    const [bin] = await this.dataSource.query(
      `SELECT ${BIN_SELECT} FROM wms.bins b JOIN wms.zones z ON z.id = b.zone_id JOIN wms.bin_types bt ON bt.id = b.bin_type_id
        WHERE b.id = $1 AND b.organisation_id = $2`,
      [id, ctx.organisationId],
    );
    if (!bin) throw new NotFoundException(`Bin ${id} not found`);
    assertLocationInScope(ctx, bin.locationId);
    const contents = await this.dataSource.query(
      `SELECT i.sku_id AS "skuId", s.code AS "skuCode", s.name AS "skuName", i.batch_id AS "batchId",
              bt.batch_no AS "batchNo", bt.expires_on AS "expiresOn", bt.status AS "batchStatus",
              i.state, i.qty::float AS qty, i.last_movement_at AS "lastMovementAt"
         FROM wms.inventory_items i JOIN wms.skus s ON s.id = i.sku_id
         LEFT JOIN wms.batches bt ON bt.id = i.batch_id
        WHERE i.bin_id = $1 AND i.qty > 0 ORDER BY s.code, bt.expires_on NULLS LAST, i.state`,
      [id],
    );
    const history = await this.dataSource.query(
      `SELECT action, reason, occurred_at AS "occurredAt", before, after FROM wms.audit_entries
        WHERE subject_kind = 'bin' AND subject_id = $1 ORDER BY occurred_at DESC LIMIT 20`,
      [id],
    );
    return { ...bin, contents, history };
  }

  /** Zone → aisle → rack → shelf → bin with roll-ups (P2-BE-07). */
  async tree(ctx: Ctx, locationId: string): Promise<TreeNode[]> {
    assertLocationInScope(ctx, locationId);
    const rows: {
      id: string;
      code: string;
      zone_id: string;
      zone_code: string;
      zone_name: string;
      aisle: string | null;
      rack: string | null;
      shelf: string | null;
      status: string;
      pct: number;
    }[] = await this.dataSource.query(
      `SELECT b.id, b.code, z.id AS zone_id, z.code AS zone_code, z.name AS zone_name, b.aisle, b.rack, b.shelf, b.status,
              coalesce(${UTIL_SQL}, 0)::float AS pct
         FROM wms.zones z LEFT JOIN wms.bins b ON b.zone_id = z.id
         LEFT JOIN wms.bin_types bt ON bt.id = b.bin_type_id
        WHERE z.organisation_id = $1 AND z.location_id = $2
        ORDER BY z.code, b.pick_sequence, b.code`,
      [ctx.organisationId, locationId],
    );
    const zones = new Map<string, TreeNode>();
    const child = (
      parent: TreeNode,
      key: string,
      label: string,
      level: TreeNode['level'],
    ): TreeNode => {
      parent.children ??= [];
      let node = parent.children.find((c) => c.key === key);
      if (!node) {
        node = { key, label, level, binCount: 0, blockedCount: 0, fullCount: 0, utilisationPct: 0 };
        parent.children.push(node);
      }
      return node;
    };
    for (const r of rows) {
      let zone = zones.get(r.zone_id);
      if (!zone) {
        zone = {
          key: r.zone_id,
          id: r.zone_id,
          label: `${r.zone_code} · ${r.zone_name}`,
          level: 'zone',
          binCount: 0,
          blockedCount: 0,
          fullCount: 0,
          utilisationPct: 0,
          children: [],
        };
        zones.set(r.zone_id, zone);
      }
      if (!r.id) continue;
      const path = [zone];
      let parent = zone;
      if (r.aisle) {
        parent = child(parent, `${zone.key}/${r.aisle}`, `Aisle ${r.aisle}`, 'aisle');
        path.push(parent);
        if (r.rack) {
          parent = child(parent, `${parent.key}/${r.rack}`, `Rack ${r.rack}`, 'rack');
          path.push(parent);
          if (r.shelf) {
            parent = child(parent, `${parent.key}/${r.shelf}`, `Shelf ${r.shelf}`, 'shelf');
            path.push(parent);
          }
        }
      }
      parent.children ??= [];
      parent.children.push({
        key: r.id,
        id: r.id,
        label: r.code,
        level: 'bin',
        binCount: 1,
        blockedCount: r.status === 'blocked' ? 1 : 0,
        fullCount: r.pct >= 100 ? 1 : 0,
        utilisationPct: Math.round(r.pct * 10) / 10,
        status: r.status,
      });
      for (const node of path) {
        // running average of bin utilisation
        node.utilisationPct = (node.utilisationPct * node.binCount + r.pct) / (node.binCount + 1);
        node.binCount += 1;
        if (r.status === 'blocked') node.blockedCount += 1;
        if (r.pct >= 100) node.fullCount += 1;
      }
    }
    const round = (n: TreeNode): void => {
      n.utilisationPct = Math.round(n.utilisationPct * 10) / 10;
      n.children?.forEach(round);
    };
    const result = [...zones.values()];
    result.forEach(round);
    return result;
  }

  // ---------------------------------------------------------------- writes
  async create(ctx: Ctx, dto: CreateBinDto): Promise<Bin> {
    return this.dataSource.transaction(async (m) => {
      const { zone, type } = await this.requireZoneAndType(
        m,
        ctx,
        dto.locationId,
        dto.zoneId,
        dto.binTypeId,
      );
      try {
        const bin = await m.getRepository(Bin).save(
          m.getRepository(Bin).create({
            ...this.defaultsFrom(zone, type),
            ...dto,
            barcode: dto.barcode ?? dto.code,
            organisationId: ctx.organisationId,
            createdBy: ctx.actor.userId,
            updatedBy: ctx.actor.userId,
          }),
        );
        await this.auditBin(m, ctx, bin, 'bin.created', null, { code: bin.code });
        return bin;
      } catch (error) {
        rethrowUnique(error, `Bin ${dto.code}`);
      }
    });
  }

  async update(ctx: Ctx, id: string, dto: UpdateBinDto): Promise<Bin> {
    return this.dataSource.transaction(async (m) => {
      const bin = await this.lockBin(m, ctx, id);
      assertVersion(bin.version, dto.version, `Bin ${bin.code}`);
      if (dto.binTypeId && dto.binTypeId !== bin.binTypeId) {
        const type = await m
          .getRepository(BinType)
          .findOne({ where: { id: dto.binTypeId, organisationId: ctx.organisationId } });
        if (!type) throw new NotFoundException(`Bin type ${dto.binTypeId} not found`);
      }
      const before = { ...bin };
      const changes = omit(dto, 'version');
      Object.assign(bin, changes, { updatedBy: ctx.actor.userId });
      const saved = await m.getRepository(Bin).save(bin);
      await m.query(`SELECT wms.refresh_bin_usage($1)`, [id]);
      await this.refreshSummariesForBin(m, ctx, saved);
      await this.auditBin(m, ctx, saved, 'bin.updated', before, changes);
      return saved;
    });
  }

  /** Block needs a `block` reason code; stock stays put but can't be picked (task.md §7.1). */
  async setBlocked(ctx: Ctx, id: string, blocked: boolean, dto: BlockBinDto): Promise<Bin> {
    return this.dataSource.transaction(async (m) => {
      const reason = await m.getRepository(ReasonCode).findOne({
        where: {
          organisationId: ctx.organisationId,
          kind: 'block',
          code: dto.reasonCode,
          isActive: true,
        },
      });
      if (!reason) throw new BadRequestException(`Unknown block reason code "${dto.reasonCode}"`);
      const bin = await this.lockBin(m, ctx, id);
      if (blocked === (bin.status === 'blocked'))
        throw new UnprocessableEntityException(
          `Bin ${bin.code} is already ${blocked ? 'blocked' : 'unblocked'}`,
        );
      const before = { status: bin.status, blockReason: bin.blockReason };
      if (blocked) {
        bin.status = 'blocked';
        bin.blockReason = reason.code;
      } else {
        bin.status = 'active';
        bin.blockReason = null;
      }
      bin.updatedBy = ctx.actor.userId;
      const saved = await m.getRepository(Bin).save(bin);
      if (!blocked) await m.query(`SELECT wms.refresh_bin_usage($1)`, [id]); // may become 'full'
      await this.refreshSummariesForBin(m, ctx, saved);
      await this.auditBin(
        m,
        ctx,
        saved,
        blocked ? 'bin.blocked' : 'bin.unblocked',
        before,
        { status: saved.status },
        dto.note ?? reason.label,
      );
      return saved;
    });
  }

  /** Pattern bulk create (P2-BE-05): dry run, 10k cap, all-or-nothing, conflict report. */
  async bulkCreate(ctx: Ctx, dto: BulkCreateBinsDto) {
    return this.dataSource.transaction(async (m) => {
      const { zone, type } = await this.requireZoneAndType(
        m,
        ctx,
        dto.locationId,
        dto.zoneId,
        dto.binTypeId,
      );
      const prefix = dto.prefix ?? zone.code.replace(/-/g, '');
      let pattern: PatternBin[];
      try {
        let start = dto.startSequence;
        if (start === undefined) {
          const [{ next }] = await m.query(
            `SELECT greatest(coalesce(max(pick_sequence) + 1, 0), $2)::int AS next FROM wms.bins WHERE zone_id = $1`,
            [zone.id, zone.pickSequenceStart],
          );
          start = next;
        }
        pattern = expandPattern({
          zoneCode: prefix,
          aisles: dto.aisles,
          racks: dto.racks,
          shelves: dto.shelves,
          bins: dto.bins,
          startSequence: start,
        });
      } catch (error) {
        throw new BadRequestException((error as Error).message);
      }
      const codes = pattern.map((p) => p.code);
      const existing: { code: string; zone_id: string }[] = await m.query(
        `SELECT code, zone_id FROM wms.bins WHERE location_id = $1 AND (code = ANY($2) OR barcode = ANY($2))`,
        [dto.locationId, codes],
      );
      const skipped = existing.filter((e) => e.zone_id === zone.id).map((e) => e.code);
      const conflicts = existing.filter((e) => e.zone_id !== zone.id).map((e) => e.code);
      const toCreate = pattern.filter((p) => !skipped.includes(p.code));
      const report = {
        dryRun: Boolean(dto.dryRun),
        requested: pattern.length,
        created: 0,
        skippedExisting: skipped,
        conflicts,
        preview: toCreate.slice(0, 20).map((p) => ({ code: p.code, pickSequence: p.pickSequence })),
        firstCode: toCreate[0]?.code ?? null,
        lastCode: toCreate[toCreate.length - 1]?.code ?? null,
      };
      if (dto.dryRun) return report;
      if (conflicts.length > 0)
        throw new WmsError(
          'DUPLICATE_CODE',
          `${conflicts.length} code(s) already used in other zones, e.g. ${conflicts.slice(0, 5).join(', ')}`,
        );
      const defaults = this.defaultsFrom(zone, type);
      const values = toCreate.map((p) => ({
        ...defaults,
        isPickable: dto.isPickable ?? defaults.isPickable,
        isReceivable: dto.isReceivable ?? defaults.isReceivable,
        mixedSkuAllowed: dto.mixedSkuAllowed ?? defaults.mixedSkuAllowed,
        mixedBatchAllowed: dto.mixedBatchAllowed ?? defaults.mixedBatchAllowed,
        organisationId: ctx.organisationId,
        locationId: dto.locationId,
        zoneId: zone.id,
        binTypeId: type.id,
        code: p.code,
        barcode: p.code,
        aisle: p.aisle,
        rack: p.rack,
        shelf: p.shelf,
        position: p.position,
        pickSequence: p.pickSequence,
        createdBy: ctx.actor.userId,
        updatedBy: ctx.actor.userId,
      }));
      for (let i = 0; i < values.length; i += 1000)
        await m
          .createQueryBuilder()
          .insert()
          .into(Bin)
          .values(values.slice(i, i + 1000))
          .execute();
      report.created = values.length;
      await this.audit.record(m, {
        organisationId: ctx.organisationId,
        locationId: dto.locationId,
        action: 'bins.bulk_created',
        subjectKind: 'zone',
        subjectId: zone.id,
        actorUserId: ctx.actor.userId,
        after: {
          created: values.length,
          first: report.firstCode,
          last: report.lastCode,
          skipped: skipped.length,
        },
      });
      return report;
    });
  }

  /**
   * CSV import (P2-BE-06). Columns: code, zone, bin_type, aisle, rack, shelf, position,
   * pick_sequence, capacity_units, is_pickable, is_receivable, barcode. Every row is validated
   * before anything is written; any error means nothing is written.
   */
  async importCsv(ctx: Ctx, dto: ImportBinsDto) {
    await this.warehouses.requireLocation(ctx, dto.locationId);
    const { headers, rows } = parseCsv(dto.csv);
    const errors: ImportRowError[] = [];
    for (const required of ['code', 'zone', 'bin_type'])
      if (!headers.includes(required))
        errors.push({ row: 1, field: required, message: `missing column "${required}"` });
    if (rows.length === 0) errors.push({ row: 1, field: '', message: 'no data rows' });
    if (rows.length > 10_000)
      errors.push({ row: 1, field: '', message: 'at most 10,000 rows per import' });
    if (errors.length)
      return { ok: false, dryRun: Boolean(dto.dryRun), rows: rows.length, created: 0, errors };

    const zones = await this.dataSource
      .getRepository(Zone)
      .find({ where: { locationId: dto.locationId, organisationId: ctx.organisationId } });
    const types = await this.dataSource
      .getRepository(BinType)
      .find({ where: { organisationId: ctx.organisationId } });
    const zoneByCode = new Map(zones.map((z) => [z.code, z]));
    const typeByCode = new Map(types.map((t) => [t.code, t]));
    const codes = rows.map((r) => (r.code ?? '').toUpperCase());
    const taken = new Set<string>(
      (
        await this.dataSource.query(
          `SELECT code FROM wms.bins WHERE location_id = $1 AND code = ANY($2)`,
          [dto.locationId, codes],
        )
      ).map((r: { code: string }) => r.code),
    );
    const seen = new Set<string>();
    const bool = (v: string | undefined): boolean | undefined =>
      v === undefined || v === '' ? undefined : ['true', '1', 'yes', 'y'].includes(v.toLowerCase());
    const values: Partial<Bin>[] = [];
    rows.forEach((r, index) => {
      const row = index + 2; // header is row 1
      const code = (r.code ?? '').toUpperCase();
      const err = (field: string, message: string): void =>
        void errors.push({ row, field, message });
      if (!/^[A-Z0-9-]{1,32}$/.test(code)) err('code', 'must be 1-32 of A-Z, 0-9, -');
      else if (seen.has(code)) err('code', 'duplicated in this file');
      else if (taken.has(code)) err('code', 'already exists at this location');
      seen.add(code);
      const zone = zoneByCode.get((r.zone ?? '').toUpperCase());
      if (!zone) err('zone', `unknown zone "${r.zone}"`);
      const type = typeByCode.get((r.bin_type ?? '').toUpperCase());
      if (!type) err('bin_type', `unknown bin type "${r.bin_type}"`);
      const seq = r.pick_sequence ? Number(r.pick_sequence) : 0;
      if (!Number.isInteger(seq) || seq < 0) err('pick_sequence', 'must be a whole number ≥ 0');
      const cap = r.capacity_units ? Number(r.capacity_units) : undefined;
      if (cap !== undefined && (!Number.isInteger(cap) || cap < 1))
        err('capacity_units', 'must be a whole number ≥ 1');
      if (zone && type)
        values.push({
          ...this.defaultsFrom(zone, type),
          ...(cap ? { capacityUnits: cap } : {}),
          isPickable: bool(r.is_pickable) ?? this.defaultsFrom(zone, type).isPickable,
          isReceivable: bool(r.is_receivable) ?? true,
          organisationId: ctx.organisationId,
          locationId: dto.locationId,
          zoneId: zone.id,
          binTypeId: type.id,
          code,
          barcode: (r.barcode || code).toUpperCase(),
          aisle: r.aisle || null,
          rack: r.rack || null,
          shelf: r.shelf || null,
          position: r.position || null,
          pickSequence: seq,
          createdBy: ctx.actor.userId,
          updatedBy: ctx.actor.userId,
        });
    });
    if (errors.length || dto.dryRun)
      return {
        ok: errors.length === 0,
        dryRun: Boolean(dto.dryRun),
        rows: rows.length,
        created: 0,
        errors,
      };
    await this.dataSource.transaction(async (m) => {
      for (let i = 0; i < values.length; i += 1000)
        await m
          .createQueryBuilder()
          .insert()
          .into(Bin)
          .values(values.slice(i, i + 1000))
          .execute();
      await this.audit.record(m, {
        organisationId: ctx.organisationId,
        locationId: dto.locationId,
        action: 'bins.imported',
        subjectKind: 'location',
        subjectId: dto.locationId,
        actorUserId: ctx.actor.userId,
        after: { created: values.length },
      });
    });
    return { ok: true, dryRun: false, rows: rows.length, created: values.length, errors: [] };
  }

  /** Bin labels (P2-BE-09): ZPL from the default bin template, or a printable HTML sheet. */
  async labels(
    ctx: Ctx,
    dto: BinLabelsDto,
  ): Promise<{ contentType: string; body: string; count: number }> {
    const bins: {
      code: string;
      barcode: string;
      zone: string;
      location: string;
      location_id: string;
    }[] = await this.dataSource.query(
      `SELECT b.code, b.barcode, z.code AS zone, l.code AS location, b.location_id
         FROM wms.bins b JOIN wms.zones z ON z.id = b.zone_id JOIN wms.locations l ON l.id = b.location_id
        WHERE b.organisation_id = $1 AND b.id = ANY($2) ORDER BY b.pick_sequence, b.code`,
      [ctx.organisationId, dto.binIds],
    );
    if (bins.length === 0) throw new NotFoundException('No bins found for those ids');
    bins.forEach((b) => assertLocationInScope(ctx, b.location_id));
    const esc = (s: string): string =>
      s.replace(
        /[&<>"]/g,
        (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string,
      );
    if (dto.format === 'zpl') {
      const template = await this.dataSource.getRepository(LabelTemplate).findOne({
        where: { organisationId: ctx.organisationId, kind: 'bin', format: 'zpl', isDefault: true },
      });
      const body =
        template?.body ??
        '^XA^FO40,30^A0N,50,50^FD{{code}}^FS^FO40,100^BCN,100,N,N,N^FD{{barcode}}^FS^FO40,220^A0N,28,28^FD{{location}} / {{zone}}^FS^XZ';
      const zpl = bins
        .map((b) =>
          body.replace(
            /\{\{(\w+)\}\}/g,
            (_, key: string) => (b as Record<string, string>)[key] ?? '',
          ),
        )
        .join('\n');
      return { contentType: 'text/plain; charset=utf-8', body: zpl, count: bins.length };
    }
    const labels = bins
      .map(
        (b) =>
          `<div class="label"><div class="code">${esc(b.code)}</div>${code128Svg(b.barcode, 56, 2)}<div class="meta">${esc(b.location)} · Zone ${esc(b.zone)}</div></div>`,
      )
      .join('');
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>Bin labels (${bins.length})</title><style>
      @page{size:100mm 50mm;margin:0}body{margin:0;font-family:system-ui,sans-serif}
      .label{width:100mm;height:50mm;box-sizing:border-box;padding:4mm 6mm;page-break-after:always;display:flex;flex-direction:column;justify-content:center;gap:2mm}
      .code{font-size:22pt;font-weight:700;letter-spacing:1px}.meta{font-size:10pt;color:#333}svg{width:88mm;height:14mm}
      @media screen{body{background:#eee;display:flex;flex-wrap:wrap;gap:8px;padding:8px}.label{background:#fff;border:1px dashed #999}}
      </style></head><body>${labels}<script>window.onload=()=>window.print&&setTimeout(()=>window.print(),300)</script></body></html>`;
    return { contentType: 'text/html; charset=utf-8', body: html, count: bins.length };
  }

  // ---------------------------------------------------------------- helpers
  private defaultsFrom(zone: Zone, type: BinType): Partial<Bin> {
    const floorLike = [
      'receiving',
      'qc',
      'staging',
      'returns',
      'quarantine',
      'damaged',
      'packing',
    ].includes(zone.kind);
    return {
      capacityUnits: type.defaultCapacityUnits,
      capacityVolumeCm3: type.defaultCapacityVolumeCm3,
      capacityWeightG: type.defaultCapacityWeightG,
      temperatureClass: zone.temperatureClass,
      isPickable: ['pick', 'bulk'].includes(zone.kind),
      isReceivable: true,
      mixedSkuAllowed: floorLike || type.kind === 'pallet',
      mixedBatchAllowed: floorLike || type.kind === 'pallet',
    };
  }

  private async requireZoneAndType(
    m: EntityManager,
    ctx: Ctx,
    locationId: string,
    zoneId: string,
    binTypeId: string,
  ) {
    const location = await this.warehouses.requireLocation(ctx, locationId, m);
    if (location.kind !== 'warehouse')
      throw new UnprocessableEntityException('Bins belong to warehouse locations only');
    const zone = await m
      .getRepository(Zone)
      .findOne({ where: { id: zoneId, locationId, organisationId: ctx.organisationId } });
    if (!zone) throw new NotFoundException(`Zone ${zoneId} not found at this location`);
    if (zone.status !== 'active')
      throw new UnprocessableEntityException(`Zone ${zone.code} is inactive`);
    const type = await m
      .getRepository(BinType)
      .findOne({ where: { id: binTypeId, organisationId: ctx.organisationId } });
    if (!type || !type.isActive)
      throw new NotFoundException(`Bin type ${binTypeId} not found or inactive`);
    return { zone, type };
  }

  private async lockBin(m: EntityManager, ctx: Ctx, id: string): Promise<Bin> {
    const bin = await m.getRepository(Bin).findOne({
      where: { id, organisationId: ctx.organisationId },
      lock: { mode: 'pessimistic_write' },
    });
    if (!bin) throw new NotFoundException(`Bin ${id} not found`);
    assertLocationInScope(ctx, bin.locationId);
    return bin;
  }

  private async refreshSummariesForBin(m: EntityManager, ctx: Ctx, bin: Bin): Promise<void> {
    await m.query(
      `SELECT wms.refresh_stock_summary($1, $2, x.sku_id)
         FROM (SELECT DISTINCT sku_id FROM wms.inventory_items WHERE bin_id = $3 AND qty > 0) x`,
      [ctx.organisationId, bin.locationId, bin.id],
    );
  }

  private auditBin(
    m: EntityManager,
    ctx: Ctx,
    bin: Bin,
    action: string,
    before: unknown,
    after: unknown,
    reason?: string,
  ) {
    return this.audit.record(m, {
      organisationId: ctx.organisationId,
      locationId: bin.locationId,
      action,
      subjectKind: 'bin',
      subjectId: bin.id,
      actorUserId: ctx.actor.userId,
      before: before as Record<string, unknown> | null,
      after: after as Record<string, unknown> | null,
      reason: reason ?? null,
    });
  }
}
