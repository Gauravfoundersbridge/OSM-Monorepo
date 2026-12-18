import { Candidate } from '../inventory/allocation/fefo';
import {
  AlternativeCandidate,
  allocateWave,
  allocationMethod,
  BinFacts,
  nextStop,
  OrderToAllocate,
  PickLineState,
  PlanLine,
  planPicklists,
  ReadyOrder,
  selectWaveOrders,
  suggestAlternativeBin,
  waveKind,
} from './wave-planner';

const now = new Date('2026-12-18T08:00:00Z');
const today = new Date('2026-12-18T00:00:00Z');
const hours = (h: number): Date => new Date(now.getTime() + h * 3_600_000);

const order = (p: Partial<ReadyOrder> & { orderId: string }): ReadyOrder => ({
  id: p.orderId,
  cutoffAt: null,
  priority: 0,
  shipBy: null,
  allocatedAt: new Date('2026-12-18T06:00:00Z'),
  courierAccountId: 'DEL',
  channelId: 'web',
  lineCount: 1,
  ...p,
});

const cand = (p: Partial<Candidate>): Candidate => ({
  binId: 'b1',
  batchId: null,
  qty: 10,
  expiresOn: null,
  receivedOn: null,
  batchStatus: null,
  pickSequence: 1,
  zoneKind: 'pick',
  binStatus: 'active',
  isPickable: true,
  ...p,
});

describe('selectWaveOrders', () => {
  const orders = [
    order({ orderId: 'late', cutoffAt: hours(10) }),
    order({ orderId: 'soon', cutoffAt: hours(1) }),
    order({ orderId: 'soon-prio', cutoffAt: hours(1), priority: 1 }),
    order({ orderId: 'nocut' }),
    order({ orderId: 'other-courier', cutoffAt: hours(1), courierAccountId: 'BLD' }),
    order({ orderId: 'multi', cutoffAt: hours(2), lineCount: 3 }),
  ];

  it('takes orders inside the cut-off window, earliest cut-off then priority first', () => {
    const r = selectWaveOrders(orders, { cutoffWithinHours: 4, courierAccountIds: ['DEL'] }, now);
    expect(r.selected.map((o) => o.orderId)).toEqual(['soon-prio', 'soon', 'multi']);
    expect(r.cappedOut).toBe(0);
  });

  it('separates single-line and multi-line orders', () => {
    expect(
      selectWaveOrders(orders, { lineMode: 'multi' }, now).selected.map((o) => o.orderId),
    ).toEqual(['multi']);
    expect(selectWaveOrders(orders, { lineMode: 'single' }, now).selected).toHaveLength(5);
  });

  it('stops at the order and line caps without letting later orders jump the queue', () => {
    const r = selectWaveOrders(orders, { maxLines: 4 }, now);
    // soon-prio + other-courier + soon (same cut-off: by order id) = 3; multi (3) would make 6.
    expect(r.selected.map((o) => o.orderId)).toEqual(['soon-prio', 'other-courier', 'soon']);
    expect(r.cappedOut).toBe(3);
    expect(selectWaveOrders(orders, { maxOrders: 2 }, now).selected).toHaveLength(2);
  });
});

describe('allocationMethod', () => {
  const sku = {
    id: 's1',
    itemClass: 'general',
    category: 'Bath',
    isExpiryTracked: false,
    minShelfLifeDays: null,
  };
  it('defaults to FEFO for expiry-tracked SKUs and FIFO otherwise', () => {
    expect(allocationMethod(sku, [])).toBe('fifo');
    expect(allocationMethod({ ...sku, isExpiryTracked: true }, [])).toBe('fefo');
  });
  it('uses the first matching strategy by priority', () => {
    const rules = [
      { priority: 20, conditions: {}, outcome: { allocation: 'fifo' as const } },
      { priority: 10, conditions: { category: 'Bath' }, outcome: { allocation: 'fefo' as const } },
    ];
    expect(allocationMethod(sku, rules)).toBe('fefo');
    expect(allocationMethod({ ...sku, category: 'Hair' }, rules)).toBe('fifo');
  });
});

