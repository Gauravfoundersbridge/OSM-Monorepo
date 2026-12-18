import { findSku } from './barcode';
import type {
  BoxPreset,
  FloorSku,
  LabelResponse,
  ManifestDetail,
  PackageDetail,
  PackSession,
  WeightSource,
  WeightStatus,
} from './types';

/**
 * Pack and dispatch state on the device (P8-FL-01, task.md §7.7 / §11). Like `lib/pick.ts`:
 * the handheld caches the order's pack session, applies every scan to that copy the way the
 * server will (PackingService), and writes the action to the outbox. A package started offline
 * is named by its `pack.start` clientEventId (`packageClientEventId`) until the server id is
 * known; label printing needs the server, so by then it always is.
 */

const EPS = 1e-9;
const r3 = (n: number) => +n.toFixed(3);

export const packCacheKey = (orderId: string): string => `pack:${orderId}`;
export const dispatchCacheKey = (manifestId: string): string => `dispatch:${manifestId}`;
export const photoKey = (orderId: string, packageKey: string): string =>
  `photo:${orderId}:${packageKey}`;

export interface PackItemLocal {
  orderLineId: string;
  skuId: string;
  skuCode: string;
  batchId: string | null;
  batchNo: string | null;
  qty: number;
}

/** The package being packed on this device. */
export interface OpenPackage {
  id: string | null;
  /** The `pack.start` event that created it (null for one opened elsewhere). */
  clientEventId: string | null;
  ref: string | null;
  packageNo: number;
  items: PackItemLocal[];
  boxPresetId: string | null;
  boxCode: string | null;
  tareG: number | null;
  weightG: number | null;
  weightSource: WeightSource | null;
  weightStatus: WeightStatus;
  overrideByName: string | null;
  /** `key`: the photo waiting in device storage; `fileId` once uploaded. */
  photo: { key: string | null; fileId: string | null; sizeBytes: number } | null;
  awb: string | null;
  labelPrintedAt: string | null;
  awbVerified: boolean;
}

export interface ClosedPackage {
  id: string | null;
  ref: string | null;
  packageNo: number;
  awb: string | null;
  units: number;
  labelStale: boolean;
}

export interface PackWork {
  session: PackSession;
  pkg: OpenPackage | null;
  closed: ClosedPackage[];
}

/** How later events name the package: the server id, or the creating event's id. */
export function packageRef(
  pkg: Pick<OpenPackage, 'id' | 'clientEventId'>,
): { packageId: string } | { packageClientEventId: string } {
  if (pkg.id) return { packageId: pkg.id };
  if (pkg.clientEventId) return { packageClientEventId: pkg.clientEventId };
  throw new Error('Package has no id yet');
}

const sameBatch = (
  a: { batchId: string | null; batchNo: string | null },
  b: { batchId: string | null; batchNo: string | null },
) => (a.batchId ?? a.batchNo ?? '') === (b.batchId ?? b.batchNo ?? '');

function openFromDetail(d: PackageDetail, cached: OpenPackage | null | undefined): OpenPackage {
  const same =
    cached && ((cached.id && cached.id === d.id) || cached.clientEventId === d.clientEventId);
  const items: PackItemLocal[] = [];
  for (const i of d.items) {
    const hit = items.find(
      (x) => x.orderLineId === i.orderLineId && x.skuId === i.skuId && sameBatch(x, i),
    );
    if (hit) hit.qty = r3(hit.qty + i.qty);
    else
      items.push({
        orderLineId: i.orderLineId,
        skuId: i.skuId,
        skuCode: i.skuCode,
        batchId: i.batchId,
        batchNo: i.batchNo,
        qty: i.qty,
      });
  }
  return {
    id: d.id,
    clientEventId: d.clientEventId,
    ref: d.ref,
    packageNo: d.packageNo,
    items,
    boxPresetId: d.boxPresetId,
    boxCode: d.boxCode,
    tareG: same ? cached.tareG : null,
    weightG: d.weightG,
    weightSource: d.weightSource,
    weightStatus: d.weightStatus,
    overrideByName: d.weightOverrideByName,
    photo: d.photoFileIds.length
      ? { key: null, fileId: d.photoFileIds[0], sizeBytes: 0 }
      : same
        ? cached.photo
        : null,
    awb: d.awb,
    labelPrintedAt: d.labelPrintedAt,
    awbVerified: !!d.awbVerifiedAt || (!!same && cached.awbVerified && cached.awb === d.awb),
  };
}

