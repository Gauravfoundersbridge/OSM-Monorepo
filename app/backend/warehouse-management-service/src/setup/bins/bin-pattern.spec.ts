import { expandPattern, MAX_BULK_BINS, patternCount } from './bin-pattern';

describe('bin pattern', () => {
  const base = {
    zoneCode: 'A',
    aisles: { from: 1, to: 2 },
    racks: { from: 1, to: 3 },
    shelves: { from: 'A', to: 'B' },
    bins: { from: 1, to: 2 },
  };

  it('formats codes as {zone}-{aisle:02}-{rack:02}-{shelf}-{bin}', () => {
    expect(expandPattern(base)[0].code).toBe('A-01-01-A-1');
    expect(patternCount(base)).toBe(24);
    expect(expandPattern(base)).toHaveLength(24);
  });

  it('walks racks ascending on odd aisles and descending on even aisles', () => {
    const racksInOrder = (aisle: string): string[] => [
      ...new Set(
        expandPattern(base)
          .filter((b) => b.aisle === aisle)
          .map((b) => b.rack),
      ),
    ];
    expect(racksInOrder('01')).toEqual(['01', '02', '03']);
    expect(racksInOrder('02')).toEqual(['03', '02', '01']);
  });

  it('numbers the walk consecutively from the start sequence', () => {
    const bins = expandPattern({ ...base, startSequence: 1000 });
    expect(bins.map((b) => b.pickSequence)).toEqual(bins.map((_, i) => 1000 + i));
    expect(bins.slice(0, 4).map((b) => b.code)).toEqual([
      'A-01-01-A-1',
      'A-01-01-A-2',
      'A-01-01-B-1',
      'A-01-01-B-2',
    ]);
    expect(bins[12].code).toBe('A-02-03-A-1');
  });

  it('rejects patterns over the cap and invalid ranges', () => {
    expect(() =>
      expandPattern({
        ...base,
        aisles: { from: 1, to: 50 },
        racks: { from: 1, to: 20 },
        shelves: { from: 'A', to: 'K' },
      }),
    ).toThrow(`limit is ${MAX_BULK_BINS}`);
    expect(() => expandPattern({ ...base, racks: { from: 3, to: 1 } })).toThrow(/racks/);
    expect(() => expandPattern({ ...base, shelves: { from: 'D', to: 'A' } })).toThrow(/shelves/);
    expect(() => expandPattern({ ...base, zoneCode: 'a-1' })).toThrow(/zone code/);
  });

  it('accepts the scenario-1 sized pattern (480 bins)', () => {
    const scenario = {
      zoneCode: 'PA',
      aisles: { from: 1, to: 4 },
      racks: { from: 1, to: 5 },
      shelves: { from: 'A', to: 'D' },
      bins: { from: 1, to: 6 },
    };
    expect(patternCount(scenario)).toBe(480);
  });
});