describe('allocateWave', () => {
  const line = (orderLineId: string, skuId: string, qty: number) => ({
    orderLineId,
    skuId,
    qty,
    reservationId: `r-${orderLineId}`,
    pinned: [],
  });

  it('FEFO picks the earliest batch and skips one inside the channel minimum shelf life (scenario 10)', () => {
    const candidates = new Map([
      [
        'vit',
        [
          cand({
            binId: 'b-late',
            batchId: 'late',
            expiresOn: '2027-12-01',
            batchStatus: 'active',
          }),
          cand({ binId: 'b-mid', batchId: 'mid', expiresOn: '2027-03-01', batchStatus: 'active' }),
          cand({
            binId: 'b-soon',
            batchId: 'soon',
            expiresOn: '2027-01-10',
            batchStatus: 'active',
          }),
        ],
      ],
    ]);
    const skus = new Map([['vit', { method: 'fefo' as const, minShelfLifeDays: null }]]);
    const plain = allocateWave(
      [{ key: 'o1', minShelfLifeDays: null, lines: [line('l1', 'vit', 4)] }],
      candidates,
      skus,
      today,
    );
    expect(plain.allocated[0].lines[0].parts).toEqual([
      { binId: 'b-soon', batchId: 'soon', qty: 4 },
    ]);
    const channel = allocateWave(
      [{ key: 'o1', minShelfLifeDays: 60, lines: [line('l1', 'vit', 4)] }],
      candidates,
      skus,
      today,
    );
    expect(channel.allocated[0].lines[0].parts).toEqual([
      { binId: 'b-mid', batchId: 'mid', qty: 4 },
    ]);
  });

  it('lets each order see what earlier orders took and leaves out a short order whole', () => {
    const candidates = new Map([
      ['a', [cand({ binId: 'a1', qty: 5 }), cand({ binId: 'a2', qty: 2, pickSequence: 5 })]],
      ['b', [cand({ binId: 'b1', qty: 1 })]],
    ]);
    const skus = new Map([
      ['a', { method: 'fifo' as const, minShelfLifeDays: null }],
      ['b', { method: 'fifo' as const, minShelfLifeDays: null }],
    ]);
    const orders: OrderToAllocate[] = [
      { key: 'o1', minShelfLifeDays: null, lines: [line('1', 'a', 6)] },
      { key: 'o2', minShelfLifeDays: null, lines: [line('2', 'a', 1), line('3', 'b', 2)] },
      { key: 'o3', minShelfLifeDays: null, lines: [line('4', 'a', 1), line('5', 'b', 1)] },
    ];
    const r = allocateWave(orders, candidates, skus, today);
    expect(r.allocated.map((o) => o.key)).toEqual(['o1', 'o3']);
    expect(r.allocated[0].lines[0].parts).toEqual([
      { binId: 'a1', batchId: null, qty: 5 },
      { binId: 'a2', batchId: null, qty: 1 },
    ]);
    // o2 was short on b and consumed nothing, so o3 still finds the last unit of a in a2.
    expect(r.allocated[1].lines[0].parts).toEqual([{ binId: 'a2', batchId: null, qty: 1 }]);
    expect(r.excluded).toEqual([{ key: 'o2', reason: 'stock_short', skuId: 'b', shortQty: 1 }]);
  });

  it('keeps already pinned reservations as they are', () => {
    const r = allocateWave(
      [
        {
          key: 'o1',
          minShelfLifeDays: null,
          lines: [
            {
              orderLineId: 'l1',
              skuId: 'a',
              qty: 3,
              reservationId: null,
              pinned: [{ binId: 'x', batchId: 'bt', qty: 3, reservationId: 'r1' }],
            },
          ],
        },
      ],
      new Map(),
      new Map(),
      today,
    );
    expect(r.allocated[0].lines[0].parts).toEqual([
      { binId: 'x', batchId: 'bt', qty: 3, pinnedReservationId: 'r1' },
    ]);
  });
});

