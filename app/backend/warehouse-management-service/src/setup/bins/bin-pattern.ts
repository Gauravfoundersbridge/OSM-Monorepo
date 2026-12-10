/**
 * Bulk bin pattern (task.md §7.1, spec §5.2). Pure functions so they are unit-testable and
 * reusable by the web preview.
 *
 * Code: `{zone}-{aisle:02}-{rack:02}-{shelf}-{bin}` e.g. `A-01-01-A-1`.
 * Walk order (serpentine): aisles ascending; racks ascending on odd aisles and descending on
 * even aisles; shelves ascending; bins ascending. Sequence starts at `startSequence`.
 */
export const MAX_BULK_BINS = 10_000;

export interface Range<T> {
  from: T;
  to: T;
}

export interface BinPattern {
  zoneCode: string;
  aisles: Range<number>;
  racks: Range<number>;
  shelves: Range<string>;
  bins: Range<number>;
  startSequence?: number;
}

export interface PatternBin {
  code: string;
  aisle: string;
  rack: string;
  shelf: string;
  position: string;
  pickSequence: number;
}

function numbers({ from, to }: Range<number>, label: string): number[] {
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to < from || to > 99)
    throw new Error(`${label} must be whole numbers with 1 <= from <= to <= 99`);
  return Array.from({ length: to - from + 1 }, (_, i) => from + i);
}

function letters({ from, to }: Range<string>): string[] {
  const start = from?.toUpperCase().charCodeAt(0);
  const end = to?.toUpperCase().charCodeAt(0);
  const A = 'A'.charCodeAt(0);
  const Z = 'Z'.charCodeAt(0);
  if (from?.length !== 1 || to?.length !== 1 || start < A || end > Z || end < start)
    throw new Error('shelves must be single letters with A <= from <= to <= Z');
  return Array.from({ length: end - start + 1 }, (_, i) => String.fromCharCode(start + i));
}

export function patternCount(pattern: BinPattern): number {
  return (
    numbers(pattern.aisles, 'aisles').length *
    numbers(pattern.racks, 'racks').length *
    letters(pattern.shelves).length *
    numbers(pattern.bins, 'bins').length
  );
}

export function expandPattern(pattern: BinPattern): PatternBin[] {
  if (!/^[A-Z0-9]{1,8}$/.test(pattern.zoneCode))
    throw new Error('zone code prefix must be 1-8 uppercase letters or digits');
  const aisles = numbers(pattern.aisles, 'aisles');
  const racks = numbers(pattern.racks, 'racks');
  const shelves = letters(pattern.shelves);
  const bins = numbers(pattern.bins, 'bins');
  const total = aisles.length * racks.length * shelves.length * bins.length;
  if (total > MAX_BULK_BINS)
    throw new Error(`pattern makes ${total} bins; the limit is ${MAX_BULK_BINS}`);

  const pad = (n: number): string => String(n).padStart(2, '0');
  const result: PatternBin[] = [];
  let sequence = pattern.startSequence ?? 1;
  for (const aisle of aisles) {
    const rackOrder = aisle % 2 === 1 ? racks : [...racks].reverse();
    for (const rack of rackOrder)
      for (const shelf of shelves)
        for (const bin of bins)
          result.push({
            code: `${pattern.zoneCode}-${pad(aisle)}-${pad(rack)}-${shelf}-${bin}`,
            aisle: pad(aisle),
            rack: pad(rack),
            shelf,
            position: String(bin),
            pickSequence: sequence++,
          });
  }
  return result;
}
