import { screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { vi } from 'vitest';
import * as api from '../api';
import { renderWithEntity } from '../test/renderWithEntity';
import { TrialBalance } from '../types';
import { TrialBalancePage } from './TrialBalancePage';

vi.mock('../api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api')>()),
  trialBalance: vi.fn(),
}));

const row = (
  code: string,
  name: string,
  group: 'asset' | 'equity',
  debit: number,
  credit: number,
) => ({
  accountId: code,
  code,
  name,
  accountType: group === 'asset' ? 'bank' : 'equity',
  group,
  parentId: null,
  openingDebitPaise: 0,
  openingCreditPaise: 0,
  debitPaise: debit,
  creditPaise: credit,
  closingDebitPaise: debit,
  closingCreditPaise: credit,
});

it('shows accounts by group with totals and the balanced check', async () => {
  const tb: TrialBalance = {
    entityId: 'ent-1',
    from: '2026-04-01',
    to: '2027-03-31',
    balanced: true,
    rows: [
      row('1100', 'Bank accounts', 'asset', 20000000, 0),
      row('3000', 'Share capital', 'equity', 0, 20000000),
    ],
    totals: {
      openingDebitPaise: 0,
      openingCreditPaise: 0,
      debitPaise: 20000000,
      creditPaise: 20000000,
      closingDebitPaise: 20000000,
      closingCreditPaise: 20000000,
    },
  };
  vi.mocked(api.trialBalance).mockResolvedValue(tb);
  renderWithEntity(<TrialBalancePage />);
  expect(await screen.findByText('Balanced')).toBeInTheDocument();
  expect(screen.getByText('Assets')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: '1100 · Bank accounts' })).toHaveAttribute(
    'href',
    expect.stringContaining('/accounting/reports/general-ledger?accountId=1100'),
  );
  expect(screen.getAllByText('2,00,000.00').length).toBeGreaterThanOrEqual(4);
});
