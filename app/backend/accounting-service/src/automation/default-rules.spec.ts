import { D2C_CHART_TEMPLATE } from '../ledger/chart-template';
import { DEFAULT_POSTING_SETTINGS } from '../posting/posting.service';
import { evaluate, matches, templateProblems } from '../posting/template';
import { BUILT_IN_EVENTS, DEFAULT_RULES } from './default-rules';
import { SAMPLES } from './event-contracts';

const keys = new Set(D2C_CHART_TEMPLATE.map((a) => a.systemKey).filter(Boolean));
/** Same fallback as AccountsService.resolve: a sub-key falls back to its parent key. */
function resolves(ref: string): boolean {
  for (let key = ref; key; key = key.includes('.') ? key.slice(0, key.lastIndexOf('.')) : '')
    if (keys.has(key)) return true;
  return false;
}

function scopeOf(key: string) {
  const sample = SAMPLES[key];
  return { ...sample.event, settings: { ...DEFAULT_POSTING_SETTINGS, ...sample.settings } };
}

describe('default posting rules (Spec 3 §9)', () => {
  it('has unique keys and names, and a sample event for every rule', () => {
    expect(new Set(DEFAULT_RULES.map((r) => r.key)).size).toBe(DEFAULT_RULES.length);
    expect(new Set(DEFAULT_RULES.map((r) => `${r.eventType}/${r.name}`)).size).toBe(
      DEFAULT_RULES.length,
    );
    for (const rule of DEFAULT_RULES) expect(SAMPLES[rule.key]).toBeDefined();
    expect(Object.keys(SAMPLES).sort()).toEqual(DEFAULT_RULES.map((r) => r.key).sort());
  });

  it('covers every §9 event, as a rule or a built-in document', () => {
    const covered = new Set([
      ...DEFAULT_RULES.map((r) => r.eventType),
      ...BUILT_IN_EVENTS.map((b) => b.eventType),
    ]);
    for (const type of [
      'oms.order.invoiced',
      'oms.shipment.delivered',
      'oms.shipment.picked_up',
      'oms.shipment.rto_delivered',
      'oms.order.cancelled',
      'wms.return.received',
      'oms.refund.executed',
      'wms.grn.posted',
      'books.landed_cost.posted',
      'wms.stock.adjusted',
      'wms.package.packed',
      'wms.return.graded',
      'wms.transfer.dispatched',
      'wms.transfer.received',
      'recon.settlement.matched',
      'recon.cod_remittance.matched',
      'recon.courier_invoice.matched',
      'recon.recovery.realised',
      'recon.variance.accepted',
      'platform.approval.approved',
    ])
      expect(covered).toContain(type);
  });

  it.each(DEFAULT_RULES.map((r) => [r.key, r] as const))(
    '%s: valid, chosen for its sample, balanced, accounts in the D2C chart',
    (key, rule) => {
      expect(templateProblems(rule.template, rule.conditions)).toEqual([]);
      const scope = scopeOf(key);
      expect(scope.type).toBe(rule.eventType);
      // The engine takes the first matching rule by priority: it must be this one.
      const chosen = DEFAULT_RULES.filter((r) => r.eventType === rule.eventType)
        .sort((a, b) => a.priority - b.priority)
        .find((r) => matches(r.conditions, scope));
      expect(chosen?.key).toBe(key);
      if (rule.template.noJournal) return;
      const result = evaluate(rule.template, SAMPLES[key].event);
      expect(result.lines.length).toBeGreaterThanOrEqual(2);
      const debit = result.lines.reduce((t, l) => t + l.debitPaise, 0);
      const credit = result.lines.reduce((t, l) => t + l.creditPaise, 0);
      expect(debit).toBe(credit);
      expect(debit).toBeGreaterThan(0);
      for (const l of result.lines)
        expect([l.accountRef, resolves(l.accountRef)]).toEqual([l.accountRef, true]);
      expect(result.journalDate).toMatch(/^2026-11-\d\d$/);
    },
  );

  it('posts a prepaid website order to the gateway control, by order', () => {
    const r = evaluate(
      DEFAULT_RULES.find((x) => x.key === 'order-invoiced:prepaid')!.template,
      SAMPLES['order-invoiced:prepaid'].event,
    );
    expect(
      r.lines.map((l) => [l.accountRef, l.debitPaise, l.creditPaise, l.subLedgerId ?? null]),
    ).toEqual([
      ['gateway_receivable.razorpay', 112100, 0, 'ORD-PREPAID-1001'],
      ['sales_revenue.website', 0, 90000, null],
      ['shipping_income', 0, 5000, null],
      ['output_gst.cgst', 0, 8550, null],
      ['output_gst.sgst', 0, 8550, null],
    ]);
  });

  it('defers website revenue when recognised at delivery, and releases it on delivery', () => {
    const inv = evaluate(
      DEFAULT_RULES.find((x) => x.key === 'order-invoiced:cod:deferred')!.template,
      SAMPLES['order-invoiced:cod:deferred'].event,
    );
    expect(inv.lines.find((l) => l.accountRef === 'deferred_revenue')?.creditPaise).toBe(95000);
    const del = evaluate(
      DEFAULT_RULES.find((x) => x.key === 'shipment-delivered:deferred')!.template,
      SAMPLES['shipment-delivered:deferred'].event,
    );
    expect(del.lines.map((l) => [l.accountRef, l.debitPaise, l.creditPaise])).toEqual([
      ['deferred_revenue', 95000, 0],
      ['sales_revenue.website', 0, 90000],
      ['shipping_income', 0, 5000],
    ]);
  });

  it('turns a negative round-off or true-up to the other side', () => {
    const inv = evaluate(
      DEFAULT_RULES.find((x) => x.key === 'order-invoiced:marketplace')!.template,
      SAMPLES['order-invoiced:marketplace'].event,
    );
    expect(inv.lines.find((l) => l.accountRef === 'round_off')).toMatchObject({
      debitPaise: 23,
      creditPaise: 0,
    });
    const stl = evaluate(
      DEFAULT_RULES.find((x) => x.key === 'settlement:marketplace')!.template,
      SAMPLES['settlement:marketplace'].event,
    );
    expect(stl.lines.find((l) => l.accountRef === 'fee_trueup')).toMatchObject({
      debitPaise: 0,
      creditPaise: 20,
    });
    expect(
      stl.lines.filter((l) => l.accountRef.startsWith('marketplace_fee.')).map((l) => l.accountRef),
    ).toEqual(['marketplace_fee.commission', 'marketplace_fee.fixed', 'marketplace_fee.shipping']);
  });

  it('keeps a prepaid refund owed to the customer until OMS refunds it', () => {
    const rto = evaluate(
      DEFAULT_RULES.find((x) => x.key === 'rto-delivered:prepaid')!.template,
      SAMPLES['rto-delivered:prepaid'].event,
    );
    expect(rto.lines.find((l) => l.accountRef === 'customer_advances')).toMatchObject({
      creditPaise: 112100,
      subLedgerId: 'ORD-PREPAID-1001',
    });
    expect(rto.lines.find((l) => l.accountRef === 'freight_accrual.delhivery')).toMatchObject({
      creditPaise: 6500,
      subLedgerId: 'DLV123456789',
    });
    const refund = evaluate(
      DEFAULT_RULES.find((x) => x.key === 'refund-executed:gateway')!.template,
      SAMPLES['refund-executed:gateway'].event,
    );
    expect(refund.lines.map((l) => [l.accountRef, l.debitPaise, l.creditPaise])).toEqual([
      ['customer_advances', 112100, 0],
      ['gateway_receivable.razorpay', 0, 112100],
    ]);
  });

  it('books a stock loss and a gain with one rule', () => {
    const rule = DEFAULT_RULES.find((x) => x.key === 'stock-adjusted:shrinkage')!;
    const loss = evaluate(rule.template, SAMPLES['stock-adjusted:shrinkage'].event);
    expect(loss.lines.map((l) => [l.accountRef, l.debitPaise, l.creditPaise])).toEqual([
      ['inventory', 0, 15500],
      ['inventory_shrinkage', 15500, 0],
    ]);
    const gain = evaluate(rule.template, {
      ...SAMPLES['stock-adjusted:shrinkage'].event,
      data: {
        ...SAMPLES['stock-adjusted:shrinkage'].event.data,
        reason: 'found',
        value_paise: 2000,
      },
    });
    expect(gain.lines[0]).toMatchObject({ accountRef: 'inventory', debitPaise: 2000 });
  });
});
