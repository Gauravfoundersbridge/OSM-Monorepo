import { allocate, Candidate, compareCandidates, isAllocatable } from './fefo';

const c = (p: Partial<Candidate>): Candidate => ({
  binId: 'b',
  batchId: 'x',
  qty: 10,
  expiresOn: null,
  receivedOn: null,
  batchStatus: 'active',
  pickSequence: 1,
  zoneKind: 'pick',
  binStatus: 'active',
  isPickable: true,
  ...p,
});
const today = new Date('2026-12-10T00:00:00Z');

describe('FEFO / FIFO allocation', () => {
  it('FEFO: earliest expiry first, then lowest pick sequence', () => {
    const list = [
      c({ binId: 'late', expiresOn: '2027-06-01', pickSequence: 1 }),
      c({ binId: 'early-far', expiresOn: '2027-01-01', pickSequence: 9 }),
      c({ binId: 'early-near', expiresOn: '2027-01-01', pickSequence: 2 }),
    ];
    expect(list.sort((a, b) => compareCandidates(a, b, true)).map((x) => x.binId)).toEqual([
      'early-near',
      'early-far',
      'late',
    ]);
  });

  it('FIFO: earliest received, then pick faces before bulk, then sequence', () => {
    const list = [
      c({ binId: 'new', receivedOn: '2026-12-01' }),
      c({ binId: 'old-bulk', receivedOn: '2026-11-01', zoneKind: 'bulk', pickSequence: 1 }),
      c({ binId: 'old-pick', receivedOn: '2026-11-01', zoneKind: 'pick', pickSequence: 50 }),
    ];
    expect(list.sort((a, b) => compareCandidates(a, b, false)).map((x) => x.binId)).toEqual([
      'old-pick',
      'old-bulk',
      'new',
    ]);
  });

  it('never offers expired, recalled, blocked or within-min-shelf-life stock', () => {
    const opts = { fefo: true, minShelfLifeDays: 30, today };
    expect(isAllocatable(c({ expiresOn: '2026-12-09' }), opts)).toBe(false);
    expect(isAllocatable(c({ expiresOn: '2026-12-25' }), opts)).toBe(false);
    expect(isAllocatable(c({ expiresOn: '2027-03-01' }), opts)).toBe(true);
    expect(isAllocatable(c({ batchStatus: 'recalled' }), opts)).toBe(false);
    expect(isAllocatable(c({ binStatus: 'blocked' }), opts)).toBe(false);
    expect(isAllocatable(c({ isPickable: false }), opts)).toBe(false);
  });

  it('splits quantity across candidates and reports the short quantity', () => {
    const result = allocate(
      [
        c({ binId: 'a', qty: 4, expiresOn: '2027-02-01' }),
        c({ binId: 'b', qty: 3, expiresOn: '2027-01-01' }),
      ],
      9,
      { fefo: true, today },
    );
    expect(result.lines).toEqual([
      { binId: 'b', batchId: 'x', qty: 3 },
      { binId: 'a', batchId: 'x', qty: 4 },
    ]);
    expect(result.shortQty).toBe(2);
  });
});
