import { INestApplicationContext } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { FilesService } from '../../files/files.service';
import { HardwareService } from '../../floor/hardware/hardware.service';
import { DispatchService } from '../../outbound/dispatch.service';
import { OmsEventsService } from '../../outbound/oms-events.service';
import { PackingService } from '../../outbound/packing.service';
import { PickingService } from '../../outbound/picking.service';
import { ReadyService } from '../../outbound/ready.service';
import { WavesService } from '../../outbound/waves.service';
import { actorCtx } from './seed-operations';
import { SeedSetup } from './seed-setup';

/** 1×1 PNG used as the seeded "sealed box" photo and courier signature. */
const PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

type Ctx = ReturnType<typeof actorCtx>;

interface SessionLine {
  orderLineId: string;
  skuId: string;
  remaining: number;
  batches: { batchId: string | null; remaining: number }[];
}

/**
 * P8 demo data at BLR-WH1, all through the services (task.md §18 rules): boxes, a scale and
 * a packing station; a second released wave (with a gift-box bundle order) picked in full;
 * packed orders (one in two boxes, one weight override by the supervisor), a manifest closed
 * with an accepted exception and signed by the courier (dispatched), an open manifest with one
 * scan, a package waiting for a manifest, an order still being packed, one left picked, and
 * an OMS cancel after packing that leaves an unpack task.
 */
