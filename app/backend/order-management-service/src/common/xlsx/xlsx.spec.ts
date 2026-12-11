import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { excelSerialToIso, looksLikeXlsx, readXlsx, writeXlsx, XlsxError } from './xlsx';

describe('xlsx', () => {
  it('reads an Excel-made workbook: shared strings, numbers, dates, booleans, gaps', () => {
    const rows = readXlsx(readFileSync(join(__dirname, '__fixtures__', 'excel-made.xlsx')));
    expect(rows).toEqual([
      { line: 1, cells: ['Name', 'Qty', 'Price', 'Date', 'Note', 'Flag'] },
      { line: 2, cells: ['Tom & "Jerry" <x>', '2', '0.1', '2026-12-11', '', 'TRUE'] },
      { line: 3, cells: ['Asha', '10', '1499.5', '2026-01-31', 'gap before me', 'FALSE'] },
      // blank row 4 dropped; row 5 keeps its line number and the gap up to column H
      { line: 5, cells: ['padded', '', '', '', '', '', '', 'far right'] },
    ]);
  });

  it('round-trips through the writer (store-only zip)', () => {
    const data = [
      ['order_number', 'sku', 'qty'],
      ['A-1', 'TS-ÄÖ-01', '3'],
      ['A<2>&', '', '1'],
    ];
    const buffer = writeXlsx(data, { sheetName: 'Template' });
    expect(looksLikeXlsx(buffer)).toBe(true);
    expect(readXlsx(buffer).map((r) => r.cells)).toEqual([
      ['order_number', 'sku', 'qty'],
      ['A-1', 'TS-ÄÖ-01', '3'],
      ['A<2>&', '', '1'],
    ]);
  });

  it('inflates deflated entries', () => {
    // Re-pack the writer's output with deflate to prove method 8 works.
    const stored = writeXlsx([['a', 'b']]);
    const deflated = repackDeflated(stored);
    expect(readXlsx(deflated).map((r) => r.cells)).toEqual([['a', 'b']]);
  });

  it('rejects legacy .xls and non-zip files with plain messages', () => {
    const xls = Buffer.concat([Buffer.from('d0cf11e0a1b11ae1', 'hex'), Buffer.alloc(100)]);
    expect(() => readXlsx(xls)).toThrow(/Save the file as \.xlsx/);
    expect(() => readXlsx(Buffer.from('a,b\n1,2'))).toThrow(XlsxError);
  });

  it('converts Excel serial dates', () => {
    expect(excelSerialToIso(46367)).toBe('2026-12-11');
    expect(excelSerialToIso(46367.5)).toBe('2026-12-11 12:00:00');
  });
});

/** Rebuilds a stored zip with every entry deflated (test helper). */
function repackDeflated(zip: Buffer): Buffer {
  const entries: { name: string; data: Buffer }[] = [];
  let offset = 0;
  while (zip.readUInt32LE(offset) === 0x04034b50) {
    const size = zip.readUInt32LE(offset + 18);
    const nameLength = zip.readUInt16LE(offset + 26);
    const name = zip.toString('utf8', offset + 30, offset + 30 + nameLength);
    const start = offset + 30 + nameLength;
    entries.push({ name, data: zip.subarray(start, start + size) });
    offset = start + size;
  }
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let at = 0;
  for (const { name, data } of entries) {
    const packed = deflateRawSync(data);
    const n = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(n.length, 26);
    locals.push(local, n, packed);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(packed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(n.length, 28);
    central.writeUInt32LE(at, 42);
    centrals.push(central, n);
    at += 30 + n.length + packed.length;
  }
  const size = centrals.reduce((s, b) => s + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(size, 12);
  end.writeUInt32LE(at, 16);
  return Buffer.concat([...locals, ...centrals, end]);
}