/** Device state from the server's session (keeping what only this device knows). */
export function fromSession(session: PackSession, cached?: PackWork | null): PackWork {
  const open = session.packages.find((p) => p.status === 'open');
  const pkg = open ? openFromDetail(open, cached?.pkg) : null;
  if (pkg && pkg.tareG === null && pkg.boxPresetId)
    pkg.tareG = session.boxes.find((b) => b.id === pkg.boxPresetId)?.tareG ?? null;
  return {
    session,
    pkg,
    closed: session.packages
      .filter((p) => p.status !== 'open' && p.status !== 'unpacked')
      .sort((a, b) => a.packageNo - b.packageNo)
      .map((p) => ({
        id: p.id,
        ref: p.ref,
        packageNo: p.packageNo,
        awb: p.awb,
        units: p.units,
        labelStale: p.labelStale,
      })),
  };
}

// ---------------------------------------------------------------- scanning

/** The order's SKUs in the shape `findSku` reads (barcodes from the session, not the masters). */
export function sessionSkus(session: PackSession): FloorSku[] {
  const bySku = new Map<string, FloorSku>();
  for (const l of session.lines) {
    const sku = bySku.get(l.skuId);
    if (sku) {
      for (const b of l.barcodes)
        if (!sku.barcodes.some((x) => x.barcode === b.barcode)) sku.barcodes.push(b);
      continue;
    }
    bySku.set(l.skuId, {
      id: l.skuId,
      code: l.skuCode,
      name: l.skuName,
      uom: 'each',
      isBatchTracked: l.isBatchTracked,
      isExpiryTracked: false,
      isSerialCaptured: l.isSerialCaptured,
      status: 'active',
      updatedAt: '',
      barcodes: [...l.barcodes],
    });
  }
  return [...bySku.values()];
}

export type ScanCheck =
  | { ok: false; code: 'WRONG_SKU' | 'WRONG_BATCH' | 'OVER_PACK'; message: string }
  | {
      ok: true;
      skuId: string;
      skuCode: string;
      qty: number;
      batchNo: string | null;
      allocations: PackItemLocal[];
    };

/**
 * A scan checked against what is left to pack (§7.7): a unit / inner / case barcode counts as
 * its pack size; an item not in the order is WRONG_SKU; a GS1 batch that was not picked for
 * the order is WRONG_BATCH; more than is left is OVER_PACK. The quantity is spread over the
 * order lines (and picked batches) with units left, like the server.
 */
