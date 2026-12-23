import 'reflect-metadata';
import { BadRequestException } from '@nestjs/common';
import { csvCell, toCsv } from './csv';
import { compareRange, istToday, presetRange, resolvePeriod } from './period';
import { findReport, REPORT_PREFIX, REPORTS, ROWS } from './report-catalogue';
import { buildReportQuery, groupByKeys } from './report-query';
import { ReportsService } from './reports.service';

const ORG = '00000000-0000-4000-8000-000000000001';
const OTHER = '11111111-1111-4111-8111-111111111111';
const RANGE = { from: '2026-12-01', to: '2026-12-23' };

/** Every §15 report (plus the GST invoice register) must be in the catalogue. */
const SPEC_15 = [
  'order_summary',
  'order_pipeline',
  'sla_performance',
  'shipment_summary',
  'courier_scorecard',
  'ndr_analysis',
  'rto_analysis',
  'returns_analysis',
  'refund_register',
  'pincode_performance',
  'channel_sync_health',
  'expected_freight',
  'expected_margin',
  'customer_summary',
  'manifest_register',
  'exception_log',
  'invoice_register',
];

describe('report catalogue', () => {
  it('covers every §15 report exactly once', () => {
    expect(REPORTS.map((r) => r.code).sort()).toEqual([...SPEC_15].sort());
  });

  it.each(REPORTS.map((r) => [r.code, r]))('%s builds for every group-by', (_code, def) => {
    for (const groupBy of groupByKeys(def)) {
      const q = buildReportQuery(def, { organisationId: ORG, range: RANGE, groupBy });
      expect(q.params[0]).toBe(ORG);
      expect(q.sql).toContain(`${q.grain.org} = $1`);
      expect(q.totalsSql).toContain(`${q.grain.org} = $1`);
      if (def.dateExpr) expect(q.params.slice(1, 3)).toEqual([RANGE.from, RANGE.to]);
      expect(q.columns.length).toBeGreaterThan(1);
    }
  });

  it('every report has a valid default group-by, unique measure keys and a tenant column', () => {
    for (const def of REPORTS) {
      expect(groupByKeys(def)).toContain(def.defaultGroupBy);
      for (const grain of def.grains) {
        const keys = grain.measures.map((m) => m.key);
        expect(new Set(keys).size).toBe(keys.length);
        expect(grain.org).toMatch(/\.organisation_id$/);
      }
    }
  });

  it('finds a report by full or short code', () => {
    expect(findReport(`${REPORT_PREFIX}order_summary`)?.code).toBe('order_summary');
    expect(findReport('invoice_register')?.code).toBe('invoice_register');
    expect(findReport('reports.oms.nope')).toBeUndefined();
  });
});

describe('buildReportQuery', () => {
  const def = findReport('order_summary')!;

  it('rejects group-bys outside the whitelist', () => {
    for (const bad of ['phone', 'o.customer_phone', '1; DROP TABLE orders', ROWS])
      expect(() =>
        buildReportQuery(def, { organisationId: ORG, range: RANGE, groupBy: bad }),
      ).toThrow(BadRequestException);
  });

  it('switches grain for SKU / category', () => {
    const q = buildReportQuery(def, { organisationId: ORG, range: RANGE, groupBy: 'sku' });
    expect(q.sql).toContain('FROM order_lines ol');
    expect(q.groupBy?.key).toBe('sku');
  });

  it('binds filter values as parameters, never as SQL', () => {
    const evil = "web' OR 1=1 --";
    const q = buildReportQuery(def, {
      organisationId: ORG,
      range: RANGE,
      filters: { channel: evil, unknown: 'ignored' },
    });
    expect(q.params).toEqual([ORG, RANGE.from, RANGE.to, evil]);
    expect(q.sql).not.toContain(evil);
    expect(q.sql).toContain('o.channel = $4');
  });

  it('validates uuid and enum filters', () => {
    expect(() =>
      buildReportQuery(def, { organisationId: ORG, range: RANGE, filters: { locationId: 'x' } }),
    ).toThrow('UUID');
    expect(() =>
      buildReportQuery(def, { organisationId: ORG, range: RANGE, filters: { paymentMode: 'upi' } }),
    ).toThrow('one of');
  });

  it('registers return detail rows for `rows`', () => {
    const reg = findReport('invoice_register')!;
    const q = buildReportQuery(reg, { organisationId: ORG, range: RANGE, groupBy: ROWS });
    expect(q.groupBy).toBeNull();
    expect(q.columns.map((c) => c.key)).toEqual(
      expect.arrayContaining([
        'invoice_no',
        'gstin',
        'place_of_supply',
        'cgst_paise',
        'sgst_paise',
        'igst_paise',
        'irn',
      ]),
    );
  });

  it('snapshot reports bind no period', () => {
    const q = buildReportQuery(findReport('order_pipeline')!, { organisationId: ORG, range: null });
    expect(q.params).toEqual([ORG]);
  });
});

