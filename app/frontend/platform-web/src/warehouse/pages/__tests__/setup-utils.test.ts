import {
  NEW_PATTERN,
  paiseToRupees,
  patternSize,
  rupeesToPaise,
  sampleCode,
  validatePattern,
  validateWarehouse,
  EMPTY_WAREHOUSE,
} from '../setup/setup-utils';

describe('setup-utils', () => {
  it('sizes bulk patterns like the backend (4×10×4×3 = 480)', () => {
    expect(patternSize(NEW_PATTERN)).toBe(480);
    expect(patternSize({ ...NEW_PATTERN, aisleTo: '8' })).toBe(960);
    expect(patternSize({ ...NEW_PATTERN, aisleFrom: '5', aisleTo: '4' })).toBe(0);
  });

  it('formats the first code from the zone code or prefix', () => {
    expect(sampleCode(NEW_PATTERN, 'PICK-A')).toBe('PICKA-01-01-A-1');
    expect(sampleCode({ ...NEW_PATTERN, prefix: 'P1' }, 'PICK')).toBe('P1-01-01-A-1');
  });

  it('validates ranges, letters and the 10,000 limit', () => {
    const ok = { ...NEW_PATTERN, zoneId: 'z', binTypeId: 't' };
    expect(validatePattern(ok)).toEqual({});
    expect(validatePattern({ ...ok, shelfFrom: 'D', shelfTo: 'A' })).toHaveProperty('shelves');
    expect(validatePattern({ ...ok, rackFrom: '0' })).toHaveProperty('racks');
    expect(validatePattern({ ...ok, prefix: 'bad' })).toHaveProperty('prefix');
    expect(validatePattern({ ...ok, aisleTo: '99', rackTo: '99' })).toHaveProperty('count');
  });

  it('converts rupees and paise without floating point', () => {
    expect(rupeesToPaise('7500.5')).toBe('750050');
    expect(rupeesToPaise('0.07')).toBe('7');
    expect(rupeesToPaise('12')).toBe('1200');
    expect(paiseToRupees('750050')).toBe('7500.50');
    expect(paiseToRupees('500000')).toBe('5000');
    expect(paiseToRupees('99999999999999999')).toBe('999999999999999.99');
  });

  it('mirrors the warehouse DTO rules', () => {
    expect(validateWarehouse({ ...EMPTY_WAREHOUSE, code: 'BLR-1', name: 'B' }, true)).toEqual({});
    const errors = validateWarehouse(
      { ...EMPTY_WAREHOUSE, code: 'blr', name: '', gstin: 'X', stateCode: '9', pincode: '012345' },
      true,
    );
    expect(Object.keys(errors).sort()).toEqual(['code', 'gstin', 'name', 'pincode', 'stateCode']);
    // Code is fixed after creation, so edits skip its check.
    expect(validateWarehouse({ ...EMPTY_WAREHOUSE, code: '', name: 'B' }, false)).toEqual({});
  });
});