export function checkScan(session: PackSession, code: string, masters: FloorSku[] = []): ScanCheck {
  const hit = findSku(sessionSkus(session), code);
  if (!hit) {
    const other = findSku(masters, code);
    return {
      ok: false,
      code: 'WRONG_SKU',
      message: other
        ? `Wrong item: ${other.sku.code} is not in this order`
        : `Wrong item: ${code} is not in this order`,
    };
  }
  const qty = hit.qtyPer;
  const lines = session.lines.filter((l) => l.skuId === hit.sku.id);
  const left = r3(lines.reduce((s, l) => s + l.remaining, 0));
  const scannedBatch = hit.scan.gs1?.batch ?? null;
  const tracked = lines.some((l) => l.isBatchTracked);

  type Slot = PackItemLocal & { room: number };
  const slots: Slot[] = [];
  for (const l of lines) {
    if (l.remaining <= EPS) continue;
    if (tracked && l.batches.length) {
      for (const b of l.batches) {
        if (b.remaining <= EPS) continue;
        if (scannedBatch && b.batchNo !== scannedBatch) continue;
        slots.push({
          orderLineId: l.orderLineId,
          skuId: l.skuId,
          skuCode: l.skuCode,
          batchId: b.batchId,
          batchNo: b.batchNo,
          qty: 0,
          room: Math.min(b.remaining, l.remaining),
        });
      }
    } else
      slots.push({
        orderLineId: l.orderLineId,
        skuId: l.skuId,
        skuCode: l.skuCode,
        batchId: null,
        batchNo: null,
        qty: 0,
        room: l.remaining,
      });
  }

  if (tracked && scannedBatch) {
    const picked = lines.flatMap((l) => l.batches.map((b) => b.batchNo)).filter(Boolean);
    if (!picked.includes(scannedBatch))
      return {
        ok: false,
        code: 'WRONG_BATCH',
        message: `Wrong batch: ${scannedBatch} was not picked for this order${picked.length ? ` (picked ${[...new Set(picked)].join(', ')})` : ''}`,
      };
  }
  const room = r3(slots.reduce((s, x) => s + x.room, 0));
  if (qty > room + EPS)
    return {
      ok: false,
      code: 'OVER_PACK',
      message:
        left <= EPS
          ? `All ${hit.sku.code} are already packed`
          : `Too many: only ${room} more ${hit.sku.code}${scannedBatch ? ` of batch ${scannedBatch}` : ''} to pack, this scan is ${qty}`,
    };

  let need = qty;
  const allocations: PackItemLocal[] = [];
  for (const s of slots) {
    if (need <= EPS) break;
    const take = r3(Math.min(s.room, need));
    if (take <= EPS) continue;
    const { room: _room, ...item } = s;
    void _room;
    allocations.push({ ...item, qty: take });
    need = r3(need - take);
  }
  return {
    ok: true,
    skuId: hit.sku.id,
    skuCode: hit.sku.code,
    qty,
    batchNo: scannedBatch,
    allocations,
  };
}

// ---------------------------------------------------------------- applying actions

export function startPackage(
  work: PackWork,
  clientEventId: string,
  box?: BoxPreset | null,
): PackWork {
  return {
    ...work,
    // Adding a box after labels were printed makes the earlier labels stale ("k of N").
    closed: work.closed.map((c) => (c.awb ? { ...c, labelStale: true } : c)),
    pkg: {
      id: null,
      clientEventId,
      ref: null,
      packageNo: work.closed.length + 1,
      items: [],
      boxPresetId: box?.id ?? null,
      boxCode: box?.code ?? null,
      tareG: box?.tareG ?? null,
      weightG: null,
      weightSource: null,
      weightStatus: 'pending',
      overrideByName: null,
      photo: null,
      awb: null,
      labelPrintedAt: null,
      awbVerified: false,
    },
  };
}

export function applyItems(work: PackWork, allocations: PackItemLocal[]): PackWork {
  if (!work.pkg) return work;
  const lines = work.session.lines.map((l) => {
    const mine = allocations.filter((a) => a.orderLineId === l.orderLineId && a.skuId === l.skuId);
    if (!mine.length) return l;
    const qty = mine.reduce((s, a) => s + a.qty, 0);
    return {
      ...l,
      packed: r3(l.packed + qty),
      remaining: r3(l.remaining - qty),
      batches: l.batches.map((b) => {
        const q = mine.filter((a) => sameBatch(a, b)).reduce((s, a) => s + a.qty, 0);
        return q ? { ...b, packed: r3(b.packed + q), remaining: r3(b.remaining - q) } : b;
      }),
    };
  });
  const items = work.pkg.items.map((i) => ({ ...i }));
  for (const a of allocations) {
    const hit = items.find(
      (i) => i.orderLineId === a.orderLineId && i.skuId === a.skuId && sameBatch(i, a),
    );
    if (hit) hit.qty = r3(hit.qty + a.qty);
    else items.push({ ...a });
  }
  // New contents: a weight taken before no longer says anything.
  const weighed = work.pkg.weightG !== null;
  return {
    ...work,
    session: { ...work.session, lines },
    pkg: {
      ...work.pkg,
      items,
      ...(weighed
        ? { weightG: null, weightSource: null, weightStatus: 'pending', overrideByName: null }
        : {}),
    },
  };
}