describe('planPicklists', () => {
  const bins = new Map<string, BinFacts>([
    ['z2-1', { code: 'B-01-01-A-1', pickSequence: 1, zoneCode: 'B', zoneSequence: 2000 }],
    ['z1-9', { code: 'A-01-01-A-9', pickSequence: 9, zoneCode: 'A', zoneSequence: 1000 }],
    ['z1-2', { code: 'A-01-01-A-2', pickSequence: 2, zoneCode: 'A', zoneSequence: 1000 }],
  ]);
  const pl = (orderKey: string, skuId: string, binId: string, qty = 1): PlanLine => ({
    orderKey,
    orderLineId: `${orderKey}-${skuId}`,
    skuId,
    binId,
    batchId: null,
    qty,
    reservationId: null,
  });

  it('auto mode makes batch, cluster and single lists (scenario 3)', () => {
    const lines = [
      pl('o1', 'A', 'z1-2'),
      pl('o2', 'A', 'z1-2'),
      pl('o3', 'A', 'z1-2'),
      pl('o4', 'B', 'z2-1'),
      pl('o4', 'C', 'z1-9'),
      pl('o5', 'C', 'z1-9'),
      pl('o5', 'A', 'z1-2'),
      pl('o6', 'D', 'z2-1'),
    ];
    const lists = planPicklists(['o1', 'o2', 'o3', 'o4', 'o5', 'o6'], lines, bins, {
      pickMode: 'auto',
      clusterSize: 2,
    });
    expect(lists.map((l) => [l.kind, l.orderKeys])).toEqual([
      ['batch', ['o1', 'o2', 'o3']],
      ['cluster', ['o4', 'o5']],
      ['single', ['o6']],
    ]);
    expect(waveKind(lists)).toBe('mixed');
  });

  it('orders lines by zone then pick sequence, interleaving cluster orders by bin with tote slots', () => {
    const [cluster] = planPicklists(
      ['o1', 'o2'],
      [pl('o1', 'B', 'z2-1'), pl('o1', 'A', 'z1-9'), pl('o2', 'A', 'z1-9'), pl('o2', 'C', 'z1-2')],
      bins,
      { pickMode: 'cluster', clusterSize: 4 },
    );
    expect(cluster.kind).toBe('cluster');
    expect(cluster.lines.map((l) => [l.sequence, l.binId, l.orderKey, l.toteSlot])).toEqual([
      [1, 'z1-2', 'o2', 2],
      [2, 'z1-9', 'o1', 1],
      [3, 'z1-9', 'o2', 2],
      [4, 'z2-1', 'o1', 1],
    ]);
    expect(cluster.bins).toBe(3);
  });

  it('single and batch modes', () => {
    const lines = [pl('o1', 'A', 'z1-2'), pl('o2', 'A', 'z1-2'), pl('o3', 'B', 'z2-1')];
    expect(
      planPicklists(['o1', 'o2', 'o3'], lines, bins, { pickMode: 'single' }).map((l) => l.kind),
    ).toEqual(['single', 'single', 'single']);
    expect(
      planPicklists(['o1', 'o2', 'o3'], lines, bins, { pickMode: 'batch' }).map((l) => [
        l.kind,
        l.orderKeys.length,
      ]),
    ).toEqual([
      ['batch', 2],
      ['single', 1],
    ]);
  });
});

describe('nextStop', () => {
  const ln = (p: Partial<PickLineState> & { id: string }): PickLineState => ({
    sequence: 1,
    binId: 'b1',
    qtyToPick: 1,
    qtyPicked: 0,
    qtyShort: 0,
    status: 'open',
    skippedAt: null,
    ...p,
  });

  it('shows one bin: the first open line in path order, skipped lines last', () => {
    const lines = [
      ln({ id: '1', sequence: 1, binId: 'b1', qtyPicked: 1, status: 'picked' }),
      ln({ id: '2', sequence: 2, binId: 'b2', skippedAt: new Date() }),
      ln({ id: '3', sequence: 3, binId: 'b3' }),
      ln({ id: '4', sequence: 4, binId: 'b3' }),
    ];
    const stop = nextStop(lines)!;
    expect(stop.binId).toBe('b3');
    expect(stop.lines.map((l) => l.id)).toEqual(['3', '4']);
    expect(nextStop(lines.slice(0, 2))!.binId).toBe('b2');
    expect(nextStop(lines.slice(0, 1))).toBeNull();
  });
});

describe('suggestAlternativeBin', () => {
  const alt = (p: Partial<AlternativeCandidate>): AlternativeCandidate => ({
    ...cand({ batchId: 'x', batchStatus: 'active' }),
    binCode: p.binId ?? 'b',
    zoneId: 'z1',
    ...p,
  });
  const from = { binId: 'here', zoneId: 'z1', pickSequence: 10, batchId: 'x' };

  it('offers the nearest other pickable bin with the same SKU and batch', () => {
    const best = suggestAlternativeBin(
      from,
      [
        alt({ binId: 'here', pickSequence: 10 }),
        alt({ binId: 'far', pickSequence: 40 }),
        alt({ binId: 'near', pickSequence: 12 }),
        alt({ binId: 'other-batch', batchId: 'y', pickSequence: 11 }),
        alt({ binId: 'blocked', binStatus: 'blocked', pickSequence: 10 }),
        alt({ binId: 'other-zone', zoneId: 'z2', pickSequence: 10 }),
      ],
      2,
      { fefo: false, today },
    );
    expect(best?.binId).toBe('near');
  });

  it('prefers a bin that covers the quantity, and returns null when there is none', () => {
    expect(
      suggestAlternativeBin(
        from,
        [
          alt({ binId: 'near-small', pickSequence: 11, qty: 1 }),
          alt({ binId: 'far', pickSequence: 50 }),
        ],
        3,
        { fefo: false, today },
      )?.binId,
    ).toBe('far');
    expect(
      suggestAlternativeBin(from, [alt({ binId: 'here' })], 1, { fefo: false, today }),
    ).toBeNull();
  });
});
