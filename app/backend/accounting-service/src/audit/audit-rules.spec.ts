import { auditorMayCall, datesInWindow, engagementProblems, PACK_ITEMS } from './audit-rules';
import { reportDefinition } from '../reports/report-catalogue';

describe('auditor access', () => {
  it('reads reports, the ledger, entries and packs only', () => {
    expect(auditorMayCall('GET', '/books/reports/run/profit_and_loss')).toEqual({
      allow: true,
      checkDates: false,
    });
    expect(auditorMayCall('GET', '/books/reports/run/bill_register/export')).toMatchObject({
      allow: true,
    });
    expect(auditorMayCall('GET', '/books/reports/general-ledger')).toEqual({
      allow: true,
      checkDates: true,
    });
    expect(
      auditorMayCall('GET', '/books/journals/0192f7a0-0000-7000-8000-0000000000c8'),
    ).toMatchObject({ allow: true });
    expect(
      auditorMayCall('GET', '/books/audit/packs/0192f7a0-0000-7000-8000-0000000000c8/file'),
    ).toMatchObject({ allow: true });
    expect(auditorMayCall('GET', '/books/invoices')).toMatchObject({ allow: false });
    expect(auditorMayCall('GET', '/books/journals')).toMatchObject({ allow: false });
    expect(auditorMayCall('GET', '/books/audit/engagements')).toMatchObject({ allow: false });
    expect(auditorMayCall('POST', '/books/reports/views')).toEqual({
      allow: false,
      reason: 'audit.read_only: Auditors can only read; nothing can be changed',
    });
  });

  it('keeps dates inside the year', () => {
    const fy = { from: '2025-04-01', to: '2026-03-31' };
    expect(datesInWindow('2025-04-01', '2026-03-31', fy)).toBe(true);
    expect(datesInWindow('2025-03-31', '2026-03-31', fy)).toBe(false);
    expect(datesInWindow('2025-05-01', '2026-04-01', fy)).toBe(false);
    expect(datesInWindow(undefined, '2026-03-31', fy)).toBe(false);
  });

  it('checks a new engagement and lists runnable reports in the pack', () => {
    expect(engagementProblems({ auditorName: ' ', email: 'ca@' })).toEqual([
      'Enter the auditor’s name',
      'Enter the auditor’s email address (it is how they sign in)',
    ]);
    for (const item of PACK_ITEMS)
      expect({ report: item.report, runnable: reportDefinition(item.report)?.runnable }).toEqual({
        report: item.report,
        runnable: true,
      });
    expect(new Set(PACK_ITEMS.map((i) => i.file)).size).toBe(PACK_ITEMS.length);
  });
});