export interface ExpectedWeight {
  expectedG: number;
  minG: number;
  maxG: number;
}

/**
 * §7.7: Σ(unit weight × qty) + box tare, tolerance max(pct % of expected, minimum grams).
 * Null when an item has no weight on its SKU (status `unchecked`) or nothing is packed.
 */
export function expectedWeight(
  session: PackSession,
  items: PackItemLocal[],
  tareG: number | null,
  settings: { weightTolerancePct: number; minToleranceG: number } = session.settings,
): ExpectedWeight | null {
  if (!items.length) return null;
  let total = tareG ?? 0;
  for (const i of items) {
    const unit = session.lines.find(
      (l) => l.orderLineId === i.orderLineId && l.skuId === i.skuId,
    )?.unitWeightG;
    if (unit === null || unit === undefined) return null;
    total += unit * i.qty;
  }
  const expectedG = Math.round(total * 10) / 10;
  const tol = Math.max(
    (settings.weightTolerancePct / 100) * expectedG,
    settings.minToleranceG || 20,
  );
  return {
    expectedG,
    minG: Math.round((expectedG - tol) * 10) / 10,
    maxG: Math.round((expectedG + tol) * 10) / 10,
  };
}

export function weightCheck(weightG: number, expected: ExpectedWeight | null): WeightStatus {
  if (!expected) return 'unchecked';
  return weightG >= expected.minG - EPS && weightG <= expected.maxG + EPS
    ? 'ok'
    : 'out_of_tolerance';
}

export function applyBox(work: PackWork, box: BoxPreset): PackWork {
  if (!work.pkg) return work;
  const pkg = { ...work.pkg, boxPresetId: box.id, boxCode: box.code, tareG: box.tareG };
  if (pkg.weightG !== null && pkg.weightStatus !== 'overridden')
    pkg.weightStatus = weightCheck(pkg.weightG, expectedWeight(work.session, pkg.items, pkg.tareG));
  return { ...work, pkg };
}

export function applyWeight(work: PackWork, weightG: number, source: WeightSource): PackWork {
  if (!work.pkg) return work;
  const status = weightCheck(weightG, expectedWeight(work.session, work.pkg.items, work.pkg.tareG));
  return {
    ...work,
    pkg: { ...work.pkg, weightG, weightSource: source, weightStatus: status, overrideByName: null },
  };
}

export function applyOverride(work: PackWork, byName: string | null): PackWork {
  if (!work.pkg) return work;
  return { ...work, pkg: { ...work.pkg, weightStatus: 'overridden', overrideByName: byName } };
}

export function applyPhoto(
  work: PackWork,
  photo: { key: string | null; fileId: string | null; sizeBytes: number },
): PackWork {
  return work.pkg ? { ...work, pkg: { ...work.pkg, photo } } : work;
}

export function applyLabel(work: PackWork, res: LabelResponse): PackWork {
  if (!work.pkg) return work;
  const stale = new Set(res.reprint);
  return {
    ...work,
    closed: work.closed.map((c) =>
      (c.id && stale.has(c.id)) || (c.ref && stale.has(c.ref)) ? { ...c, labelStale: true } : c,
    ),
    pkg: {
      ...work.pkg,
      id: res.package.id,
      ref: res.package.ref,
      packageNo: res.package.packageNo || work.pkg.packageNo,
      awb: res.awb,
      labelPrintedAt: res.package.labelPrintedAt ?? new Date().toISOString(),
      awbVerified: false,
    },
  };
}

export function applyClose(work: PackWork): PackWork {
  if (!work.pkg) return work;
  const p = work.pkg;
  const units = r3(p.items.reduce((s, i) => s + i.qty, 0));
  const closed = [
    ...work.closed,
    { id: p.id, ref: p.ref, packageNo: p.packageNo, awb: p.awb, units, labelStale: false },
  ];
  const left = unitsToPack(work.session);
  return { session: { ...work.session, complete: left <= EPS }, pkg: null, closed };
}

