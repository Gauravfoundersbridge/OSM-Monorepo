import { headerKey, readCsv, toCsv } from './csv';
import { DEFAULT_TEMPLATES, renderTemplate, TEMPLATE_KEYS, unknownFields } from './templates';

describe('message templates', () => {
  it('every default template uses only its own fields', () => {
    for (const key of TEMPLATE_KEYS) expect(unknownFields(key, DEFAULT_TEMPLATES[key])).toEqual([]);
  });

  it('fills placeholders and keeps the subject on one line', () => {
    expect(
      renderTemplate(
        {
          subject: 'Invoice {{ documentNo }}\nfrom {{companyName}}',
          body: 'Dear {{customerName}}, {{balance}} due {{dueDate}}.',
        },
        {
          documentNo: 'INV/26-27/00001',
          companyName: 'Glow Labs',
          customerName: 'Nykaa',
          balance: '₹59,000.00',
        },
      ),
    ).toEqual({
      subject: 'Invoice INV/26-27/00001 from Glow Labs',
      body: 'Dear Nykaa, ₹59,000.00 due .',
    });
  });

  it('flags placeholders a template cannot use', () => {
    expect(
      unknownFields('challan', { subject: '{{amount}}', body: '{{documentNo}} {{bank}}' }),
    ).toEqual(['amount', 'bank']);
  });
});

describe('CSV', () => {
  it('opens in Excel: BOM, quotes, CRLF, and no formulas', () => {
    expect(
      toCsv(
        ['Name', 'Amount', 'Note'],
        [
          ['Glow, "Labs"', 590.5, '=HYPERLINK("x")'],
          ['₹ Ltd', -10, '+1'],
          [null, null, true],
        ],
      ),
    ).toBe(
      '﻿Name,Amount,Note\r\n"Glow, ""Labs""",590.5,"\'=HYPERLINK(""x"")"\r\n₹ Ltd,-10,\'+1\r\n,,Yes\r\n',
    );
  });

  it('reads a CSV with flexible headers and reports bad rows', () => {
    const { rows, problems } = readCsv(
      '﻿Display Name,GST Treatment\r\nNykaa ,registered\r\n\r\n"Walk-in",consumer\r\n',
    );
    expect(problems).toEqual([]);
    expect(rows).toEqual([
      { displayname: 'Nykaa', gsttreatment: 'registered' },
      { displayname: 'Walk-in', gsttreatment: 'consumer' },
    ]);
    expect(headerKey('Opening Balance (₹)')).toBe('openingbalance');
    expect(readCsv('a,b\n1,2,3\n').problems[0]).toMatch(/^Row 2: /);
    expect(readCsv('x'.repeat(1_000_001)).problems).toEqual([
      'The file is larger than 1 MB; split it into smaller files',
    ]);
  });
  it('a one-column file is read without a delimiter warning', () => {
    expect(readCsv('Name\nToner')).toEqual({ rows: [{ name: 'Toner' }], problems: [] });
  });
});
