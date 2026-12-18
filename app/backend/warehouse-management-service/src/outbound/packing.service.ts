import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import {
  WMS_MIN_WEIGHT_TOLERANCE_G,
  WMS_WEIGHT_OVERRIDES_BEFORE_FLAG,
  WmsPackagePackedPayload,
  WmsPackageUnpackedPayload,
  WmsWeightSource,
  WmsWeightStatus,
} from '@oms/shared-types';
import { AuditService } from '../audit/audit.service';
import { WmsError } from '../common/errors/wms-error';
import { parseListQuery, toListResponse } from '../common/pagination/list-query';
import { assertLocationInScope, Ctx, scopedLocations } from '../common/request-context';
import { FilesService } from '../files/files.service';
import { readBarcode } from '../floor/lookup/barcode';
import { LedgerLine, LedgerService } from '../inventory/ledger/ledger.service';
import { requireReason, userName } from '../inventory/operations/ops-support';
import { OutboxService } from '../outbox/outbox.service';
import { num, OrderLineSnapshot, returnedRows } from './outbound-support';
import { packageLabelPdf, packageLabelZpl, packingSlipPdf } from './packing-docs';
import {
  ClosePackageDto,
  CreatePackageDto,
  ListPackagesQuery,
  ListPackQueueQuery,
  OverrideWeightDto,
  PackageBoxDto,
  PackageLabelDto,
  PackageWeightDto,
  PackItemDto,
  PutBackDto,
  UnpackDto,
} from './packing.dto';
import {
  allocateScan,
  BundleLine,
  expectedWeight,
  incompleteBundles,
  PackPoolRow,
  PRINTABLE_WEIGHT,
  stubAwb,
  weightStatus,
} from './packing-rules';

const EPS = 1e-9;
/** Order statuses a package can be packed in. */
const PACKABLE = ['picked', 'packing'];
/** Package statuses whose items count as packed (posted picked → packed). */
const SEALED = ['closed', 'manifested', 'dispatched'];

export interface OrderRow {
  id: string;
  order_id: string;
  order_no: string | null;
  location_id: string;
  location_code: string;
  status: string;
  wave_id: string | null;
  courier_account_id: string | null;
  lines: OrderLineSnapshot[];
  flagged_at: Date | null;
  put_back_at: Date | null;
}

export interface PackageRow {
  id: string;
  ref: string;
  location_id: string;
  outbound_order_id: string;
  order_id: string;
  package_no: number;
  status: string;
  tare_g: number;
  weight_g: number | null;
  weight_status: WmsWeightStatus;
  photo_file_ids: string[];
  label_printed_at: Date | null;
  label_stale: boolean;
  awb: string | null;
  unpack_required_at: Date | null;
}

const PACKAGE_COLUMNS = `p.id, p.ref, p.outbound_order_id AS "outboundOrderId", p.order_id AS "orderId", o.order_no AS "orderNo",
  p.location_id AS "locationId", l.code AS "locationCode", p.package_no AS "packageNo", p.package_count AS "packageCount",
  p.status, p.station_id AS "stationId", st.code AS "stationCode", p.box_preset_id AS "boxPresetId", bp.code AS "boxCode",
  p.length_mm AS "lengthMm", p.width_mm AS "widthMm", p.height_mm AS "heightMm", p.weight_g AS "weightG",
  p.weight_source AS "weightSource", p.expected_weight_g AS "expectedWeightG", p.expected_weight_min_g AS "expectedWeightMinG",
  p.expected_weight_max_g AS "expectedWeightMaxG", p.weight_status AS "weightStatus", p.weight_override_by AS "weightOverrideBy",
  ${userName('p.weight_override_by')} AS "weightOverrideByName", p.weight_override_reason AS "weightOverrideReason",
  p.weight_override_note AS "weightOverrideNote", p.photo_file_ids AS "photoFileIds", p.label_file_id AS "labelFileId",
  p.invoice_file_id AS "invoiceFileId", p.awb, p.shipment_id AS "shipmentId", p.courier_account_id AS "courierAccountId",
  p.label_printed_at AS "labelPrintedAt", p.label_stale AS "labelStale", p.awb_verified_at AS "awbVerifiedAt",
  p.manifest_id AS "manifestId", mf.manifest_no AS "manifestNo", p.packed_by AS "packedBy",
  ${userName('p.packed_by')} AS "packedByName", p.created_at AS "createdAt", p.closed_at AS "closedAt",
  p.dispatched_at AS "dispatchedAt", p.unpack_required_at AS "unpackRequiredAt", p.unpack_reason AS "unpackReason",
  p.unpacked_at AS "unpackedAt", p.dispatch_exception_at AS "dispatchExceptionAt", p.client_event_id AS "clientEventId",
  (SELECT coalesce(sum(x.qty), 0) FROM wms.package_items x WHERE x.package_id = p.id)::float AS units, p.version`;

export const PACKAGE_FROM = `FROM wms.packages p JOIN wms.locations l ON l.id = p.location_id
  JOIN wms.outbound_orders o ON o.id = p.outbound_order_id LEFT JOIN wms.stations st ON st.id = p.station_id
  LEFT JOIN wms.box_presets bp ON bp.id = p.box_preset_id LEFT JOIN wms.manifests mf ON mf.id = p.manifest_id`;

export const PACKAGE_SELECT = `SELECT ${PACKAGE_COLUMNS} ${PACKAGE_FROM}`;

const ITEM_SELECT = `SELECT pi.id, pi.package_id AS "packageId", pi.order_line_id AS "orderLineId", pi.sku_id AS "skuId",
    s.code AS "skuCode", s.name AS "skuName", pi.batch_id AS "batchId", bt.batch_no AS "batchNo", pi.bin_id AS "binId",
    b.code AS "binCode", pi.qty::float AS qty, pi.serials, pi.bundle_sku_id AS "bundleSkuId"
  FROM wms.package_items pi JOIN wms.skus s ON s.id = pi.sku_id JOIN wms.bins b ON b.id = pi.bin_id
  LEFT JOIN wms.batches bt ON bt.id = pi.batch_id`;

type PackageView = Record<string, unknown> & {
  id: string;
  items: Record<string, unknown>[];
};

/**
 * Packing (task.md §7.7, P8-BE-01 / BE-02): the pack queue, packages and their items (every
 * unit scanned against the picked units, bundles whole), box, expected weight with tolerance
 * and supervisor override (SKU weights flagged after 3 overrides), photo, label + packing
 * slip with a stub AWB until OMS sends one, multi-box "k of N", close (picked → packed,
 * `wms.package.packed`), unpack (`wms.package.unpacked`) and put-back after an OMS cancel.
 * Picked and packed stock stays recorded on the bin it was picked from (P7 decision Q1).
 */