export function markReprinted(work: PackWork, packageId: string, awb?: string | null): PackWork {
  return {
    ...work,
    closed: work.closed.map((c) =>
      c.id === packageId ? { ...c, labelStale: false, awb: awb ?? c.awb } : c,
    ),
  };
}

// ---------------------------------------------------------------- reading

export const unitsToPack = (session: PackSession): number =>
  r3(session.lines.reduce((s, l) => s + Math.max(0, l.remaining), 0));

export const unitsIn = (pkg: OpenPackage | null): number =>
  pkg ? r3(pkg.items.reduce((s, i) => s + i.qty, 0)) : 0;

/** Bundles in the box that are not whole (every component in proportion): BUNDLE_INCOMPLETE. */
export function incompleteBundles(session: PackSession, items: PackItemLocal[]): string[] {
  const out: string[] = [];
  for (const b of session.bundles) {
    const per = b.components.map((c) => {
      const q = items
        .filter((i) => i.orderLineId === b.orderLineId && i.skuId === c.skuId)
        .reduce((s, i) => s + i.qty, 0);
      return q / (c.perUnit || 1);
    });
    if (per.every((k) => k <= EPS)) continue;
    const k = per[0];
    if (per.some((x) => Math.abs(x - k) > EPS) || Math.abs(k - Math.round(k)) > EPS)
      out.push(b.skuCode);
  }
  return out;
}

export interface LineGroup {
  key: string;
  bundle: { skuCode: string; skuName: string; qty: number } | null;
  lines: PackSession['lines'];
}

/** Lines for the screen: each bundle's components together under the bundle. */
export function lineGroups(session: PackSession): LineGroup[] {
  const groups: LineGroup[] = [];
  for (const l of session.lines) {
    if (!l.bundle) {
      groups.push({ key: `${l.orderLineId}|${l.skuId}`, bundle: null, lines: [l] });
      continue;
    }
    const key = `bundle|${l.orderLineId}`;
    const g = groups.find((x) => x.key === key);
    if (g) g.lines.push(l);
    else
      groups.push({
        key,
        bundle: { skuCode: l.bundle.skuCode, skuName: l.bundle.skuName, qty: l.bundle.bundleQty },
        lines: [l],
      });
  }
  return groups;
}

// ---------------------------------------------------------------- dispatch

const norm = (s: string | null | undefined) => (s ?? '').trim().toUpperCase();

export type DispatchMatch =
  | { kind: 'pending'; pkg: ManifestDetail['pending'][number] }
  | { kind: 'scanned'; pkg: ManifestDetail['packages'][number] }
  | { kind: 'unknown' };

/** An AWB (or package ref) against the manifest: waiting, already scanned, or not ours. */
export function matchDispatch(detail: ManifestDetail, code: string): DispatchMatch {
  const c = norm(code);
  const scanned = detail.packages.find((p) => norm(p.awb) === c || norm(p.ref) === c);
  if (scanned) return { kind: 'scanned', pkg: scanned };
  const pending = detail.pending.find((p) => norm(p.awb) === c || norm(p.ref) === c);
  return pending ? { kind: 'pending', pkg: pending } : { kind: 'unknown' };
}

export function applyDispatchScan(
  detail: ManifestDetail,
  packageId: string,
  at: string,
  byName: string | null,
): ManifestDetail {
  const p = detail.pending.find((x) => x.id === packageId);
  if (!p) return detail;
  const pending = detail.pending.filter((x) => x.id !== packageId);
  return {
    ...detail,
    pending,
    pendingCount: pending.length,
    scannedCount: detail.scannedCount + 1,
    packages: [
      ...detail.packages,
      {
        id: p.id,
        ref: p.ref,
        awb: p.awb,
        orderId: p.orderId,
        orderNo: p.orderNo,
        packageNo: p.packageNo,
        packageCount: p.packageCount,
        weightG: null,
        scannedAt: at,
        scannedByName: byName,
      },
    ],
  };
}
