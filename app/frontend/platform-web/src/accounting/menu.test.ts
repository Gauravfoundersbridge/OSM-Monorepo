import { describe, expect, it } from 'vitest';
import { crumbsFor, linkFor } from './menu';

const ID = '0192f7a0-0000-7000-8000-0000000000a5';

describe('Books menu', () => {
  it('finds the screen and its group from the path', () => {
    expect(linkFor('/accounting/invoices')?.link.label).toBe('Invoices');
    expect(linkFor(`/accounting/invoices/${ID}`)?.group?.heading).toBe('Sales');
    expect(linkFor('/accounting')?.link.label).toBe('Dashboard');
    // The longest match wins: TDS Limits, not TDS Register.
    expect(linkFor('/accounting/tax/tds/thresholds')?.link.label).toBe('TDS Limits by Vendor');
    expect(linkFor('/accounting/close/tie-outs')?.link.label).toBe('Control Tie-outs');
    expect(linkFor(`/accounting/close/${ID}`)?.link.label).toBe('Close Checklist');
    expect(linkFor('/accounting/fx/revaluations')?.group?.heading).toBe('Month-End Close');
  });
  it('breadcrumb: Books › group › screen › record', () => {
    expect(crumbsFor('/accounting/bills')).toEqual([
      { label: 'Books', to: '/accounting' },
      { label: 'Purchases' },
      { label: 'Bills' },
    ]);
    expect(crumbsFor(`/accounting/bills/${ID}`).map((c) => c.label)).toEqual([
      'Books',
      'Purchases',
      'Bills',
      'Details',
    ]);
    expect(crumbsFor('/accounting/invoices/new').at(-1)).toEqual({ label: 'New' });
    expect(crumbsFor(`/accounting/invoices/${ID}/edit`).at(-1)).toEqual({ label: 'Edit' });
  });
});
