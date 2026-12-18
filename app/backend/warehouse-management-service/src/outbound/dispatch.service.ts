import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import {
  WMS_DISPATCH_EXCEPTION_HOURS,
  WmsDispatchCompletedPayload,
  WmsManifestClosedPayload,
  WmsManifestScannedPayload,
} from '@oms/shared-types';
import { AuditService } from '../audit/audit.service';
import { WmsError } from '../common/errors/wms-error';
import { parseListQuery, toListResponse } from '../common/pagination/list-query';
import { assertLocationInScope, Ctx, scopedLocations } from '../common/request-context';
import { LedgerLine, LedgerService } from '../inventory/ledger/ledger.service';
import { userName } from '../inventory/operations/ops-support';
import { OutboxService } from '../outbox/outbox.service';
import { returnedRows } from './outbound-support';
import {
  CloseManifestDto,
  CreateManifestDto,
  DispatchLogQuery,
  DispatchScanDto,
  ExceptionsQuery,
  ListManifestsQuery,
  SignatureDto,
} from './packing.dto';
import { PACKAGE_FROM, PACKAGE_SELECT, PackingService } from './packing.service';

interface ManifestLock {
  id: string;
  manifest_no: string;
  location_id: string;
  courier_account_id: string;
  oms_manifest_id: string | null;
  status: string;
}

const MANIFEST_COLUMNS = `m.id, m.manifest_no AS "manifestNo", m.oms_manifest_id AS "omsManifestId", m.location_id AS "locationId",
  l.code AS "locationCode", m.courier_account_id AS "courierAccountId", m.status,
  (SELECT count(*) FROM wms.manifest_scans s WHERE s.manifest_id = m.id)::int AS "scannedCount",
  CASE WHEN m.status = 'open' THEN (SELECT count(*) FROM wms.packages p WHERE p.location_id = m.location_id
      AND p.courier_account_id = m.courier_account_id AND p.status = 'closed' AND p.unpack_required_at IS NULL)
    ELSE 0 END::int AS "pendingCount",
  jsonb_array_length(m.exceptions)::int AS "exceptionCount", m.created_at AS "createdAt",
  ${userName('m.created_by')} AS "createdByName", m.closed_at AS "closedAt", ${userName('m.closed_by')} AS "closedByName",
  ${userName('m.exceptions_accepted_by')} AS "exceptionsAcceptedByName", m.exception_reason AS "exceptionReason",
  m.dispatched_at AS "dispatchedAt", (SELECT d.courier_rep_name FROM wms.dispatch_signatures d WHERE d.manifest_id = m.id) AS "courierRepName",
  m.version`;
const MANIFEST_FROM = `FROM wms.manifests m JOIN wms.locations l ON l.id = m.location_id`;

/** Packages a manifest still waits for: packed, same courier and warehouse, not on a manifest. */
const PENDING_SQL = `SELECT p.id, p.ref, p.awb, p.order_id AS "orderId", o.order_no AS "orderNo", p.package_no AS "packageNo",
    p.package_count AS "packageCount", p.closed_at AS "closedAt"
  FROM wms.packages p JOIN wms.outbound_orders o ON o.id = p.outbound_order_id
  WHERE p.location_id = $1 AND p.courier_account_id = $2 AND p.status = 'closed' AND p.unpack_required_at IS NULL
  ORDER BY p.closed_at, p.ref`;

/**
 * Manifests and dispatch (task.md §7.7, P8-BE-03): one open manifest per courier per
 * warehouse; a package scans only onto its courier's manifest (WRONG_COURIER); close needs
 * every packed package scanned or a supervisor accepting the exceptions; the courier's
 * signature dispatches (ledger packed → dispatched, packages and orders read-only,
 * `wms.dispatch.completed`). A job flags packages packed more than 24 h ago and not dispatched.
 */
