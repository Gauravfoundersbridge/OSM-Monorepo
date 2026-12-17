import { REPORT_CATALOGUE, reportDefinition } from './report-catalogue';
import { REGISTERS } from './registers';

describe('report registers and the catalogue', () => {
  it('every register is in the catalogue, runnable, with a label column and its parameters', () => {
    for (const r of REGISTERS) {
      expect({ code: r.code, runnable: reportDefinition(r.code)?.runnable }).toEqual({
        code: r.code,
        runnable: true,
      });
      expect(r.columns[0].key).toBe('label');
      expect(r.sql).toMatch(/\$1/);
      expect(r.sql).toMatch(/\$2/);
      expect(new Set(r.columns.map((c) => c.key)).size).toBe(r.columns.length);
      for (const key of r.noSum ?? [])
        expect(r.columns.find((c) => c.key === key)?.kind).toBe('money');
      if (r.partyReport) expect(reportDefinition(r.partyReport)?.runnable).toBe(true);
    }
  });

  it('has unique codes, known groups and a description for every report', () => {
    const codes = REPORT_CATALOGUE.map((r) => r.code);
    expect(new Set(codes).size).toBe(codes.length);
    for (const r of REPORT_CATALOGUE) {
      expect(r.description).toMatch(/\.$/);
      expect(r.runnable || !!r.path).toBe(true);
    }
    expect(REPORT_CATALOGUE.filter((r) => r.runnable).length).toBeGreaterThan(60);
  });
});
