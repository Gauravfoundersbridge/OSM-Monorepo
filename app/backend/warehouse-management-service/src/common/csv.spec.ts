import { parseCsv } from './csv';

describe('parseCsv', () => {
  it('parses headers, quotes, escaped quotes and CRLF', () => {
    const { headers, rows } = parseCsv(
      '﻿Code, Zone ,Note\r\nA-1,PA,"hello, ""world"""\r\n\r\nB-2,PB,\n',
    );
    expect(headers).toEqual(['code', 'zone', 'note']);
    expect(rows).toEqual([
      { code: 'A-1', zone: 'PA', note: 'hello, "world"' },
      { code: 'B-2', zone: 'PB', note: '' },
    ]);
  });

  it('handles empty input', () => {
    expect(parseCsv('')).toEqual({ headers: [], rows: [] });
  });
});
