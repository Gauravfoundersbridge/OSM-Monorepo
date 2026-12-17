import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  ledgersXml,
  nextCode,
  parseTallyMasters,
  partyOpening,
  suggest,
  tallyAmount,
  tallyDate,
  voucherTypeOf,
  vouchersXml,
} from './tally-rules';
import { childText, decodeUpload, findAll, parseXml } from './xml';

/** A trimmed TallyPrime "All Masters" export (also handy for trying the import by hand). */
const SAMPLE_MASTERS = readFileSync(
  join(__dirname, '../../test/fixtures/tally-masters.xml'),
  'utf8',
);

describe('Tally amounts and dates', () => {
  it('reads XML signs (debit negative) and Dr/Cr suffixes as debit positive', () => {
    expect(tallyAmount('-11800.00')).toBe(1180000);
    expect(tallyAmount('4200.00')).toBe(-420000);
    expect(tallyAmount('1,18,000.00 Dr')).toBe(11800000);
    expect(tallyAmount('500 Cr')).toBe(-50000);
    expect(tallyAmount('')).toBe(0);
    expect(tallyDate('20250318')).toBe('2025-03-18');
    expect(tallyDate('1-Apr-2025')).toBe('2025-04-01');
    expect(tallyDate('31-3-2025')).toBe('2025-03-31');
  });
});

describe('Tally masters', () => {
  it('reads ledgers, their group through user groups, bills, GSTIN and address', () => {
    const m = parseTallyMasters(SAMPLE_MASTERS);
    expect(m.company).toBe('Glow & Co Pvt Ltd');
    const acme = m.ledgers.find((l) => l.name === 'Acme Retail Pvt Ltd')!;
    expect(acme).toMatchObject({
      group: 'Sundry Debtors',
      openingPaise: 1680000,
      billwise: true,
      gstin: '27AAACA1234C1ZG',
      pan: 'AAACA1234C',
      state: 'Maharashtra',
      address: ['12 MG Road', 'Pune'],
    });
    expect(acme.bills).toEqual([
      { name: 'INV/24-25/0412', date: '2025-03-18', openingPaise: 1180000, creditDays: 30 },
    ]);
    expect(partyOpening(acme)).toEqual([
      { docNo: 'INV/24-25/0412', docDate: '2025-03-18', netPaise: 1180000, creditDays: 30 },
      { docNo: null, docDate: null, netPaise: 500000, creditDays: null },
    ]);
    const total = m.ledgers.reduce((t, l) => t + l.openingPaise, 0);
    expect(total).toBe(0);
    expect(m.problems).toEqual([
      '1 ledger under groups not in the file (Mystery): export the groups too, or choose where they go',
    ]);
  });

  it('reads UTF-16 exports and refuses what is not XML', () => {
    const utf16 = Buffer.concat([
      Buffer.from([0xff, 0xfe]),
      Buffer.from(SAMPLE_MASTERS, 'utf16le'),
    ]);
    expect(parseTallyMasters(decodeUpload(utf16.toString('base64'))).ledgers).toHaveLength(6);
    expect(decodeUpload(Buffer.from('<A/>').toString('base64'))).toBe('<A/>');
    expect(parseTallyMasters('<A><B></A>').problems[0]).toMatch(/not readable XML/);
    expect(parseTallyMasters('<ENVELOPE/>').problems[0]).toMatch(/No ledgers/);
  });

  it('suggests where each ledger goes', () => {
    expect(suggest({ name: 'Acme', group: 'Sundry Debtors' })).toEqual({ action: 'customer' });
    expect(suggest({ name: 'Supplier', group: 'Sundry Creditors' })).toEqual({ action: 'vendor' });
    expect(suggest({ name: 'Output CGST', group: 'Duties & Taxes' })).toEqual({
      action: 'map',
      accountKey: 'output_gst.cgst',
    });
    expect(suggest({ name: 'Input IGST', group: 'Duties & Taxes' })).toEqual({
      action: 'map',
      accountKey: 'input_gst.igst',
    });
    expect(suggest({ name: 'TDS on Contract', group: 'Duties & Taxes' })).toEqual({
      action: 'map',
      accountKey: 'tds_payable',
    });
    expect(suggest({ name: 'HDFC', group: 'Bank Accounts' })).toEqual({
      action: 'create',
      accountType: 'bank',
      parentKey: 'bank',
    });
    expect(suggest({ name: 'Cash', group: 'Cash-in-Hand' })).toEqual({
      action: 'map',
      accountKey: 'cash',
    });
    expect(suggest({ name: 'Profit & Loss A/c', group: 'Profit & Loss A/c' })).toEqual({
      action: 'map',
      accountKey: 'retained_earnings',
    });
    expect(suggest({ name: 'Rent', group: 'Indirect Expenses' })).toEqual({
      action: 'create',
      accountType: 'expense',
    });
    expect(nextCode('bank', new Set(['1101', '1102']))).toBe('1103');
  });
});

describe('Tally export', () => {
  it('writes ledgers and balanced vouchers Tally can import, and reads back', () => {
    const masters = parseXml(ledgersXml([{ name: 'Acme & Sons', group: 'Sundry Debtors' }]));
    const ledger = findAll(masters, 'LEDGER')[0];
    expect(ledger.attrs.NAME).toBe('Acme & Sons');
    expect(childText(ledger, 'PARENT')).toBe('Sundry Debtors');
    const xml = vouchersXml([
      {
        date: '2026-11-03',
        type: voucherTypeOf('sales', 'invoice'),
        number: 'INV/26-27/00001',
        narration: 'Invoice <1>',
        entries: [
          { ledger: 'Acme & Sons', netPaise: 118000 },
          { ledger: 'Sales', netPaise: -100000 },
          { ledger: 'Output IGST', netPaise: -18000 },
        ],
      },
    ]);
    const voucher = findAll(parseXml(xml), 'VOUCHER')[0];
    expect(voucher.attrs.VCHTYPE).toBe('Sales');
    expect(childText(voucher, 'DATE')).toBe('20261103');
    expect(childText(voucher, 'NARRATION')).toBe('Invoice <1>');
    const entries = findAll(voucher, 'ALLLEDGERENTRIES.LIST').map((e) => [
      childText(e, 'LEDGERNAME'),
      childText(e, 'ISDEEMEDPOSITIVE'),
      childText(e, 'AMOUNT'),
    ]);
    expect(entries).toEqual([
      ['Acme & Sons', 'Yes', '-1180.00'],
      ['Sales', 'No', '1000.00'],
      ['Output IGST', 'No', '180.00'],
    ]);
    expect(voucherTypeOf('journal', 'credit_note')).toBe('Credit Note');
    expect(voucherTypeOf('purchase', 'vendor_credit')).toBe('Debit Note');
  });
});
