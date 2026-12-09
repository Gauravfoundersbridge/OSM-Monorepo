import { fireEvent, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { vi } from 'vitest';
import * as api from '../api';
import { renderWithEntity } from '../test/renderWithEntity';
import { Account } from '../types';
import { JournalFormPage } from './JournalFormPage';

vi.mock('../api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api')>()),
  listAccounts: vi.fn(),
  accountTypes: vi.fn(),
  listTemplates: vi.fn(),
  createJournal: vi.fn(),
}));

const account = (id: string, code: string, name: string, accountType: string): Account => ({
  id,
  entityId: 'ent-1',
  code,
  name,
  accountType,
  parentId: null,
  schedule3Line: null,
  isControl: false,
  controlKind: null,
  currency: null,
  isBank: false,
  isActive: true,
  isSystem: true,
  systemKey: null,
  description: null,
  version: 1,
});

beforeEach(() => {
  vi.mocked(api.listAccounts).mockResolvedValue([
    account('bank', '1100', 'Bank accounts', 'bank'),
    account('rent', '6710', 'Rent', 'expense'),
  ]);
  vi.mocked(api.accountTypes).mockResolvedValue([
    { value: 'bank', label: 'Bank', group: 'asset' },
    { value: 'expense', label: 'Expense', group: 'expense' },
  ]);
  vi.mocked(api.listTemplates).mockResolvedValue([]);
  vi.mocked(api.createJournal).mockReset();
});

describe('New journal form', () => {
  it('shows the difference live and blocks posting until it balances', async () => {
    renderWithEntity(<JournalFormPage />);
    await screen.findByLabelText('Account for row 1');
    fireEvent.change(screen.getByLabelText('Account for row 1'), { target: { value: 'rent' } });
    fireEvent.change(screen.getByLabelText('Debit for row 1'), { target: { value: '50,000' } });
    fireEvent.change(screen.getByLabelText('Account for row 2'), { target: { value: 'bank' } });
    fireEvent.change(screen.getByLabelText('Credit for row 2'), { target: { value: '49999.50' } });
    expect(screen.getByText('0.50 more debit')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Save and Post' }));
    expect(
      await screen.findByText('Debits and credits must be equal before posting'),
    ).toBeInTheDocument();
    expect(api.createJournal).not.toHaveBeenCalled();
  });

  it('sends whole paise and posts when balanced', async () => {
    vi.mocked(api.createJournal).mockResolvedValue({ id: 'j-1' } as never);
    renderWithEntity(<JournalFormPage />);
    await screen.findByLabelText('Account for row 1');
    fireEvent.change(screen.getByLabelText('Account for row 1'), { target: { value: 'rent' } });
    fireEvent.change(screen.getByLabelText('Debit for row 1'), { target: { value: '1,250.50' } });
    fireEvent.change(screen.getByLabelText('Account for row 2'), { target: { value: 'bank' } });
    fireEvent.change(screen.getByLabelText('Credit for row 2'), { target: { value: '1250.5' } });
    expect(screen.getByText('Balanced')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save and Post' }));
    await waitFor(() => expect(api.createJournal).toHaveBeenCalledTimes(1));
    expect(vi.mocked(api.createJournal).mock.calls[0][0]).toMatchObject({
      entityId: 'ent-1',
      post: true,
      lines: [
        { accountId: 'rent', debitPaise: 125050, creditPaise: 0 },
        { accountId: 'bank', debitPaise: 0, creditPaise: 125050 },
      ],
    });
    expect(await screen.findByText('navigated away')).toBeInTheDocument();
  });
});
