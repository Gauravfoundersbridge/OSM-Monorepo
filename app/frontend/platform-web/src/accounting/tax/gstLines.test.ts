import { describe, expect, it } from 'vitest';
import { blankGstRow, GstRow, gstLinesFrom } from './gstLines';

const row = (extra: Partial<GstRow>): GstRow => ({ ...blankGstRow(), ...extra });

describe('GST calculator lines', () => {
  it('turns typed rupees into paise and skips blank rows', () => {
    const { lines, problems } = gstLinesFrom([
      row({ description: 'Serum', hsnSac: '3304', quantity: '2', price: '499', discount: '50.50' }),
      row({}),
      row({ price: '1,200', taxCode: 'GST5', isService: true, hsnSac: '996511' }),
    ]);
    expect(problems).toEqual([]);
    expect(lines).toEqual([
      {
        description: 'Serum',
        hsnSac: '3304',
        isService: undefined,
        quantity: 2,
        unitPricePaise: 49900,
        discountPaise: 5050,
        taxCode: 'GST18',
        itcBlocked: undefined,
      },
      {
        description: undefined,
        hsnSac: '996511',
        isService: true,
        quantity: 1,
        unitPricePaise: 120000,
        discountPaise: undefined,
        taxCode: 'GST5',
        itcBlocked: undefined,
      },
    ]);
  });

  it('reports bad numbers and codes by line', () => {
    expect(
      gstLinesFrom([
        row({ price: '10', quantity: '0' }),
        row({ price: '1.234' }),
        row({ price: '10', discount: '20' }),
        row({ price: '5', hsnSac: '33A4' }),
      ]).problems,
    ).toEqual([
      'Line 1: quantity must be a positive number (up to 4 decimals)',
      'Line 2: price must be rupees with up to 2 decimals',
      'Line 3: discount is more than the line value',
      'Line 4: HSN/SAC must be 4, 6 or 8 digits',
    ]);
    expect(gstLinesFrom([row({})]).problems).toEqual(['Add at least one line with a price']);
  });
});
