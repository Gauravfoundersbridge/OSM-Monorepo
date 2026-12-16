import { INestApplicationContext } from '@nestjs/common';
import { WMS_ROLE_PERMISSIONS, WmsRole } from '@oms/shared-types';
import { DataSource } from 'typeorm';
import { Ctx } from '../../common/request-context';
import { AdjustmentsService } from '../../inventory/operations/adjustments.service';
import { BatchControlService } from '../../inventory/operations/batch-control.service';
import { HoldsService } from '../../inventory/operations/holds.service';
import { MovesService } from '../../inventory/operations/moves.service';
import { ReplenishmentService } from '../../inventory/operations/replenishment.service';
import { DEMO_USERS } from './demo-users';
import { SeedSetup } from './seed-setup';

/** Acts as a named demo user so screens show real names in trails and approvals. */
export function actorCtx(
  organisationId: string,
  employeeCode: string,
  locationIds: string[] | null,
): Ctx {
  const user = DEMO_USERS.find((u) => u.employeeCode === employeeCode)!;
  const role = user.roleCode as WmsRole;
  return {
    organisationId,
    actor: {
      userId: user.userId,
      employeeCode: user.employeeCode,
      displayName: user.displayName,
      organisationId,
      roles: [role],
      permissions: [...WMS_ROLE_PERMISSIONS[role]],
      locationIds,
    },
  };
}

interface Position {
  bin_id: string;
  bin_code: string;
  sku_id: string;
  sku_code: string;
  batch_id: string | null;
  qty: number;
}

/**
 * P4 demo data (task.md §18): holds, adjustments at every approval stage, move tasks,
 * min/max rules with generated replenishment, one batch recall and the expiry sweep.
 * Everything goes through the services, so the same rules and invariants apply.
 */
