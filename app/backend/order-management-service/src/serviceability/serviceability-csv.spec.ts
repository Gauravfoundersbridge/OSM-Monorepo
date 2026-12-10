import { MAX_SERVICEABILITY_ROWS, parseServiceabilityCsv, parseYesNo } from './serviceability-csv';

describe('parseYesNo', () => {
  it.each([
    ['yes', true],
    ['Y', true],
    ['TRUE', true],
    ['1', true],
    ['no', false],
    ['n', false],
    ['False', false],
    ['0', false],
    ['maybe', undefined],
    ['', undefined],
  ])('%s → %s', (raw, expected) => expect(parseYesNo(raw)).toBe(expected));
});

describe('parseServiceabilityCsv', () => {
  it('reads rows in any column order and defaults reverse and TAT', () => {
    const text = 'Mode,Pincode,COD,Prepaid\r\nsurface,110001,Y,yes\r\nAIR,560001,0,1\r\n';
    const { rows, errors } = parseServiceabilityCsv(text);
    expect(errors).toEqual([]);
    expect(rows).toEqual([
      {
        line: 2,
        pincode: '110001',
        mode: 'surface',
        cod: true,
        prepaid: true,
        reverse: false,
        tatDays: null,
      },
      {
        line: 3,
        pincode: '560001',
        mode: 'air',
        cod: false,
        prepaid: true,
        reverse: false,
        tatDays: null,
      },
    ]);
  });

  it('reports each bad field with its row and keeps the good rows', () => {
    const text = [
      'pincode,mode,cod,prepaid,reverse,tat_days',
      '110001,surface,yes,yes,no,3',
      '011001,surface,yes,yes,no,3',
      '110002,ship,maybe,yes,no,-1',
    ].join('\n');
    const { rows, errors } = parseServiceabilityCsv(text);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ pincode: '110001', tatDays: 3 });
    expect(errors.map((e) => [e.row, e.field])).toEqual([
      [3, 'pincode'],
      [4, 'mode'],
      [4, 'cod'],
      [4, 'tat_days'],
    ]);
  });

  it('rejects modes the account does not offer', () => {
    const { rows, errors } = parseServiceabilityCsv('pincode,mode,cod,prepaid\n110001,air,y,y', [
      'surface',
    ]);
    expect(rows).toEqual([]);
    expect(errors[0]).toMatchObject({
      row: 2,
      field: 'mode',
      message: 'This courier account does not offer air.',
    });
  });

  it('keeps the later row when a pincode and mode repeat', () => {
    const { rows } = parseServiceabilityCsv(
      'pincode,mode,cod,prepaid\n110001,surface,y,y\n110001,surface,n,y',
    );
    expect(rows).toEqual([expect.objectContaining({ line: 3, cod: false })]);
  });

  it('names missing required columns', () => {
    const { errors } = parseServiceabilityCsv('pincode,mode\n110001,surface');
    expect(errors[0].message).toMatch(/^Missing columns: cod, prepaid\./);
  });

  it(`flags files above ${MAX_SERVICEABILITY_ROWS} rows`, () => {
    const body = '110001,surface,y,y\n'.repeat(MAX_SERVICEABILITY_ROWS + 1);
    expect(parseServiceabilityCsv(`pincode,mode,cod,prepaid\n${body}`).tooManyRows).toBe(true);
  });
});
