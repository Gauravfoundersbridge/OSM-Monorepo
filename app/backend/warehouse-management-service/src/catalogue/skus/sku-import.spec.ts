import { rowToSku, rupeesToPaise } from './sku-import';

const base = { code: 'snk-200', name: 'Masala Chips 50g', category: 'Packaged foods' };

describe('SKU CSV rows', () => {
  it('converts rupees to paise exactly', () => {
    expect(rupeesToPaise('20')).toBe('2000');
    expect(rupeesToPaise('9.5')).toBe('950');
    expect(rupeesToPaise('0.07')).toBe('7');
  });

  it('maps a full row onto the same fields as the Products form', () => {
    const { dto, errors } = rowToSku(
      {
        ...base,
        uom: 'Pack',
        weight_g: '55',
        mrp: '20',
        standard_cost: '9.5',
        hsn_code: '2005',
        expiry_tracked: 'yes',
        abc_class: 'b',
        barcode: '8900000000017',
      },
      true,
    );
    expect(errors).toEqual([]);
    expect(dto).toMatchObject({
      code: 'SNK-200',
      uom: 'pack',
      itemClass: 'general',
      weightG: 55,
      mrpPaise: '2000',
      standardCostPaise: '950',
      isExpiryTracked: true,
      abcClass: 'B',
      barcodes: [{ barcode: '8900000000017', kind: 'unit', qtyPer: 1 }],
    });
  });

  it('reports each bad cell by its column name', () => {
    const { dto, errors } = rowToSku(
      {
        code: 'bad code',
        name: '',
        category: 'X',
        weight_g: '1.5',
        mrp: '1.234',
        batch_tracked: 'maybe',
      },
      true,
    );
    expect(dto).toBeUndefined();
    expect(errors.map((e) => e.field).sort()).toEqual(
      ['batch_tracked', 'code', 'mrp', 'name', 'weight_g'].sort(),
    );
    expect(errors.find((e) => e.field === 'name')?.message).toBe('is required');
  });

  it('refuses cost values from users who cannot see cost', () => {
    const { errors } = rowToSku({ ...base, standard_cost: '10' }, false);
    expect(errors).toEqual([
      { field: 'standard_cost', message: 'you do not have access to cost values' },
    ]);
  });
});