export async function seedOperations(
  app: INestApplicationContext,
  organisationId: string,
  setup: SeedSetup,
): Promise<string> {
  const ds = app.get(DataSource);
  const holds = app.get(HoldsService);
  const adjustments = app.get(AdjustmentsService);
  const moves = app.get(MovesService);
  const replenishment = app.get(ReplenishmentService);
  const batches = app.get(BatchControlService);
  const loc = setup.locations['BLR-WH1'];
  const sup = actorCtx(organisationId, 'sup.blr', [loc]);
  const mgr = actorCtx(organisationId, 'mgr.blr', [loc]);
  const owner = actorCtx(organisationId, 'owner', null);
  const picker = actorCtx(organisationId, 'pick.blr1', [loc]);

  // Manager's personal approval limit (₹25,000): bigger losses need the Owner (D-18).
  await ds.query(
    `UPDATE wms.user_location_scopes SET approval_limit_paise = 2500000
      WHERE organisation_id = $1 AND employee_code = 'mgr.blr'`,
    [organisationId],
  );

  /** Available, unreserved, unheld single positions in pick or bulk bins at BLR. */
  const positions = async (zoneKind: 'pick' | 'bulk', minQty: number): Promise<Position[]> =>
    ds.query(
      `SELECT i.bin_id, b.code AS bin_code, i.sku_id, s.code AS sku_code, i.batch_id, i.qty::float AS qty
         FROM wms.inventory_items i JOIN wms.bins b ON b.id = i.bin_id JOIN wms.zones z ON z.id = b.zone_id
         JOIN wms.skus s ON s.id = i.sku_id LEFT JOIN wms.batches bt ON bt.id = i.batch_id
        WHERE i.location_id = $1 AND i.state = 'available' AND i.qty >= $2 AND z.kind = $3
          AND b.status = 'active' AND (bt.id IS NULL OR bt.status = 'active')
          AND NOT wms.position_held(i.organisation_id, i.id, i.location_id, i.bin_id, i.sku_id, i.batch_id)
          AND NOT EXISTS (SELECT 1 FROM wms.reservations r WHERE r.batch_id = i.batch_id AND r.status = 'active')
          AND EXISTS (SELECT 1 FROM wms.stock_summary ss WHERE ss.location_id = i.location_id AND ss.sku_id = i.sku_id
                        AND ss.sellable_available_qty - ss.reserved_unpinned_qty >= i.qty)
        ORDER BY b.pick_sequence, s.code`,
      [loc, minQty, zoneKind],
    );
  const pick = await positions('pick', 10);
  const used = new Set<string>();
  const take = (list: Position[], filter: (p: Position) => boolean = () => true): Position => {
    const p = list.find((x) => !used.has(x.sku_id) && filter(x));
    if (!p) throw new Error('seed-operations: not enough distinct stock positions');
    used.add(p.sku_id);
    return p;
  };

  // ---- holds: bin investigation, SKU quality complaint, one released
  const binHold = take(pick);
  await holds.place(sup, {
    locationId: loc,
    scopeKind: 'bin',
    scopeId: binHold.bin_id,
    reasonCode: 'investigation',
    note: 'Mismatch reported at pick; recount before releasing',
  });
  const skuHold = take(pick);
  await holds.place(mgr, {
    locationId: loc,
    scopeKind: 'sku',
    scopeId: skuHold.sku_id,
    reasonCode: 'quality_complaint',
    note: 'Customer complaints about leaking caps',
  });
  const released = take(pick);
  const r = await holds.place(sup, {
    locationId: loc,
    scopeKind: 'bin',
    scopeId: released.bin_id,
    reasonCode: 'investigation',
  });
  await holds.release(sup, r.id, 'Recounted: quantities match');

  // ---- adjustments: posted (small), draft, pending Manager, pending Owner
  const costed = async (p: Position): Promise<number> =>
    Number(
      (
        await ds.query(
          `SELECT coalesce(max(unit_cost_paise), 0)::bigint AS c FROM wms.cost_layers WHERE location_id = $1 AND sku_id = $2`,
          [loc, p.sku_id],
        )
      )[0].c,
    );
  const line = (p: Position, qtyDelta: number) => ({
    skuId: p.sku_id,
    binId: p.bin_id,
    batchId: p.batch_id ?? undefined,
    qtyDelta,
  });

  const small = take(pick);
  const posted = await adjustments.create(sup, {
    locationId: loc,
    kind: 'count',
    reasonCode: 'count_correction',
    note: 'Cycle count found 2 short',
    lines: [line(small, -2)],
  });
  const submitted = await adjustments.submit(sup, posted.id);
  if (submitted.status === 'approved') await adjustments.post(sup, posted.id);

  const draftPos = take(pick);
  await adjustments.create(sup, {
    locationId: loc,
    kind: 'found',
    reasonCode: 'found_stock',
    note: 'Found behind the rack during count',
    lines: [line(draftPos, 3)],
  });

  // Damage worth more than ₹5,000 → Manager; a loss above ₹50,000 → Owner.
  const pricey = [...pick].sort((a, b) => b.qty - a.qty);
  const forManager = take(pricey);
  const unitM = Math.max(await costed(forManager), 1);
  const qtyM = Math.min(forManager.qty, Math.ceil(600000 / unitM));
  const damage = await adjustments.create(sup, {
    locationId: loc,
    kind: 'damage',
    reasonCode: 'damaged_in_handling',
    note: 'Forklift hit the rack',
    lines: [line(forManager, -qtyM)],
  });
  await adjustments.submit(sup, damage.id);

  const forOwner = take(pricey);
  const unitO = Math.max(await costed(forOwner), 1);
  const qtyO = Math.min(forOwner.qty, Math.ceil(5200000 / unitO));
  const writeOff = await adjustments.create(mgr, {
    locationId: loc,
    kind: 'count',
    reasonCode: 'theft_loss',
    note: 'Annual count: unexplained loss',
    lines: [line(forOwner, -qtyO)],
  });
  await adjustments.submit(mgr, writeOff.id);

  // ---- moves: one open, one done
  const emptyPick: { id: string }[] = await ds.query(
    `SELECT b.id FROM wms.bins b JOIN wms.zones z ON z.id = b.zone_id
      WHERE b.location_id = $1 AND z.kind = 'pick' AND b.status = 'active' AND b.used_units = 0
      ORDER BY b.pick_sequence LIMIT 4`,
    [loc],
  );
  const mv1 = take(pick);
  await moves.create(sup, {
    locationId: loc,
    skuId: mv1.sku_id,
    batchId: mv1.batch_id ?? undefined,
    fromBinId: mv1.bin_id,
    toBinId: emptyPick[0].id,
    qty: Math.floor(mv1.qty / 2),
    note: 'Consolidate slow mover',
  });
  const mv2 = take(pick);
  const done = await moves.create(sup, {
    locationId: loc,
    skuId: mv2.sku_id,
    batchId: mv2.batch_id ?? undefined,
    fromBinId: mv2.bin_id,
    toBinId: emptyPick[1].id,
    qty: Math.floor(mv2.qty / 2),
  });
  await moves.execute(picker, done.id, {});

  // ---- replenishment: rules on pick faces whose SKU also sits in bulk, set so they trigger
  const bulkSkus = new Set((await positions('bulk', 20)).map((p) => p.sku_id));
  let rules = 0;
  for (const p of pick) {
    if (rules >= 6 || used.has(p.sku_id) || !bulkSkus.has(p.sku_id)) continue;
    used.add(p.sku_id);
    const below = rules < 3; // three below min, three healthy
    await replenishment.createRule(mgr, {
      locationId: loc,
      binId: p.bin_id,
      skuId: p.sku_id,
      minQty: below ? p.qty + 5 : Math.max(Math.floor(p.qty / 3), 0),
      maxQty: p.qty + 40,
    });
    rules += 1;
  }
  const generated = await replenishment.generate(sup, loc);

  // ---- batch recall (scenario 11): a batch with stock in BLR pick bins
  const [recallBatch]: { id: string }[] = await ds.query(
    `SELECT i.batch_id AS id FROM wms.inventory_items i JOIN wms.bins b ON b.id = i.bin_id
       JOIN wms.zones z ON z.id = b.zone_id JOIN wms.batches bt ON bt.id = i.batch_id
      WHERE i.location_id = $1 AND z.kind = 'pick' AND bt.status = 'active' AND i.state = 'available'
        AND NOT EXISTS (SELECT 1 FROM wms.reservations r WHERE r.batch_id = i.batch_id AND r.status = 'active')
        AND i.sku_id <> ALL($2::uuid[])
      ORDER BY i.qty DESC LIMIT 1`,
    [loc, [...used]],
  );
  let recall = 'no batch to recall';
  if (recallBatch) {
    const res = await batches.act(owner, recallBatch.id, {
      action: 'recall',
      reasonCode: 'recall',
      note: 'Supplier recall notice RC-2026-14',
    });
    recall = `recall ${res.batchNo}: ${res.sweep?.moveTasks ?? 0} quarantine moves`;
  }

  // ---- daily expiry sweep over the seeded expired batches
  const sweep = await batches.sweep(organisationId);

  return [
    '3 holds (1 released)',
    '4 adjustments (posted, draft, pending Manager, pending Owner)',
    '2 moves',
    `${rules} replenishment rules → ${generated.tasksCreated} tasks`,
    recall,
    `sweep: ${sweep.expired} expired, ${sweep.drafts} write-off drafts, ${sweep.moveTasks} quarantine moves`,
  ].join(', ');
}