describe('periods', () => {
  const now = new Date('2026-12-23T20:00:00Z'); // 24 Dec 01:30 IST
  it('uses the IST date', () =>
    expect(istToday(now).toISOString().slice(0, 10)).toBe('2026-12-24'));
  it.each([
    ['today', '2026-12-24', '2026-12-24'],
    ['yesterday', '2026-12-23', '2026-12-23'],
    ['last_7_days', '2026-12-18', '2026-12-24'],
    ['this_month', '2026-12-01', '2026-12-24'],
    ['last_month', '2026-11-01', '2026-11-30'],
    ['this_quarter', '2026-10-01', '2026-12-24'],
    ['this_fy', '2026-04-01', '2026-12-24'],
    ['last_fy', '2025-04-01', '2026-03-31'],
  ] as const)('%s', (preset, from, to) => expect(presetRange(preset, now)).toEqual({ from, to }));

  it('Q4 of the financial year starts in January', () =>
    expect(presetRange('this_quarter', new Date('2027-02-10T06:00:00Z')).from).toBe('2027-01-01'));

  it('previous period has the same length, just before', () => {
    expect(compareRange({ from: '2026-12-01', to: '2026-12-10' }, 'previous')).toEqual({
      from: '2026-11-21',
      to: '2026-11-30',
    });
    expect(compareRange({ from: '2026-03-01', to: '2026-03-01' }, 'previous')).toEqual({
      from: '2026-02-28',
      to: '2026-02-28',
    });
  });

  it('last year maps 29 Feb to 28 Feb', () => {
    expect(compareRange({ from: '2028-02-29', to: '2028-03-31' }, 'last_year')).toEqual({
      from: '2027-02-28',
      to: '2027-03-31',
    });
  });

  it('resolves explicit dates and refuses bad ones', () => {
    expect(resolvePeriod({ from: '2026-01-01', to: '2026-01-31' })).toEqual({
      from: '2026-01-01',
      to: '2026-01-31',
    });
    expect(() => resolvePeriod({ from: '2026-02-01', to: '2026-01-01' })).toThrow('after');
    expect(() => resolvePeriod({ from: '2020-01-01', to: '2026-01-01' })).toThrow('3 years');
    expect(() => resolvePeriod({ from: '01-01-2026' })).toThrow('date');
    expect(() => resolvePeriod({ preset: 'forever' })).toThrow('preset');
  });
});

describe('csv', () => {
  it('quotes and escapes', () => {
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('two\nlines')).toBe('"two\nlines"');
    expect(csvCell(null)).toBe('');
    expect(csvCell(12.5)).toBe('12.5');
  });
  it('neutralises formula injection but keeps negative numbers', () => {
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvCell('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(csvCell('-12.40')).toBe('-12.40');
  });
  it('writes CRLF rows', () => expect(toCsv(['a', 'b'], [[1, 'x']])).toBe('a,b\r\n1,x\r\n'));
});

describe('ReportsService tenant isolation', () => {
  const setup = () => {
    const query = jest.fn().mockResolvedValue([]);
    const service = new ReportsService({ query } as never);
    return { service, query };
  };

  it.each(['order_summary', 'invoice_register', 'courier_scorecard', 'exception_log'])(
    '%s binds the caller organisation as $1 on every query',
    async (code) => {
      const { service, query } = setup();
      await service.run(OTHER, code, { preset: 'last_30_days', compare: 'previous' });
      expect(query).toHaveBeenCalledTimes(4); // rows + totals, for the period and the comparison
      for (const [sql, params] of query.mock.calls as [string, unknown[]][]) {
        expect(params[0]).toBe(OTHER);
        expect(sql).toMatch(/\.organisation_id = \$1/);
        expect(params).not.toContain(ORG);
      }
    },
  );

  it('converts numeric strings and paise to numbers', async () => {
    const query = jest
      .fn()
      .mockResolvedValueOnce([
        { group: 'web', orders: 2, gross_paise: '12345', cod_share_pct: '50.0' },
      ])
      .mockResolvedValueOnce([{ orders: 2, gross_paise: '12345', cod_share_pct: '50.0' }]);
    const service = new ReportsService({ query } as never);
    const r = await service.run(ORG, 'order_summary', { preset: 'today' });
    expect(r.rows[0]).toMatchObject({ group: 'web', gross_paise: 12345, cod_share_pct: 50 });
    expect(r.totals).toMatchObject({ orders: 2, gross_paise: 12345 });
  });

  it('CSV writes rupees and a Total row', async () => {
    const query = jest
      .fn()
      .mockResolvedValueOnce([{ group: 'web', orders: 1, gross_paise: '12345' }])
      .mockResolvedValueOnce([{ orders: 1, gross_paise: '12345' }]);
    const service = new ReportsService({ query } as never);
    const { body, filename } = await service.csv(ORG, 'order_summary', { preset: 'today' });
    expect(filename).toMatch(/^order_summary_channel_/);
    const lines = body.trim().split('\r\n');
    expect(lines[0]).toContain('Gross value (₹)');
    expect(lines[1]).toContain('123.45');
    expect(lines[2].startsWith('Total,')).toBe(true);
  });

  it('refuses comparison on a snapshot report and unknown compare modes', async () => {
    const { service } = setup();
    await expect(service.run(ORG, 'order_pipeline', { compare: 'previous' })).rejects.toThrow(
      'snapshot',
    );
    await expect(service.run(ORG, 'order_summary', { compare: 'week' })).rejects.toThrow('compare');
  });
});