@Injectable()
export class DispatchService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DispatchService.name);
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly dataSource: DataSource,
    private readonly ledger: LedgerService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly packing: PackingService,
  ) {}

  onModuleInit(): void {
    if (process.env.NODE_ENV === 'test') return;
    this.timer = setInterval(
      () => void this.flagExceptions(null).catch((e) => this.logger.error(e)),
      15 * 60_000,
    );
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  // ---------------------------------------------------------------- reads
  async list(ctx: Ctx, query: ListManifestsQuery) {
    const parsed = parseListQuery(query, ['created_at', 'manifest_no', 'status'] as const, 'DESC');
    if (query.location_id) assertLocationInScope(ctx, query.location_id);
    const params: unknown[] = [
      ctx.organisationId,
      query.location_id ? [query.location_id] : scopedLocations(ctx),
    ];
    const where = ['m.organisation_id = $1', '($2::uuid[] IS NULL OR m.location_id = ANY($2))'];
    const add = (sql: string, v: unknown): void => {
      params.push(v);
      where.push(sql.replace(/\?/g, `$${params.length}`));
    };
    if (query.status) add('m.status = ?', query.status);
    if (query.courier_account_id) add('m.courier_account_id = ?', query.courier_account_id);
    if (parsed.q)
      add(
        '(m.manifest_no ILIKE ? OR m.oms_manifest_id ILIKE ? OR m.courier_account_id ILIKE ?)',
        `%${parsed.q}%`,
      );
    const [{ total }] = await this.dataSource.query(
      `SELECT count(*)::int AS total ${MANIFEST_FROM} WHERE ${where.join(' AND ')}`,
      params,
    );
    const order = { created_at: 'm.created_at', manifest_no: 'm.manifest_no', status: 'm.status' }[
      parsed.sort.field
    ];
    const rows = await this.dataSource.query(
      `SELECT ${MANIFEST_COLUMNS} ${MANIFEST_FROM} WHERE ${where.join(' AND ')}
        ORDER BY ${order} ${parsed.sort.direction}, m.manifest_no LIMIT ${parsed.take} OFFSET ${parsed.skip}`,
      params,
    );
    return toListResponse(rows, total, parsed);
  }

  async get(ctx: Ctx, id: string, m: EntityManager = this.dataSource.manager) {
    const row = await this.row(ctx, id, m);
    const packages = await m.query(
      `SELECT p.id, p.ref, p.awb, p.order_id AS "orderId", o.order_no AS "orderNo", p.package_no AS "packageNo",
              p.package_count AS "packageCount", p.weight_g AS "weightG", s.scanned_at AS "scannedAt",
              ${userName('s.scanned_by')} AS "scannedByName"
         FROM wms.manifest_scans s JOIN wms.packages p ON p.id = s.package_id
         JOIN wms.outbound_orders o ON o.id = p.outbound_order_id
        WHERE s.manifest_id = $1 ORDER BY s.scanned_at, p.ref`,
      [id],
    );
    const pending =
      row.status === 'open'
        ? await m.query(PENDING_SQL, [row.locationId, row.courierAccountId])
        : [];
    const [extra] = await m.query(`SELECT exceptions FROM wms.manifests WHERE id = $1`, [id]);
    const [signature] = await m.query(
      `SELECT d.courier_rep_name AS "courierRepName", d.vehicle_no AS "vehicleNo", d.signature_file_id AS "signatureFileId",
              d.signed_at AS "signedAt", ${userName('d.signed_by')} AS "signedByName"
         FROM wms.dispatch_signatures d WHERE d.manifest_id = $1`,
      [id],
    );
    return {
      ...row,
      packages,
      pending,
      exceptions: extra.exceptions,
      signature: signature ?? null,
    };
  }

  /** Couriers with packed packages or an open manifest at a warehouse ("select manifest"). */
  async couriers(ctx: Ctx, locationId: string) {
    if (!locationId) throw new BadRequestException('location_id is required');
    assertLocationInScope(ctx, locationId);
    return this.dataSource.query(
      `SELECT c.courier AS "courierAccountId",
              (SELECT count(*) FROM wms.packages p WHERE p.organisation_id = $1 AND p.location_id = $2
                  AND p.courier_account_id = c.courier AND p.status = 'closed' AND p.unpack_required_at IS NULL)::int AS "packedPackages",
              mf.id AS "openManifestId", mf.manifest_no AS "openManifestNo"
         FROM (SELECT DISTINCT courier_account_id AS courier FROM wms.packages
                WHERE organisation_id = $1 AND location_id = $2 AND status = 'closed' AND courier_account_id IS NOT NULL
               UNION SELECT courier_account_id FROM wms.manifests
                WHERE organisation_id = $1 AND location_id = $2 AND status = 'open') c
         LEFT JOIN wms.manifests mf ON mf.location_id = $2 AND mf.courier_account_id = c.courier AND mf.status = 'open'
        ORDER BY c.courier`,
      [ctx.organisationId, locationId],
    );
  }

  async log(ctx: Ctx, query: DispatchLogQuery) {
    const parsed = parseListQuery(query, ['dispatched_at', 'manifest_no'] as const, 'DESC');
    if (query.location_id) assertLocationInScope(ctx, query.location_id);
    const params: unknown[] = [
      ctx.organisationId,
      query.location_id ? [query.location_id] : scopedLocations(ctx),
    ];
    const where = [
      'm.organisation_id = $1',
      '($2::uuid[] IS NULL OR m.location_id = ANY($2))',
      `m.status = 'dispatched'`,
    ];
    const add = (sql: string, v: unknown): void => {
      params.push(v);
      where.push(sql.replace(/\?/g, `$${params.length}`));
    };
    if (query.courier_account_id) add('m.courier_account_id = ?', query.courier_account_id);
    if (query.from) add('m.dispatched_at >= ?::date', query.from);
    if (query.to) add(`m.dispatched_at < ?::date + 1`, query.to);
    if (parsed.q)
      add(
        `(m.manifest_no ILIKE ? OR EXISTS (SELECT 1 FROM wms.packages p WHERE p.manifest_id = m.id
            AND (p.awb ILIKE ? OR p.order_id ILIKE ? OR p.ref ILIKE ?)))`,
        `%${parsed.q}%`,
      );
    const from = `${MANIFEST_FROM} LEFT JOIN wms.dispatch_signatures d ON d.manifest_id = m.id WHERE ${where.join(' AND ')}`;
    const [{ total }] = await this.dataSource.query(
      `SELECT count(*)::int AS total ${from}`,
      params,
    );
    const order = { dispatched_at: 'm.dispatched_at', manifest_no: 'm.manifest_no' }[
      parsed.sort.field
    ];
    const rows = await this.dataSource.query(
      `SELECT m.id AS "manifestId", m.manifest_no AS "manifestNo", l.code AS "locationCode",
              m.courier_account_id AS "courierAccountId",
              (SELECT count(*) FROM wms.packages p WHERE p.manifest_id = m.id AND p.status = 'dispatched')::int AS "packageCount",
              (SELECT count(DISTINCT p.outbound_order_id) FROM wms.packages p WHERE p.manifest_id = m.id AND p.status = 'dispatched')::int AS "orderCount",
              (SELECT coalesce(sum(pi.qty), 0) FROM wms.package_items pi JOIN wms.packages p ON p.id = pi.package_id
                WHERE p.manifest_id = m.id AND p.status = 'dispatched')::float AS units,
              m.closed_at AS "closedAt", m.dispatched_at AS "dispatchedAt", d.courier_rep_name AS "courierRepName",
              d.vehicle_no AS "vehicleNo", d.signature_file_id AS "signatureFileId",
              jsonb_array_length(m.exceptions)::int AS "exceptionCount",
              ${userName('m.exceptions_accepted_by')} AS "exceptionsAcceptedByName"
         ${from} ORDER BY ${order} ${parsed.sort.direction} NULLS LAST, m.manifest_no
        LIMIT ${parsed.take} OFFSET ${parsed.skip}`,
      params,
    );
    return toListResponse(rows, total, parsed);
  }

  async exceptions(ctx: Ctx, query: ExceptionsQuery) {
    const parsed = parseListQuery(query, ['closed_at'] as const, 'ASC');
    if (query.location_id) assertLocationInScope(ctx, query.location_id);
    const params = [
      ctx.organisationId,
      query.location_id ? [query.location_id] : scopedLocations(ctx),
    ];
    const where = `p.organisation_id = $1 AND ($2::uuid[] IS NULL OR p.location_id = ANY($2))
      AND p.dispatch_exception_at IS NOT NULL AND p.status IN ('closed', 'manifested')`;
    const [{ total }] = await this.dataSource.query(
      `SELECT count(*)::int AS total ${PACKAGE_FROM} WHERE ${where}`,
      params,
    );
    const rows = await this.dataSource.query(
      `${PACKAGE_SELECT} WHERE ${where} ORDER BY p.closed_at ${parsed.sort.direction}, p.ref
        LIMIT ${parsed.take} OFFSET ${parsed.skip}`,
      params,
    );
    return toListResponse(
      rows.map((r: Record<string, unknown>) => ({ ...r, items: [] })),
      total,
      parsed,
    );
  }

  // ---------------------------------------------------------------- writes
  /** Opens a manifest for a courier, or returns the one already open. */
  async open(ctx: Ctx, dto: CreateManifestDto) {
    assertLocationInScope(ctx, dto.locationId);
    return this.dataSource.transaction(async (m) => {
      const id = await this.openIn(m, ctx, dto.locationId, dto.courierAccountId, dto.omsManifestId);
      return this.get(ctx, id, m);
    });
  }

  /**
   * Dispatch scan (§7.7): the package must be packed and not waiting to be unpacked; it goes
   * only onto the open manifest of its own courier at its warehouse (WRONG_COURIER otherwise).
   * Without `manifestId` the courier's open manifest is used (opened if needed). Scanning a
   * package already on this manifest is a harmless duplicate.
   */
  async scan(ctx: Ctx, dto: DispatchScanDto, deviceId: string | null = null) {
    return this.dataSource.transaction(async (m) => {
      let manifest: ManifestLock | null = dto.manifestId
        ? await this.lock(m, ctx, dto.manifestId)
        : null;
      const locationId = manifest?.location_id ?? dto.locationId;
      if (!locationId) throw new BadRequestException('Give the manifest or the warehouse');
      assertLocationInScope(ctx, locationId);
      const [pkg] = await m.query(
        `SELECT p.id, p.ref, p.awb, p.order_id, p.status, p.courier_account_id, p.manifest_id, p.unpack_required_at,
                o.status AS order_status
           FROM wms.packages p JOIN wms.outbound_orders o ON o.id = p.outbound_order_id
          WHERE p.organisation_id = $1 AND p.location_id = $2 AND (upper(p.awb) = upper($3) OR p.ref = upper($3))
          ORDER BY (p.status = 'closed') DESC LIMIT 1 FOR UPDATE OF p`,
        [ctx.organisationId, locationId, dto.code],
      );
      if (!pkg)
        throw new NotFoundException(`No package with AWB or ref ${dto.code} at this warehouse`);
      const summary = (mf: ManifestLock, duplicate: boolean) => ({
        package: { id: pkg.id, ref: pkg.ref, awb: pkg.awb, orderId: pkg.order_id },
        duplicate,
        manifestId: mf.id,
      });
      if (manifest && pkg.manifest_id === manifest.id)
        return { ...summary(manifest, true), manifest: await this.row(ctx, manifest.id, m) };
      if (pkg.status === 'manifested')
        throw new WmsError('INVALID_STATUS', `Package ${pkg.ref} is already on another manifest`);
      if (pkg.status !== 'closed')
        throw new WmsError(
          'INVALID_STATUS',
          `Package ${pkg.ref} is ${pkg.status}: only packed packages ship`,
        );
      if (pkg.unpack_required_at || ['cancelled', 'returned_to_oms'].includes(pkg.order_status))
        throw new WmsError(
          'INVALID_STATUS',
          `Order ${pkg.order_id} was cancelled: unpack ${pkg.ref}`,
        );
      if (manifest && manifest.courier_account_id !== pkg.courier_account_id)
        throw new WmsError(
          'WRONG_COURIER',
          `Package ${pkg.ref} goes with ${pkg.courier_account_id ?? 'no courier'}, not ${manifest.courier_account_id}`,
        );
      if (!manifest) {
        if (!pkg.courier_account_id)
          throw new WmsError('WRONG_COURIER', `Package ${pkg.ref} has no courier`);
        manifest = await this.lock(
          m,
          ctx,
          await this.openIn(m, ctx, locationId, pkg.courier_account_id, null),
        );
      }
      if (manifest.status !== 'open')
        throw new WmsError(
          'INVALID_STATUS',
          `Manifest ${manifest.manifest_no} is ${manifest.status}`,
        );
      await m.query(
        `INSERT INTO wms.manifest_scans (organisation_id, manifest_id, package_id, awb, scanned_by, device_id, client_event_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          ctx.organisationId,
          manifest.id,
          pkg.id,
          pkg.awb,
          ctx.actor.userId,
          deviceId,
          dto.clientEventId ?? null,
        ],
      );
      await m.query(
        `UPDATE wms.packages SET status = 'manifested', manifest_id = $2, updated_by = $3, updated_at = now(),
                version = version + 1 WHERE id = $1`,
        [pkg.id, manifest.id, ctx.actor.userId],
      );
      await m.query(
        `UPDATE wms.manifests SET updated_at = now(), version = version + 1 WHERE id = $1`,
        [manifest.id],
      );
      const payload: WmsManifestScannedPayload = {
        manifestId: manifest.id,
        manifestNo: manifest.manifest_no,
        omsManifestId: manifest.oms_manifest_id,
        courierAccountId: manifest.courier_account_id,
        locationId,
        packageIds: [pkg.id],
        awbs: pkg.awb ? [pkg.awb] : [],
      };
      await this.outbox.enqueue(m, {
        organisationId: ctx.organisationId,
        eventType: 'wms.manifest.scanned',
        aggregateKind: 'manifest',
        aggregateId: manifest.id,
        payload: payload as unknown as Record<string, unknown>,
      });
      return { ...summary(manifest, false), manifest: await this.row(ctx, manifest.id, m) };
    });
  }

  /**
   * Close (§7.7): every packed package of this courier must be on the manifest, or the caller
   * (a supervisor: `wms.dispatch.close`) accepts the exceptions list with a reason.
   */
  async close(
    ctx: Ctx,
    id: string,
    dto: CloseManifestDto,
    supervisor?: { userId: string; deviceId?: string | null },
  ) {
    return this.dataSource.transaction(async (m) => {
      const mf = await this.lock(m, ctx, id);
      if (mf.status !== 'open')
        throw new WmsError('INVALID_STATUS', `Manifest ${mf.manifest_no} is ${mf.status}`);
      const [{ n }] = await m.query(
        `SELECT count(*)::int AS n FROM wms.manifest_scans WHERE manifest_id = $1`,
        [id],
      );
      if (n === 0) throw new BadRequestException(`Nothing is scanned onto ${mf.manifest_no} yet`);
      const pending: { id: string; ref: string; awb: string | null; orderId: string }[] =
        await m.query(PENDING_SQL, [mf.location_id, mf.courier_account_id]);
      if (pending.length && !dto.acceptExceptions)
        throw new WmsError(
          'MANIFEST_EXCEPTIONS',
          `${pending.length} packed package(s) for ${mf.courier_account_id} are not scanned (${pending
            .slice(0, 5)
            .map((p) => p.ref)
            .join(', ')}${pending.length > 5 ? ', …' : ''}): scan them or accept the exceptions`,
        );
      if (pending.length && !dto.reason)
        throw new BadRequestException('Give a reason for accepting the exceptions');
      const acceptedBy = pending.length ? (supervisor?.userId ?? ctx.actor.userId) : null;
      const exceptions = pending.map((p) => ({
        packageId: p.id,
        ref: p.ref,
        awb: p.awb,
        orderId: p.orderId,
        reason: 'packed, not scanned at close',
      }));
      await m.query(
        `UPDATE wms.manifests SET status = 'closed', closed_at = now(), closed_by = $2, exceptions = $3::jsonb,
                exceptions_accepted_by = $4, exception_reason = $5, updated_by = $2, updated_at = now(),
                version = version + 1 WHERE id = $1`,
        [
          id,
          ctx.actor.userId,
          JSON.stringify(exceptions),
          acceptedBy,
          pending.length ? dto.reason : null,
        ],
      );
      const scanned: { id: string }[] = await m.query(
        `SELECT package_id AS id FROM wms.manifest_scans WHERE manifest_id = $1 ORDER BY scanned_at`,
        [id],
      );
      const payload: WmsManifestClosedPayload = {
        manifestId: id,
        manifestNo: mf.manifest_no,
        courierAccountId: mf.courier_account_id,
        locationId: mf.location_id,
        packageIds: scanned.map((s) => s.id),
        exceptions: exceptions.map((e) => ({
          packageId: e.packageId,
          awb: e.awb,
          orderId: e.orderId,
        })),
        exceptionsAcceptedBy: acceptedBy,
      };
      await this.outbox.enqueue(m, {
        organisationId: ctx.organisationId,
        eventType: 'wms.manifest.closed',
        aggregateKind: 'manifest',
        aggregateId: id,
        payload: payload as unknown as Record<string, unknown>,
      });
      await this.audit.record(m, {
        organisationId: ctx.organisationId,
        locationId: mf.location_id,
        action: 'manifest.closed',
        subjectKind: 'manifest',
        subjectId: id,
        actorUserId: ctx.actor.userId,
        supervisorUserId: acceptedBy,
        deviceId: supervisor?.deviceId ?? null,
        reason: pending.length ? (dto.reason ?? null) : null,
        after: { scanned: scanned.length, exceptions: exceptions.length },
      });
      return this.get(ctx, id, m);
    });
  }

  /**
   * Courier signature (§11 dispatch flow): hands the closed manifest over. Ledger `dispatch`
   * packed → dispatched for every package on it; packages and their orders become dispatched
   * (read-only), the orders' reservations are consumed, `wms.dispatch.completed` goes to OMS.
   */
  async signature(ctx: Ctx, id: string, dto: SignatureDto, deviceId: string | null = null) {
    return this.dataSource.transaction(async (m) => {
      const mf = await this.lock(m, ctx, id);
      if (mf.status === 'dispatched' && dto.clientEventId) {
        const [same] = await m.query(
          `SELECT 1 FROM wms.idempotency_keys WHERE client_event_id = $1 AND organisation_id = $2`,
          [dto.clientEventId, ctx.organisationId],
        );
        if (same) return { manifest: await this.get(ctx, id, m), replayed: true };
      }
      if (mf.status !== 'closed')
        throw new WmsError(
          'INVALID_STATUS',
          `Manifest ${mf.manifest_no} is ${mf.status}: close it before the courier signs`,
        );
      if (dto.signatureFileId) {
        const [file] = await m.query(
          `SELECT id FROM wms.files WHERE id = $1 AND organisation_id = $2`,
          [dto.signatureFileId, ctx.organisationId],
        );
        if (!file) throw new NotFoundException(`File ${dto.signatureFileId} not found`);
        await m.query(
          `UPDATE wms.files SET owner_kind = coalesce(owner_kind, 'manifest'), owner_id = coalesce(owner_id, $2) WHERE id = $1`,
          [dto.signatureFileId, id],
        );
      }
      if (dto.clientEventId)
        await m.query(
          `INSERT INTO wms.idempotency_keys (client_event_id, organisation_id, scope) VALUES ($1, $2, 'dispatch_signature')`,
          [dto.clientEventId, ctx.organisationId],
        );
      await m.query(
        `INSERT INTO wms.dispatch_signatures (organisation_id, manifest_id, signature_file_id, courier_rep_name, vehicle_no,
            signed_by, device_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          ctx.organisationId,
          id,
          dto.signatureFileId ?? null,
          dto.courierRepName,
          dto.vehicleNo ?? null,
          ctx.actor.userId,
          deviceId,
        ],
      );
      const packages: { id: string; outbound_order_id: string; order_id: string }[] = await m.query(
        `SELECT id, outbound_order_id, order_id FROM wms.packages WHERE manifest_id = $1 AND status = 'manifested'
          ORDER BY ref FOR UPDATE`,
        [id],
      );
      const items: {
        id: string;
        sku_id: string;
        batch_id: string | null;
        bin_id: string;
        qty: number;
      }[] = packages.length
        ? await m.query(
            `SELECT pi.id, pi.sku_id, pi.batch_id, pi.bin_id, pi.qty::float AS qty FROM wms.package_items pi
                WHERE pi.package_id = ANY($1) ORDER BY pi.sku_id, pi.bin_id, pi.id`,
            [packages.map((p) => p.id)],
          )
        : [];
      const posting = items.length
        ? await this.ledger.post(
            {
              organisationId: ctx.organisationId,
              locationId: mf.location_id,
              reasonCode: 'dispatch',
              documentKind: 'manifest',
              documentId: mf.manifest_no,
              actorUserId: ctx.actor.userId,
              lines: items.map((i): LedgerLine => ({
                skuId: i.sku_id,
                batchId: i.batch_id,
                fromBinId: i.bin_id,
                fromState: 'packed',
                toState: 'dispatched',
                qty: i.qty,
                documentLineId: i.id,
              })),
            },
            m,
          )
        : null;
      await m.query(
        `UPDATE wms.packages SET status = 'dispatched', dispatched_at = now(), updated_by = $2, updated_at = now(),
                version = version + 1 WHERE manifest_id = $1 AND status = 'manifested'`,
        [id, ctx.actor.userId],
      );
      const orderIds = [...new Set(packages.map((p) => p.outbound_order_id))];
      const dispatched = returnedRows<{
        id: string;
        wave_id: string | null;
        lines: { orderLineId: string }[];
      }>(
        await m.query(
          `UPDATE wms.outbound_orders o SET status = 'dispatched', dispatched_at = now(), updated_at = now(),
                  version = version + 1
            WHERE o.id = ANY($1) AND o.status = 'packed'
              AND NOT EXISTS (SELECT 1 FROM wms.packages p WHERE p.outbound_order_id = o.id
                               AND p.status IN ('open', 'closed', 'manifested'))
            RETURNING o.id, o.wave_id, o.lines`,
          [orderIds],
        ),
      );
      if (dispatched.length)
        await m.query(
          `UPDATE wms.reservations SET status = 'consumed', updated_by = $3, updated_at = now(), version = version + 1
            WHERE organisation_id = $1 AND owner_kind = 'order_line' AND owner_id = ANY($2) AND status IN ('picked', 'active')
              AND picked_qty > 0`,
          [
            ctx.organisationId,
            dispatched.flatMap((o) => o.lines.map((l) => l.orderLineId)),
            ctx.actor.userId,
          ],
        );
      for (const waveId of new Set(
        dispatched.map((o) => o.wave_id).filter((w): w is string => !!w),
      ))
        await this.packing.rollUpWave(m, waveId);
      await m.query(
        `UPDATE wms.manifests SET status = 'dispatched', dispatched_at = now(), updated_by = $2, updated_at = now(),
                version = version + 1 WHERE id = $1`,
        [id, ctx.actor.userId],
      );
      const [sig] = await m.query(
        `SELECT signed_at FROM wms.dispatch_signatures WHERE manifest_id = $1`,
        [id],
      );
      const payload: WmsDispatchCompletedPayload = {
        manifestId: id,
        manifestNo: mf.manifest_no,
        omsManifestId: mf.oms_manifest_id,
        courierAccountId: mf.courier_account_id,
        locationId: mf.location_id,
        packageIds: packages.map((p) => p.id),
        orderIds: [...new Set(packages.map((p) => p.order_id))],
        signature: {
          courierRepName: dto.courierRepName,
          signatureFileId: dto.signatureFileId ?? null,
          vehicleNo: dto.vehicleNo ?? null,
          signedAt: new Date(sig.signed_at).toISOString(),
        },
      };
      await this.outbox.enqueue(m, {
        organisationId: ctx.organisationId,
        eventType: 'wms.dispatch.completed',
        aggregateKind: 'manifest',
        aggregateId: id,
        payload: payload as unknown as Record<string, unknown>,
      });
      await this.audit.record(m, {
        organisationId: ctx.organisationId,
        locationId: mf.location_id,
        action: 'manifest.dispatched',
        subjectKind: 'manifest',
        subjectId: id,
        actorUserId: ctx.actor.userId,
        deviceId,
        after: {
          packages: packages.length,
          orders: dispatched.length,
          postingId: posting?.postingId ?? null,
          courierRepName: dto.courierRepName,
        },
      });
      return {
        manifest: await this.get(ctx, id, m),
        postingId: posting?.postingId ?? null,
        dispatchedPackages: packages.length,
        dispatchedOrders: dispatched.length,
      };
    });
  }

  /**
   * 24-hour exception job (§7.7): packages packed more than 24 h ago and still not dispatched
   * are flagged once (`dispatch_exception_at`, `wms.package.dispatch_exception`). `ctx` limits
   * it to one tenant (the on-demand run); the timer runs it for every tenant.
   */
  async flagExceptions(ctx: Ctx | null): Promise<{ flagged: number }> {
    return this.dataSource.transaction(async (m) => {
      const rows = returnedRows<{
        id: string;
        organisation_id: string;
        location_id: string;
        ref: string;
        order_id: string;
        closed_at: Date;
      }>(
        await m.query(
          `UPDATE wms.packages SET dispatch_exception_at = now()
            WHERE status IN ('closed', 'manifested') AND dispatch_exception_at IS NULL
              AND closed_at < now() - make_interval(hours => $1)
              AND ($2::uuid IS NULL OR organisation_id = $2) AND ($3::uuid[] IS NULL OR location_id = ANY($3))
            RETURNING id, organisation_id, location_id, ref, order_id, closed_at`,
          [
            WMS_DISPATCH_EXCEPTION_HOURS,
            ctx?.organisationId ?? null,
            ctx ? scopedLocations(ctx) : null,
          ],
        ),
      );
      for (const r of rows) {
        await this.outbox.enqueue(m, {
          organisationId: r.organisation_id,
          eventType: 'wms.package.dispatch_exception',
          aggregateKind: 'package',
          aggregateId: r.id,
          payload: {
            packageId: r.id,
            packageRef: r.ref,
            orderId: r.order_id,
            locationId: r.location_id,
            closedAt: new Date(r.closed_at).toISOString(),
            hours: WMS_DISPATCH_EXCEPTION_HOURS,
          },
        });
        await this.audit.record(m, {
          organisationId: r.organisation_id,
          locationId: r.location_id,
          action: 'package.dispatch_exception',
          subjectKind: 'package',
          subjectId: r.id,
          actorUserId: ctx?.actor.userId ?? null,
          reason: `packed more than ${WMS_DISPATCH_EXCEPTION_HOURS} h ago, not dispatched`,
        });
      }
      return { flagged: rows.length };
    });
  }

  // ---------------------------------------------------------------- internals
  private async row(ctx: Ctx, id: string, m: EntityManager) {
    const [row] = await m.query(
      `SELECT ${MANIFEST_COLUMNS} ${MANIFEST_FROM} WHERE m.id = $1 AND m.organisation_id = $2`,
      [id, ctx.organisationId],
    );
    if (!row) throw new NotFoundException(`Manifest ${id} not found`);
    assertLocationInScope(ctx, row.locationId);
    return row;
  }

  private async lock(m: EntityManager, ctx: Ctx, id: string): Promise<ManifestLock> {
    const [mf] = await m.query(
      `SELECT id, manifest_no, location_id, courier_account_id, oms_manifest_id, status
         FROM wms.manifests WHERE id = $1 AND organisation_id = $2 FOR UPDATE`,
      [id, ctx.organisationId],
    );
    if (!mf) throw new NotFoundException(`Manifest ${id} not found`);
    assertLocationInScope(ctx, mf.location_id);
    return mf;
  }

  private async openIn(
    m: EntityManager,
    ctx: Ctx,
    locationId: string,
    courier: string,
    omsManifestId: string | null | undefined,
  ): Promise<string> {
    const find = async () =>
      (
        await m.query(
          `SELECT id FROM wms.manifests WHERE location_id = $1 AND courier_account_id = $2 AND status = 'open'`,
          [locationId, courier],
        )
      )[0] as { id: string } | undefined;
    const existing = await find();
    if (existing) return existing.id;
    const [loc] = await m.query(
      `SELECT code, kind FROM wms.locations WHERE id = $1 AND organisation_id = $2`,
      [locationId, ctx.organisationId],
    );
    if (!loc) throw new NotFoundException(`Location ${locationId} not found`);
    const [{ n }] = await m.query(`SELECT nextval('wms.manifest_no_seq')::int AS n`);
    await m.query(`SAVEPOINT open_manifest`);
    try {
      const [row] = await m.query(
        `INSERT INTO wms.manifests (organisation_id, manifest_no, location_id, courier_account_id, oms_manifest_id,
            created_by, updated_by)
         VALUES ($1, $2, $3, $4, $5, $6, $6) RETURNING id`,
        [
          ctx.organisationId,
          `MF-${loc.code}-${n}`,
          locationId,
          courier,
          omsManifestId ?? null,
          ctx.actor.userId,
        ],
      );
      await m.query(`RELEASE SAVEPOINT open_manifest`);
      await this.audit.record(m, {
        organisationId: ctx.organisationId,
        locationId,
        action: 'manifest.opened',
        subjectKind: 'manifest',
        subjectId: row.id,
        actorUserId: ctx.actor.userId,
        after: { courierAccountId: courier },
      });
      return row.id;
    } catch (error) {
      // Someone opened this courier's manifest at the same moment: use theirs.
      await m.query(`ROLLBACK TO SAVEPOINT open_manifest`);
      if ((error as { code?: string }).code !== '23505') throw error;
      const raced = await find();
      if (!raced) throw error;
      return raced.id;
    }
  }
}
