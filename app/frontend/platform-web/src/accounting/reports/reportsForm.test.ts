import { describe, expect, it } from 'vitest';
import { CatalogueEntry } from './reportsApi';
import {
  cellText,
  changeParams,
  drillPath,
  paramsFrom,
  paramsSummary,
  reportPath,
  scheduleWhen,
} from './reportsForm';

const PL: CatalogueEntry = {
  code: 'profit_and_loss',
  group: 'business_overview',
  name: 'Profit and Loss',
  description: '',
  runnable: true,
  options: { dates: 'period', compare: true, columns: true },
  explain: [],
};
const BS: CatalogueEntry = { ...PL, code: 'balance_sheet', options: { dates: 'as_of' } };

describe('report choices', () => {
  it('reads the URL with defaults and drops what the report does not take', () => {
    expect(paramsFrom(new URLSearchParams(''), PL)).toEqual({ preset: 'this_month' });
    expect(paramsFrom(new URLSearchParams(''), BS)).toEqual({ preset: 'today' });
    expect(
      paramsFrom(new URLSearchParams('preset=last_month&accountId=a1'), {
        ...PL,
        options: { dates: 'today' },
      }),
    ).toEqual({
      accountId: 'a1',
    });
    expect(paramsFrom(new URLSearchParams('from=2026-11-01&to=2026-11-30&evil=1'), PL)).toEqual({
      from: '2026-11-01',
      to: '2026-11-30',
      preset: 'custom',
    });
    expect(
      paramsFrom(new URLSearchParams('preset=last_month&from=2026-01-01&to=2026-01-02'), PL),
    ).toEqual({
      preset: 'last_month',
    });
  });

  it('keeps compare and month columns apart and leaves defaults out of the URL', () => {
    expect(
      changeParams({ preset: 'this_fy', columns: 'month' }, { compare: 'previous_year' }),
    ).toEqual({
      preset: 'this_fy',
      compare: 'previous_year',
    });
    expect(
      changeParams({ preset: 'this_fy', compare: 'previous_year' }, { columns: 'quarter' }),
    ).toEqual({
      preset: 'this_fy',
      columns: 'quarter',
    });
    expect(
      changeParams(
        { preset: 'custom', from: '2026-11-01', to: '2026-11-30' },
        { preset: 'last_month' },
      ),
    ).toEqual({
      preset: 'last_month',
    });
    expect(
      changeParams(
        { preset: 'this_month', format: 'schedule3' },
        { format: 'standard', showZero: 'false' },
      ),
    ).toEqual({
      preset: 'this_month',
    });
  });

  it('turns drills into links', () => {
    const column = {
      key: 'c0',
      label: 'Nov 2026',
      kind: 'money' as const,
      from: '2026-11-01',
      to: '2026-11-30',
    };
    expect(drillPath({ kind: 'ledger', accountId: 'a1' }, column, {})).toBe(
      '/accounting/reports/general-ledger?accountId=a1&from=2026-11-01&to=2026-11-30',
    );
    expect(
      drillPath({ kind: 'ledger', accountId: 'a1' }, { ...column, from: undefined }, {}),
    ).toBeNull();
    expect(drillPath({ kind: 'document', documentKind: 'bill', id: 'b1' }, column, {})).toBe(
      '/accounting/bills/b1',
    );
    expect(
      drillPath({ kind: 'report', code: 'ar_ageing_details', params: { partyId: 'p1' } }, column, {
        preset: 'custom',
        from: '2026-12-17',
        to: '2026-12-17',
        basis: 'invoice_date',
      }),
    ).toBe(
      '/accounting/reports/view/ar_ageing_details?partyId=p1&preset=custom&from=2026-12-17&to=2026-12-17&basis=invoice_date',
    );
    expect(
      drillPath(
        {
          kind: 'report',
          code: 'profit_and_loss',
          params: { from: '2026-04-01', to: '2026-11-30' },
        },
        column,
        {
          preset: 'today',
        },
      ),
    ).toBe('/accounting/reports/view/profit_and_loss?from=2026-04-01&to=2026-11-30&preset=custom');
    expect(
      reportPath({ ...PL, code: 'gstr1', runnable: false, path: '/accounting/gst/gstr1' }),
    ).toBe('/accounting/gst/gstr1');
    expect(reportPath(PL)).toBe('/accounting/reports/view/profit_and_loss');
  });

  it('formats cells and describes choices and schedules', () => {
    const money = { key: 'c0', label: '', kind: 'money' as const };
    const inr = (p: number) => `₹${p / 100}`;
    expect(cellText(money, -500, inr, (d) => d)).toBe('₹-5');
    expect(cellText({ ...money, kind: 'percent' }, 12.34, inr, (d) => d)).toBe('+12.3%');
    expect(cellText({ ...money, kind: 'percent' }, null, inr, (d) => d)).toBe('—');
    expect(
      paramsSummary({ preset: 'last_month', compare: 'previous_year', format: 'schedule3' }),
    ).toBe('Last month · compared with same period last year · Schedule III');
    expect(scheduleWhen({ frequency: 'monthly', dayOfWeek: null, dayOfMonth: 1 })).toBe(
      'On the 1st of each month',
    );
    expect(scheduleWhen({ frequency: 'monthly', dayOfWeek: null, dayOfMonth: 22 })).toBe(
      'On the 22nd of each month',
    );
    expect(scheduleWhen({ frequency: 'weekly', dayOfWeek: 1, dayOfMonth: null })).toBe(
      'Every Monday',
    );
  });
});
