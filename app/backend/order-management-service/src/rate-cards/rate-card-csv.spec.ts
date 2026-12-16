import { writeXlsx } from '../common/xlsx/xlsx';
import {
  parseRateCardCsv,
  parseRateCardFile,
  RATE_CARD_TEMPLATE_ROWS,
  rateCardTemplateCsv,
  rateCardTemplateXlsx,
  rupeesToPaise,
} from './rate-card-csv';

describe('rate card CSV', () => {
  it('converts rupees to paise without float drift', () => {
    expect(rupeesToPaise('45')).toBe(4500);
    expect(rupeesToPaise('45.5')).toBe(4550);
    expect(rupeesToPaise('₹1,234.05')).toBe(123405);
    expect(rupeesToPaise('0.1')).toBe(10);
    expect(rupeesToPaise('')).toBeNull();
    expect(rupeesToPaise('4.555')).toBeNaN();
    expect(rupeesToPaise('-5')).toBeNaN();
  });

  it('parses slabs in any column order', () => {
    const csv =
      'Zone,mode,slab_from_g,slab_to_g,charge,additional_per_g,additional_charge,tat_days\n' +
      'A,surface,0,500,32.50,500,28,2\n';
    expect(parseRateCardCsv(csv)).toEqual({
      slabs: [
        {
          mode: 'surface',
          zone: 'A',
          slabFromG: 0,
          slabToG: 500,
          chargePaise: 3250,
          additionalPerG: 500,
          additionalChargePaise: 2800,
          tatDays: 2,
        },
      ],
      errors: [],
    });
  });

  it('reports each bad cell with its line', () => {
    const csv =
      'mode,zone,slab_from_g,slab_to_g,charge,additional_per_g,additional_charge\n' +
      'ship,A,0,500,30,,\n' +
      'surface,B,0,0.5,abc,,\n' +
      'surface,C,0,500,30,500,\n';
    const { slabs, errors } = parseRateCardCsv(csv);
    expect(slabs).toEqual([]);
    expect(errors).toEqual([
      expect.objectContaining({ row: 2, field: 'mode' }),
      expect.objectContaining({ row: 3, field: 'slab_to_g' }),
      expect.objectContaining({ row: 3, field: 'charge' }),
      expect.objectContaining({ row: 4, field: 'additional_charge' }),
    ]);
  });

  it('rejects files without the required columns or rows', () => {
    expect(parseRateCardCsv('mode,zone\nsurface,A\n').errors[0].message).toMatch(
      /Missing column\(s\): slab_from_g, slab_to_g, charge/,
    );
    expect(parseRateCardCsv('mode,zone,slab_from_g,slab_to_g,charge\n').errors[0].message).toMatch(
      /no slab rows/,
    );
  });
});

describe('rate card Excel (.xlsx)', () => {
  it('parses the Excel template exactly like the CSV template', () => {
    const fromXlsx = parseRateCardFile(rateCardTemplateXlsx());
    const fromCsv = parseRateCardFile(Buffer.from(rateCardTemplateCsv()));
    expect(fromXlsx.errors).toEqual([]);
    expect(fromXlsx.slabs).toHaveLength(RATE_CARD_TEMPLATE_ROWS.length - 1);
    expect(fromXlsx).toEqual(fromCsv);
  });

  it('reports row errors with the sheet row number', () => {
    const buffer = writeXlsx([
      ['mode', 'zone', 'slab_from_g', 'slab_to_g', 'charge'],
      ['surface', 'A', '0', '500', '45.5'],
      ['rail', 'B', '0', '500', '50'],
    ]);
    const parsed = parseRateCardFile(buffer);
    expect(parsed.errors).toEqual([expect.objectContaining({ row: 3, field: 'mode' })]);
  });

  it('refuses a legacy .xls file', () => {
    const xls = Buffer.concat([Buffer.from('d0cf11e0a1b11ae1', 'hex'), Buffer.alloc(64)]);
    expect(parseRateCardFile(xls).errors[0].message).toMatch(/Save the file as \.xlsx/);
  });
});
