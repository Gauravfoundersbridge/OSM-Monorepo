import { describePincode } from './pincode';
import { STANDARD_ZONE_RULES, ZoneRule, resolveZone } from './zone';

const pin = (pincode: string) => ({ pincode });

describe('describePincode — prefix fallbacks', () => {
  it.each([
    ['110001', 'Delhi', 'Delhi', true, 'north', false],
    ['400001', 'Maharashtra', 'Mumbai', true, 'west', false],
    ['411001', 'Maharashtra', 'Pune', true, 'west', false],
    ['560001', 'Karnataka', 'Bengaluru', true, 'south', false],
    ['500001', 'Telangana', 'Hyderabad', true, 'south', false],
    ['122001', 'Haryana', 'Gurugram', true, 'north', false],
    ['201301', 'Uttar Pradesh', 'Noida', true, 'north', false],
    ['302001', 'Rajasthan', '', false, 'north', false],
    ['226001', 'Uttar Pradesh', '', false, 'north', false],
    ['248001', 'Uttarakhand', '', false, 'north', false],
    ['160017', 'Chandigarh', '', false, 'north', false],
    ['403001', 'Goa', '', false, 'west', false],
    ['396230', 'Dadra and Nagar Haveli and Daman and Diu', '', false, 'west', false],
    ['605001', 'Puducherry', '', false, 'south', false],
    ['834001', 'Jharkhand', '', false, 'east', false],
    ['800001', 'Bihar', '', false, 'east', false],
    ['781001', 'Assam', '', false, 'north_east', true],
    ['791111', 'Arunachal Pradesh', '', false, 'north_east', true],
    ['793001', 'Meghalaya', '', false, 'north_east', true],
    ['795001', 'Manipur', '', false, 'north_east', true],
    ['796001', 'Mizoram', '', false, 'north_east', true],
    ['797001', 'Nagaland', '', false, 'north_east', true],
    ['799001', 'Tripura', '', false, 'north_east', true],
    ['737101', 'Sikkim', '', false, 'north_east', true],
    ['190001', 'Jammu and Kashmir', '', false, 'north', true],
    ['194101', 'Ladakh', '', false, 'north', true],
    ['744101', 'Andaman and Nicobar Islands', '', false, 'east', true],
    ['682555', 'Lakshadweep', '', false, 'south', true],
    ['682001', 'Kerala', '', false, 'south', false],
  ])('%s → %s', (code, state, city, isMetro, region, special) => {
    expect(describePincode(code)).toEqual({
      pincode: code,
      state,
      city,
      isMetro,
      region,
      specialRegion: special,
    });
  });

  it('marks invalid or unallocated pincodes Unknown', () => {
    expect(describePincode('999999')).toMatchObject({
      state: 'Unknown',
      region: 'unknown',
      specialRegion: false,
    });
    expect(describePincode('12ab')).toMatchObject({ state: 'Unknown', city: '', isMetro: false });
  });

  it('known values from the pincode master override the fallback', () => {
    expect(
      describePincode('400601', {
        pincode: '400601',
        city: 'Thane',
        state: 'Maharashtra',
        isMetro: false,
      }),
    ).toMatchObject({
      city: 'Thane',
      isMetro: false,
    });
    expect(
      describePincode('781001', { pincode: '781001', city: 'Guwahati', state: 'Assam' }),
    ).toMatchObject({
      city: 'Guwahati',
      isMetro: false,
      specialRegion: true,
    });
    expect(describePincode('110001', { pincode: '110001', city: 'New Delhi' }).isMetro).toBe(true);
  });
});

