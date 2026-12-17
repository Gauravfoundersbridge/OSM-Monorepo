import { periodSumsQuery } from './period-sums';

const flat = (sql: string) => sql.replace(/\s+/g, ' ').trim();

describe('period sums: read from the daily totals', () => {
  it('one pass, a column per range, limited to the dates any column needs', () => {
    const { sql, params } = periodSumsQuery('org', 'ent', [
      { from: '2026-04-01', to: '2027-03-31' },
      { from: '2026-04-15', to: '2026-05-10', measure: 'debit' },
    ]);
    expect(flat(sql)).toBe(
      'SELECT t.account_id, ' +
        'COALESCE(sum(t.debit_base_paise - t.credit_base_paise) FILTER (WHERE t.day BETWEEN $3::date AND $4::date), 0)::bigint AS c0, ' +
        'COALESCE(sum(t.debit_base_paise) FILTER (WHERE t.day BETWEEN $5::date AND $6::date), 0)::bigint AS c1 ' +
        'FROM books.account_day_totals t ' +
        'WHERE t.organisation_id = $1 AND t.entity_id = $2 AND t.day <= $7::date AND t.day >= $8::date ' +
        'GROUP BY t.account_id',
    );
    expect(params).toEqual([
      'org',
      'ent',
      '2026-04-01',
      '2027-03-31',
      '2026-04-15',
      '2026-05-10',
      '2027-03-31',
      '2026-04-01',
    ]);
  });

  it('everything up to a date has no lower limit', () => {
    const { sql, params } = periodSumsQuery('org', 'ent', [
      { from: null, to: '2026-03-31' },
      { from: '2026-04-01', to: '2026-06-30', measure: 'credit' },
    ]);
    expect(flat(sql)).toContain('FILTER (WHERE t.day <= $3::date)');
    expect(flat(sql)).toContain('sum(t.credit_base_paise)');
    expect(flat(sql)).not.toContain('t.day >=');
    expect(params.at(-1)).toBe('2026-06-30');
  });

  it('opening journals alone, or left out', () => {
    const only = periodSumsQuery('o', 'e', [{ from: null, to: '2026-04-01' }], {
      onlyOpening: true,
    });
    expect(flat(only.sql)).toContain('AND t.opening GROUP BY');
    const without = periodSumsQuery('o', 'e', [{ from: null, to: '2026-04-01' }], {
      excludeOpening: true,
    });
    expect(flat(without.sql)).toContain('AND NOT t.opening GROUP BY');
  });
});
