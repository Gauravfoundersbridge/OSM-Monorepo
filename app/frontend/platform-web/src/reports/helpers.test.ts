import {
  changePercent,
  formatCell,
  humanise,
  presetRange,
  reportParams,
  totalFor,
} from './helpers';

const today = new Date(2026, 11, 23); // 23 Dec 2026

describe('report helpers', () => {
  it('turns presets into inclusive date ranges', () => {
    expect(presetRange('today', today)).toEqual({ from: '2026-12-23', to: '2026-12-23' });
    expect(presetRange('yesterday', today)).toEqual({ from: '2026-12-22', to: '2026-12-22' });
    expect(presetRange('last7', today)).toEqual({ from: '2026-12-17', to: '2026-12-23' });
    expect(presetRange('last30', today)).toEqual({ from: '2026-11-24', to: '2026-12-23' });
    expect(presetRange('this_month', today)).toEqual({ from: '2026-12-01', to: '2026-12-23' });
    expect(presetRange('last_month', today)).toEqual({ from: '2026-11-01', to: '2026-11-30' });
  });

  it('builds query params with group-by, comparison and filters', () => {
    expect(
      reportParams(
        {
          preset: 'last7',
          groupBy: 'courier',
          compare: true,
          filters: { channel: 'shopify', x: '' },
        },
        today,
      ),
    ).toEqual({
      from: '2026-12-17',
      to: '2026-12-23',
      preset: 'last7',
      groupBy: 'courier',
      compare: 'previous',
      channel: 'shopify',
    });
    expect(reportParams({ preset: 'custom', from: '2026-01-01', to: '2026-01-31' }, today)).toEqual(
      {
        from: '2026-01-01',
        to: '2026-01-31',
        preset: 'custom',
      },
    );
  });

  it('formats cells by column type', () => {
    expect(formatCell(12345, 'paise')).toMatch(/123\.45/);
    expect(formatCell(12.345, 'percent')).toBe('12.3%');
    expect(formatCell(1234567, 'number')).toBe('12,34,567');
    expect(formatCell(null, 'number')).toBe('—');
    expect(formatCell('Delhivery', 'text')).toBe('Delhivery');
  });

  it('computes change against the previous period', () => {
    expect(changePercent(120, 100)).toBe(20);
    expect(changePercent(80, 100)).toBe(-20);
    expect(changePercent(5, 0)).toBeNull();
    expect(changePercent(null, 10)).toBeNull();
  });

  it('humanises keys and sums columns', () => {
    expect(humanise('courier_code')).toBe('Courier code');
    expect(totalFor([{ a: 1 }, { a: '2' }, { a: null }], 'a')).toBe(3);
  });
});
