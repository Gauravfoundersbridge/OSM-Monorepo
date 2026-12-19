import { INestApplicationContext } from '@nestjs/common';
import { OmsEventsService } from '../../outbound/oms-events.service';
import { OutboundSetupService } from '../../outbound/outbound-setup.service';
import { PickingService } from '../../outbound/picking.service';
import { ReadyService } from '../../outbound/ready.service';
import { WavesService } from '../../outbound/waves.service';
import { actorCtx } from './seed-operations';
import { seedPacking } from './seed-packing';
import { SeedSetup } from './seed-setup';

interface DetailLine {
  id: string;
  binId: string;
  skuId: string;
  batchId: string | null;
  remaining: number;
}

/**
 * P7 demo data (task.md §18 + P7) at BLR-WH1, all through the services: wave rules, pick
 * strategies, 20 totes; 30 allocated orders from the OMS stub (reserved through WMS); one
 * returned to OMS; a released wave with one pick list picked, one in progress with a short
 * pick (count task + hold) and the rest open; a draft wave; the rest on the ready list.
 * Then the P8 packing and dispatch demo (`seed-packing.ts`).
 */
export async function seedOutbound(
  app: INestApplicationContext,
  organisationId: string,
  setup: SeedSetup,
): Promise<string> {
  const blr = setup.locations['BLR-WH1'];
  const ops = actorCtx(organisationId, 'opshead', null);
  const sup = actorCtx(organisationId, 'sup.blr', [blr]);
  const picker = actorCtx(organisationId, 'pick.blr1', [blr]);
  const outboundSetup = app.get(OutboundSetupService);
  const oms = app.get(OmsEventsService);
  const ready = app.get(ReadyService);
  const waves = app.get(WavesService);
  const picking = app.get(PickingService);

  await outboundSetup.createRule(ops, 'wave_rules', {
    locationId: blr,
    name: 'Courier cut-off within 3 h',
    priority: 10,
    conditions: { cutoffWithinHours: 3 },
    outcome: { pickMode: 'auto', clusterSize: 3, maxOrders: 12, maxLines: 40 },
  });
  await outboundSetup.createRule(ops, 'wave_rules', {
    locationId: blr,
    name: 'Single-line batch picking',
    priority: 20,
    conditions: { lineMode: 'single' },
    outcome: { pickMode: 'batch', batchMaxOrders: 30 },
  });
  await outboundSetup.createRule(ops, 'pick_strategies', {
    locationId: blr,
    name: 'Expiry-tracked: FEFO',
    priority: 10,
    conditions: { expiryTracked: true },
    outcome: { allocation: 'fefo' },
  });
  await outboundSetup.createRule(ops, 'pick_strategies', {
    locationId: blr,
    name: 'Everything else: FIFO',
    priority: 100,
    conditions: {},
    outcome: { allocation: 'fifo' },
  });
  await outboundSetup.createTotes(ops, {
    locationId: blr,
    codes: Array.from({ length: 20 }, (_, i) => `TOTE-${String(i + 1).padStart(3, '0')}`),
  });

  const stub = await oms.stubOrders(sup, {
    locationId: blr,
    count: 30,
    seed: 4207,
    prefix: 'SO',
    maxLines: 3,
    cutoffWithinHours: 8,
    courierAccountIds: ['DELHIVERY', 'BLUEDART', 'XPRESSBEES'],
    channelIds: ['web', 'amazon', 'flipkart'],
  });

  // One order goes back to OMS (address problem).
  const list = await ready.list(sup, { location_id: blr, sort: 'cutoff_at:desc', page_size: 1 });
  const back = (list.data[0] as { orderId: string } | undefined)?.orderId;
  if (back)
    await ready.returnToOms(sup, back, {
      reasonCode: 'address_issue',
      note: 'Pincode not serviceable by the allocated courier',
    });

  // A released wave from the cut-off rule.
  const [rule] = (await outboundSetup.listRules(sup, 'wave_rules', { location_id: blr })) as {
    id: string;
  }[];
  let picklists = 0;
  let shorts = 0;
  const wave = await waves.create(sup, { locationId: blr, ruleId: rule.id }).catch(() => null);
  if (wave) {
    const released = await waves.release(sup, wave.id);
    picklists = released.picklists.length;
    const [first, second] = released.picklists;
    // First list: picked in full, bin by bin.
    if (first) {
      await picking.assign(sup, first.id, { userId: picker.actor.userId });
      await picking.setTotes(picker, first.id, { toteCodes: ['TOTE-001'] });
      await pickAll(picking, picker, first.id);
    }
    // Second list: one line picked, one short (not found), the rest still open.
    if (second) {
      await picking.assign(sup, second.id, { userId: picker.actor.userId });
      const detail = await picking.get(picker, second.id);
      const open = (detail.lines as DetailLine[]).filter((l) => l.remaining > 0);
      if (open[0]) await confirm(picking, picker, second.id, open[0]);
      if (open[1]) {
        await picking.short(picker, second.id, (open[1] as DetailLine).id, {
          reasonCode: 'not_found',
          note: 'Bin empty at pick',
        });
        shorts += 1;
      }
    }
  }

  // A draft wave of single-line orders waiting for release.
  const draft = await waves
    .create(sup, {
      locationId: blr,
      criteria: { lineMode: 'single', pickMode: 'batch', maxOrders: 5 },
    })
    .catch(() => null);

  // P8: packing, manifests and dispatch on top of the P7 state.
  const packed = await seedPacking(app, organisationId, setup);
  const remaining = await ready.list(sup, { location_id: blr });
  return `${packed}; ${stub.created} OMS stub orders, ${back ? 1 : 0} returned to OMS, ${wave ? 1 : 0} released wave (${picklists} pick lists, ${shorts} short pick), ${draft ? 1 : 0} draft wave, ${remaining.meta.total} ready`;
}

async function confirm(
  picking: PickingService,
  ctx: ReturnType<typeof actorCtx>,
  picklistId: string,
  line: DetailLine,
) {
  await picking.confirm(ctx, picklistId, {
    lineId: line.id,
    binId: line.binId,
    skuId: line.skuId,
    batchId: line.batchId ?? undefined,
    qty: line.remaining,
  });
}

async function pickAll(
  picking: PickingService,
  ctx: ReturnType<typeof actorCtx>,
  picklistId: string,
) {
  for (let guard = 0; guard < 200; guard++) {
    const detail = await picking.get(ctx, picklistId);
    if (!detail.next) return;
    const line = (detail.lines as DetailLine[]).find((l) => l.id === detail.next!.lineIds[0])!;
    await confirm(picking, ctx, picklistId, line);
  }
}
