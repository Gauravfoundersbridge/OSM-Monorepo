import { describe, expect, it } from 'vitest';
import { fiscalYears } from './auditApi';
import { setViewAsAuditor, viewAsAuditor } from './viewAs';

describe('audit helpers', () => {
  it('lists the financial years from the books start to now, newest first', () => {
    expect(fiscalYears('2025-04-01', '2026-12-17', 4)).toEqual([
      { from: '2026-04-01', to: '2027-03-31', name: 'FY 2026-27' },
      { from: '2025-04-01', to: '2026-03-31', name: 'FY 2025-26' },
    ]);
    expect(fiscalYears('2026-02-01', '2026-02-10', 1)).toEqual([
      { from: '2026-01-01', to: '2026-12-31', name: 'FY 2026' },
    ]);
  });

  it('remembers who to view as, and forgets', () => {
    setViewAsAuditor('ca@firm.in');
    expect(viewAsAuditor()).toBe('ca@firm.in');
    setViewAsAuditor(null);
    expect(viewAsAuditor()).toBeNull();
  });
});
