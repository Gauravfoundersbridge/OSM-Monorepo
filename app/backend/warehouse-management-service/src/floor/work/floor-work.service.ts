import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  WMS_FLOOR_POLICY,
  WMS_MIN_WEIGHT_TOLERANCE_G,
  WMS_RETURN_GRADE_RULES,
  WmsPermission,
} from '@oms/shared-types';
import { DataSource } from 'typeorm';
import { AuditService } from '../../audit/audit.service';
import { Ctx } from '../../common/request-context';
import { CountsService } from '../../counts/counts.service';
import { PackingService } from '../../outbound/packing.service';
import { ReturnsService } from '../../returns/returns.service';
import { PickingService } from '../../outbound/picking.service';
import { LabelTemplate } from '../../setup/entities/label-template.entity';
import { FloorDeviceCtx, FloorSessionCtx } from '../floor-context';
import { LabelContent, LabelKind, renderPdf, renderZpl } from '../labels/labels';
import { readBarcode } from '../lookup/barcode';
import {
  BootstrapQuery,
  ClaimDto,
  FloorTaskKind,
  HeartbeatDto,
  PrintDto,
  ReleaseDto,
  TasksQuery,
} from './floor-work.dto';

/** Permission a user needs to see and claim each kind of floor task. */
export const TASK_PERMISSION: Record<FloorTaskKind, WmsPermission> = {
  receive: 'wms.inbound.receive',
  qc: 'wms.inbound.qc',
  putaway: 'wms.putaway.execute',
  pick: 'wms.picking.execute',
  pack: 'wms.packing.execute',
  dispatch: 'wms.dispatch.scan',
  count: 'wms.counts.execute',
  return: 'wms.returns.grade',
};

export interface FloorTask {
  kind: FloorTaskKind;
  id: string;
  /** What the screen shows: GRN number, expectation number, label number, pick list number. */
  ref: string;
  title: string;
  detail: string;
  qty: number | null;
  /** False when the task closed since `since` (the app drops it). */
  open: boolean;
  claimedBy: { userId: string; deviceId: string; mine: boolean } | null;
  updatedAt: string;
}

export const floorCtx = (device: FloorDeviceCtx, session: FloorSessionCtx): Ctx => ({
  organisationId: device.organisationId,
  actor: session.actor,
});

/**
 * Floor work API (P6-BE-03, 05, 06): bootstrap, task queues, claims, heartbeat, lookup and
 * printing. Everything is pinned to the device's warehouse; valuation is never returned.
 */
