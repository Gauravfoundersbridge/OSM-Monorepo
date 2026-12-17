import { inflateRawSync } from 'zlib';
import { ReportResult } from '../report-model';
import { fileName, reportCsv, reportPdfDefinition, reportXlsx } from './report-export';
import { columnName, xmlText } from './xlsx';
import { crc32 } from './zip';

const RESULT: ReportResult = {
  code: 'profit_and_loss',
  title: 'Profit and Loss',
  entityName: 'Glow & Co Pvt Ltd',
  subtitle: 'Nov 2026',
  basis: 'accrual',
  columns: [
    { key: 'label', label: 'Account', kind: 'text' },
    { key: 'c0', label: 'Nov 2026', kind: 'money' },
    { key: 'change', label: '% change', kind: 'percent' },
  ],
  rows: [
    { key: 'sec:income', label: 'Operating Income', level: 0, style: 'section', cells: {} },
    {
      key: 'a',
      label: '=HYPERLINK("x")',
      level: 1,
      style: 'account',
      cells: { c0: 123456, change: 12.5 },
    },
    {
      key: 'net',
      label: 'Net Profit/Loss',
      level: 0,
      style: 'grand_total',
      cells: { c0: -500, change: null },
    },
  ],
  checks: [{ label: 'Ties to the trial balance', ok: true, detail: 'Same posted entries' }],
  explain: [],
  params: {},
  generatedAt: '2026-12-17T10:00:00.000Z',
};

/** Reads the files out of a ZIP made by `zip()` (deflate only). */
function unzip(buffer: Buffer): Map<string, string> {
  const out = new Map<string, string>();
  let offset = 0;
  while (buffer.readUInt32LE(offset) === 0x04034b50) {
    const size = buffer.readUInt32LE(offset + 18);
    const nameLength = buffer.readUInt16LE(offset + 26);
    const name = buffer.subarray(offset + 30, offset + 30 + nameLength).toString('utf8');
    const start = offset + 30 + nameLength;
    const data = inflateRawSync(buffer.subarray(start, start + size));
    expect(crc32(data)).toBe(buffer.readUInt32LE(offset + 14));
    out.set(name, data.toString('utf8'));
    offset = start + size;
  }
  return out;
}

describe('report exports', () => {
  it('writes CSV with indented labels, rupees and defused formulas', () => {
    const csv = reportCsv(RESULT);
    const lines = csv.replace('﻿', '').trim().split('\r\n');
    expect(lines[0]).toBe('Account,Nov 2026,% change');
    expect(lines[1]).toBe('Operating Income,,');
    expect(lines[2]).toBe(`"  '=HYPERLINK(""x"")",1234.56,12.5`);
    expect(lines[3]).toBe('Net Profit/Loss,-5,');
  });

  it('writes an Excel file Excel can open: parts, numbers, inline text', () => {
    const files = unzip(reportXlsx(RESULT));
    expect([...files.keys()]).toEqual([
      '[Content_Types].xml',
      '_rels/.rels',
      'xl/workbook.xml',
      'xl/_rels/workbook.xml.rels',
      'xl/styles.xml',
      'xl/worksheets/sheet1.xml',
    ]);
    const sheet = files.get('xl/worksheets/sheet1.xml')!;
    expect(sheet).toContain('<t xml:space="preserve">Glow &amp; Co Pvt Ltd</t>');
    expect(sheet).toContain('<v>1234.56</v>');
    expect(sheet).toContain('=HYPERLINK(&quot;x&quot;)');
    expect(sheet).not.toContain('<f>');
    expect(sheet).toContain('state="frozen"');
    expect(files.get('xl/workbook.xml')).toContain('name="Profit and Loss"');
  });

  it('makes a PDF definition with the table and the checks', () => {
    const def = reportPdfDefinition(RESULT) as { content: Array<Record<string, unknown>> };
    const table = def.content.find((c) => 'table' in c) as { table: { body: unknown[][] } };
    expect(table.table.body).toHaveLength(4);
    expect((table.table.body[2][1] as { text: string }).text).toBe('1,234.56');
    expect((table.table.body[3][1] as { text: string }).text).toBe('-5.00');
    expect(JSON.stringify(def)).toContain('Tied: Ties to the trial balance');
  });

  it('names files safely', () => {
    expect(fileName(RESULT, 'xlsx')).toBe('Profit and Loss - Glow Co Pvt Ltd - Nov 2026.xlsx');
    expect(columnName(0)).toBe('A');
    expect(columnName(27)).toBe('AB');
    expect(xmlText('a<b>\u0001')).toBe('a&lt;b&gt;');
  });
});
