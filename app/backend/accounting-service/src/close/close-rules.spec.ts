import {
  bucketOf,
  CLOSE_ITEMS,
  daysBetween,
  ItemProgress,
  itemDone,
  softCloseProblems,
  tieModeOf,
} from './close-rules';

const ok = { state: 'ok', count: 0, detail: 'Clean' } as const;
const attention = { state: 'attention', count: 2, detail: '2 lines uncategorised' } as const;
const manual = { state: 'manual', count: 0, detail: 'Tick when done' } as const;

function all(over: Partial<Record<string, Partial<ItemProgress>>> = {}): ItemProgress[] {
  return CLOSE_ITEMS.map((d) => ({
    key: d.key,
    status: d.kind === 'manual' ? 'done' : 'open',
    evaluation: d.kind === 'manual' ? manual : ok,
    note: d.key === 'pnl_reviewed' ? 'Margins in line with October' : null,
    ...over[d.key],
  }));
}

describe('close checklist', () => {
  it('lists the Spec 3 §8.3 items once each', () => {
    const keys = CLOSE_ITEMS.map((i) => i.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys).toEqual(
      expect.arrayContaining([
        'banks_reconciled',
        'uncategorised_zero',
        'exceptions_zero',
        'controls_tied',
        'unbilled_grn',
        'courier_accrued',
        'settlements_ingested',
        'inventory_tied',
        'recurring_posted',
        'fx_revalued',
        'gst_reviewed',
        'tds_paid',
        'msme_overdue',
        'intercompany',
        'pnl_reviewed',
      ]),
    );
  });

  it('is ready when every item is clean or ticked', () => {
    expect(softCloseProblems(all())).toEqual([]);
  });

  it('never lets a blocking item be ticked while it is not clean', () => {
    const def = CLOSE_ITEMS.find((d) => d.key === 'uncategorised_zero')!;
    expect(
      itemDone(def, { key: def.key, status: 'done', evaluation: attention, note: 'later' }),
    ).toBe(false);
    expect(
      softCloseProblems(all({ uncategorised_zero: { status: 'done', evaluation: attention } })),
    ).toEqual(['No uncategorised bank lines: 2 lines uncategorised']);
  });

  it('lets a reviewable item with findings be ticked, and needs a note on the P&L review', () => {
    expect(
      softCloseProblems(all({ unbilled_grn: { evaluation: attention, status: 'done' } })),
    ).toEqual([]);
    expect(softCloseProblems(all({ unbilled_grn: { evaluation: attention } }))).toEqual([
      'Unbilled goods received reviewed is not done yet',
    ]);
    expect(softCloseProblems(all({ pnl_reviewed: { note: ' ' } }))).toEqual([
      'Write what you checked in the P&L review note',
    ]);
    expect(softCloseProblems(all({ intercompany: { status: 'not_applicable' } }))).toEqual([]);
  });
});

describe('tie-outs', () => {
  it('ages open items in 30-day buckets', () => {
    expect(daysBetween('2026-11-01', '2026-11-30')).toBe(29);
    expect(daysBetween('2026-10-31', '2026-11-30')).toBe(30);
    expect(bucketOf(30)).toBe('0-30');
    expect(bucketOf(31)).toBe('31-60');
    expect(bucketOf(90)).toBe('61-90');
    expect(bucketOf(91)).toBe('90+');
  });

  it('ties channel controls item by item and tax receivables by balance', () => {
    expect(tieModeOf('marketplace_receivable.amazon', 'platform')).toBe('items');
    expect(tieModeOf('grni', 'grn')).toBe('items');
    expect(tieModeOf('tds_receivable_194o', 'platform')).toBe('balance');
    expect(tieModeOf('tcs_receivable_gst', 'platform')).toBe('balance');
    expect(tieModeOf('inventory', 'location')).toBe('balance');
    expect(tieModeOf(null, 'party')).toBe('items');
  });
});