@Injectable()
export class FloorWorkService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly audit: AuditService,
    private readonly picking: PickingService,
    private readonly packing: PackingService,
    private readonly counts: CountsService,
    private readonly returns: ReturnsService,
  ) {}

  // ---------------------------------------------------------------- bootstrap
  async bootstrap(device: FloorDeviceCtx, session: FloorSessionCtx, q: BootstrapQuery) {
    if (q.location_id && q.location_id !== device.locationId)
      throw new ForbiddenException('This device belongs to another warehouse');
    const org = device.organisationId;
    const since = q.since ?? '1970-01-01T00:00:00Z';
    const [location] = (await this.dataSource.query(
      `SELECT id, code, name, timezone FROM wms.locations WHERE id = $1 AND organisation_id = $2`,
      [device.locationId, org],
    )) as Record<string, unknown>[];
    const skus = await this.dataSource.query(
      `SELECT s.id, s.code, s.name, s.uom, s.is_batch_tracked AS "isBatchTracked",
              s.is_expiry_tracked AS "isExpiryTracked", s.is_serial_captured AS "isSerialCaptured",
              s.status, s.updated_at AS "updatedAt",
              coalesce(json_agg(json_build_object('barcode', b.barcode, 'kind', b.kind, 'qtyPer', b.qty_per))
                FILTER (WHERE b.id IS NOT NULL), '[]') AS barcodes
         FROM wms.skus s LEFT JOIN wms.sku_barcodes b ON b.sku_id = s.id
        WHERE s.organisation_id = $1 AND s.updated_at > $2
        GROUP BY s.id ORDER BY s.code LIMIT 20000`,
      [org, since],
    );
    const bins = await this.dataSource.query(
      `SELECT b.id, b.code, b.barcode, z.code AS zone, z.kind AS "zoneKind", b.status,
              b.is_pickable AS "isPickable", b.pick_sequence AS "pickSequence", b.updated_at AS "updatedAt"
         FROM wms.bins b JOIN wms.zones z ON z.id = b.zone_id
        WHERE b.location_id = $1 AND b.updated_at > $2 ORDER BY b.pick_sequence, b.code LIMIT 20000`,
      [device.locationId, since],
    );
    const reasons = await this.dataSource.query(
      `SELECT kind, code, label, requires_photo AS "requiresPhoto" FROM wms.reason_codes
        WHERE organisation_id = $1 AND is_active ORDER BY kind, code`,
      [org],
    );
    const packing = await this.packingSetup(device);
    const returns = {
      gradeRules: WMS_RETURN_GRADE_RULES,
      suggestions: await this.returns.zoneSuggestions(this.dataSource.manager, device.locationId),
    };
    return {
      serverTime: new Date().toISOString(),
      location,
      packing,
      returns,
      device: { deviceId: device.deviceId, label: device.label, stationId: device.stationId },
      user: {
        userId: session.actor.userId,
        displayName: session.actor.displayName,
        permissions: session.actor.permissions,
      },
      policy: WMS_FLOOR_POLICY,
      masters: { full: !q.since, skus, bins, reasons },
      tasks: await this.tasks(device, session, {}),
    };
  }

  // ---------------------------------------------------------------- tasks
  /** Open tasks the user may do, or every task changed since `since` (closed ones `open: false`). */
  async tasks(
    device: FloorDeviceCtx,
    session: FloorSessionCtx,
    q: TasksQuery,
  ): Promise<FloorTask[]> {
    const kinds = (Object.keys(TASK_PERMISSION) as FloorTaskKind[]).filter(
      (k) => (!q.kind || q.kind === k) && session.actor.permissions.includes(TASK_PERMISSION[k]),
    );
    const params = [device.organisationId, device.locationId, q.since ?? null];
    const parts: string[] = [];
    if (kinds.includes('receive'))
      parts.push(
        `SELECT 'receive' AS kind, g.id, g.grn_no AS ref, coalesce(g.vendor_name, 'Receipt') AS title,
                g.status AS detail, NULL::numeric AS qty, g.status IN ('open','counting') AS open, g.updated_at
           FROM wms.grns g WHERE g.organisation_id = $1 AND g.location_id = $2
            AND ($3::timestamptz IS NULL AND g.status IN ('open','counting') OR g.updated_at > $3)`,
        `SELECT 'receive', e.id, e.expectation_no, coalesce(e.vendor_name, e.reference_no),
                'expected ' || e.expected_on::text, NULL::numeric,
                e.status IN ('expected','overdue','partially_received')
                  AND NOT EXISTS (SELECT 1 FROM wms.grns g2 WHERE g2.expectation_id = e.id AND g2.status IN ('open','counting')),
                e.updated_at
           FROM wms.inbound_expectations e WHERE e.organisation_id = $1 AND e.location_id = $2
            AND ($3::timestamptz IS NULL AND e.status IN ('expected','overdue','partially_received')
                 AND NOT EXISTS (SELECT 1 FROM wms.grns g2 WHERE g2.expectation_id = e.id AND g2.status IN ('open','counting'))
                 OR e.updated_at > $3)`,
      );
    if (kinds.includes('qc'))
      parts.push(
        `SELECT 'qc' AS kind, l.id, g.grn_no || '/' || l.line_no AS ref, s.code || ' · ' || s.name AS title,
                coalesce(l.batch_no, '') AS detail, l.received_qty AS qty, l.qc_status = 'pending' AS open, l.updated_at
           FROM wms.grn_lines l JOIN wms.grns g ON g.id = l.grn_id JOIN wms.skus s ON s.id = l.sku_id
          WHERE l.organisation_id = $1 AND g.location_id = $2
            AND ($3::timestamptz IS NULL AND l.qc_status = 'pending' OR l.updated_at > $3)`,
      );
    if (kinds.includes('putaway'))
      parts.push(
        `SELECT 'putaway' AS kind, t.id, t.label_no AS ref, s.code || ' · ' || s.name AS title,
                coalesce('to ' || sb.code, 'no suggestion') AS detail, t.qty - t.qty_done AS qty,
                t.status IN ('open','in_progress') AND (t.assigned_to IS NULL OR t.assigned_to = $4) AS open,
                t.updated_at
           FROM wms.putaway_tasks t JOIN wms.skus s ON s.id = t.sku_id
           LEFT JOIN wms.bins sb ON sb.id = t.suggested_bin_id
          WHERE t.organisation_id = $1 AND t.location_id = $2
            AND ($3::timestamptz IS NULL AND t.status IN ('open','in_progress') OR t.updated_at > $3)`,
      );
    if (kinds.includes('pick'))
      // Pick lists (P7-FL-01): open, assigned or started lists nobody else holds. Title says
      // the mode and size; detail the wave; qty the units still to pick.
      parts.push(
        `SELECT 'pick' AS kind, p.id, p.picklist_no AS ref,
                initcap(p.kind) || ' pick · ' || p.order_count || ' order(s)' AS title,
                w.wave_no || ' · ' || (SELECT count(DISTINCT x.bin_id) FROM wms.picklist_lines x WHERE x.picklist_id = p.id) || ' bin(s)' AS detail,
                (SELECT coalesce(sum(x.qty_to_pick - x.qty_picked - x.qty_short), 0) FROM wms.picklist_lines x
                  WHERE x.picklist_id = p.id AND x.status = 'open') AS qty,
                p.status IN ('open','assigned','in_progress') AND (p.assigned_to IS NULL OR p.assigned_to = $4) AS open,
                p.updated_at
           FROM wms.picklists p JOIN wms.waves w ON w.id = p.wave_id
          WHERE p.organisation_id = $1 AND p.location_id = $2
            AND ($3::timestamptz IS NULL AND p.status IN ('open','assigned','in_progress') OR p.updated_at > $3)`,
      );
    if (kinds.includes('pack'))
      // Orders to pack (P8-FL-01): picked or being packed; qty = picked units not yet packed.
      parts.push(
        `SELECT 'pack' AS kind, o.id, coalesce(o.order_no, o.order_id) AS ref,
                o.line_count || ' line(s) · ' || coalesce(o.courier_account_id, 'no courier') AS title,
                coalesce((SELECT string_agg(DISTINCT t.code, ', ') FROM wms.totes t
                           JOIN wms.picklist_lines x ON x.picklist_id = t.current_picklist_id
                          WHERE x.outbound_order_id = o.id AND (t.current_order_id IS NULL OR t.current_order_id = o.order_id)),
                         o.status) AS detail,
                (SELECT coalesce(sum(x.qty_picked), 0) FROM wms.picklist_lines x WHERE x.outbound_order_id = o.id)
                  - (SELECT coalesce(sum(pi.qty), 0) FROM wms.package_items pi JOIN wms.packages p ON p.id = pi.package_id
                      WHERE pi.outbound_order_id = o.id AND p.status <> 'unpacked') AS qty,
                o.status IN ('picked','packing') AS open, o.updated_at
           FROM wms.outbound_orders o WHERE o.organisation_id = $1 AND o.location_id = $2
            AND ($3::timestamptz IS NULL AND o.status IN ('picked','packing') OR o.updated_at > $3)`,
      );
    if (kinds.includes('dispatch'))
      // Courier manifests (P8-FL-01): open (scanning) or closed and waiting for the signature.
      parts.push(
        `SELECT 'dispatch' AS kind, m.id, m.manifest_no AS ref, m.courier_account_id AS title,
                (SELECT count(*) FROM wms.manifest_scans s WHERE s.manifest_id = m.id) || ' scanned · ' ||
                CASE WHEN m.status = 'open' THEN (SELECT count(*) FROM wms.packages p WHERE p.location_id = m.location_id
                       AND p.courier_account_id = m.courier_account_id AND p.status = 'closed' AND p.unpack_required_at IS NULL) || ' to scan'
                     ELSE 'waiting for signature' END AS detail,
                CASE WHEN m.status = 'open' THEN (SELECT count(*) FROM wms.packages p WHERE p.location_id = m.location_id
                       AND p.courier_account_id = m.courier_account_id AND p.status = 'closed' AND p.unpack_required_at IS NULL)
                     ELSE 0 END AS qty,
                m.status IN ('open','closed') AS open, m.updated_at
           FROM wms.manifests m WHERE m.organisation_id = $1 AND m.location_id = $2
            AND ($3::timestamptz IS NULL AND m.status IN ('open','closed') OR m.updated_at > $3)`,
      );
    if (kinds.includes('count'))
      // Count tasks (P9-FL-01): open, or in progress and mine; never the detail of a blind count.
      parts.push(
        `SELECT 'count' AS kind, c.id, c.task_no AS ref, b.code AS title,
                CASE WHEN c.blind THEN 'blind' ELSE 'informed' END
                  || CASE WHEN c.recount_of IS NOT NULL THEN ' · recount' ELSE '' END AS detail,
                NULL::numeric AS qty,
                c.status IN ('open','in_progress') AND (c.assigned_to IS NULL OR c.assigned_to = $4) AS open,
                c.updated_at
           FROM wms.count_tasks c JOIN wms.bins b ON b.id = c.bin_id
          WHERE c.organisation_id = $1 AND c.location_id = $2
            AND ($3::timestamptz IS NULL AND c.status IN ('open','in_progress') OR c.updated_at > $3)`,
      );
    if (kinds.includes('return'))
      // Expected returns and RTOs (P9-FL-01): ref = AWB to scan; qty = units expected.
      parts.push(
        `SELECT 'return' AS kind, e.id, coalesce(e.awb, e.order_no, e.order_id) AS ref,
                coalesce(e.order_no, e.order_id) || CASE e.kind WHEN 'rto' THEN ' · RTO' ELSE ' · Return' END AS title,
                jsonb_array_length(e.lines) || ' line(s)' AS detail,
                (SELECT coalesce(sum((x->>'qty')::numeric), 0) FROM jsonb_array_elements(e.lines) x) AS qty,
                e.status = 'expected' AS open, e.updated_at
           FROM wms.expected_returns e WHERE e.organisation_id = $1 AND e.location_id = $2
            AND ($3::timestamptz IS NULL AND e.status = 'expected' OR e.updated_at > $3)`,
      );
    if (!parts.length) return [];
    if (kinds.includes('putaway') || kinds.includes('pick') || kinds.includes('count'))
      params.push(session.actor.userId);
    const rows = (await this.dataSource.query(
      `SELECT * FROM (${parts.join(' UNION ALL ')}) t ORDER BY updated_at LIMIT 1000`,
      params,
    )) as {
      kind: FloorTaskKind;
      id: string;
      ref: string;
      title: string;
      detail: string;
      qty: string | null;
      open: boolean;
      updated_at: Date;
    }[];
    const claims = await this.openClaims(
      device.organisationId,
      rows.map((r) => r.id),
    );
    return rows.map((r) => {
      const claim = claims.get(`${r.kind}|${r.id}`);
      return {
        kind: r.kind,
        id: r.id,
        ref: r.ref,
        title: r.title,
        detail: r.detail,
        qty: r.qty === null ? null : Number(r.qty),
        open: r.open,
        claimedBy: claim
          ? {
              userId: claim.user_id,
              deviceId: claim.device_id,
              mine: claim.user_id === session.userId,
            }
          : null,
        updatedAt: new Date(r.updated_at).toISOString(),
      };
    });
  }

  private async openClaims(organisationId: string, ids: string[]) {
    if (!ids.length) return new Map<string, { user_id: string; device_id: string }>();
    const rows = (await this.dataSource.query(
      `SELECT task_kind, task_id, user_id, device_id FROM wms.floor_task_claims
        WHERE organisation_id = $1 AND task_id = ANY($2) AND released_at IS NULL`,
      [organisationId, ids],
    )) as { task_kind: string; task_id: string; user_id: string; device_id: string }[];
    return new Map(rows.map((r) => [`${r.task_kind}|${r.task_id}`, r]));
  }

  /** Is this task open, at this warehouse, and one the user may do? */
  private async assertTask(device: FloorDeviceCtx, session: FloorSessionCtx, dto: ClaimDto) {
    if (!session.actor.permissions.includes(TASK_PERMISSION[dto.taskKind]))
      throw new ForbiddenException(`Your role cannot take ${dto.taskKind} tasks`);
    const open = (await this.tasks(device, session, { kind: dto.taskKind })).find(
      (t) => t.id === dto.taskId,
    );
    if (!open) throw new NotFoundException(`No open ${dto.taskKind} task ${dto.taskId} here`);
  }

  /**
   * First server-accepted claim wins (§7.9): the partial unique index on open claims decides
   * races. Claiming a task you already hold is a no-op.
   */
  async claim(device: FloorDeviceCtx, session: FloorSessionCtx, dto: ClaimDto) {
    await this.assertTask(device, session, dto);
    const claimed = await this.insertClaim(device, session, dto);
    if (dto.taskKind === 'count')
      try {
        // A count task is assigned to whoever claims it (a recount never to the first counter).
        await this.counts.claim(floorCtx(device, session), dto.taskId);
      } catch (error) {
        await this.release(device, session, { ...dto, reason: 'problem' });
        throw error;
      }
    if (dto.taskKind === 'pick')
      try {
        // A pick list is assigned to whoever claims it (same rules as the web "Take").
        await this.picking.assign(floorCtx(device, session), dto.taskId, {});
      } catch (error) {
        await this.release(device, session, { ...dto, reason: 'problem' });
        throw error;
      }
    return claimed;
  }

  private async insertClaim(device: FloorDeviceCtx, session: FloorSessionCtx, dto: ClaimDto) {
    try {
      return await this.dataSource.transaction(async (m) => {
        const [held] = (await m.query(
          `SELECT id, user_id, claimed_at FROM wms.floor_task_claims
            WHERE task_kind = $1 AND task_id = $2 AND released_at IS NULL FOR UPDATE`,
          [dto.taskKind, dto.taskId],
        )) as { id: string; user_id: string; claimed_at: Date }[];
        if (held && held.user_id === session.userId)
          return {
            claimed: true,
            claimId: held.id,
            claimedAt: new Date(held.claimed_at).toISOString(),
          };
        if (held) throw new ConflictException('TASK_CLAIMED: another user already took this task');
        const [row] = (await m.query(
          `INSERT INTO wms.floor_task_claims (organisation_id, location_id, task_kind, task_id, user_id, device_id)
           VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, claimed_at`,
          [
            device.organisationId,
            device.locationId,
            dto.taskKind,
            dto.taskId,
            session.userId,
            device.deviceId,
          ],
        )) as { id: string; claimed_at: Date }[];
        if (dto.taskKind === 'putaway')
          await m.query(
            `UPDATE wms.putaway_tasks SET assigned_to = $2, status = CASE WHEN status = 'open' THEN 'in_progress' ELSE status END,
                    started_at = coalesce(started_at, now()), updated_at = now(), version = version + 1
              WHERE id = $1 AND (assigned_to IS NULL OR assigned_to = $2)`,
            [dto.taskId, session.userId],
          );
        return {
          claimed: true,
          claimId: row.id,
          claimedAt: new Date(row.claimed_at).toISOString(),
        };
      });
    } catch (error) {
      if ((error as { code?: string }).code === '23505')
        throw new ConflictException('TASK_CLAIMED: another user already took this task');
      throw error;
    }
  }

  async release(device: FloorDeviceCtx, session: FloorSessionCtx, dto: ReleaseDto) {
    const rows = (await this.dataSource.query(
      `UPDATE wms.floor_task_claims SET released_at = now(), release_reason = $5
        WHERE organisation_id = $1 AND task_kind = $2 AND task_id = $3 AND user_id = $4 AND released_at IS NULL
        RETURNING id`,
      [device.organisationId, dto.taskKind, dto.taskId, session.userId, dto.reason ?? 'paused'],
    )) as [unknown[], number] | unknown[];
    const released = Array.isArray(rows[0]) ? (rows[0] as unknown[]).length : rows.length;
    // A paused pick list nobody has started goes back to the pool; a started one stays with
    // its picker (a supervisor can reassign it on the web).
    if (dto.taskKind === 'pick' && released && dto.reason !== 'done')
      await this.dataSource.query(
        `UPDATE wms.picklists SET assigned_to = NULL, status = 'open', updated_at = now(), version = version + 1
          WHERE id = $1 AND assigned_to = $2 AND status = 'assigned'`,
        [dto.taskId, session.userId],
      );
    if (dto.taskKind === 'putaway' && released && dto.reason !== 'done')
      await this.dataSource.query(
        `UPDATE wms.putaway_tasks SET assigned_to = NULL, status = CASE WHEN status = 'in_progress' AND qty_done = 0 THEN 'open' ELSE status END,
                updated_at = now(), version = version + 1
          WHERE id = $1 AND assigned_to = $2 AND status IN ('open','in_progress')`,
        [dto.taskId, session.userId],
      );
    if (dto.taskKind === 'count' && released && dto.reason !== 'done')
      await this.dataSource.query(
        `UPDATE wms.count_tasks SET assigned_to = NULL, status = 'open', updated_at = now(), version = version + 1
          WHERE id = $1 AND assigned_to = $2 AND status = 'in_progress'`,
        [dto.taskId, session.userId],
      );
    return { released: released > 0 };
  }

  /** Close any claims on tasks that are no longer open (after sync applied events). */
  async releaseFinished(organisationId: string): Promise<void> {
    await this.dataSource.query(
      `UPDATE wms.floor_task_claims c SET released_at = now(), release_reason = 'done'
        WHERE c.organisation_id = $1 AND c.released_at IS NULL AND (
          (c.task_kind = 'putaway' AND EXISTS (SELECT 1 FROM wms.putaway_tasks t WHERE t.id = c.task_id AND t.status IN ('done','cancelled','exception')))
          OR (c.task_kind = 'qc' AND EXISTS (SELECT 1 FROM wms.grn_lines l WHERE l.id = c.task_id AND l.qc_status <> 'pending'))
          OR (c.task_kind = 'receive' AND EXISTS (SELECT 1 FROM wms.grns g WHERE g.id = c.task_id AND g.status NOT IN ('open','counting')))
          OR (c.task_kind = 'pick' AND EXISTS (SELECT 1 FROM wms.picklists p WHERE p.id = c.task_id AND p.status IN ('completed','cancelled')))
          OR (c.task_kind = 'pack' AND EXISTS (SELECT 1 FROM wms.outbound_orders o WHERE o.id = c.task_id AND o.status NOT IN ('picked','packing')))
          OR (c.task_kind = 'dispatch' AND EXISTS (SELECT 1 FROM wms.manifests m WHERE m.id = c.task_id AND m.status = 'dispatched'))
          OR (c.task_kind = 'count' AND EXISTS (SELECT 1 FROM wms.count_tasks t WHERE t.id = c.task_id AND t.status NOT IN ('open','in_progress')))
          OR (c.task_kind = 'return' AND EXISTS (SELECT 1 FROM wms.expected_returns e WHERE e.id = c.task_id AND e.status <> 'expected')))`,
      [organisationId],
    );
  }

  // ---------------------------------------------------------------- pick lists (P7-FL-01)
  /**
   * A pick list with its lines, for the handheld to cache before it walks the path offline.
   * Only lists at the device's warehouse, for people who may pick.
   */
  async picklist(device: FloorDeviceCtx, session: FloorSessionCtx, id: string) {
    if (!session.actor.permissions.includes(TASK_PERMISSION.pick))
      throw new ForbiddenException('Your role cannot pick');
    const detail = await this.picking.get(floorCtx(device, session), id);
    if (detail.locationId !== device.locationId)
      throw new NotFoundException(`Pick list ${id} is not at this warehouse`);
    return detail;
  }

  /** Short-pick offer (§7.7): the same SKU and batch in the nearest other pickable bin. */
  async pickAlternatives(
    device: FloorDeviceCtx,
    session: FloorSessionCtx,
    id: string,
    lineId: string,
  ) {
    await this.picklist(device, session, id);
    return this.picking.alternatives(floorCtx(device, session), id, lineId);
  }

  // ---------------------------------------------------------------- counts and returns (P9-FL-01)
  /** A count task for the handheld to cache; expected quantities never shown for blind tasks. */
  async countTask(device: FloorDeviceCtx, session: FloorSessionCtx, id: string) {
    if (!session.actor.permissions.includes(TASK_PERMISSION.count))
      throw new ForbiddenException('Your role cannot count');
    const t = await this.counts.getTask(floorCtx(device, session), id, { floor: true });
    if (t.locationId !== device.locationId)
      throw new NotFoundException(`Count task ${id} is not at this warehouse`);
    return {
      id: t.id,
      taskNo: t.taskNo,
      status: t.status,
      binId: t.binId,
      binCode: t.binCode,
      blind: t.blind,
      recountOf: t.recountOf,
      tolerancePct: t.tolerancePct,
      expected: (
        t.expected as {
          skuId: string;
          skuCode: string;
          skuName: string;
          batchId: string | null;
          batchNo: string | null;
          expectedQty: number;
        }[]
      ).map((e) => (t.blind ? { ...e, expectedQty: undefined } : e)),
    };
  }

  /** The expected return for a scanned AWB / order at this warehouse, with suggested bins. */
  async returnLookup(device: FloorDeviceCtx, session: FloorSessionCtx, code: string) {
    if (!session.actor.permissions.includes(TASK_PERMISSION.return))
      throw new ForbiddenException('Your role cannot grade returns');
    return this.returns.floorLookup(floorCtx(device, session), device.locationId, code);
  }

  // ---------------------------------------------------------------- packing (P8-FL-01)
  /** Boxes, scales, the device's station and the pack rules, for the pack screen offline. */
  private async packingSetup(device: FloorDeviceCtx) {
    const boxes = await this.dataSource.query(
      `SELECT id, code, name, length_mm AS "lengthMm", width_mm AS "widthMm", height_mm AS "heightMm",
              tare_g AS "tareG", max_weight_g AS "maxWeightG"
         FROM wms.box_presets WHERE organisation_id = $1 AND (location_id IS NULL OR location_id = $2) AND is_active
        ORDER BY code`,
      [device.organisationId, device.locationId],
    );
    const scales = await this.dataSource.query(
      `SELECT id, code, name, connection, protocol, unit FROM wms.scales
        WHERE organisation_id = $1 AND location_id = $2 AND status = 'active' ORDER BY name`,
      [device.organisationId, device.locationId],
    );
    const [station] = device.stationId
      ? await this.dataSource.query(
          `SELECT id, code, name, scale_id AS "scaleId", printer_id AS "printerId" FROM wms.stations WHERE id = $1`,
          [device.stationId],
        )
      : [];
    const settings = await this.packing.settings(this.dataSource.manager, device.locationId);
    return {
      boxes,
      scales,
      station: station ?? null,
      weightTolerancePct: settings.weightTolerancePct,
      minToleranceG: WMS_MIN_WEIGHT_TOLERANCE_G,
      photoRequired: settings.photoRequired,
    };
  }

  /** The pack session for an order at this warehouse (order id, uuid or tote code). */
  async packSession(device: FloorDeviceCtx, session: FloorSessionCtx, ref: string) {
    if (!session.actor.permissions.includes(TASK_PERMISSION.pack))
      throw new ForbiddenException('Your role cannot pack');
    const detail = await this.packing.session(floorCtx(device, session), ref);
    if (detail.order.locationId !== device.locationId)
      throw new NotFoundException(`Order ${ref} is not at this warehouse`);
    return detail;
  }

  // ---------------------------------------------------------------- heartbeat
  async heartbeat(device: FloorDeviceCtx, session: FloorSessionCtx | undefined, dto: HeartbeatDto) {
    await this.dataSource.query(
      `UPDATE wms.floor_devices SET last_seen_at = now(),
              battery_pct = coalesce($2, battery_pct), pending_events = coalesce($3, pending_events),
              app_version = coalesce($4, app_version), os = coalesce($5, os), model = coalesce($6, model),
              last_user_id = coalesce($7, last_user_id)
        WHERE id = $1`,
      [
        device.deviceId,
        dto.batteryPct ?? null,
        dto.pendingEvents ?? null,
        dto.appVersion ?? null,
        dto.os ?? null,
        dto.model ?? null,
        session?.userId ?? null,
      ],
    );
    return { ok: true, serverTime: new Date().toISOString() };
  }

  // ---------------------------------------------------------------- lookup
  /**
   * "Scan anything" (§11 Lookup): SKU barcode (unit / inner / case / GTIN, GS1 AIs), bin,
   * put-away label, GRN or expected receipt. Quantities only, never cost.
   */
  async lookup(organisationId: string, locationId: string, code: string) {
    const scan = readBarcode(code);
    const candidates = scan.candidates;

    const [sku] = (await this.dataSource.query(
      `SELECT s.id, s.code, s.name, s.uom, s.category, s.status, s.is_batch_tracked AS "isBatchTracked",
              s.is_expiry_tracked AS "isExpiryTracked", b.barcode, b.kind AS "barcodeKind", b.qty_per AS "qtyPer"
         FROM wms.sku_barcodes b JOIN wms.skus s ON s.id = b.sku_id
        WHERE b.organisation_id = $1 AND b.barcode = ANY($2)
        ORDER BY array_position($2::text[], b.barcode) LIMIT 1`,
      [organisationId, candidates],
    )) as Record<string, unknown>[];
    const [skuByCode] = sku
      ? [undefined]
      : ((await this.dataSource.query(
          `SELECT id, code, name, uom, category, status, is_batch_tracked AS "isBatchTracked",
                  is_expiry_tracked AS "isExpiryTracked" FROM wms.skus
            WHERE organisation_id = $1 AND code = upper($2) LIMIT 1`,
          [organisationId, scan.raw],
        )) as Record<string, unknown>[]);
    const foundSku = sku ?? skuByCode;
    if (foundSku) {
      const positions = await this.dataSource.query(
        `SELECT bn.code AS bin, i.state, bt.batch_no AS "batchNo", bt.expires_on AS "expiresOn", i.qty::float AS qty
           FROM wms.inventory_items i LEFT JOIN wms.bins bn ON bn.id = i.bin_id
           LEFT JOIN wms.batches bt ON bt.id = i.batch_id
          WHERE i.sku_id = $1 AND i.location_id = $2 AND i.qty > 0
          ORDER BY bn.pick_sequence NULLS LAST, bn.code LIMIT 50`,
        [foundSku.id, locationId],
      );
      return {
        kind: 'sku' as const,
        scan,
        sku: foundSku,
        positions,
        recent: await this.recent(locationId, 'sku_id', String(foundSku.id)),
      };
    }

    const [bin] = (await this.dataSource.query(
      `SELECT b.id, b.code, b.barcode, b.status, b.block_reason AS "blockReason", z.code AS zone, z.kind AS "zoneKind",
              b.capacity_units AS "capacityUnits", b.used_units::float AS "usedUnits"
         FROM wms.bins b JOIN wms.zones z ON z.id = b.zone_id
        WHERE b.location_id = $1 AND (b.barcode = ANY($2) OR b.code = ANY($2)) LIMIT 1`,
      [locationId, candidates],
    )) as Record<string, unknown>[];
    if (bin) {
      const contents = await this.dataSource.query(
        `SELECT s.code AS sku, s.name, i.state, bt.batch_no AS "batchNo", bt.expires_on AS "expiresOn", i.qty::float AS qty
           FROM wms.inventory_items i JOIN wms.skus s ON s.id = i.sku_id
           LEFT JOIN wms.batches bt ON bt.id = i.batch_id
          WHERE i.bin_id = $1 AND i.qty > 0 ORDER BY s.code LIMIT 100`,
        [bin.id],
      );
      return {
        kind: 'bin' as const,
        scan,
        bin,
        contents,
        recent: await this.recent(locationId, 'bin', String(bin.id)),
      };
    }

    const [task] = (await this.dataSource.query(
      `SELECT t.id, t.task_no AS "taskNo", t.label_no AS "labelNo", t.status, t.qty::float AS qty,
              t.qty_done::float AS "qtyDone", s.code AS sku, s.name, sb.code AS "suggestedBin", fb.code AS "fromBin"
         FROM wms.putaway_tasks t JOIN wms.skus s ON s.id = t.sku_id
         LEFT JOIN wms.bins sb ON sb.id = t.suggested_bin_id JOIN wms.bins fb ON fb.id = t.from_bin_id
        WHERE t.organisation_id = $1 AND t.location_id = $2 AND upper(t.label_no) = ANY($3) LIMIT 1`,
      [organisationId, locationId, candidates.map((c) => c.toUpperCase())],
    )) as Record<string, unknown>[];
    if (task) return { kind: 'putaway_label' as const, scan, task };

    const [grn] = (await this.dataSource.query(
      `SELECT id, grn_no AS "grnNo", status, vendor_name AS "vendorName" FROM wms.grns
        WHERE organisation_id = $1 AND location_id = $2 AND upper(grn_no) = ANY($3) LIMIT 1`,
      [organisationId, locationId, candidates.map((c) => c.toUpperCase())],
    )) as Record<string, unknown>[];
    if (grn) return { kind: 'grn' as const, scan, grn };

    const [expectation] = (await this.dataSource.query(
      `SELECT id, expectation_no AS "expectationNo", reference_no AS "referenceNo", status,
              vendor_name AS "vendorName", expected_on AS "expectedOn"
         FROM wms.inbound_expectations
        WHERE organisation_id = $1 AND location_id = $2
          AND (upper(expectation_no) = ANY($3) OR upper(reference_no) = ANY($3)) LIMIT 1`,
      [organisationId, locationId, candidates.map((c) => c.toUpperCase())],
    )) as Record<string, unknown>[];
    if (expectation) return { kind: 'expectation' as const, scan, expectation };

    return { kind: 'unknown' as const, scan };
  }

  private recent(locationId: string, by: 'sku_id' | 'bin', id: string) {
    const where = by === 'sku_id' ? 'l.sku_id = $2' : '(l.from_bin_id = $2 OR l.to_bin_id = $2)';
    return this.dataSource.query(
      `SELECT l.occurred_at AS "occurredAt", l.reason_code AS reason, s.code AS sku, l.qty::float AS qty,
              fb.code AS "fromBin", tb.code AS "toBin", l.from_state AS "fromState", l.to_state AS "toState"
         FROM wms.stock_ledger l JOIN wms.skus s ON s.id = l.sku_id
         LEFT JOIN wms.bins fb ON fb.id = l.from_bin_id LEFT JOIN wms.bins tb ON tb.id = l.to_bin_id
        WHERE l.location_id = $1 AND ${where}
        ORDER BY l.recorded_at DESC LIMIT 10`,
      [locationId, id],
    );
  }

  // ---------------------------------------------------------------- print
  /**
   * Renders labels for the print agent (ZPL, sent to the printer's port 9100) or the browser
   * (PDF). The response says which printer to use; the agent contract is in
   * docs/print-agent.md.
   */
  async print(ctx: Ctx, locationId: string, dto: PrintDto, deviceId: string | null) {
    const labels = await this.labelContents(ctx.organisationId, locationId, dto.kind, dto.codes);
    const copies = dto.copies ?? 1;
    const all = labels.flatMap((l) => Array.from({ length: copies }, () => l));
    let printer: Record<string, unknown> | undefined;
    if (dto.printerId) {
      [printer] = (await this.dataSource.query(
        `SELECT id, code, name, kind, connection, address, protocol, status FROM wms.printers
          WHERE id = $1 AND location_id = $2 AND organisation_id = $3`,
        [dto.printerId, locationId, ctx.organisationId],
      )) as Record<string, unknown>[];
      if (!printer) throw new NotFoundException('Printer not found at this warehouse');
      if (printer.status !== 'active') throw new BadRequestException('That printer is not active');
    }
    const format = dto.format ?? (printer?.kind === 'laser_a4' ? 'pdf' : 'zpl');
    await this.audit.record(this.dataSource.manager, {
      organisationId: ctx.organisationId,
      locationId,
      action: 'labels.printed',
      subjectKind: 'location',
      subjectId: locationId,
      actorUserId: ctx.actor.userId,
      after: {
        kind: dto.kind,
        count: all.length,
        format,
        printerId: dto.printerId ?? null,
        deviceId,
      },
    });
    if (printer)
      await this.dataSource.query(`UPDATE wms.printers SET last_print_at = now() WHERE id = $1`, [
        printer.id,
      ]);
    if (format === 'pdf')
      return {
        format,
        count: all.length,
        printer: printer ?? null,
        contentType: 'application/pdf',
        base64: renderPdf(all).toString('base64'),
      };
    const [template] = await this.dataSource.getRepository(LabelTemplate).find({
      where: {
        organisationId: ctx.organisationId,
        kind: dto.kind === 'sku' ? 'putaway' : dto.kind,
        format: 'zpl',
        isDefault: true,
      },
      take: 1,
    });
    return {
      format,
      count: all.length,
      printer: printer ?? null,
      contentType: 'text/plain',
      zpl: renderZpl(all, dto.kind, dto.kind === 'sku' ? undefined : template?.body),
    };
  }

  private async labelContents(
    organisationId: string,
    locationId: string,
    kind: LabelKind,
    codes: string[],
  ): Promise<LabelContent[]> {
    const upper = codes.map((c) => c.toUpperCase());
    let rows: Record<string, string>[] = [];
    if (kind === 'bin' || kind === 'tote')
      rows = await this.dataSource.query(
        `SELECT b.code, b.barcode, l.code AS location, z.code AS zone
           FROM wms.bins b JOIN wms.zones z ON z.id = b.zone_id JOIN wms.locations l ON l.id = b.location_id
          WHERE b.location_id = $1 AND b.code = ANY($2)`,
        [locationId, upper],
      );
    else if (kind === 'sku')
      rows = await this.dataSource.query(
        `SELECT s.code, s.name, coalesce(
                  (SELECT barcode FROM wms.sku_barcodes b WHERE b.sku_id = s.id ORDER BY (b.kind = 'unit') DESC, b.barcode LIMIT 1),
                  s.code) AS barcode,
                CASE WHEN s.mrp_paise IS NULL THEN '' ELSE 'MRP Rs ' || to_char(s.mrp_paise / 100.0, 'FM999999990.00') END AS mrp
           FROM wms.skus s WHERE s.organisation_id = $1 AND s.code = ANY($2)`,
        [organisationId, upper],
      );
    else
      rows = await this.dataSource.query(
        `SELECT t.label_no AS code, s.code AS sku, s.name, (t.qty - t.qty_done)::float::text AS qty,
                coalesce(bt.batch_no, '') AS batch, coalesce(bt.expires_on::text, '') AS expiry,
                coalesce(sb.code, '') AS bin
           FROM wms.putaway_tasks t JOIN wms.skus s ON s.id = t.sku_id
           LEFT JOIN wms.batches bt ON bt.id = t.batch_id LEFT JOIN wms.bins sb ON sb.id = t.suggested_bin_id
          WHERE t.organisation_id = $1 AND t.location_id = $2 AND upper(t.label_no) = ANY($3)`,
        [organisationId, locationId, upper],
      );
    const byCode = new Map(rows.map((r) => [r.code.toUpperCase(), r]));
    const missing = upper.filter((c) => !byCode.has(c));
    if (missing.length)
      throw new NotFoundException(`Not found here: ${missing.slice(0, 10).join(', ')}`);
    return upper.map((code) => {
      const r = byCode.get(code)!;
      if (kind === 'bin' || kind === 'tote')
        return {
          title: r.code,
          lines: [`${r.location} / Zone ${r.zone}`],
          barcode: r.barcode,
          vars: r,
        };
      if (kind === 'sku')
        return { title: r.code, lines: [r.name.slice(0, 40), r.mrp], barcode: r.barcode, vars: r };
      return {
        title: `${r.sku} x ${r.qty}`,
        lines: [
          r.name.slice(0, 40),
          r.batch ? `Batch ${r.batch}${r.expiry ? ` exp ${r.expiry}` : ''}` : 'No batch',
          r.bin ? `Put away to ${r.bin}` : 'Put away: scan any bin',
        ],
        barcode: r.code,
        vars: r,
      };
    });
  }
}