describe('resolveZone — standard scheme', () => {
  it('Delhi ↔ Mumbai is metro to metro (C)', () => {
    expect(resolveZone(pin('110001'), pin('400001'))).toEqual({ zone: 'C', kind: 'metro_metro' });
  });

  it('Delhi ↔ Gurugram is metro to metro (NCR counts as metro)', () => {
    expect(resolveZone(pin('110001'), pin('122001'))).toEqual({ zone: 'C', kind: 'metro_metro' });
  });

  it('Pune ↔ Mumbai is same state (B)', () => {
    expect(resolveZone(pin('411001'), pin('400001'))).toEqual({ zone: 'B', kind: 'same_state' });
  });

  it('Jaipur ↔ Jodhpur is same state (B)', () => {
    expect(resolveZone(pin('302001'), pin('342001'))).toEqual({ zone: 'B', kind: 'same_state' });
  });

  it('Bengaluru 560001 ↔ 560034 is same city (A)', () => {
    expect(resolveZone(pin('560001'), pin('560034'))).toEqual({ zone: 'A', kind: 'same_city' });
  });

  it('same 3-digit sorting district counts as same city when the city is unknown', () => {
    expect(resolveZone(pin('302001'), pin('302017'))).toEqual({ zone: 'A', kind: 'same_city' });
  });

  it('"New Delhi" and "Delhi" from the master are the same city', () => {
    expect(
      resolveZone(
        { pincode: '110001', city: 'New Delhi', state: 'Delhi', isMetro: true },
        { pincode: '110034', city: 'Delhi', state: 'Delhi', isMetro: true },
      ),
    ).toEqual({ zone: 'A', kind: 'same_city' });
  });

  it('Guwahati 781001 is special (E), as destination or origin', () => {
    expect(resolveZone(pin('110001'), pin('781001'))).toEqual({
      zone: 'E',
      kind: 'special_region',
    });
    expect(resolveZone(pin('781001'), pin('400001'))).toEqual({
      zone: 'E',
      kind: 'special_region',
    });
  });

  it('Srinagar 190001 is special (E), even within J&K', () => {
    expect(resolveZone(pin('400001'), pin('190001'))).toEqual({
      zone: 'E',
      kind: 'special_region',
    });
    expect(resolveZone(pin('190001'), pin('190005'))).toEqual({
      zone: 'E',
      kind: 'special_region',
    });
  });

  it('Jaipur ↔ Lucknow is rest of India (D)', () => {
    expect(resolveZone(pin('302001'), pin('226001'))).toEqual({ zone: 'D', kind: 'roi' });
  });

  it('standard rules are E, A, B, C, D', () => {
    expect(STANDARD_ZONE_RULES.map((r) => r.zone)).toEqual(['E', 'A', 'B', 'C', 'D']);
  });
});

describe('resolveZone — custom rules', () => {
  const rules: ZoneRule[] = [
    { zone: 'national', kind: 'roi', priority: 9 },
    { zone: 'local', kind: 'pincode_list', priority: 1, params: { pincodes: ['110', '122001'] } },
    {
      zone: 'lane',
      kind: 'pincode_list',
      priority: 2,
      params: { fromPincodes: ['400001'], toPincodes: ['411001', '411002'] },
    },
    { zone: 'metro', kind: 'metro_metro', priority: 3 },
  ];

  it('evaluates by priority, prefixes match', () => {
    expect(resolveZone(pin('400001'), pin('110034'), rules)).toEqual({
      zone: 'local',
      kind: 'pincode_list',
    });
    expect(resolveZone(pin('400001'), pin('122001'), rules)).toEqual({
      zone: 'local',
      kind: 'pincode_list',
    });
  });

  it('from/to lists need both ends to match', () => {
    expect(resolveZone(pin('400001'), pin('411001'), rules)).toEqual({
      zone: 'lane',
      kind: 'pincode_list',
    });
    expect(resolveZone(pin('400050'), pin('411001'), rules)).toEqual({
      zone: 'metro',
      kind: 'metro_metro',
    });
  });

  it('falls back to the roi rule', () => {
    expect(resolveZone(pin('302001'), pin('226001'), rules)).toEqual({
      zone: 'national',
      kind: 'roi',
    });
  });

  it('falls back to D when the rule set has no roi rule', () => {
    expect(resolveZone(pin('302001'), pin('226001'), [{ zone: 'X', kind: 'same_city' }])).toEqual({
      zone: 'D',
      kind: 'roi',
    });
    expect(resolveZone(pin('302001'), pin('226001'), [])).toEqual({ zone: 'D', kind: 'roi' });
  });

  it('special_region can carry its own state list', () => {
    const r: ZoneRule[] = [
      { zone: 'island', kind: 'special_region', params: { states: ['Andaman & Nicobar Islands'] } },
    ];
    expect(resolveZone(pin('600001'), pin('744101'), r)).toEqual({
      zone: 'island',
      kind: 'special_region',
    });
    expect(resolveZone(pin('600001'), pin('781001'), r)).toEqual({ zone: 'D', kind: 'roi' });
  });
});