@Injectable()
export class PackingService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly ledger: LedgerService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly files: FilesService,
  ) {}

  // ---------------------------------------------------------------- pack queue
  async queue(ctx: Ctx, query: ListPackQueueQuery) {
    const parsed = parseListQuery(query, ['cutoff_at', 'order_id', 'updated_at'] as const, 'ASC');
    if (query.location_id) assertLocationInScope(ctx, query.location_id);
    const params: unknown[] = [
      ctx.organisationId,
      query.location_id ? [query.location_id] : scopedLocations(ctx),
      query.status ? [query.status] : PACKABLE,
    ];
    const where = [
      'o.organisation_id = $1',
      '($2::uuid[] IS NULL OR o.location_id = ANY($2))',
      'o.status = ANY($3)',
    ];
    const add = (sql: string, v: unknown): void => {
      params.push(v);
      where.push(sql.replace(/\?/g, `$${params.length}`));
    };
    if (query.courier_account_id) add('o.courier_account_id = ?', query.courier_account_id);
    if (parsed.q) {
      // Order id / number by pattern, or the exact code of a tote the order was picked into.
      params.push(`%${parsed.q}%`, parsed.q);
      const like = `$${params.length - 1}`;
      const code = `$${params.length}`;
      where.push(`(o.order_id ILIKE ${like} OR o.order_no ILIKE ${like} OR EXISTS (
          SELECT 1 FROM wms.totes t JOIN wms.picklist_lines x ON x.picklist_id = t.current_picklist_id
           WHERE x.outbound_order_id = o.id AND t.code = upper(${code})
             AND (t.current_order_id IS NULL OR t.current_order_id = o.order_id)))`);
    }
    const from = `FROM wms.outbound_orders o JOIN wms.locations l ON l.id = o.location_id
      LEFT JOIN wms.waves w ON w.id = o.wave_id WHERE ${where.join(' AND ')}`;
    const inner = `SELECT ${QUEUE_COLUMNS} ${from}`;
    const [{ total }] = await this.dataSource.query(
      `SELECT count(*)::int AS total ${from}`,
      params,
    );
    const order = {
      cutoff_at: 'x."cutoffAt"',
      order_id: 'x."orderId"',
      updated_at: 'x."updatedAt"',
    }[parsed.sort.field];
    const rows = await this.dataSource.query(
      `SELECT x.*, (x."unitsPicked" - x."unitsPacked")::float AS "unitsToPack" FROM (${inner}) x
        ORDER BY ${order} ${parsed.sort.direction} NULLS LAST, x.priority DESC, x."orderId"
        LIMIT ${parsed.take} OFFSET ${parsed.skip}`,
      params,
    );
    const [summary] = await this.dataSource.query(
      `SELECT count(*)::int AS orders, coalesce(sum(x."unitsPicked" - x."unitsPacked"), 0)::float AS units,
              count(*) FILTER (WHERE x."cutoffMissed")::int AS "pastCutoff",
              count(*) FILTER (WHERE x.status = 'packing')::int AS packing
         FROM (${inner}) x`,
      params,
    );
    return { ...toListResponse(rows, total, parsed), summary };
  }

  /** Everything a pack station needs for one order (web and floor). */
  async session(ctx: Ctx, ref: string, m: EntityManager = this.dataSource.manager) {
    const order = await this.findOrder(m, ctx, ref);
    const [o] = await m.query(
      `SELECT o.channel_id AS "channelId", o.cutoff_at AS "cutoffAt", o.flag_reason AS "flagReason"
         FROM wms.outbound_orders o WHERE o.id = $1`,
      [order.id],
    );
    const pool = await this.pool(m, order);
    const skuIds = [...new Set(order.lines.map((l) => l.skuId))];
    const skus: {
      id: string;
      code: string;
      name: string;
      imageUrl: string | null;
      weightG: number | null;
      isBatchTracked: boolean;
      isSerialCaptured: boolean;
      barcodes: { barcode: string; kind: string; qtyPer: number }[] | null;
    }[] = await m.query(
      `SELECT s.id, s.code, s.name, s.image_url AS "imageUrl", s.weight_g AS "weightG",
              s.is_batch_tracked AS "isBatchTracked", s.is_serial_captured AS "isSerialCaptured",
              (SELECT json_agg(json_build_object('barcode', b.barcode, 'kind', b.kind, 'qtyPer', b.qty_per) ORDER BY b.qty_per, b.barcode)
                 FROM wms.sku_barcodes b WHERE b.sku_id = s.id) AS barcodes
         FROM wms.skus s WHERE s.id = ANY($1)`,
      [skuIds],
    );
    const skuById = new Map(skus.map((s) => [s.id, s]));
    const batchIds = [...new Set(pool.map((r) => r.batchId).filter((b): b is string => !!b))];
    const batches: { id: string; batchNo: string; expiresOn: string | null }[] = batchIds.length
      ? await m.query(
          `SELECT id, batch_no AS "batchNo", expires_on::text AS "expiresOn" FROM wms.batches WHERE id = ANY($1)`,
          [batchIds],
        )
      : [];
    const batchById = new Map(batches.map((b) => [b.id, b]));
    const bundleSkus = [
      ...new Set(order.lines.map((l) => l.bundle?.skuId).filter((x): x is string => !!x)),
    ];
    const bundleNames = new Map<string, string>(
      bundleSkus.length
        ? (await m.query(`SELECT id, name FROM wms.skus WHERE id = ANY($1)`, [bundleSkus])).map(
            (r: { id: string; name: string }) => [r.id, r.name],
          )
        : [],
    );

    const lines = order.lines.map((l) => {
      const rows = pool.filter((r) => r.orderLineId === l.orderLineId && r.skuId === l.skuId);
      const sku = skuById.get(l.skuId);
      const byBatch = new Map<string | null, { picked: number; packed: number }>();
      for (const r of rows) {
        const b = byBatch.get(r.batchId) ?? { picked: 0, packed: 0 };
        b.picked += r.picked;
        b.packed += r.picked - r.remaining;
        byBatch.set(r.batchId, b);
      }
      const picked = rows.reduce((s, r) => s + r.picked, 0);
      const left = rows.reduce((s, r) => s + r.remaining, 0);
      return {
        orderLineId: l.orderLineId,
        skuId: l.skuId,
        skuCode: sku?.code ?? l.skuCode,
        skuName: sku?.name ?? l.skuCode,
        imageUrl: sku?.imageUrl ?? null,
        unitWeightG: sku?.weightG ?? null,
        isBatchTracked: !!sku?.isBatchTracked,
        isSerialCaptured: !!sku?.isSerialCaptured,
        barcodes: sku?.barcodes ?? [],
        ordered: l.qty,
        picked,
        packed: picked - left,
        remaining: left,
        bundle: l.bundle
          ? {
              skuId: l.bundle.skuId,
              skuCode: l.bundle.skuCode,
              skuName: bundleNames.get(l.bundle.skuId) ?? l.bundle.skuCode,
              perUnit: l.bundle.perUnit,
              bundleQty: l.bundle.qty,
            }
          : null,
        batches: [...byBatch.entries()].map(([batchId, b]) => ({
          batchId,
          batchNo: batchId ? (batchById.get(batchId)?.batchNo ?? null) : null,
          expiresOn: batchId ? (batchById.get(batchId)?.expiresOn ?? null) : null,
          picked: b.picked,
          packed: b.packed,
          remaining: b.picked - b.packed,
        })),
      };
    });
    const bundles = this.bundleLines(order).map((b) => {
      const first = order.lines.find(
        (l) => l.orderLineId === b.orderLineId && l.bundle?.skuId === b.bundleSkuId,
      )!;
      return {
        orderLineId: b.orderLineId,
        skuId: b.bundleSkuId,
        skuCode: b.bundleCode,
        skuName: bundleNames.get(b.bundleSkuId) ?? b.bundleCode,
        qty: first.bundle!.qty,
        components: b.components.map((c) => ({
          skuId: c.skuId,
          skuCode: skuById.get(c.skuId)?.code ?? '',
          perUnit: c.perUnit,
        })),
      };
    });
    const packages = await this.packagesOfOrder(m, order.id);
    const boxes = await m.query(
      `SELECT id, code, name, length_mm AS "lengthMm", width_mm AS "widthMm", height_mm AS "heightMm",
              tare_g AS "tareG", max_weight_g AS "maxWeightG"
         FROM wms.box_presets WHERE organisation_id = $1 AND (location_id IS NULL OR location_id = $2) AND is_active
        ORDER BY code`,
      [ctx.organisationId, order.location_id],
    );
    const settings = await this.settings(m, order.location_id);
    const totes: { code: string }[] = await m.query(
      `SELECT DISTINCT t.code FROM wms.totes t JOIN wms.picklist_lines x ON x.picklist_id = t.current_picklist_id
        WHERE x.outbound_order_id = $1 AND (t.current_order_id IS NULL OR t.current_order_id = $2) ORDER BY t.code`,
      [order.id, order.order_id],
    );
    const picked = pool.reduce((s, r) => s + r.picked, 0);
    const sealed = packages
      .filter((p) => SEALED.includes(p.status as string))
      .reduce((s, p) => s + num(p.units), 0);
    return {
      order: {
        id: order.id,
        orderId: order.order_id,
        orderNo: order.order_no,
        status: order.status,
        locationId: order.location_id,
        locationCode: order.location_code,
        courierAccountId: order.courier_account_id,
        channelId: o.channelId,
        cutoffAt: o.cutoffAt,
        flaggedAt: order.flagged_at,
        flagReason: o.flagReason,
        toteCodes: totes.map((t) => t.code),
      },
      lines,
      bundles,
      packages,
      boxes,
      settings: {
        weightTolerancePct: settings.weightTolerancePct,
        minToleranceG: WMS_MIN_WEIGHT_TOLERANCE_G,
        photoRequired: settings.photoRequired,
      },
      complete: picked > EPS && Math.abs(picked - sealed) <= EPS,
    };
  }

  // ---------------------------------------------------------------- packages: reads
  async list(ctx: Ctx, query: ListPackagesQuery) {
    const parsed = parseListQuery(query, ['closed_at', 'created_at', 'ref'] as const, 'DESC');
    if (query.location_id) assertLocationInScope(ctx, query.location_id);
    const params: unknown[] = [
      ctx.organisationId,
      query.location_id ? [query.location_id] : scopedLocations(ctx),
    ];
    const where = ['p.organisation_id = $1', '($2::uuid[] IS NULL OR p.location_id = ANY($2))'];
    const add = (sql: string, v: unknown): void => {
      params.push(v);
      where.push(sql.replace(/\?/g, `$${params.length}`));
    };
    if (query.status) add('p.status = ?', query.status);
    if (query.courier_account_id) add('p.courier_account_id = ?', query.courier_account_id);
    if (query.manifest_id) add('p.manifest_id = ?', query.manifest_id);
    if (query.unpack === 'required')
      where.push(`p.unpack_required_at IS NOT NULL AND p.status = 'closed'`);
    if (query.exception === 'true')
      where.push(`p.dispatch_exception_at IS NOT NULL AND p.status IN ('closed', 'manifested')`);
    if (parsed.q)
      add(
        '(p.ref ILIKE ? OR p.awb ILIKE ? OR p.order_id ILIKE ? OR o.order_no ILIKE ?)',
        `%${parsed.q}%`,
      );
    const [{ total }] = await this.dataSource.query(
      `SELECT count(*)::int AS total ${PACKAGE_FROM} WHERE ${where.join(' AND ')}`,
      params,
    );
    const order = { closed_at: 'p.closed_at', created_at: 'p.created_at', ref: 'p.ref' }[
      parsed.sort.field
    ];
    const rows = await this.dataSource.query(
      `${PACKAGE_SELECT} WHERE ${where.join(' AND ')}
        ORDER BY ${order} ${parsed.sort.direction} NULLS LAST, p.ref LIMIT ${parsed.take} OFFSET ${parsed.skip}`,
      params,
    );
    return toListResponse(
      rows.map((r: Record<string, unknown>) => ({ ...r, items: [] })),
      total,
      parsed,
    );
  }

  async get(
    ctx: Ctx,
    id: string,
    m: EntityManager = this.dataSource.manager,
  ): Promise<PackageView> {
    const [row] = await m.query(`${PACKAGE_SELECT} WHERE p.id = $1 AND p.organisation_id = $2`, [
      id,
      ctx.organisationId,
    ]);
    if (!row) throw new NotFoundException(`Package ${id} not found`);
    assertLocationInScope(ctx, row.locationId);
    const items = await m.query(
      `${ITEM_SELECT} WHERE pi.package_id = $1 ORDER BY pi.created_at, pi.id`,
      [id],
    );
    return { ...row, items };
  }

  /** Unpack tasks (closed packages of cancelled orders) and put-back of picked units. */
  async unpackQueue(ctx: Ctx, locationId?: string) {
    if (locationId) assertLocationInScope(ctx, locationId);
    const scope = locationId ? [locationId] : scopedLocations(ctx);
    const ids: { id: string }[] = await this.dataSource.query(
      `SELECT p.id FROM wms.packages p WHERE p.organisation_id = $1 AND ($2::uuid[] IS NULL OR p.location_id = ANY($2))
          AND p.status = 'closed' AND p.unpack_required_at IS NOT NULL ORDER BY p.unpack_required_at, p.ref LIMIT 200`,
      [ctx.organisationId, scope],
    );
    const packages: PackageView[] = [];
    for (const r of ids) packages.push(await this.get(ctx, r.id));
    const orders: { id: string; order_id: string }[] = await this.dataSource.query(
      `SELECT o.id, o.order_id FROM wms.outbound_orders o
        WHERE o.organisation_id = $1 AND ($2::uuid[] IS NULL OR o.location_id = ANY($2))
          AND o.status IN ('cancelled', 'returned_to_oms') AND o.put_back_at IS NULL
          AND EXISTS (SELECT 1 FROM wms.picklist_lines x WHERE x.outbound_order_id = o.id AND x.qty_picked > 0)
        ORDER BY o.closed_at NULLS LAST, o.order_id LIMIT 200`,
      [ctx.organisationId, scope],
    );
    const putBack = [];
    for (const o of orders) {
      const order = await this.findOrder(this.dataSource.manager, ctx, o.id);
      const positions = (await this.pool(this.dataSource.manager, order)).filter(
        (r) => r.remaining > EPS,
      );
      if (positions.length === 0) continue;
      const named = await this.nameRows(this.dataSource.manager, positions);
      const [f] = await this.dataSource.query(
        `SELECT flag_reason FROM wms.outbound_orders WHERE id = $1`,
        [o.id],
      );
      putBack.push({
        outboundOrderId: order.id,
        orderId: order.order_id,
        orderNo: order.order_no,
        status: order.status,
        flagReason: f?.flag_reason ?? null,
        units: positions.reduce((s, r) => s + r.remaining, 0),
        positions: named,
      });
    }
    return { packages, putBack };
  }

  async weightFlags(ctx: Ctx, locationId?: string) {
    if (locationId) assertLocationInScope(ctx, locationId);
    return this.dataSource.query(
      `SELECT s.id AS "skuId", s.code AS "skuCode", s.name AS "skuName", s.weight_g AS "weightG",
              s.weight_flagged_at AS "flaggedAt",
              (SELECT count(DISTINCT p.id)::int FROM wms.packages p JOIN wms.package_items pi ON pi.package_id = p.id
                WHERE pi.sku_id = s.id AND p.weight_override_at IS NOT NULL
                  AND p.weight_override_at > coalesce(s.weight_reviewed_at, '-infinity'::timestamptz)
                  AND ($2::uuid[] IS NULL OR p.location_id = ANY($2))) AS overrides
         FROM wms.skus s WHERE s.organisation_id = $1 AND s.weight_flagged_at IS NOT NULL
        ORDER BY s.weight_flagged_at DESC, s.code LIMIT 500`,
      [ctx.organisationId, locationId ? [locationId] : scopedLocations(ctx)],
    );
  }

  async clearWeightFlag(ctx: Ctx, skuId: string) {
    return this.dataSource.transaction(async (m) => {
      const rows = returnedRows<{ id: string }>(
        await m.query(
          `UPDATE wms.skus SET weight_flagged_at = NULL, weight_reviewed_at = now(), updated_at = now()
            WHERE id = $1 AND organisation_id = $2 RETURNING id`,
          [skuId, ctx.organisationId],
        ),
      );
      if (rows.length === 0) throw new NotFoundException(`SKU ${skuId} not found`);
      await this.audit.record(m, {
        organisationId: ctx.organisationId,
        action: 'sku.weight_reviewed',
        subjectKind: 'sku',
        subjectId: skuId,
        actorUserId: ctx.actor.userId,
      });
      return { skuId, cleared: true };
    });
  }

  // ---------------------------------------------------------------- packages: writes
  /** Opens a package for an order ("Add box" opens the next one). One open package at a time. */
  async create(ctx: Ctx, dto: CreatePackageDto) {
    return this.dataSource.transaction(async (m) => {
      const order = await this.findOrder(m, ctx, dto.orderId, true);
      if (dto.clientEventId) {
        const [prior] = await m.query(
          `SELECT id FROM wms.packages WHERE organisation_id = $1 AND client_event_id = $2`,
          [ctx.organisationId, dto.clientEventId],
        );
        if (prior) return this.get(ctx, prior.id, m);
      }
      this.assertPackable(order);
      const [open] = await m.query(
        `SELECT id FROM wms.packages WHERE outbound_order_id = $1 AND status = 'open'`,
        [order.id],
      );
      if (open) return this.get(ctx, open.id, m);
      const pool = await this.pool(m, order);
      if (!pool.some((r) => r.remaining > EPS))
        throw new WmsError(
          'INVALID_STATUS',
          `Everything picked for ${this.orderName(order)} is packed`,
        );
      if (dto.stationId) await this.assertStation(m, ctx, order.location_id, dto.stationId);
      const box = await this.boxDims(m, ctx, order.location_id, dto);
      const [{ n }] = await m.query(`SELECT nextval('wms.package_ref_seq')::int AS n`);
      const [{ next }] = await m.query(
        `SELECT coalesce(max(package_no), 0)::int + 1 AS next FROM wms.packages WHERE outbound_order_id = $1`,
        [order.id],
      );
      const [row] = await m.query(
        `INSERT INTO wms.packages (organisation_id, ref, location_id, outbound_order_id, order_id, courier_account_id,
            package_no, package_count, station_id, packed_by, box_preset_id, length_mm, width_mm, height_mm, tare_g,
            client_event_id, created_by, updated_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $7, $8, $9, $10, $11, $12, $13, $14, $15, $9, $9) RETURNING id`,
        [
          ctx.organisationId,
          `PKG-${order.location_code}-${n}`,
          order.location_id,
          order.id,
          order.order_id,
          order.courier_account_id,
          next,
          dto.stationId ?? null,
          ctx.actor.userId,
          box.boxPresetId,
          box.lengthMm,
          box.widthMm,
          box.heightMm,
          box.tareG,
          dto.clientEventId ?? null,
        ],
      );
      await this.renumber(m, order.id);
      await m.query(
        `UPDATE wms.outbound_orders SET status = 'packing', updated_at = now(), version = version + 1
          WHERE id = $1 AND status = 'picked'`,
        [order.id],
      );
      if (order.wave_id)
        await m.query(
          `UPDATE wms.waves SET status = 'packing', updated_at = now(), version = version + 1
            WHERE id = $1 AND status IN ('released', 'picking', 'picked')`,
          [order.wave_id],
        );
      await this.audit.record(m, {
        organisationId: ctx.organisationId,
        locationId: order.location_id,
        action: 'package.created',
        subjectKind: 'package',
        subjectId: row.id,
        actorUserId: ctx.actor.userId,
        after: { orderId: order.order_id, packageNo: next, boxPresetId: box.boxPresetId },
      });
      return this.get(ctx, row.id, m);
    });
  }

  /**
   * Scans units into an open package (§7.7): unit / inner / case barcodes multiply, a wrong
   * item blocks (WRONG_SKU), a batch-tracked SKU must match a picked batch (WRONG_BATCH),
   * nothing beyond what was picked (OVER_PACK). Replays with the same `clientEventId` return
   * the first result.
   */
  async addItem(ctx: Ctx, id: string, dto: PackItemDto) {
    return this.dataSource.transaction(async (m) => {
      const prior = await this.prior(m, ctx, dto.clientEventId);
      if (prior) return { ...prior, replayed: true };
      const pkg = await this.lockPackage(m, ctx, id);
      this.assertOpen(pkg);
      const order = await this.findOrder(m, ctx, pkg.outbound_order_id, true);
      this.assertPackable(order);
      const scan = await this.resolveScan(m, ctx, dto);
      const pool = await this.pool(m, order);
      const outcome = allocateScan(pool, {
        skuId: scan.skuId,
        skuCode: scan.skuCode,
        qty: scan.qty,
        batchTracked: scan.batchTracked,
        batchId: scan.batchId,
        orderLineId: dto.orderLineId ?? null,
      });
      if (!outcome.ok) throw new WmsError(outcome.code, outcome.detail);
      const warnings: string[] = [];
      if (scan.serialCaptured && scan.serials.length !== scan.qty)
        warnings.push(
          `${scan.skuCode} captures serials: ${scan.serials.length} of ${scan.qty} recorded`,
        );
      if (dto.clientEventId)
        await m.query(
          `INSERT INTO wms.idempotency_keys (client_event_id, organisation_id, scope) VALUES ($1, $2, 'pack_item')`,
          [dto.clientEventId, ctx.organisationId],
        );
      const added: {
        itemId: string;
        orderLineId: string;
        skuId: string;
        batchId: string | null;
        qty: number;
      }[] = [];
      let serials = scan.serials;
      for (const portion of outcome.portions) {
        const r = portion.row;
        const mine = serials.slice(0, Math.round(portion.qty));
        serials = serials.slice(mine.length);
        const [existing] = await m.query(
          `SELECT id FROM wms.package_items WHERE package_id = $1 AND order_line_id = $2 AND sku_id = $3
              AND batch_id IS NOT DISTINCT FROM $4 AND bin_id = $5 FOR UPDATE`,
          [pkg.id, r.orderLineId, r.skuId, r.batchId, r.binId],
        );
        let itemId: string;
        if (existing) {
          await m.query(
            `UPDATE wms.package_items SET qty = qty + $2, serials = serials || $3::text[], scanned_by = $4,
                    updated_at = now(), version = version + 1 WHERE id = $1`,
            [existing.id, portion.qty, mine, ctx.actor.userId],
          );
          itemId = existing.id;
        } else {
          const [ins] = await m.query(
            `INSERT INTO wms.package_items (organisation_id, package_id, outbound_order_id, order_line_id, sku_id, batch_id,
                bin_id, bundle_sku_id, qty, serials, scanned_by)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
            [
              ctx.organisationId,
              pkg.id,
              order.id,
              r.orderLineId,
              r.skuId,
              r.batchId,
              r.binId,
              r.bundleSkuId,
              portion.qty,
              mine,
              ctx.actor.userId,
            ],
          );
          itemId = ins.id;
        }
        added.push({
          itemId,
          orderLineId: r.orderLineId,
          skuId: r.skuId,
          batchId: r.batchId,
          qty: portion.qty,
        });
      }
      await this.refreshWeight(m, pkg.id, order.location_id);
      await this.touch(m, pkg, ctx);
      const remaining =
        pool.reduce((s, r) => s + r.remaining, 0) - added.reduce((s, a) => s + a.qty, 0);
      const result = { package: await this.get(ctx, pkg.id, m), added, remaining, warnings };
      if (dto.clientEventId)
        await m.query(`UPDATE wms.idempotency_keys SET result = $2 WHERE client_event_id = $1`, [
          dto.clientEventId,
          JSON.stringify({ packageId: pkg.id, added, remaining, warnings }),
        ]);
      return result;
    });
  }

  async removeItem(ctx: Ctx, id: string, itemId: string) {
    return this.dataSource.transaction(async (m) => {
      const pkg = await this.lockPackage(m, ctx, id);
      this.assertOpen(pkg);
      const rows = returnedRows<{ id: string }>(
        await m.query(
          `DELETE FROM wms.package_items WHERE id = $1 AND package_id = $2 RETURNING id`,
          [itemId, id],
        ),
      );
      if (rows.length === 0) throw new NotFoundException(`Item ${itemId} is not in this package`);
      await this.refreshWeight(m, pkg.id, pkg.location_id);
      await this.touch(m, pkg, ctx);
      return this.get(ctx, id, m);
    });
  }

  async setBox(ctx: Ctx, id: string, dto: PackageBoxDto) {
    return this.dataSource.transaction(async (m) => {
      const pkg = await this.lockPackage(m, ctx, id);
      this.assertOpen(pkg);
      const box = await this.boxDims(m, ctx, pkg.location_id, dto);
      if (!box.boxPresetId && box.lengthMm == null)
        throw new BadRequestException('Choose a box or give its dimensions');
      await m.query(
        `UPDATE wms.packages SET box_preset_id = $2, length_mm = $3, width_mm = $4, height_mm = $5, tare_g = $6,
                updated_by = $7, updated_at = now(), version = version + 1 WHERE id = $1`,
        [id, box.boxPresetId, box.lengthMm, box.widthMm, box.heightMm, box.tareG, ctx.actor.userId],
      );
      await this.refreshWeight(m, id, pkg.location_id);
      await this.touch(m, pkg, ctx);
      return this.get(ctx, id, m);
    });
  }

  /** Records the sealed box's weight and checks it against the expected window (§7.7). */
  async weigh(ctx: Ctx, id: string, dto: PackageWeightDto) {
    return this.dataSource.transaction(async (m) => {
      const pkg = await this.lockPackage(m, ctx, id);
      this.assertOpen(pkg);
      const [{ n }] = await m.query(
        `SELECT count(*)::int AS n FROM wms.package_items WHERE package_id = $1`,
        [id],
      );
      if (n === 0) throw new BadRequestException('Scan the items before weighing the package');
      if (dto.scaleId) {
        const [scale] = await m.query(
          `SELECT id FROM wms.scales WHERE id = $1 AND location_id = $2 AND organisation_id = $3`,
          [dto.scaleId, pkg.location_id, ctx.organisationId],
        );
        if (!scale) throw new NotFoundException('Scale not found at this warehouse');
        await m.query(`UPDATE wms.scales SET last_reading_at = now() WHERE id = $1`, [dto.scaleId]);
      }
      await m.query(
        `UPDATE wms.packages SET weight_g = $2, weight_source = $3, scale_id = $4, updated_by = $5,
                updated_at = now(), version = version + 1 WHERE id = $1`,
        [
          id,
          dto.weightG,
          dto.source satisfies WmsWeightSource,
          dto.scaleId ?? null,
          ctx.actor.userId,
        ],
      );
      await this.refreshWeight(m, id, pkg.location_id);
      await this.touch(m, pkg, ctx);
      const view = await this.get(ctx, id, m);
      await this.audit.record(m, {
        organisationId: ctx.organisationId,
        locationId: pkg.location_id,
        action: 'package.weighed',
        subjectKind: 'package',
        subjectId: id,
        actorUserId: ctx.actor.userId,
        after: {
          weightG: dto.weightG,
          source: dto.source,
          expected: view.expectedWeightG,
          status: view.weightStatus,
        },
      });
      return view;
    });
  }

  /**
   * Supervisor override of an out-of-tolerance weight (§7.7, audited with the supervisor).
   * After 3 overrides on the same SKU (since its last weight review) its weights are flagged.
   */
  async overrideWeight(
    ctx: Ctx,
    id: string,
    dto: OverrideWeightDto,
    supervisor?: { userId: string; deviceId?: string | null },
  ) {
    return this.dataSource.transaction(async (m) => {
      const pkg = await this.lockPackage(m, ctx, id);
      this.assertOpen(pkg);
      if (pkg.weight_status !== 'out_of_tolerance')
        throw new WmsError(
          'INVALID_STATUS',
          `Package ${pkg.ref} weight is ${pkg.weight_status.replace(/_/g, ' ')}: nothing to override`,
        );
      await requireReason(m, ctx.organisationId, ['override'], dto.reasonCode);
      const by = supervisor?.userId ?? ctx.actor.userId;
      await m.query(
        `UPDATE wms.packages SET weight_status = 'overridden', weight_override_by = $2, weight_override_reason = $3,
                weight_override_note = $4, weight_override_at = now(), updated_by = $5, updated_at = now(),
                version = version + 1 WHERE id = $1`,
        [id, by, dto.reasonCode, dto.note ?? null, ctx.actor.userId],
      );
      await this.audit.record(m, {
        organisationId: ctx.organisationId,
        locationId: pkg.location_id,
        action: 'package.weight_override',
        subjectKind: 'package',
        subjectId: id,
        actorUserId: ctx.actor.userId,
        supervisorUserId: by,
        deviceId: supervisor?.deviceId ?? null,
        reason: dto.reasonCode,
        before: { weightStatus: pkg.weight_status, weightG: pkg.weight_g },
        after: { note: dto.note ?? null },
      });
      const skuFlagged: string[] = [];
      const counts: { id: string; code: string; flagged: boolean; overrides: number }[] =
        await m.query(
          `SELECT s.id, s.code, s.weight_flagged_at IS NOT NULL AS flagged,
                (SELECT count(DISTINCT p.id)::int FROM wms.packages p JOIN wms.package_items x ON x.package_id = p.id
                  WHERE x.sku_id = s.id AND p.weight_override_at IS NOT NULL
                    AND p.weight_override_at > coalesce(s.weight_reviewed_at, '-infinity'::timestamptz)) AS overrides
           FROM wms.skus s WHERE s.id IN (SELECT DISTINCT sku_id FROM wms.package_items WHERE package_id = $1)
          ORDER BY s.code FOR UPDATE OF s`,
          [id],
        );
      for (const s of counts) {
        if (s.flagged || s.overrides < WMS_WEIGHT_OVERRIDES_BEFORE_FLAG) continue;
        await m.query(
          `UPDATE wms.skus SET weight_flagged_at = now(), updated_at = now() WHERE id = $1`,
          [s.id],
        );
        skuFlagged.push(s.code);
        await this.outbox.enqueue(m, {
          organisationId: ctx.organisationId,
          eventType: 'wms.sku.weight_flagged',
          aggregateKind: 'sku',
          aggregateId: s.id,
          payload: { skuId: s.id, skuCode: s.code, overrides: s.overrides, packageId: id },
        });
        await this.audit.record(m, {
          organisationId: ctx.organisationId,
          locationId: pkg.location_id,
          action: 'sku.weight_flagged',
          subjectKind: 'sku',
          subjectId: s.id,
          actorUserId: ctx.actor.userId,
          after: { overrides: s.overrides },
        });
      }
      return { ...(await this.get(ctx, id, m)), skuFlagged };
    });
  }

  async addPhoto(ctx: Ctx, id: string, fileId: string) {
    return this.dataSource.transaction(async (m) => {
      const pkg = await this.lockPackage(m, ctx, id);
      if (!['open', 'closed'].includes(pkg.status))
        throw new WmsError('INVALID_STATUS', `Package ${pkg.ref} is ${pkg.status}`);
      const [file] = await m.query(
        `SELECT id, location_id FROM wms.files WHERE id = $1 AND organisation_id = $2`,
        [fileId, ctx.organisationId],
      );
      if (!file) throw new NotFoundException(`File ${fileId} not found`);
      if (file.location_id && file.location_id !== pkg.location_id)
        throw new BadRequestException('That photo belongs to another warehouse');
      if (!pkg.photo_file_ids.includes(fileId))
        await m.query(
          `UPDATE wms.packages SET photo_file_ids = array_append(photo_file_ids, $2::uuid), updated_by = $3,
                  updated_at = now(), version = version + 1 WHERE id = $1`,
          [id, fileId, ctx.actor.userId],
        );
      await m.query(
        `UPDATE wms.files SET owner_kind = coalesce(owner_kind, 'package'), owner_id = coalesce(owner_id, $2) WHERE id = $1`,
        [fileId, id],
      );
      return this.get(ctx, id, m);
    });
  }

  /**
   * Label + packing slip (§7.7: only after the weight check passed or was overridden and the
   * photo is stored). The AWB comes from OMS (`oms.shipment.label_generated`); until OMS sends
   * one a stub AWB is assigned, like the P7 OMS stub. Reprints keep the AWB.
   */
  async label(ctx: Ctx, id: string, dto: PackageLabelDto) {
    const prepared = await this.dataSource.transaction(async (m) => {
      const pkg = await this.lockPackage(m, ctx, id);
      if (!['open', 'closed'].includes(pkg.status))
        throw new WmsError('INVALID_STATUS', `Package ${pkg.ref} is ${pkg.status}`);
      const order = await this.findOrder(m, ctx, pkg.outbound_order_id, true);
      if (pkg.status === 'open') {
        this.assertPackable(order);
        await this.assertReadyToSeal(m, pkg, order);
      }
      let printer: Record<string, unknown> | null = null;
      if (dto.printerId) {
        [printer] = await m.query(
          `SELECT id, code, name, kind, connection, address, status FROM wms.printers
            WHERE id = $1 AND location_id = $2 AND organisation_id = $3`,
          [dto.printerId, pkg.location_id, ctx.organisationId],
        );
        if (!printer) throw new NotFoundException('Printer not found at this warehouse');
        await m.query(`UPDATE wms.printers SET last_print_at = now() WHERE id = $1`, [
          dto.printerId,
        ]);
      }
      let awb = pkg.awb;
      if (!awb) {
        const [{ n }] = await m.query(`SELECT nextval('wms.awb_stub_seq')::bigint AS n`);
        awb = stubAwb(order.courier_account_id, Number(n));
      }
      await this.renumber(m, order.id);
      await m.query(
        `UPDATE wms.packages SET awb = $2, shipment_id = coalesce(shipment_id, $3), label_printed_at = now(),
                label_stale = false, updated_by = $4, updated_at = now(), version = version + 1 WHERE id = $1`,
        [id, awb, `SHP-${order.order_id}-${pkg.package_no}`, ctx.actor.userId],
      );
      const view = await this.get(ctx, id, m);
      await this.audit.record(m, {
        organisationId: ctx.organisationId,
        locationId: pkg.location_id,
        action: 'package.label_printed',
        subjectKind: 'package',
        subjectId: id,
        actorUserId: ctx.actor.userId,
        after: { awb, reprint: !!pkg.label_printed_at, printerId: dto.printerId ?? null },
      });
      const reprint: { id: string }[] = await m.query(
        `SELECT id FROM wms.packages WHERE outbound_order_id = $1 AND id <> $2 AND label_stale
            AND status IN ('open', 'closed') ORDER BY package_no`,
        [order.id, id],
      );
      return { view, order, printer, reprint: reprint.map((r) => r.id) };
    });
    const { view, order } = prepared;
    const dims =
      view.lengthMm != null
        ? {
            lengthMm: view.lengthMm as number,
            widthMm: view.widthMm as number,
            heightMm: view.heightMm as number,
          }
        : null;
    const labelInput = {
      awb: view.awb as string,
      packageRef: view.ref as string,
      orderId: order.order_id,
      orderNo: order.order_no,
      packageNo: view.packageNo as number,
      packageCount: view.packageCount as number,
      courierAccountId: order.courier_account_id,
      weightG: view.weightG as number | null,
      dims,
      locationCode: order.location_code,
    };
    const pdf = packageLabelPdf(labelInput);
    const slip = packingSlipPdf({
      ...labelInput,
      items: (
        view.items as { skuCode: string; skuName: string; batchNo: string | null; qty: number }[]
      ).map((i) => ({ skuCode: i.skuCode, skuName: i.skuName, batchNo: i.batchNo, qty: i.qty })),
    });
    const save = (buffer: Buffer, name: string, kind: 'label' | 'document') =>
      this.files.upload(
        ctx,
        { buffer, mimetype: 'application/pdf', originalname: name, size: buffer.length },
        { kind, locationId: order.location_id, ownerKind: 'package', ownerId: id },
      );
    const labelFile = await save(pdf, `${view.ref}-label.pdf`, 'label');
    const slipFile = await save(slip, `${view.ref}-slip.pdf`, 'document');
    await this.dataSource.query(
      `UPDATE wms.packages SET label_file_id = $2, invoice_file_id = $3 WHERE id = $1`,
      [id, labelFile.id, slipFile.id],
    );
    return {
      package: await this.get(ctx, id),
      awb: view.awb,
      shipmentId: view.shipmentId,
      format: dto.format ?? 'zpl',
      printer: prepared.printer,
      zpl: packageLabelZpl(labelInput),
      pdfBase64: pdf.toString('base64'),
      labelFileId: labelFile.id,
      invoiceFileId: slipFile.id,
      reprint: prepared.reprint,
    };
  }

  /**
   * Close (§7.7): needs a current label; a scanned AWB must match it. Posts `pack` picked →
   * packed for every item and publishes `wms.package.packed`. The order is `packed` when every
   * picked unit is in a closed package; its totes are freed then.
   */
  async close(ctx: Ctx, id: string, dto: ClosePackageDto) {
    return this.dataSource.transaction(async (m) => {
      const prior = await this.prior(m, ctx, dto.clientEventId);
      if (prior) return { ...prior, package: await this.get(ctx, id, m), replayed: true };
      const pkg = await this.lockPackage(m, ctx, id);
      this.assertOpen(pkg);
      const order = await this.findOrder(m, ctx, pkg.outbound_order_id, true);
      this.assertPackable(order);
      await this.assertReadyToSeal(m, pkg, order);
      if (!pkg.label_printed_at || !pkg.awb)
        throw new WmsError('LABEL_REQUIRED', `Print the label for ${pkg.ref} before closing it`);
      if (pkg.label_stale)
        throw new WmsError('LABEL_REQUIRED', `The label of ${pkg.ref} is out of date: reprint it`);
      if (dto.awb && dto.awb.trim().toUpperCase() !== pkg.awb.toUpperCase())
        throw new WmsError(
          'AWB_MISMATCH',
          `Scanned ${dto.awb} but package ${pkg.ref} carries AWB ${pkg.awb}`,
        );
      if (dto.clientEventId)
        await m.query(
          `INSERT INTO wms.idempotency_keys (client_event_id, organisation_id, scope) VALUES ($1, $2, 'package_close')`,
          [dto.clientEventId, ctx.organisationId],
        );
      const items: {
        id: string;
        order_line_id: string;
        sku_id: string;
        batch_id: string | null;
        bin_id: string;
        qty: number;
        serials: string[];
        bundle_sku_id: string | null;
      }[] = await m.query(
        `SELECT id, order_line_id, sku_id, batch_id, bin_id, qty::float AS qty, serials, bundle_sku_id
           FROM wms.package_items WHERE package_id = $1 ORDER BY sku_id, bin_id, id`,
        [id],
      );
      const posting = await this.ledger.post(
        {
          organisationId: ctx.organisationId,
          locationId: pkg.location_id,
          reasonCode: 'pack',
          documentKind: 'package',
          documentId: pkg.ref,
          actorUserId: ctx.actor.userId,
          lines: items.map((i): LedgerLine => ({
            skuId: i.sku_id,
            batchId: i.batch_id,
            fromBinId: i.bin_id,
            toBinId: i.bin_id,
            fromState: 'picked',
            toState: 'packed',
            qty: i.qty,
            documentLineId: i.id,
          })),
        },
        m,
      );
      await m.query(
        `UPDATE wms.packages SET status = 'closed', closed_at = now(), awb_verified_at = CASE WHEN $3 THEN now() ELSE awb_verified_at END,
                packed_by = coalesce(packed_by, $2), updated_by = $2, updated_at = now(), version = version + 1
          WHERE id = $1`,
        [id, ctx.actor.userId, !!dto.awb],
      );
      const orderPacked = await this.rollUpPacked(m, order);
      const view = await this.get(ctx, id, m);
      const payload: WmsPackagePackedPayload = {
        packageId: id,
        packageRef: pkg.ref,
        orderId: order.order_id,
        orderNo: order.order_no,
        shipmentId: view.shipmentId as string | null,
        awb: view.awb as string | null,
        courierAccountId: order.courier_account_id,
        locationId: pkg.location_id,
        packageNo: view.packageNo as number,
        packageCount: view.packageCount as number,
        weightG: view.weightG as number,
        weightSource: view.weightSource as WmsWeightSource,
        expectedWeightG: view.expectedWeightG as number | null,
        weightStatus: view.weightStatus as WmsWeightStatus,
        weightOverride: view.weightOverrideBy
          ? {
              by: view.weightOverrideBy as string,
              reasonCode: view.weightOverrideReason as string,
              note: view.weightOverrideNote as string | null,
            }
          : null,
        dims:
          view.lengthMm != null
            ? {
                lengthMm: view.lengthMm as number,
                widthMm: view.widthMm as number,
                heightMm: view.heightMm as number,
              }
            : null,
        boxPresetId: view.boxPresetId as string | null,
        photoFileIds: view.photoFileIds as string[],
        labelFileId: view.labelFileId as string | null,
        invoiceFileId: view.invoiceFileId as string | null,
        stationId: view.stationId as string | null,
        packedBy: view.packedBy as string | null,
        items: items.map((i) => ({
          orderLineId: i.order_line_id,
          skuId: i.sku_id,
          batchId: i.batch_id,
          qty: i.qty,
          serials: i.serials,
          bundleSkuId: i.bundle_sku_id,
        })),
        orderPacked,
      };
      await this.outbox.enqueue(m, {
        organisationId: ctx.organisationId,
        eventType: 'wms.package.packed',
        aggregateKind: 'package',
        aggregateId: id,
        payload: payload as unknown as Record<string, unknown>,
      });
      await this.audit.record(m, {
        organisationId: ctx.organisationId,
        locationId: pkg.location_id,
        action: 'package.closed',
        subjectKind: 'package',
        subjectId: id,
        actorUserId: ctx.actor.userId,
        after: { postingId: posting.postingId, awb: pkg.awb, units: view.units, orderPacked },
      });
      const [o] = await m.query(`SELECT status FROM wms.outbound_orders WHERE id = $1`, [order.id]);
      const out = { orderStatus: o.status as string, orderPacked, postingId: posting.postingId };
      if (dto.clientEventId)
        await m.query(`UPDATE wms.idempotency_keys SET result = $2 WHERE client_event_id = $1`, [
          dto.clientEventId,
          JSON.stringify(out),
        ]);
      return { package: view, ...out };
    });
  }

  /**
   * Unpack (§7.7, P8-BE-02). Manifested or dispatched packages are refused (they come back as
   * RTO). An open package just drops its items. A closed package goes packed → available
   * (order cancelled: original bin or `toBinId`) or packed → picked (order still live: repack).
   */
  async unpack(ctx: Ctx, id: string, dto: UnpackDto) {
    return this.dataSource.transaction(async (m) => {
      const prior = await this.prior(m, ctx, dto.clientEventId);
      if (prior) return { ...prior, package: await this.get(ctx, id, m), replayed: true };
      const pkg = await this.lockPackage(m, ctx, id);
      if (['manifested', 'dispatched'].includes(pkg.status))
        throw new WmsError(
          'ALREADY_MANIFESTED',
          `Package ${pkg.ref} is ${pkg.status}: it can't be unpacked here, it comes back as an RTO`,
        );
      if (pkg.status === 'unpacked')
        throw new WmsError('INVALID_STATUS', `Package ${pkg.ref} is already unpacked`);
      const order = await this.findOrder(m, ctx, pkg.outbound_order_id, true);
      const cancelled = ['cancelled', 'returned_to_oms'].includes(order.status);
      if (dto.clientEventId)
        await m.query(
          `INSERT INTO wms.idempotency_keys (client_event_id, organisation_id, scope) VALUES ($1, $2, 'package_unpack')`,
          [dto.clientEventId, ctx.organisationId],
        );
      let outcome: WmsPackageUnpackedPayload['outcome'] = 'discarded_open';
      let postingId: string | null = null;
      if (pkg.status === 'closed') {
        const items: {
          id: string;
          sku_id: string;
          batch_id: string | null;
          bin_id: string;
          qty: number;
        }[] = await m.query(
          `SELECT id, sku_id, batch_id, bin_id, qty::float AS qty FROM wms.package_items WHERE package_id = $1
              ORDER BY sku_id, bin_id, id`,
          [id],
        );
        outcome = cancelled || pkg.unpack_required_at ? 'restock' : 'repack';
        const posting = await this.ledger.post(
          {
            organisationId: ctx.organisationId,
            locationId: pkg.location_id,
            reasonCode: 'unpack',
            documentKind: 'package',
            documentId: pkg.ref,
            actorUserId: ctx.actor.userId,
            lines: items.map((i): LedgerLine => ({
              skuId: i.sku_id,
              batchId: i.batch_id,
              fromBinId: i.bin_id,
              toBinId: outcome === 'restock' ? (dto.toBinId ?? i.bin_id) : i.bin_id,
              fromState: 'packed',
              toState: outcome === 'restock' ? 'available' : 'picked',
              qty: i.qty,
              documentLineId: i.id,
              note: dto.reason,
            })),
          },
          m,
        );
        postingId = posting.postingId;
        if (outcome === 'restock')
          await this.endReservations(
            m,
            ctx,
            order,
            items.map((i) => i.sku_id),
            `unpack: ${dto.reason}`,
          );
      }
      await m.query(
        `UPDATE wms.packages SET status = 'unpacked', unpacked_at = now(), unpacked_by = $2, unpack_reason = $3,
                unpack_required_at = NULL, updated_by = $2, updated_at = now(), version = version + 1 WHERE id = $1`,
        [id, ctx.actor.userId, dto.reason],
      );
      await this.renumber(m, order.id);
      if (!cancelled) {
        const [{ n }] = await m.query(
          `SELECT count(*)::int AS n FROM wms.packages WHERE outbound_order_id = $1 AND status <> 'unpacked'`,
          [order.id],
        );
        await m.query(
          `UPDATE wms.outbound_orders SET status = $2, packed_at = NULL, updated_at = now(), version = version + 1
            WHERE id = $1 AND status IN ('packing', 'packed')`,
          [order.id, n > 0 ? 'packing' : 'picked'],
        );
      } else await this.refreshCancelFlag(m, order.id);
      const payload: WmsPackageUnpackedPayload = {
        packageId: id,
        packageRef: pkg.ref,
        orderId: order.order_id,
        locationId: pkg.location_id,
        reason: dto.reason,
        outcome,
      };
      await this.outbox.enqueue(m, {
        organisationId: ctx.organisationId,
        eventType: 'wms.package.unpacked',
        aggregateKind: 'package',
        aggregateId: id,
        payload: payload as unknown as Record<string, unknown>,
      });
      await this.audit.record(m, {
        organisationId: ctx.organisationId,
        locationId: pkg.location_id,
        action: 'package.unpacked',
        subjectKind: 'package',
        subjectId: id,
        actorUserId: ctx.actor.userId,
        reason: dto.reason,
        before: { status: pkg.status },
        after: { outcome, postingId, toBinId: dto.toBinId ?? null },
      });
      const out = { outcome, postingId };
      if (dto.clientEventId)
        await m.query(`UPDATE wms.idempotency_keys SET result = $2 WHERE client_event_id = $1`, [
          dto.clientEventId,
          JSON.stringify(out),
        ]);
      return { package: await this.get(ctx, id, m), ...out };
    });
  }

  /**
   * Put-back (P7 decision Q9): units picked for an order OMS cancelled (and not in a sealed
   * package) go picked → available, to their bin or `toBinId`.
   */
  async putBack(ctx: Ctx, orderRef: string, dto: PutBackDto) {
    return this.dataSource.transaction(async (m) => {
      const order = await this.findOrder(m, ctx, orderRef, true);
      if (!['cancelled', 'returned_to_oms'].includes(order.status))
        throw new WmsError(
          'INVALID_STATUS',
          `Order ${this.orderName(order)} is ${order.status}: only cancelled orders are put back`,
        );
      const rows = (await this.pool(m, order)).filter((r) => r.remaining > EPS);
      if (rows.length === 0 || order.put_back_at)
        throw new WmsError('INVALID_STATUS', `Nothing to put back for ${this.orderName(order)}`);
      const [pl] = await m.query(
        `SELECT p.picklist_no FROM wms.picklist_lines x JOIN wms.picklists p ON p.id = x.picklist_id
          WHERE x.outbound_order_id = $1 ORDER BY p.picklist_no LIMIT 1`,
        [order.id],
      );
      const posting = await this.ledger.post(
        {
          organisationId: ctx.organisationId,
          locationId: order.location_id,
          reasonCode: 'unpack',
          documentKind: 'picklist',
          documentId: pl.picklist_no,
          actorUserId: ctx.actor.userId,
          lines: rows.map((r): LedgerLine => ({
            skuId: r.skuId,
            batchId: r.batchId,
            fromBinId: r.binId,
            toBinId: dto.toBinId ?? r.binId,
            fromState: 'picked',
            toState: 'available',
            qty: r.remaining,
            note: `put back: order ${order.order_id} cancelled${dto.note ? ` (${dto.note})` : ''}`,
          })),
        },
        m,
      );
      await this.endReservations(
        m,
        ctx,
        order,
        rows.map((r) => r.skuId),
        'put back after cancel',
      );
      await m.query(
        `UPDATE wms.outbound_orders SET put_back_at = now(), updated_at = now(), version = version + 1 WHERE id = $1`,
        [order.id],
      );
      await this.refreshCancelFlag(m, order.id);
      const units = rows.reduce((s, r) => s + r.remaining, 0);
      await this.audit.record(m, {
        organisationId: ctx.organisationId,
        locationId: order.location_id,
        action: 'outbound.put_back',
        subjectKind: 'outbound_order',
        subjectId: order.id,
        actorUserId: ctx.actor.userId,
        after: {
          units,
          postingId: posting.postingId,
          toBinId: dto.toBinId ?? null,
          note: dto.note ?? null,
        },
      });
      return { orderId: order.order_id, units, postingId: posting.postingId };
    });
  }

  /**
   * OMS cancelled or deallocated an order that is in packing (§9 "unpack task if packed"):
   * open packages are dropped, closed ones get an unpack task, the order is cancelled. Once a
   * package is on a manifest the order is only flagged (it comes back as an RTO).
   */
  async cancelAfterPacking(
    m: EntityManager,
    ctx: Ctx,
    order: { id: string; order_id: string },
    reason: string,
  ): Promise<{ outcome: string; unpack: number }> {
    const packages: { id: string; status: string }[] = await m.query(
      `SELECT id, status FROM wms.packages WHERE outbound_order_id = $1 AND status <> 'unpacked' FOR UPDATE`,
      [order.id],
    );
    if (packages.some((p) => ['manifested', 'dispatched'].includes(p.status))) {
      await m.query(
        `UPDATE wms.outbound_orders SET flagged_at = now(), flag_reason = $2, updated_at = now(), version = version + 1 WHERE id = $1`,
        [order.id, `OMS ${reason} after manifest: package(s) come back as RTO`],
      );
      return { outcome: 'flagged_rto', unpack: 0 };
    }
    await m.query(
      `UPDATE wms.packages SET status = 'unpacked', unpacked_at = now(), unpacked_by = $2,
              unpack_reason = $3, updated_at = now(), version = version + 1
        WHERE outbound_order_id = $1 AND status = 'open'`,
      [order.id, ctx.actor.userId, `OMS ${reason} before sealing`],
    );
    const closed = packages.filter((p) => p.status === 'closed');
    await m.query(
      `UPDATE wms.packages SET unpack_required_at = now(), unpack_reason = $2, updated_at = now(), version = version + 1
        WHERE outbound_order_id = $1 AND status = 'closed'`,
      [order.id, `OMS ${reason}`],
    );
    await m.query(
      `UPDATE wms.outbound_orders SET status = 'cancelled', closed_at = now(), closed_reason = $2,
              updated_at = now(), version = version + 1 WHERE id = $1`,
      [order.id, `oms_${reason}`],
    );
    await this.refreshCancelFlag(m, order.id);
    return { outcome: 'cancelled', unpack: closed.length };
  }

  // ---------------------------------------------------------------- internals
  orderName(order: { order_no: string | null; order_id: string }): string {
    return order.order_no ?? order.order_id;
  }

  /** Order by OMS order id, outbound order uuid or (floor) a tote code it was picked into. */
  async findOrder(m: EntityManager, ctx: Ctx, ref: string, lock = false): Promise<OrderRow> {
    const select = `SELECT o.id, o.order_id, o.order_no, o.location_id, l.code AS location_code, o.status, o.wave_id,
        o.courier_account_id, o.lines, o.flagged_at, o.put_back_at
      FROM wms.outbound_orders o JOIN wms.locations l ON l.id = o.location_id`;
    let [order] = await m.query(
      `${select} WHERE o.organisation_id = $1 AND (o.order_id = $2 OR o.id::text = $2)${lock ? ' FOR UPDATE OF o' : ''}`,
      [ctx.organisationId, ref],
    );
    if (!order) {
      // A tote: its order (single / cluster slot) or the first order still to pack (batch list).
      [order] = await m.query(
        `${select} JOIN wms.picklist_lines x ON x.outbound_order_id = o.id
           JOIN wms.totes t ON t.current_picklist_id = x.picklist_id
          WHERE o.organisation_id = $1 AND t.code = upper($2) AND ($3::uuid[] IS NULL OR t.location_id = ANY($3))
            AND (t.current_order_id IS NULL OR t.current_order_id = o.order_id)
          ORDER BY (o.status = ANY($4)) DESC, o.order_id LIMIT 1`,
        [ctx.organisationId, ref, scopedLocations(ctx), PACKABLE],
      );
      if (order && lock)
        [order] = await m.query(`${select} WHERE o.id = $1 FOR UPDATE OF o`, [order.id]);
    }
    if (!order) throw new NotFoundException(`Order ${ref} is not on the outbound list`);
    assertLocationInScope(ctx, order.location_id);
    return order;
  }

  private assertPackable(order: OrderRow): void {
    if (!PACKABLE.includes(order.status))
      throw new WmsError(
        'ORDER_NOT_READY',
        `Order ${this.orderName(order)} is ${order.status.replace(/_/g, ' ')}: only picked orders are packed`,
      );
  }

  private assertOpen(pkg: PackageRow): void {
    if (pkg.status !== 'open')
      throw new WmsError('INVALID_STATUS', `Package ${pkg.ref} is ${pkg.status}, not open`);
  }

  async lockPackage(m: EntityManager, ctx: Ctx, id: string): Promise<PackageRow> {
    const [pkg] = await m.query(
      `SELECT id, ref, location_id, outbound_order_id, order_id, package_no, status, tare_g, weight_g, weight_status,
              photo_file_ids, label_printed_at, label_stale, awb, unpack_required_at
         FROM wms.packages WHERE id = $1 AND organisation_id = $2 FOR UPDATE`,
      [id, ctx.organisationId],
    );
    if (!pkg) throw new NotFoundException(`Package ${id} not found`);
    assertLocationInScope(ctx, pkg.location_id);
    return pkg;
  }

  /** Picked units of the order per line, SKU, batch and bin, less what packages hold. */
  async pool(m: EntityManager, order: Pick<OrderRow, 'id' | 'lines'>) {
    const rows: {
      orderLineId: string;
      skuId: string;
      batchId: string | null;
      binId: string;
      picked: number;
      packed: number;
    }[] = await m.query(
      `WITH picked AS (
           SELECT order_line_id, sku_id, batch_id, bin_id, sum(qty_picked) AS qty FROM wms.picklist_lines
            WHERE outbound_order_id = $1 AND qty_picked > 0 GROUP BY 1, 2, 3, 4),
         packed AS (
           SELECT pi.order_line_id, pi.sku_id, pi.batch_id, pi.bin_id, sum(pi.qty) AS qty
             FROM wms.package_items pi JOIN wms.packages p ON p.id = pi.package_id
            WHERE pi.outbound_order_id = $1 AND p.status <> 'unpacked' GROUP BY 1, 2, 3, 4)
         SELECT k.order_line_id AS "orderLineId", k.sku_id AS "skuId", k.batch_id AS "batchId", k.bin_id AS "binId",
                k.qty::float AS picked, coalesce(a.qty, 0)::float AS packed
           FROM picked k LEFT JOIN packed a ON a.order_line_id = k.order_line_id AND a.sku_id = k.sku_id
            AND a.batch_id IS NOT DISTINCT FROM k.batch_id AND a.bin_id = k.bin_id
          ORDER BY k.order_line_id, k.sku_id, k.bin_id`,
      [order.id],
    );
    return rows.map((r) => ({
      orderLineId: r.orderLineId,
      skuId: r.skuId,
      batchId: r.batchId,
      binId: r.binId,
      bundleSkuId:
        order.lines.find((l) => l.orderLineId === r.orderLineId && l.skuId === r.skuId)?.bundle
          ?.skuId ?? null,
      picked: r.picked,
      remaining: Math.max(r.picked - r.packed, 0),
    })) satisfies (PackPoolRow & { picked: number })[];
  }

  private async nameRows(m: EntityManager, rows: PackPoolRow[]) {
    const names: { kind: string; id: string; code: string }[] = await m.query(
      `SELECT 'sku' AS kind, id, code FROM wms.skus WHERE id = ANY($1)
       UNION ALL SELECT 'bin', id, code FROM wms.bins WHERE id = ANY($2)
       UNION ALL SELECT 'batch', id, batch_no FROM wms.batches WHERE id = ANY($3)`,
      [
        rows.map((r) => r.skuId),
        rows.map((r) => r.binId),
        rows.map((r) => r.batchId).filter((b) => !!b),
      ],
    );
    const name = (kind: string, id: string | null) =>
      (id && names.find((n) => n.kind === kind && n.id === id)?.code) || null;
    return rows.map((r) => ({
      skuId: r.skuId,
      skuCode: name('sku', r.skuId),
      batchId: r.batchId,
      batchNo: name('batch', r.batchId),
      binId: r.binId,
      binCode: name('bin', r.binId),
      qty: r.remaining,
    }));
  }

  private bundleLines(order: Pick<OrderRow, 'lines'>): BundleLine[] {
    const map = new Map<string, BundleLine>();
    for (const l of order.lines) {
      if (!l.bundle) continue;
      const key = `${l.orderLineId}|${l.bundle.skuId}`;
      const b = map.get(key) ?? {
        orderLineId: l.orderLineId,
        bundleSkuId: l.bundle.skuId,
        bundleCode: l.bundle.skuCode,
        components: [],
      };
      b.components.push({ skuId: l.skuId, perUnit: l.bundle.perUnit });
      map.set(key, b);
    }
    return [...map.values()];
  }

  /** Before a label prints (or the package closes): items, whole bundles, weight, photo. */
  private async assertReadyToSeal(m: EntityManager, pkg: PackageRow, order: OrderRow) {
    const items: { orderLineId: string; skuId: string; qty: number }[] = await m.query(
      `SELECT order_line_id AS "orderLineId", sku_id AS "skuId", qty::float AS qty FROM wms.package_items WHERE package_id = $1`,
      [pkg.id],
    );
    if (items.length === 0) throw new BadRequestException(`Package ${pkg.ref} is empty`);
    const missing = incompleteBundles(items, this.bundleLines(order));
    if (missing.length) throw new WmsError('BUNDLE_INCOMPLETE', missing.join('; '));
    const [p] = await m.query(
      `SELECT weight_status, weight_g, expected_weight_min_g AS min, expected_weight_max_g AS max FROM wms.packages WHERE id = $1`,
      [pkg.id],
    );
    if (p.weight_status === 'pending')
      throw new BadRequestException(`Weigh package ${pkg.ref} before printing its label`);
    if (!PRINTABLE_WEIGHT.includes(p.weight_status))
      throw new WmsError(
        'WEIGHT_OUT_OF_TOLERANCE',
        `Package ${pkg.ref} weighs ${p.weight_g} g, expected ${p.min}–${p.max} g: a supervisor must override`,
      );
    const settings = await this.settings(m, pkg.location_id);
    const [{ photos }] = await m.query(
      `SELECT cardinality(photo_file_ids)::int AS photos FROM wms.packages WHERE id = $1`,
      [pkg.id],
    );
    if (settings.photoRequired && photos === 0)
      throw new WmsError('PHOTO_REQUIRED', `Take the photo of sealed package ${pkg.ref} first`);
  }

  async settings(m: EntityManager, locationId: string) {
    const [s] = await m.query(
      `SELECT coalesce(weight_tolerance_pct, 5)::float AS pct, coalesce(pack_photo_required, true) AS photo
         FROM wms.warehouse_profiles WHERE location_id = $1`,
      [locationId],
    );
    return { weightTolerancePct: s?.pct ?? 5, photoRequired: s?.photo ?? true };
  }

  /** Recomputes the expected window and weight status after items, box or weight change. */
  private async refreshWeight(m: EntityManager, packageId: string, locationId: string) {
    const [p] = await m.query(
      `SELECT tare_g, weight_g, weight_status FROM wms.packages WHERE id = $1`,
      [packageId],
    );
    const items: { qty: number; unitWeightG: number | null }[] = await m.query(
      `SELECT pi.qty::float AS qty, s.weight_g AS "unitWeightG" FROM wms.package_items pi JOIN wms.skus s ON s.id = pi.sku_id
        WHERE pi.package_id = $1`,
      [packageId],
    );
    const settings = await this.settings(m, locationId);
    const window = items.length
      ? expectedWeight(items, p.tare_g, settings.weightTolerancePct)
      : null;
    const status = items.length ? weightStatus(p.weight_g, window) : 'pending';
    await m.query(
      `UPDATE wms.packages SET expected_weight_g = $2, expected_weight_min_g = $3, expected_weight_max_g = $4,
              weight_status = $5, weight_override_by = NULL, weight_override_reason = NULL, weight_override_note = NULL,
              weight_override_at = NULL WHERE id = $1`,
      [packageId, window?.expected ?? null, window?.min ?? null, window?.max ?? null, status],
    );
  }

  /** A change after the label printed makes that label stale (it shows weight and box). */
  private async touch(m: EntityManager, pkg: PackageRow, ctx: Ctx) {
    await m.query(
      `UPDATE wms.packages SET label_stale = label_printed_at IS NOT NULL, updated_by = $2, updated_at = now(),
              version = version + 1 WHERE id = $1`,
      [pkg.id, ctx.actor.userId],
    );
  }

  /** "k of N": N = the order's live packages; labels printed with another N go stale. */
  private async renumber(m: EntityManager, outboundOrderId: string) {
    await m.query(
      `UPDATE wms.packages p SET package_count = x.n,
              label_stale = p.label_stale OR (p.label_printed_at IS NOT NULL AND p.package_count <> x.n AND p.status IN ('open', 'closed'))
         FROM (SELECT count(*)::int AS n FROM wms.packages WHERE outbound_order_id = $1 AND status <> 'unpacked') x
        WHERE p.outbound_order_id = $1 AND p.status <> 'unpacked' AND x.n >= p.package_no`,
      [outboundOrderId],
    );
  }

  /** After a close: the order is `packed` once every picked unit is sealed; totes and wave roll up. */
  private async rollUpPacked(m: EntityManager, order: OrderRow): Promise<boolean> {
    const pool = await this.pool(m, order);
    const [{ open, unsealed }] = await m.query(
      `SELECT count(*) FILTER (WHERE p.status = 'open')::int AS open,
              coalesce(sum(pi.qty) FILTER (WHERE p.status = 'open'), 0)::float AS unsealed
         FROM wms.packages p LEFT JOIN wms.package_items pi ON pi.package_id = p.id WHERE p.outbound_order_id = $1`,
      [order.id],
    );
    const left = pool.reduce((s, r) => s + r.remaining, 0) + unsealed;
    if (open > 0 || left > EPS) return false;
    await m.query(
      `UPDATE wms.outbound_orders SET status = 'packed', packed_at = now(), updated_at = now(), version = version + 1
        WHERE id = $1`,
      [order.id],
    );
    await m.query(
      `UPDATE wms.totes t SET status = 'available', current_picklist_id = NULL, current_order_id = NULL,
              updated_at = now(), version = version + 1
        WHERE t.current_picklist_id IN (SELECT DISTINCT picklist_id FROM wms.picklist_lines WHERE outbound_order_id = $1)
          AND (t.current_order_id = $2 OR (t.current_order_id IS NULL AND NOT EXISTS (
                SELECT 1 FROM wms.picklist_lines x JOIN wms.outbound_orders o ON o.id = x.outbound_order_id
                 WHERE x.picklist_id = t.current_picklist_id
                   AND o.status NOT IN ('packed', 'dispatched', 'cancelled', 'returned_to_oms'))))`,
      [order.id, order.order_id],
    );
    if (order.wave_id) await this.rollUpWave(m, order.wave_id);
    return true;
  }

  /** A wave is complete once none of its orders is still being picked or packed. */
  async rollUpWave(m: EntityManager, waveId: string) {
    await m.query(
      `UPDATE wms.waves w SET status = 'complete', completed_at = now(), updated_at = now(), version = version + 1
        WHERE w.id = $1 AND w.status IN ('released', 'picking', 'picked', 'packing')
          AND NOT EXISTS (SELECT 1 FROM wms.outbound_orders o WHERE o.wave_id = w.id
                           AND o.status NOT IN ('packed', 'dispatched', 'cancelled', 'returned_to_oms'))
          AND NOT EXISTS (SELECT 1 FROM wms.picklists p WHERE p.wave_id = w.id AND p.status NOT IN ('completed', 'cancelled'))`,
      [waveId],
    );
  }

  /** Reservations of a cancelled order's lines for these SKUs end (released). */
  private async endReservations(
    m: EntityManager,
    ctx: Ctx,
    order: OrderRow,
    skuIds: string[],
    reason: string,
  ) {
    await m.query(
      `UPDATE wms.reservations SET status = 'released', released_at = now(), release_reason = $4,
              updated_by = $5, updated_at = now(), version = version + 1
        WHERE organisation_id = $1 AND owner_kind = 'order_line' AND owner_id = ANY($2) AND sku_id = ANY($3)
          AND status = 'picked'`,
      [
        ctx.organisationId,
        order.lines.map((l) => l.orderLineId),
        [...new Set(skuIds)],
        reason,
        ctx.actor.userId,
      ],
    );
  }

  /** Keeps a cancelled order's flag in step with what is left to unpack or put back. */
  private async refreshCancelFlag(m: EntityManager, outboundOrderId: string) {
    const [o] = await m.query(
      `SELECT o.id, o.lines, o.put_back_at,
              (SELECT count(*)::int FROM wms.packages p WHERE p.outbound_order_id = o.id AND p.status = 'closed'
                  AND p.unpack_required_at IS NOT NULL) AS unpack
         FROM wms.outbound_orders o WHERE o.id = $1`,
      [outboundOrderId],
    );
    const loose = o.put_back_at
      ? 0
      : (await this.pool(m, { id: o.id, lines: o.lines })).reduce((s, r) => s + r.remaining, 0);
    const parts: string[] = [];
    if (o.unpack > 0) parts.push(`unpack ${o.unpack} package(s)`);
    if (loose > EPS) parts.push(`put back ${loose} picked unit(s)`);
    await m.query(
      `UPDATE wms.outbound_orders SET flagged_at = CASE WHEN $2::text IS NULL THEN NULL ELSE coalesce(flagged_at, now()) END,
              flag_reason = $2, updated_at = now() WHERE id = $1`,
      [outboundOrderId, parts.length ? `Cancelled by OMS: ${parts.join(', ')}` : null],
    );
  }

  private async packagesOfOrder(m: EntityManager, outboundOrderId: string): Promise<PackageView[]> {
    const rows: PackageView[] = await m.query(
      `${PACKAGE_SELECT} WHERE p.outbound_order_id = $1 ORDER BY p.package_no`,
      [outboundOrderId],
    );
    const items: (Record<string, unknown> & { packageId: string })[] = rows.length
      ? await m.query(
          `${ITEM_SELECT} WHERE pi.package_id = ANY($1) ORDER BY pi.created_at, pi.id`,
          [rows.map((r) => r.id)],
        )
      : [];
    return rows.map((r) => ({ ...r, items: items.filter((i) => i.packageId === r.id) }));
  }

  private async assertStation(m: EntityManager, ctx: Ctx, locationId: string, stationId: string) {
    const [st] = await m.query(
      `SELECT id FROM wms.stations WHERE id = $1 AND location_id = $2 AND organisation_id = $3 AND status = 'active'`,
      [stationId, locationId, ctx.organisationId],
    );
    if (!st) throw new NotFoundException('Packing station not found at this warehouse');
  }

  private async boxDims(
    m: EntityManager,
    ctx: Ctx,
    locationId: string,
    dto: { boxPresetId?: string; lengthMm?: number; widthMm?: number; heightMm?: number },
  ) {
    if (dto.boxPresetId) {
      const [box] = await m.query(
        `SELECT id, length_mm, width_mm, height_mm, tare_g FROM wms.box_presets
          WHERE id = $1 AND organisation_id = $2 AND (location_id IS NULL OR location_id = $3) AND is_active`,
        [dto.boxPresetId, ctx.organisationId, locationId],
      );
      if (!box) throw new NotFoundException('Box not found at this warehouse');
      return {
        boxPresetId: box.id as string,
        lengthMm: box.length_mm as number,
        widthMm: box.width_mm as number,
        heightMm: box.height_mm as number,
        tareG: box.tare_g as number,
      };
    }
    const dims = [dto.lengthMm, dto.widthMm, dto.heightMm];
    if (dims.some((d) => d != null) && dims.some((d) => d == null))
      throw new BadRequestException('Give length, width and height together');
    return {
      boxPresetId: null,
      lengthMm: dto.lengthMm ?? null,
      widthMm: dto.widthMm ?? null,
      heightMm: dto.heightMm ?? null,
      tareG: 0,
    };
  }

  /** Scanned code → SKU, qty (× pack size), batch and serial (GS1 AIs 10 / 21). */
  private async resolveScan(m: EntityManager, ctx: Ctx, dto: PackItemDto) {
    if (!dto.skuId && !dto.barcode)
      throw new BadRequestException('Scan the item (barcode or skuId)');
    let sku:
      { id: string; code: string; batchTracked: boolean; serialCaptured: boolean } | undefined;
    let qtyPer = 1;
    let gs1Batch: string | undefined;
    let gs1Serial: string | undefined;
    const select = `s.id, s.code, s.is_batch_tracked AS "batchTracked", s.is_serial_captured AS "serialCaptured"`;
    if (dto.skuId && !dto.barcode) {
      [sku] = await m.query(
        `SELECT ${select} FROM wms.skus s WHERE s.id = $1 AND s.organisation_id = $2`,
        [dto.skuId, ctx.organisationId],
      );
    } else {
      const read = readBarcode(dto.barcode!);
      gs1Batch = read.gs1?.batch;
      gs1Serial = read.gs1?.serial;
      const [hit] = await m.query(
        `SELECT ${select}, b.qty_per AS "qtyPer" FROM wms.sku_barcodes b JOIN wms.skus s ON s.id = b.sku_id
          WHERE b.organisation_id = $1 AND b.barcode = ANY($2) ORDER BY array_position($2::text[], b.barcode) LIMIT 1`,
        [ctx.organisationId, read.candidates],
      );
      if (hit) {
        sku = hit;
        qtyPer = Number(hit.qtyPer) || 1;
      } else
        [sku] = await m.query(
          `SELECT ${select} FROM wms.skus s WHERE s.organisation_id = $1 AND s.code = upper($2)`,
          [ctx.organisationId, read.raw],
        );
    }
    if (!sku) throw new WmsError('WRONG_SKU', `Unknown item ${dto.barcode ?? dto.skuId}`);
    if (dto.skuId && dto.barcode && sku.id !== dto.skuId)
      throw new WmsError('WRONG_SKU', `${dto.barcode} is ${sku.code}, not the item expected`);
    let batchId: string | null = dto.batchId ?? null;
    const batchNo = dto.batchNo ?? gs1Batch;
    if (!batchId && batchNo && sku.batchTracked) {
      const [b] = await m.query(`SELECT id FROM wms.batches WHERE sku_id = $1 AND batch_no = $2`, [
        sku.id,
        batchNo,
      ]);
      if (!b)
        throw new WmsError(
          'WRONG_BATCH',
          `Batch ${batchNo} of ${sku.code} was not picked for this order`,
        );
      batchId = b.id;
    }
    const serials = dto.serials ?? (gs1Serial ? [gs1Serial] : []);
    return {
      skuId: sku.id,
      skuCode: sku.code,
      batchTracked: sku.batchTracked,
      serialCaptured: sku.serialCaptured,
      batchId,
      qty: (dto.qty ?? 1) * qtyPer,
      serials,
    };
  }

  private async prior(m: EntityManager, ctx: Ctx, clientEventId?: string) {
    if (!clientEventId) return null;
    const [row] = await m.query(
      `SELECT result FROM wms.idempotency_keys WHERE client_event_id = $1 AND organisation_id = $2`,
      [clientEventId, ctx.organisationId],
    );
    return row?.result ? (row.result as Record<string, unknown>) : null;
  }
}

const QUEUE_COLUMNS = `o.id, o.order_id AS "orderId", o.order_no AS "orderNo", o.location_id AS "locationId",
  l.code AS "locationCode", o.status, o.courier_account_id AS "courierAccountId", o.channel_id AS "channelId",
  o.cutoff_at AS "cutoffAt", (o.cutoff_at IS NOT NULL AND o.cutoff_at < now()) AS "cutoffMissed", o.priority,
  o.wave_id AS "waveId", w.wave_no AS "waveNo", o.line_count AS "lineCount",
  (SELECT coalesce(sum(x.qty_picked), 0) FROM wms.picklist_lines x WHERE x.outbound_order_id = o.id)::float AS "unitsPicked",
  (SELECT coalesce(sum(pi.qty), 0) FROM wms.package_items pi JOIN wms.packages p ON p.id = pi.package_id
    WHERE pi.outbound_order_id = o.id AND p.status <> 'unpacked')::float AS "unitsPacked",
  (SELECT count(*) FROM wms.packages p WHERE p.outbound_order_id = o.id AND p.status <> 'unpacked')::int AS "packageCount",
  (SELECT p.id FROM wms.packages p WHERE p.outbound_order_id = o.id AND p.status = 'open') AS "openPackageId",
  coalesce((SELECT array_agg(DISTINCT t.code ORDER BY t.code) FROM wms.totes t
             JOIN wms.picklist_lines x ON x.picklist_id = t.current_picklist_id
            WHERE x.outbound_order_id = o.id AND (t.current_order_id IS NULL OR t.current_order_id = o.order_id)),
           '{}') AS "toteCodes",
  EXISTS (SELECT 1 FROM jsonb_array_elements(o.lines) e WHERE e ? 'bundle') AS "hasBundle",
  o.flagged_at AS "flaggedAt", o.flag_reason AS "flagReason", o.updated_at AS "updatedAt"`;
