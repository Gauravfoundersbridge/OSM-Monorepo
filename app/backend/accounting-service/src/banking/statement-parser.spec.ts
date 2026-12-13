import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseAmount, parseDate, parseStatement } from './statement-parser';

const fixture = (name: string) =>
  readFileSync(join(__dirname, '../../test/fixtures', name), 'utf8');

describe('statement parser', () => {
  it('reads Indian amounts: grouping, Cr/Dr, brackets, rupee signs, blanks', () => {
    expect(parseAmount('1,23,456.78')).toBe(12345678);
    expect(parseAmount('₹ 500')).toBe(50000);
    expect(parseAmount('1,000.00 Cr')).toBe(100000);
    expect(parseAmount('1,000.00 Dr')).toBe(-100000);
    expect(parseAmount('(250.5)')).toBe(-25050);
    expect(parseAmount('')).toBe(0);
    expect(parseAmount('-')).toBe(0);
    expect(parseAmount('12.345')).toBeNull();
    expect(parseAmount('abc')).toBeNull();
  });

  it("reads dates in the bank's format and refuses impossible ones", () => {
    expect(parseDate('01/04/26', 'dd/mm/yy')).toBe('2026-04-01');
    expect(parseDate('15-04-2026', 'dd/mm/yyyy')).toBe('2026-04-15');
    expect(parseDate('05-Apr-2026', 'dd-mmm-yyyy')).toBe('2026-04-05');
    expect(parseDate('2026-04-30', 'yyyy-mm-dd')).toBe('2026-04-30');
    expect(parseDate('04/30/2026', 'mm/dd/yyyy')).toBe('2026-04-30');
    expect(parseDate('31/02/2026', 'dd/mm/yyyy')).toBeNull();
    expect(parseDate('Total', 'dd/mm/yyyy')).toBeNull();
  });

  it('HDFC: every line, the footer skipped, balances checked, closing balance', () => {
    const r = parseStatement(fixture('hdfc-statement.csv'), 'hdfc', null);
    expect(r.problems).toEqual([]);
    expect(r.warnings).toEqual([]);
    expect(r.lines).toHaveLength(8);
    expect(r.lines[0]).toMatchObject({
      txnDate: '2026-04-02',
      creditPaise: 7080000,
      debitPaise: 0,
      reference: 'N091260012345',
      balancePaise: 57080000,
    });
    expect(r.lines[6]).toMatchObject({ debitPaise: 2360, reference: null });
    expect(r).toMatchObject({
      from: '2026-04-02',
      to: '2026-04-30',
      closingBalancePaise: 48160540,
    });
    expect(r.skipped).toBeGreaterThanOrEqual(1);
  });

  it('ICICI: finds the table under the account details; Indian grouping', () => {
    const r = parseStatement(fixture('icici-statement.csv'), 'icici', null);
    expect(r.problems).toEqual([]);
    expect(r.headerRow).toBe(5);
    expect(r.lines.map((l) => [l.txnDate, l.debitPaise, l.creditPaise, l.reference])).toEqual([
      ['2026-04-10', 0, 10000000, null],
      ['2026-04-12', 354000, 0, '100231'],
    ]);
    expect(r.closingBalancePaise).toBe(12146000);
  });

  it('the same file gives the same fingerprints; two identical lines stay two', () => {
    const csv = 'Txn,Details,Amt\n02-04-2026,ATM fee,-20\n02-04-2026,ATM fee,-20\n';
    const mapping = { date: 'Txn', narration: 'Details', amount: 'Amt', dateFormat: 'dd-mm-yyyy' };
    const a = parseStatement(csv, 'generic', mapping);
    const b = parseStatement(csv, 'generic', mapping);
    expect(a.lines).toHaveLength(2);
    expect(a.lines.map((l) => l.debitPaise)).toEqual([2000, 2000]);
    expect(new Set(a.lines.map((l) => l.fingerprint)).size).toBe(2);
    expect(b.lines.map((l) => l.fingerprint)).toEqual(a.lines.map((l) => l.fingerprint));
  });

  it('generic: needs a mapping; one amount column with Dr/Cr; problems per line', () => {
    expect(parseStatement('a,b\n1,2', 'generic', null).problems[0]).toContain('Map the columns');
    const csv = [
      'Date,Desc,Amount,Type,Ref',
      '01/05/2026,Client receipt,"5,000.00",CR,UTR1',
      '02/05/2026,Supplier,1200,DR,',
      '03/05/2026,Bad,12.3.4,DR,',
      '32/05/2026,Bad date,10,DR,',
    ].join('\n');
    const r = parseStatement(csv, 'generic', {
      date: 'Date',
      narration: 'Desc',
      amount: 'Amount',
      drCr: 'Type',
      reference: 'Ref',
    });
    expect(r.lines.map((l) => [l.creditPaise, l.debitPaise])).toEqual([
      [500000, 0],
      [0, 120000],
    ]);
    expect(r.problems).toEqual([
      'Line 4: amount is not a number',
      'Line 5: date "32/05/2026" is not dd/mm/yyyy',
    ]);
  });

  it('a missing line shows as a balance warning, newest-first files are understood', () => {
    const csv = [
      'Date,Narration,Debit Amount,Credit Amount,Closing Balance',
      '03/04/26,C,0,10.00,130.00',
      '02/04/26,B,0,10.00,120.00',
      '01/04/26,A,0,10.00,110.00',
    ].join('\n');
    const ok = parseStatement(csv, 'hdfc', null);
    expect(ok.warnings).toEqual([]);
    expect(ok.closingBalancePaise).toBe(13000);
    const gap = parseStatement(csv.replace('02/04/26,B,0,10.00,120.00\n', ''), 'hdfc', null);
    expect(gap.warnings).toHaveLength(1);
  });

  it('says which columns it expected when the headers are not found', () => {
    const r = parseStatement('foo,bar\n1,2\n', 'icici', null);
    expect(r.problems[0]).toContain('Could not find the column headers');
    expect(r.problems[0]).toContain('Transaction Remarks');
  });
});