export async function seedPacking(
  app: INestApplicationContext,
  organisationId: string,
  setup: SeedSetup,
): Promise<string> {
  const blr = setup.locations['BLR-WH1'];
  const ops = actorCtx(organisationId, 'opshead', null);
  const sup = actorCtx(organisationId, 'sup.blr', [blr]);
  const picker = actorCtx(organisationId, 'pick.blr1', [blr]);
  const packer = actorCtx(organisationId, 'pack.blr1', [blr]);
  const ds = app.get(DataSource);
  const hardware = app.get(HardwareService);
  const files = app.get(FilesService);
  const oms = app.get(OmsEventsService);
  const ready = app.get(ReadyService);
  const waves = app.get(WavesService);
  const picking = app.get(PickingService);
  const packing = app.get(PackingService);
  const dispatch = app.get(DispatchService);

  // ---- hardware: boxes, scale, packing station
  const boxes = [];
  for (const [code, name, l, w, h, tare] of [
    ['BOX-S', 'Small mailer', 250, 200, 100, 120],
    ['BOX-M', 'Medium carton', 350, 250, 150, 220],
    ['BOX-L', 'Large carton', 450, 350, 250, 380],
  ] as const)
    boxes.push(
      await hardware.createBoxPreset(ops, {
        locationId: blr,
        code,
        name,
        lengthMm: l,
        widthMm: w,
        heightMm: h,
        tareG: tare,
        maxWeightG: 20000,
      }),
    );
  const scale = await hardware.createScale(ops, {
    locationId: blr,
    code: 'SCL-PAK-01',
    name: 'Pack bench scale 1',
    model: 'Essae DS-852',
    connection: 'web_serial',
    protocol: 'essae',
  });
  const station = await hardware.createStation(ops, {
    locationId: blr,
    code: 'PAK-01',
    name: 'Packing bench 1',
    kind: 'packing',
    scaleId: scale.id,
    boxSet: boxes.map((b) => b.id),
  });

  // ---- more picked orders: stub orders (one with the gift box) in a wave picked in full
  const [gift] = (await ds.query(
    `SELECT id FROM wms.skus WHERE organisation_id = $1 AND code = 'BND-GIFT-001' AND is_bundle`,
    [organisationId],
  )) as { id: string }[];
  const extra = await oms.stubOrders(sup, {
    locationId: blr,
    count: 4,
    seed: 8801,
    prefix: 'SP',
    maxLines: 2,
    maxQty: 2,
    cutoffWithinHours: 6,
    courierAccountIds: ['DELHIVERY', 'BLUEDART'],
    channelIds: ['web'],
    ...(gift ? { bundleSkuIds: [gift.id], bundleEvery: 4 } : {}),
  });
  const readyNow = await ready.list(sup, { location_id: blr, page_size: 200 });
  const orderIds = [
    ...extra.orders.map((o) => o.orderId),
    ...(readyNow.data as { orderId: string; lineCount: number }[])
      .filter((o) => !extra.orders.some((x) => x.orderId === o.orderId))
      .slice(0, 6)
      .map((o) => o.orderId),
  ];
  const wave = await waves
    .create(sup, { locationId: blr, orderIds, criteria: { pickMode: 'single' } })
    .catch(() => null);
  if (!wave) return 'no packing demo (nothing to wave)';
  const released = await waves.release(sup, wave.id);
  for (const list of released.picklists) {
    await picking.assign(sup, list.id, { userId: picker.actor.userId });
    await pickAll(picking, picker, list.id);
  }

  // ---- pack: every picked order, oldest cut-off first
  const queue = (
    await packing.queue(packer, { location_id: blr, status: 'picked', page_size: 100 })
  ).data as { orderId: string; unitsToPack: number; courierAccountId: string }[];
  const photo = async () =>
    (
      await files.upload(
        packer,
        { buffer: PIXEL, mimetype: 'image/png', originalname: 'sealed.png', size: PIXEL.length },
        { kind: 'photo', locationId: blr, ownerKind: 'package' },
      )
    ).id;
  const sealed: { orderId: string; courier: string }[] = [];
  let overrides = 0;
  let twoBox = false;
  let stillPacking: string | null = null;
  const toPack = queue.filter((o) => o.unitsToPack > 0);
  for (const [i, order] of toPack.entries()) {
    if (i === toPack.length - 1) break; // one order stays on the pack queue (picked)
    const session = await packing.session(packer, order.orderId);
    const lines = session.lines as SessionLine[];
    const units = lines.reduce((s, l) => s + l.remaining, 0);
    const split = !twoBox && units >= 2 && lines.every((l) => !('bundle' in l) || !l.bundle);
    const partial = stillPacking === null && i === toPack.length - 2;
    const boxesFor = split ? 2 : 1;
    for (let b = 0; b < boxesFor; b++) {
      const pkg = await packing.create(packer, {
        orderId: order.orderId,
        stationId: station.id,
        boxPresetId: boxes[units > 3 ? 1 : 0].id,
      });
      const left = (await packing.session(packer, order.orderId)).lines as SessionLine[];
      let budget = split && b === 0 ? Math.floor(units / 2) : Infinity;
      for (const line of left)
        for (const batch of line.batches) {
          const qty = Math.min(batch.remaining, budget);
          if (qty <= 0) continue;
          await packing.addItem(packer, pkg.id, {
            skuId: line.skuId,
            batchId: batch.batchId ?? undefined,
            qty,
            orderLineId: line.orderLineId,
          });
          budget -= qty;
        }
      if (partial) {
        stillPacking = order.orderId; // scanned, not yet weighed: shows as "packing"
        break;
      }
      const view = await packing.get(packer, pkg.id);
      const expected = (view.expectedWeightG as number | null) ?? 500;
      // The first sealed box of the run reads 12 % heavy: the supervisor overrides it.
      const heavy = overrides === 0 && sealed.length === 1;
      await packing.weigh(packer, pkg.id, {
        weightG: heavy ? Math.round(expected * 1.12) + 25 : expected + 4,
        source: heavy ? 'manual' : 'scale',
        scaleId: heavy ? undefined : scale.id,
      });
      if (heavy) {
        await packing.overrideWeight(sup, pkg.id, {
          reasonCode: 'weight_mismatch_ok',
          note: 'Extra bubble wrap for glass jars',
        });
        overrides += 1;
      }
      await packing.addPhoto(packer, pkg.id, await photo());
      const label = await packing.label(packer, pkg.id, {});
      // A second box makes the first label "1 of 1" stale: reprint it before closing.
      for (const id of label.reprint) await packing.label(packer, id, {});
      await packing.close(packer, pkg.id, { awb: label.awb as string });
    }
    if (split) twoBox = true;
    if (stillPacking !== order.orderId)
      sealed.push({ orderId: order.orderId, courier: order.courierAccountId });
  }

  // ---- OMS cancels one packed order: its package waits for unpack
  const cancelled = sealed.pop();
  if (cancelled)
    await oms.receive(sup, {
      type: 'oms.order.cancelled',
      data: { orderId: cancelled.orderId, reason: 'Customer cancelled after packing' },
    });

  // ---- dispatch: the courier with most packages ships (one left out, accepted as exception);
  //      the other courier's manifest stays open with one scan.
  const byCourier = new Map<string, string[]>();
  for (const s of sealed)
    byCourier.set(s.courier, [...(byCourier.get(s.courier) ?? []), s.orderId]);
  const couriers = [...byCourier.entries()].sort((a, b) => b[1].length - a[1].length);
  let dispatched = 0;
  let openScans = 0;
  const packagesOf = async (orderId: string) =>
    (
      (await packing.session(packer, orderId)).packages as unknown as {
        awb: string | null;
        status: string;
      }[]
    ).filter((p) => p.status === 'closed');
  if (couriers[0]) {
    const [courier, orders] = couriers[0];
    const mf = await dispatch.open(packer, { locationId: blr, courierAccountId: courier });
    const all = (await Promise.all(orders.map(packagesOf))).flat();
    const scan = all.length > 1 ? all.slice(0, -1) : all;
    for (const p of scan) await dispatch.scan(packer, { manifestId: mf.id, code: p.awb! });
    await dispatch.close(sup, mf.id, {
      acceptExceptions: true,
      reason: 'Box re-taped, ships with the next pickup',
    });
    const signature = await files.upload(
      packer,
      { buffer: PIXEL, mimetype: 'image/png', originalname: 'signature.png', size: PIXEL.length },
      { kind: 'signature', locationId: blr, ownerKind: 'manifest', ownerId: mf.id },
    );
    const done = await dispatch.signature(packer, mf.id, {
      courierRepName: 'Ravi Kumar',
      vehicleNo: 'KA01AB1234',
      signatureFileId: signature.id,
    });
    dispatched = ('dispatchedPackages' in done ? done.dispatchedPackages : 0) ?? 0;
  }
  if (couriers[1]) {
    const [courier, orders] = couriers[1];
    const mf = await dispatch.open(packer, { locationId: blr, courierAccountId: courier });
    const [first] = await packagesOf(orders[0]);
    if (first?.awb) {
      await dispatch.scan(packer, { manifestId: mf.id, code: first.awb });
      openScans = 1;
    }
  }

  const [counts] = await ds.query(
    `SELECT count(*) FILTER (WHERE status = 'closed')::int AS packed,
            count(*) FILTER (WHERE status = 'dispatched')::int AS dispatched,
            count(*) FILTER (WHERE status = 'manifested')::int AS manifested,
            count(*) FILTER (WHERE status = 'open')::int AS open
       FROM wms.packages WHERE organisation_id = $1`,
    [organisationId],
  );
  return `box presets ${boxes.length}, station PAK-01, ${released.picklists.length} more pick lists picked; packages: ${counts.open} open, ${counts.packed} packed, ${counts.manifested} manifested, ${counts.dispatched} dispatched (${dispatched} on the signed manifest, ${openScans} on the open one), ${overrides} weight override, ${twoBox ? 1 : 0} two-box order, ${cancelled ? 1 : 0} unpack task`;
}

async function pickAll(picking: PickingService, ctx: Ctx, picklistId: string) {
  for (let guard = 0; guard < 200; guard++) {
    const detail = await picking.get(ctx, picklistId);
    if (!detail.next) return;
    const line = (
      detail.lines as {
        id: string;
        binId: string;
        skuId: string;
        batchId: string | null;
        remaining: number;
      }[]
    ).find((l) => l.id === detail.next!.lineIds[0])!;
    await picking.confirm(ctx, picklistId, {
      lineId: line.id,
      binId: line.binId,
      skuId: line.skuId,
      batchId: line.batchId ?? undefined,
      qty: line.remaining,
    });
  }
}
