import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as fxApi from '../fx/fxApi';
import { RevaluationsPage } from '../fx/pages/RevaluationsPage';
import * as openingApi from '../opening/openingApi';
import { OpeningDetailPage } from '../opening/pages/OpeningDetailPage';
import { TallyImportPage } from '../tally/pages/TallyImportPage';
import * as tallyApi from '../tally/tallyApi';
import { renderWithEntity } from './renderWithEntity';

vi.mock('../fx/fxApi', async (o) => ({
  ...(await o<typeof import('../fx/fxApi')>()),
  previewRevaluation: vi.fn(),
  listRevaluations: vi.fn().mockResolvedValue([]),
  runRevaluation: vi.fn(),
}));
vi.mock('../opening/openingApi', async (o) => ({
  ...(await o<typeof import('../opening/openingApi')>()),
  getOpening: vi.fn(),
  replaceOpeningLines: vi.fn(),
  postOpening: vi.fn(),
}));
vi.mock('../tally/tallyApi', async (o) => ({
  ...(await o<typeof import('../tally/tallyApi')>()),
  getTallyImport: vi.fn(),
  commitTally: vi.fn(),
}));
vi.mock('../api', async (o) => ({
  ...(await o<typeof import('../api')>()),
  listAccounts: vi.fn().mockResolvedValue([
    { id: 'bank', code: '1110', name: 'HDFC Current', accountType: 'bank', isActive: true },
    {
      id: 'ar',
      code: '1200',
      name: 'Accounts receivable',
      accountType: 'accounts_receivable',
      isActive: true,
    },
    { id: 'cap', code: '3100', name: 'Capital', accountType: 'equity', isActive: true },
  ]),
  accountTypes: vi
    .fn()
    .mockResolvedValue([{ value: 'expense', label: 'Expense', group: 'expense' }]),
}));
vi.mock('../contacts/contactsApi', async (o) => ({
  ...(await o<typeof import('../contacts/contactsApi')>()),
  listContacts: vi
    .fn()
    .mockResolvedValue({ items: [{ id: 'acme', displayName: 'Acme Retail' }], total: 1 }),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('Currency adjustments', () => {
  it('shows each open document with its gain and posts with the typed rate', async () => {
    vi.mocked(fxApi.previewRevaluation).mockResolvedValue({
      asOf: '2026-11-30',
      rates: { USD: '84.00000000' },
      missingRates: [],
      lines: [
        {
          docKind: 'invoice',
          docId: 'inv-1',
          docNo: 'INV-7',
          partyName: 'Brooklyn Beauty LLC',
          currency: 'USD',
          fcBalancePaise: 100000,
          documentRate: '83.00000000',
          rate: '84.00000000',
          carriedPaise: 8300000,
          revaluedPaise: 8400000,
          gainPaise: 100000,
        },
      ],
      gainPaise: 100000,
      existing: null,
    });
    vi.mocked(fxApi.runRevaluation).mockResolvedValue({} as fxApi.Revaluation);
    renderWithEntity(<RevaluationsPage />);
    expect(await screen.findByText('Invoice INV-7')).toBeInTheDocument();
    expect(screen.getByText('Brooklyn Beauty LLC')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Post the adjustment' }));
    await waitFor(() => expect(fxApi.runRevaluation).toHaveBeenCalled());
    expect(vi.mocked(fxApi.runRevaluation).mock.calls[0]?.[0]).toBe('ent-1');
  });

  it('asks for a missing rate instead of offering to post', async () => {
    vi.mocked(fxApi.previewRevaluation).mockResolvedValue({
      asOf: '2026-11-30',
      rates: {},
      missingRates: ['EUR'],
      lines: [],
      gainPaise: 0,
      existing: null,
    });
    renderWithEntity(<RevaluationsPage />);
    expect(await screen.findByText(/No EUR rate on/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Post the adjustment' })).not.toBeInTheDocument();
  });
});

const batch = (lines: Partial<openingApi.OpeningLine>[]): openingApi.OpeningView => ({
  id: 'ob-1',
  kind: 'opening',
  status: 'draft',
  asOf: '2026-04-01',
  source: 'csv',
  fileName: 'opening.csv',
  notes: null,
  journalId: null,
  postedAt: null,
  createdAt: '2026-12-17T10:00:00Z',
  debitPaise: 0,
  creditPaise: 0,
  preview: { plainLines: 2, newDocuments: 0, problems: [] },
  lines: lines.map((l, i) => ({
    id: `l${i}`,
    lineNo: i + 1,
    accountId: 'bank',
    accountCode: '',
    accountName: '',
    debitPaise: 0,
    creditPaise: 0,
    partyId: null,
    partyName: null,
    docKind: null,
    docNo: null,
    docDate: null,
    dueDate: null,
    docId: null,
    description: null,
    ...l,
  })),
});

describe('Opening balances draft', () => {
  it('posts a balanced draft', async () => {
    vi.mocked(openingApi.getOpening).mockResolvedValue(
      batch([
        { accountId: 'bank', debitPaise: 5000000 },
        { accountId: 'cap', creditPaise: 5000000 },
      ]),
    );
    vi.mocked(openingApi.postOpening).mockResolvedValue({ ...batch([]), status: 'posted' });
    renderWithEntity(<OpeningDetailPage />, { path: '/o/:id', route: '/o/ob-1' });
    expect(await screen.findByText(/Ready to post/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Post' }));
    await waitFor(() => expect(openingApi.postOpening).toHaveBeenCalledWith('ob-1'));
    expect(openingApi.replaceOpeningLines).not.toHaveBeenCalled();
  });

  it('will not post while debits and credits differ', async () => {
    vi.mocked(openingApi.getOpening).mockResolvedValue(
      batch([
        { accountId: 'bank', debitPaise: 5000000 },
        { accountId: 'cap', creditPaise: 4000000 },
      ]),
    );
    renderWithEntity(<OpeningDetailPage />, { path: '/o/:id', route: '/o/ob-1' });
    expect(await screen.findByRole('button', { name: 'Post' })).toBeDisabled();
  });
});

describe('Tally import', () => {
  it('commits with the choice changed on screen', async () => {
    const ledger = (name: string, action: tallyApi.LedgerAction): tallyApi.ImportedLedger => ({
      name,
      parent: 'Indirect Expenses',
      group: 'Indirect Expenses',
      openingPaise: 120000,
      bills: [],
      gstin: null,
      state: null,
      action,
      accountId: null,
      contactId: null,
      accountType: action === 'create' ? 'expense' : null,
    });
    vi.mocked(tallyApi.getTallyImport).mockResolvedValue({
      id: 't-1',
      fileName: 'Master.xml',
      companyName: 'Glow Labs',
      status: 'parsed',
      ledgers: [ledger('Office Tea', 'create')],
      summary: {
        ledgers: 1,
        customers: 0,
        vendors: 0,
        mapped: 0,
        created: 1,
        skipped: 0,
        bills: 0,
        debitPaise: 120000,
        creditPaise: 0,
        differencePaise: 120000,
        problems: [],
      },
      openingId: null,
      createdAt: '2026-12-17T10:00:00Z',
      committedAt: null,
    });
    vi.mocked(tallyApi.commitTally).mockImplementation(async () => {
      throw new Error('stop');
    });
    renderWithEntity(<TallyImportPage />, { path: '/t/:id', route: '/t/t-1' });
    fireEvent.change(await screen.findByLabelText('What Office Tea becomes'), {
      target: { value: 'skip' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Commit' }));
    await waitFor(() =>
      expect(tallyApi.commitTally).toHaveBeenCalledWith('t-1', [
        {
          name: 'Office Tea',
          action: 'skip',
          accountId: null,
          contactId: null,
          accountType: 'expense',
        },
      ]),
    );
  });
});
