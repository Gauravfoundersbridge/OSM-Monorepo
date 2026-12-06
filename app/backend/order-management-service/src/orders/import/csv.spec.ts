import { parseCsv } from './csv';

describe('parseCsv', () => {
  it('parses quoted fields, escaped quotes, quoted line breaks and CRLF', () => {
    const rows = parseCsv('﻿a,b,c\r\n"1, Main St","say ""hi""","two\nlines"\r\n\r\nx,,z');
    expect(rows).toEqual([
      { line: 1, cells: ['a', 'b', 'c'] },
      { line: 2, cells: ['1, Main St', 'say "hi"', 'two\nlines'] },
      { line: 5, cells: ['x', '', 'z'] },
    ]);
  });

  it('rejects an unclosed quote', () => {
    expect(() => parseCsv('a\n"oops')).toThrow(/Unclosed quote/);
  });
});
