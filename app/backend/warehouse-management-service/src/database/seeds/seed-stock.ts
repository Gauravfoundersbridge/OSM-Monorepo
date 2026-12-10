import { INestApplicationContext } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { Ctx } from '../../common/request-context';
import { LedgerLine, LedgerService } from '../../inventory/ledger/ledger.service';
import { ReservationsService } from '../../inventory/reservations/reservations.service';
import { StockCommandsService } from '../../inventory/stock-commands.service';
import { BinsService } from '../../setup/bins/bins.service';
import { prng, SeedSetup, SeedSku } from './seed-setup';

interface Deps {
  dataSource: DataSource;
  ledger: LedgerService;
  commands: StockCommandsService;
  reservations: ReservationsService;
  setup: INestApplicationContext;
}

interface SeedBin {
  id: string;
  code: string;
  measure: 'units' | 'volume' | 'weight';
  capUnits: number;
  capVolume: number;
  capWeight: number;
}

const DAY = 86_400_000;

/**
 * Stock part of the §18 seed: opening balances into receiving, put-away into pick faces and
 * bulk, then QC / damaged / returned / in-transit / marketplace-FC stock, near-full and
 * over-capacity bins, batch statuses, ≈150 reservations and three negative-risk SKUs.
 */
export async function seedStock(deps: Deps, ctx: Ctx, setup: SeedSetup): Promise<string> {
  const rand = prng(42);
  const pick = <T>(xs: T[]): T => xs[Math.floor(rand() * xs.length)];
  const between = (a: number, b: number): number => a + Math.floor(rand() * (b - a + 1));
  const ago = (days: number): Date =>
    new Date(Date.now() - days * DAY - Math.floor(rand() * 8) * 3_600_000);
  const { dataSource, ledger, commands, reservations } = deps;
  const binsSvc = deps.setup.get(BinsService);
  const org = ctx.organisationId;
  const post = (p: Omit<Parameters<LedgerService['post']>[0], 'organisationId' | 'actorUserId'>) =>
    ledger.post({ ...p, organisationId: org, actorUserId: null });

  // ---------------------------------------------------------------- batches (≈120)
  const offsets = [
    ...Array.from({ length: 5 }, () => -between(3, 25)),
    ...Array.from({ length: 10 }, () => between(5, 30)),
    ...Array.from({ length: 12 }, () => between(31, 60)),
    ...Array.from({ length: 15 }, () => between(61, 90)),
  ];
  const batched = setup.skus.filter((s) => s.batch);
  while (offsets.length < batched.length * 4) offsets.push(between(120, 540));
  for (let i = offsets.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [offsets[i], offsets[j]] = [offsets[j], offsets[i]];
  }
  const batchesBySku = new Map<string, { id: string; no: string; expiresOn: string }[]>();
  let bi = 0;
  for (const sku of batched) {
    const list: { id: string; no: string; expiresOn: string }[] = [];
    for (let k = 0; k < 4; k++) {
      const expires = new Date(Date.now() + offsets[bi++] * DAY);
      const made = new Date(expires.getTime() - between(360, 720) * DAY);
      const no = `${sku.code.slice(0, 3)}${made.getUTCFullYear() % 100}${String(made.getUTCMonth() + 1).padStart(2, '0')}-${String(k + 1).padStart(2, '0')}`;
      const batch = await commands.createBatch(
        ctx,
        {
          skuId: sku.id,
          batchNo: no,
          manufacturedOn: made.toISOString().slice(0, 10),
          expiresOn: expires.toISOString().slice(0, 10),
          unitCostPaise: String(Math.round(sku.costPaise * (0.95 + rand() * 0.1))),
        },
        undefined,
        'opening',
      );
      list.push({ id: batch.id, no, expiresOn: batch.expiresOn! });
    }
    // FEFO order: earliest expiry first
    batchesBySku.set(
      sku.id,
      list.sort((a, b) => a.expiresOn.localeCompare(b.expiresOn)),
    );
  }

  // ---------------------------------------------------------------- bins
  const binsOf = async (loc: string, zone: string): Promise<SeedBin[]> =>
    dataSource.query(
      `SELECT b.id, b.code, bt.capacity_measure AS measure, b.capacity_units AS "capUnits",
              coalesce(b.capacity_volume_cm3, 0)::float AS "capVolume", coalesce(b.capacity_weight_g, 0)::float AS "capWeight"
         FROM wms.bins b JOIN wms.bin_types bt ON bt.id = b.bin_type_id
        WHERE b.zone_id = $1 ORDER BY b.pick_sequence`,
      [setup.zones[loc][zone]],
    );
  const fit = (bin: SeedBin, sku: SeedSku, ratio: number): number =>
    Math.max(
      1,
      Math.floor(
        bin.measure === 'units'
          ? bin.capUnits * ratio
          : bin.measure === 'volume'
            ? (bin.capVolume * ratio) / sku.volumeCm3
            : (bin.capWeight * ratio) / sku.weightG,
      ),
    );

  const plan: Record<string, { skus: SeedSku[]; min: number; max: number }> = {
    'BLR-WH1': { skus: setup.skus, min: 500, max: 800 },
    'DEL-WH2': { skus: setup.skus.filter((_, i) => i % 4 !== 3), min: 350, max: 600 },
    'MUM-WH3': { skus: setup.skus.filter((s) => s.expiry), min: 200, max: 350 },
  };

  let units = 0;
  let postings = 0;
  const pickBinsBySku = new Map<string, { loc: string; binId: string; batchId: string | null }[]>();
  let nearFull = 0;
  let over = 0;
  const showcaseBins = new Set<string>(); // near-full / over-capacity demo bins: leave untouched

  for (const [loc, p] of Object.entries(plan)) {
    const locationId = setup.locations[loc];
    const rcv = await binsOf(loc, 'RCV');
    const qc = await binsOf(loc, 'QC');
    const dmg = await binsOf(loc, 'DMG');
    const ret = await binsOf(loc, 'RET');
    const bulk = await binsOf(loc, 'BLK');
    const pickPool = [...(await binsOf(loc, 'PCK-A')), ...(await binsOf(loc, 'PCK-B'))];
    const coolPool = loc === 'MUM-WH3' ? await binsOf(loc, 'COOL') : [];
    const bulkUsedG = new Map<string, number>();

    for (const [si, sku] of p.skus.entries()) {
      const total = between(p.min, p.max);
      const batches = batchesBySku.get(sku.id);
      // Split across batches: later-expiring batches hold more.
      const shares = batches ? [0.15, 0.2, 0.3, 0.35] : [1];
      const lines = shares.map((share, k) => ({
        batchId: batches ? batches[k].id : null,
        qty: Math.max(1, Math.round(total * share)),
      }));
      const opened = 30 - Math.floor(rand() * 6);
      const rcvBin = rcv[si % rcv.length];
      const cost = (): string => String(Math.round(sku.costPaise * (0.95 + rand() * 0.1)));

      await post({
        locationId,
        reasonCode: 'opening_balance',
        documentKind: 'stock_import',
        documentId: `OB-${loc}-${sku.code}`,
        occurredAt: ago(opened),
        lines: lines.map((l) => ({
          skuId: sku.id,
          batchId: l.batchId,
          toBinId: rcvBin.id,
          toState: 'received',
          qty: l.qty,
          unitCostPaise: cost(),
        })),
      });
      postings += 1;
      units += lines.reduce((s, l) => s + l.qty, 0);

      // Put-away: some stays in receiving (every 7th SKU keeps 5% received), every 2nd SKU
      // sends 10% of its first batch to QC hold, the rest goes to pick faces then bulk.
      const putaway: LedgerLine[] = [];
      const qcMoves: LedgerLine[] = [];
      let force = false;
      for (const [k, l] of lines.entries()) {
        let remaining = l.qty;
        if (si % 7 === 0 && k === lines.length - 1) remaining -= Math.ceil(l.qty * 0.05);
        if (si % 2 === 0 && k === 0) {
          const q = Math.ceil(l.qty * 0.1);
          qcMoves.push({
            skuId: sku.id,
            batchId: l.batchId,
            fromBinId: rcvBin.id,
            toBinId: qc[si % qc.length].id,
            fromState: 'received',
            toState: 'qc_hold',
            qty: q,
          });
          remaining -= q;
        }
        const pool =
          coolPool.length &&
          (sku.category === 'Skincare' || sku.category === 'Nutrition & supplements')
            ? coolPool
            : pickPool;
        const maxBins = pool.length > 60 ? 2 : 1;
        for (let b = 0; b < maxBins && remaining > 0 && pool.length > 0; b++) {
          const bin = pool.shift()!;
          let ratio = 0.55 + rand() * 0.35;
          if (loc === 'BLR-WH1' && nearFull < 5 && b === 0 && k === lines.length - 1) {
            ratio = 0.96 + rand() * 0.04;
            nearFull += 1;
            showcaseBins.add(bin.id);
          } else if (
            loc === 'BLR-WH1' &&
            over < 2 &&
            si >= 20 &&
            b === 0 &&
            k === lines.length - 1 &&
            !sku.batch
          ) {
            ratio = 1.08;
            over += 1;
            force = true;
            showcaseBins.add(bin.id);
          }
          const q = Math.min(remaining, fit(bin, sku, ratio));
          putaway.push({
            skuId: sku.id,
            batchId: l.batchId,
            fromBinId: rcvBin.id,
            toBinId: bin.id,
            fromState: 'received',
            toState: 'available',
            qty: q,
          });
          const key = `${loc}|${sku.id}`;
          pickBinsBySku.set(key, [
            ...(pickBinsBySku.get(key) ?? []),
            { loc, binId: bin.id, batchId: l.batchId },
          ]);
          remaining -= q;
        }
        while (remaining > 0) {
          const pallet =
            bulk.find((x) => (bulkUsedG.get(x.id) ?? 0) + sku.weightG <= x.capWeight * 0.85) ??
            bulk[0];
          const room = Math.max(
            1,
            Math.floor((pallet.capWeight * 0.85 - (bulkUsedG.get(pallet.id) ?? 0)) / sku.weightG),
          );
          const q = Math.min(remaining, room);
          putaway.push({
            skuId: sku.id,
            batchId: l.batchId,
            fromBinId: rcvBin.id,
            toBinId: pallet.id,
            fromState: 'received',
            toState: 'available',
            qty: q,
          });
          bulkUsedG.set(pallet.id, (bulkUsedG.get(pallet.id) ?? 0) + q * sku.weightG);
          remaining -= q;
        }
      }
      if (qcMoves.length) {
        await post({
          locationId,
          reasonCode: 'move',
          documentKind: 'move_task',
          documentId: `MV-QC-${loc}-${sku.code}`,
          occurredAt: ago(opened - 1),
          lines: qcMoves,
        });
        postings += 1;
      }
      await post({
        locationId,
        reasonCode: 'putaway',
        documentKind: 'putaway_task',
        documentId: `PA-${loc}-${sku.code}`,
        occurredAt: ago(opened - 1),
        lines: putaway,
        forceCapacity: force ? { reason: 'capacity_override' } : null,
      });
      postings += 1;

      // Damaged (≈3%): every 3rd SKU loses ≈9% of one pick bin to the damaged zone.
      const firstPick = putaway.find(
        (x) => !bulk.some((b) => b.id === x.toBinId) && !showcaseBins.has(x.toBinId!),
      );
      if (si % 3 === 1 && firstPick) {
        const q = Math.max(1, Math.floor(firstPick.qty * 0.25));
        await post({
          locationId,
          reasonCode: 'adjust_damage',
          documentKind: 'adjustment',
          documentId: `ADJ-SEED-${loc}-${sku.code}`,
          occurredAt: ago(between(1, 14)),
          lines: [
            {
              skuId: sku.id,
              batchId: firstPick.batchId,
              fromBinId: firstPick.toBinId,
              toBinId: dmg[si % dmg.length].id,
              fromState: 'available',
              toState: 'damaged',
              qty: q,
              note: 'damaged_in_handling',
            },
          ],
        });
        postings += 1;
      }
      // Returned (≈2%): every 4th SKU at BLR/DEL gets a customer return into RET.
      if (si % 4 === 2 && loc !== 'MUM-WH3') {
        const q = Math.max(2, Math.floor(total * 0.06));
        await post({
          locationId,
          reasonCode: 'return_receipt',
          documentKind: 'return_receipt',
          documentId: `RR-SEED-${loc}-${sku.code}`,
          occurredAt: ago(between(1, 10)),
          lines: [
            {
              skuId: sku.id,
              batchId: lines[lines.length - 1].batchId,
              toBinId: ret[si % ret.length].id,
              toState: 'returned',
              qty: q,
              unitCostPaise: cost(),
            },
          ],
        });
        postings += 1;
        units += q;
      }
    }

    // A few replenishments from bulk to pick faces (≈10 per warehouse).
    const bulkStock: { sku_id: string; batch_id: string | null; bin_id: string; qty: number }[] =
      await dataSource.query(
        `SELECT i.sku_id, i.batch_id, i.bin_id, i.qty::float AS qty FROM wms.inventory_items i JOIN wms.bins b ON b.id = i.bin_id
        WHERE b.zone_id = $1 AND i.state = 'available' AND i.qty > 40 ORDER BY b.pick_sequence, i.sku_id LIMIT 30`,
        [setup.zones[loc].BLK],
      );
    let replen = 0;
    for (const s of bulkStock) {
      if (replen >= 10) break;
      const target = (pickBinsBySku.get(`${loc}|${s.sku_id}`) ?? []).find(
        (x) => x.batchId === s.batch_id,
      );
      if (!target) continue;
      await post({
        locationId,
        reasonCode: 'replenish',
        documentKind: 'replenishment_task',
        documentId: `RPL-SEED-${loc}-${replen + 1}`,
        occurredAt: ago(between(0, 6)),
        lines: [
          {
            skuId: s.sku_id,
            batchId: s.batch_id,
            fromBinId: s.bin_id,
            toBinId: target.binId,
            fromState: 'available',
            toState: 'available',
            qty: 10,
          },
        ],
      }).then(
        () => {
          replen += 1;
          postings += 1;
        },
        () => undefined, // skip if the pick face would overflow
      );
    }
  }

  // ---------------------------------------------------------------- marketplace FC (no bins)
  const fcSkus = setup.skus.filter((s) => !s.batch).slice(0, 12);
  await post({
    locationId: setup.locations['AMZ-BLR8'],
    reasonCode: 'opening_balance',
    documentKind: 'stock_import',
    documentId: 'OB-AMZ-BLR8',
    occurredAt: ago(28),
    lines: fcSkus.map((s) => {
      const q = between(180, 320);
      units += q;
      return { skuId: s.id, toState: 'available', qty: q, unitCostPaise: String(s.costPaise) };
    }),
  });
  postings += 1;

  // ---------------------------------------------------------------- in transit (≈1%): BLR → IN-TRANSIT
  const transfers = setup.skus.filter((s) => !s.batch).slice(12, 16);
  for (const [i, sku] of transfers.entries()) {
    const source = (pickBinsBySku.get(`BLR-WH1|${sku.id}`) ?? [])[0];
    if (!source) continue;
    const q = 120;
    const doc = `STN-SEED-${String(i + 1).padStart(4, '0')}`;
    const [{ qty }] = await dataSource.query(
      `SELECT coalesce(sum(qty), 0)::float AS qty FROM wms.inventory_items WHERE bin_id = $1 AND sku_id = $2 AND state = 'available'`,
      [source.binId, sku.id],
    );
    const moveQty = Math.min(q, qty);
    if (moveQty <= 0) continue;
    await post({
      locationId: setup.locations['BLR-WH1'],
      reasonCode: 'transfer_out',
      documentKind: 'stn',
      documentId: doc,
      occurredAt: ago(2),
      lines: [{ skuId: sku.id, fromBinId: source.binId, fromState: 'available', qty: moveQty }],
    });
    await post({
      locationId: setup.locations['IN-TRANSIT'],
      reasonCode: 'transfer_in',
      documentKind: 'stn',
      documentId: doc,
      occurredAt: ago(2),
      lines: [
        { skuId: sku.id, toState: 'available', qty: moveQty, unitCostPaise: String(sku.costPaise) },
      ],
    });
    postings += 2;
  }

  // ---------------------------------------------------------------- batch statuses: 2 blocked, 1 recalled
  const longDated: { id: string; batch_no: string }[] = await dataSource.query(
    `SELECT DISTINCT bt.id, bt.batch_no, bt.expires_on FROM wms.batches bt JOIN wms.inventory_items i ON i.batch_id = bt.id AND i.qty > 0
      WHERE bt.organisation_id = $1 AND bt.expires_on > current_date + 120 ORDER BY bt.expires_on DESC, bt.batch_no LIMIT 3`,
    [org],
  );
  for (const [i, b] of longDated.entries()) {
    const status = i === 2 ? 'recalled' : 'blocked';
    await dataSource.query(
      `UPDATE wms.batches SET status = $2, version = version + 1 WHERE id = $1`,
      [b.id, status],
    );
    await dataSource.query(
      `INSERT INTO wms.audit_entries (organisation_id, action, subject_kind, subject_id, after, reason, occurred_at)
       VALUES ($1, $2, 'batch', $3, $4, $5, now())`,
      [
        org,
        `batch.${status}`,
        b.id,
        JSON.stringify({ batchNo: b.batch_no, status }),
        i === 2 ? 'recall' : 'quality_complaint',
      ],
    );
  }
  await dataSource.query(
    `SELECT wms.refresh_stock_summary($1, x.location_id, x.sku_id) FROM (SELECT DISTINCT location_id, sku_id FROM wms.inventory_items) x`,
    [org],
  );

  // ---------------------------------------------------------------- reservations (≈150)
  const resPlan: [string, number][] = [
    ['BLR-WH1', 90],
    ['DEL-WH2', 35],
    ['MUM-WH3', 22],
  ];
  let reserved = 0;
  let orderNo = 1000;
  for (const [loc, count] of resPlan) {
    const skus = plan[loc].skus;
    for (let i = 0; i < count; i++) {
      orderNo += 1;
      const sku = pick(skus);
      const soon = reserved < 5;
      await reservations
        .reserve(ctx, {
          locationId: setup.locations[loc],
          skuId: sku.id,
          qty: between(1, 4),
          ownerKind: 'order_line',
          ownerId: `SEED-ORD-${orderNo}-L1`,
          expiresAt: new Date(Date.now() + (soon ? 40 * 60_000 : between(6, 48) * 3_600_000)),
        })
        .then(
          () => void (reserved += 1),
          () => undefined, // not enough sellable stock for this SKU (e.g. only expired batches): skip
        );
    }
  }

  // Three negative-risk SKUs at BLR: reserve 90% of what is promisable, then block their pick bins.
  const risky = setup.skus.filter((s) => !s.batch).slice(2, 5);
  const blockReasons = ['damaged_rack', 'cycle_count', 'pest_control'];
  let blocked = 0;
  for (const [i, sku] of risky.entries()) {
    const [a] = await reservations.availability(ctx, [sku.id], setup.locations['BLR-WH1']);
    const qty = Math.floor((a?.availableToPromise ?? 0) * 0.9);
    if (qty <= 0) continue;
    orderNo += 1;
    await reservations.reserve(ctx, {
      locationId: setup.locations['BLR-WH1'],
      skuId: sku.id,
      qty,
      ownerKind: 'order_line',
      ownerId: `SEED-ORD-${orderNo}-L1`,
      expiresAt: new Date(Date.now() + 24 * 3_600_000),
    });
    reserved += 1;
    for (const bin of pickBinsBySku.get(`BLR-WH1|${sku.id}`) ?? []) {
      const [row] = await dataSource.query(`SELECT status FROM wms.bins WHERE id = $1`, [
        bin.binId,
      ]);
      if (row.status === 'blocked') continue;
      await binsSvc.setBlocked(ctx, bin.binId, true, {
        reasonCode: blockReasons[i],
        note: 'Seed: negative-risk demo',
      });
      blocked += 1;
    }
  }

  const [{ rows }] = await dataSource.query(
    `SELECT count(*)::int AS rows FROM wms.stock_ledger WHERE organisation_id = $1`,
    [org],
  );
  return `${units} units received, ${postings} postings, ${rows} ledger rows, ${batched.length * 4} batches, ${reserved} reservations, ${blocked} bins blocked, ${nearFull} near-full, ${over} over capacity`;
}
