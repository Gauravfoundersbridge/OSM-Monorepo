import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { vi } from 'vitest';
import { renderWithEntity } from '../../test/renderWithEntity';
import { Account } from '../../types';
import * as api from '../bankingApi';
import { BankAccount, BankTransaction, ReconciliationView } from '../bankingTypes';
import { BankingSetup } from '../useBankingSetup';
import { BankAccountPage } from './BankAccountPage';
import { BankingPage } from './BankingPage';
import { ReconciliationPage } from './ReconciliationPage';
import { StatementImportPage } from './StatementImportPage';

vi.mock('../bankingApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../bankingApi')>()),
  listBankAccounts: vi.fn(),
  getBankAccount: vi.fn(),
  listTransactions: vi.fn(),
  receivePayment: vi.fn(),
  categorise: vi.fn(),
  bulkAction: vi.fn(),
  getTransaction: vi.fn(),
  unmatchLine: vi.fn(),
  importStatement: vi.fn(),
  listImports: vi.fn(),
  getReconciliation: vi.fn(),
  completeReconciliation: vi.fn(),
  updateReconciliation: vi.fn(),
}));

const setup: BankingSetup = {
  accounts: [
    { id: 'rent', code: '6710', name: 'Rent', accountType: 'expense', isActive: true },
    {
      id: 'bank-ledger',
      code: '1100.01',
      name: 'HDFC Current',
      accountType: 'bank',
      isActive: true,
    },
  ] as Account[],
  types: [
    { value: 'expense', label: 'Expense', group: 'expense' },
    { value: 'bank', label: 'Bank', group: 'asset' },
  ] as BankingSetup['types'],
  bankAccounts: [],
  customers: [],
  vendors: [],
  contacts: [],
  rates: [],
};
vi.mock('../useBankingSetup', () => ({
  useBankingSetup: () => ({
    data: setup,
    errors: [],
    loading: false,
    reload: () => undefined,
    setData: () => undefined,
  }),
}));

const hdfc = (over: Partial<BankAccount> = {}): BankAccount =>
  ({
    id: 'hdfc',
    entityId: 'ent-1',
    accountId: 'bank-ledger',
    name: 'HDFC Current',
    bankName: 'HDFC Bank',
    accountNoLast4: '1234',
    ifsc: null,
    type: 'current',
    statementParser: 'hdfc',
    csvMapping: null,
    openingBalancePaise: 5_00_000_00,
    openingDate: '2026-04-01',
    isActive: true,
    version: 1,
    ledgerCode: '1100.01',
    ledgerName: 'HDFC Current',
    booksBalancePaise: 5_00_000_00,
    bankBalancePaise: 4_81_605_40,
    bankBalanceDate: '2026-04-30',
    differencePaise: -18_394_60,
    uncategorisedCount: 2,
    feedSource: 'statement upload',
    lastReconciledOn: '2026-04-01',
    ...over,
  }) as BankAccount;

const line = (over: Partial<BankTransaction>): BankTransaction =>
  ({
    id: 'l1',
    bankAccountId: 'hdfc',
    txnDate: '2026-04-02',
    valueDate: null,
    narration: 'NEFT CR BEAUTY MART',
    reference: 'N0912',
    debitPaise: 0,
    creditPaise: 70_800_00,
    balancePaise: 5_70_800_00,
    source: 'import',
    status: 'uncategorised',
    action: null,
    createdJournalId: null,
    documentKind: null,
    documentId: null,
    ruleId: null,
    transferTxnId: null,
    excludeReason: null,
    notes: null,
    reconciliationId: null,
    reconciledAt: null,
    suggestions: [],
    linked: [],
    ...over,
  }) as BankTransaction;

const beauty = line({
  suggestions: [
    {
      kind: 'invoice',
      confidence: 1,
      label: 'Invoice INV/26-27/00001 — Beauty Mart',
      contactId: 'c1',
      targets: [{ id: 'inv1', amountPaise: 70_800_00, label: 'INV/26-27/00001' }],
    },
  ],
});
const rent = line({
  id: 'l2',
  narration: 'RENT APRIL SHARMA',
  creditPaise: 0,
  debitPaise: 50_000_00,
  suggestions: [
    {
      kind: 'rule',
      confidence: 0.9,
      label: 'Rule "Monthly rent": 6710 Rent',
      ruleId: 'r1',
      targets: [{ id: 'rent', amountPaise: 50_000_00, label: '6710 Rent' }],
    },
  ],
});
const page = (items: BankTransaction[]) => ({
  items,
  total: items.length,
  page: 1,
  pageSize: 50,
  counts: {
    all: 8,
    uncategorised: items.length,
    matched: 0,
    categorised: 0,
    transfer: 0,
    excluded: 0,
  },
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.getBankAccount).mockResolvedValue(hdfc());
  vi.mocked(api.listTransactions).mockResolvedValue(page([beauty, rent]));
});

describe('Banking overview', () => {
  it('shows each account: books, bank, difference, waiting lines', async () => {
    vi.mocked(api.listBankAccounts).mockResolvedValue([hdfc()]);
    renderWithEntity(<BankingPage />);
    const card = await screen.findByRole('region', { name: 'HDFC Current' });
    expect(within(card).getByText('₹5,00,000.00')).toBeInTheDocument();
    expect(within(card).getByText('₹4,81,605.40')).toBeInTheDocument();
    expect(within(card).getByText('-₹18,394.60')).toBeInTheDocument();
    expect(within(card).getByText('2 uncategorised')).toBeInTheDocument();
    expect(screen.getByText('2 statement lines waiting to be dealt with.')).toBeInTheDocument();
  });
  it('first visit: add an account', async () => {
    vi.mocked(api.listBankAccounts).mockResolvedValue([]);
    renderWithEntity(<BankingPage />);
    expect(await screen.findByText('No bank accounts yet')).toBeInTheDocument();
  });
});

describe('Account lines', () => {
  const open = () =>
    renderWithEntity(<BankAccountPage />, { path: '/banking/:id', route: '/banking/hdfc' });

  it('lists uncategorised lines with their best suggestion', async () => {
    open();
    expect(await screen.findByText('Invoice INV/26-27/00001 — Beauty Mart')).toBeInTheDocument();
    expect(screen.getByText('Exact match')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Uncategorised/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
  });

  it('confirming an invoice suggestion records the payment received against it', async () => {
    vi.mocked(api.receivePayment).mockResolvedValue(line({ status: 'matched' }));
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'NEFT CR BEAUTY MART' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Record payment' }));
    await waitFor(() =>
      expect(api.receivePayment).toHaveBeenCalledWith('l1', {
        customerId: 'c1',
        allocations: [{ documentId: 'inv1', amountPaise: 70_800_00 }],
      }),
    );
    expect(await screen.findByText('Done.')).toBeInTheDocument();
  });

  it('a rule suggestion is applied by the service (its account, contact and GST)', async () => {
    vi.mocked(api.bulkAction).mockResolvedValue([{ id: 'l2', ok: true }]);
    vi.mocked(api.getTransaction).mockResolvedValue(line({ id: 'l2', status: 'categorised' }));
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'RENT APRIL SHARMA' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Apply rule' }));
    await waitFor(() =>
      expect(api.bulkAction).toHaveBeenCalledWith({ action: 'apply_rule', ids: ['l2'] }),
    );
  });

  it('bulk: confirm the rule suggestions of the ticked lines and report each one', async () => {
    vi.mocked(api.bulkAction).mockResolvedValue([
      { id: 'l1', ok: false, errors: ['No rule suggests anything for this line'] },
      { id: 'l2', ok: true },
    ]);
    open();
    fireEvent.click(await screen.findByLabelText('Select all uncategorised lines'));
    fireEvent.click(screen.getByRole('button', { name: 'Apply rule suggestions' }));
    expect(await screen.findByText('1 of 2 lines done.')).toBeInTheDocument();
    expect(screen.getByText(/NEFT CR BEAUTY MART: No rule suggests anything/)).toBeInTheDocument();
  });

  it('categorise: the split must add up; no GST column for money in', async () => {
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'NEFT CR BEAUTY MART' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('tab', { name: 'Categorise' }));
    expect(within(dialog).queryByText('GST included')).not.toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText('Account for line 1'), {
      target: { value: 'rent' },
    });
    fireEvent.change(within(dialog).getByLabelText('Amount for line 1'), {
      target: { value: '70000' },
    });
    expect(within(dialog).getByText('Left to allocate: ₹800.00')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Categorise' }));
    expect(
      await within(dialog).findByText('₹800 of the line is not allocated yet'),
    ).toBeInTheDocument();
    expect(api.categorise).not.toHaveBeenCalled();
  });

  it('a reconciled line is locked; another can be unmatched and says what it kept', async () => {
    vi.mocked(api.listTransactions).mockResolvedValue(
      page([
        line({ status: 'categorised', reconciliationId: 'rec1', narration: 'RENT LOCKED' }),
        line({
          id: 'l3',
          status: 'matched',
          narration: 'PAID BY BEAUTY',
          documentKind: 'payment_received',
          documentId: 'p1',
        }),
      ]),
    );
    vi.mocked(api.unmatchLine).mockResolvedValue({
      ...line({ id: 'l3' }),
      kept: ['Payment RCPT/26-27/00001 was kept; void it on its page if it was wrong.'],
    });
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'RENT LOCKED' }));
    expect(screen.getByText(/so it is locked/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    fireEvent.click(screen.getByRole('button', { name: 'PAID BY BEAUTY' }));
    expect(screen.getByRole('link', { name: 'payment received' })).toHaveAttribute(
      'href',
      '/accounting/payments-received/p1',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Unmatch' }));
    expect(await screen.findByText(/RCPT\/26-27\/00001 was kept/)).toBeInTheDocument();
  });
});

describe('Statement import', () => {
  it('preview first, then import the new lines', async () => {
    vi.mocked(api.listImports).mockResolvedValue([]);
    const result = {
      preview: true,
      headers: [],
      headerRow: 1,
      sample: [],
      rowsRead: 8,
      rowsNew: 8,
      rowsDuplicate: 0,
      rowsBeforeOpening: 0,
      rowsSkipped: 1,
      problems: [],
      warnings: [],
      from: '2026-04-02',
      to: '2026-04-30',
      closingBalancePaise: 4_81_605_40,
      importId: null,
    };
    vi.mocked(api.importStatement)
      .mockResolvedValueOnce(result)
      .mockResolvedValueOnce({ ...result, preview: false, importId: 'imp1' });
    renderWithEntity(<StatementImportPage />, {
      path: '/banking/:id/import',
      route: '/banking/hdfc/import',
    });
    const input = (await screen.findByLabelText('Statement file (CSV)')) as HTMLInputElement;
    const file = new File(['Date,Narration\n'], 'hdfc.csv', { type: 'text/csv' });
    fireEvent.change(input, { target: { files: [file] } });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Preview' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
    const importButton = await screen.findByRole('button', { name: 'Import 8 new lines' });
    expect(api.importStatement).toHaveBeenLastCalledWith(
      'hdfc',
      expect.objectContaining({ fileName: 'hdfc.csv', parser: 'hdfc', preview: true }),
    );
    fireEvent.click(importButton);
    expect(await screen.findByText('Imported.')).toBeInTheDocument();
    expect(api.importStatement).toHaveBeenLastCalledWith(
      'hdfc',
      expect.objectContaining({ preview: false }),
    );
  });
});

describe('Reconciliation', () => {
  const recon: ReconciliationView = {
    id: 'rec1',
    bankAccountId: 'hdfc',
    periodStart: '2026-04-02',
    periodEnd: '2026-04-30',
    statementClosingPaise: 5_20_800_00,
    clearedPaise: 0,
    booksClosingPaise: 0,
    status: 'draft',
    isOpening: false,
    ticked: ['a', 'b'],
    completedBy: null,
    completedAt: null,
    undoneBy: null,
    undoneAt: null,
    undoReason: null,
    createdBy: 'it',
    createdAt: '2026-05-01',
    bankAccountName: 'HDFC Current',
    isCard: false,
    statementClosingAsShownPaise: 5_20_800_00,
    summary: {
      openingPaise: 5_00_000_00,
      clearedPaise: 5_20_800_00,
      differencePaise: 0,
      unclearedInPaise: 0,
      unclearedOutPaise: 0,
      booksClosingPaise: 5_20_800_00,
    },
    entries: [
      {
        journalLineId: 'a',
        journalId: 'j1',
        journalNo: 'JV-1',
        date: '2026-04-02',
        label: 'JV-1 — Receipt',
        amountPaise: 70_800_00,
        ticked: true,
        bankLine: null,
      },
      {
        journalLineId: 'b',
        journalId: 'j2',
        journalNo: 'JV-2',
        date: '2026-04-03',
        label: 'JV-2 — Rent',
        amountPaise: -50_000_00,
        ticked: true,
        bankLine: null,
      },
    ],
    uncategorisedLines: 0,
  };

  it('completes only at a zero difference', async () => {
    vi.mocked(api.getReconciliation).mockResolvedValue(recon);
    vi.mocked(api.updateReconciliation).mockResolvedValue(recon);
    vi.mocked(api.completeReconciliation).mockResolvedValue({ ...recon, status: 'completed' });
    renderWithEntity(<ReconciliationPage />, { path: '/r/:id', route: '/r/rec1' });
    const complete = await screen.findByRole('button', { name: 'Complete reconciliation' });
    expect(complete).toBeEnabled();
    fireEvent.click(screen.getByLabelText('In statement: JV-2 — Rent'));
    expect(screen.getByText('-₹50,000.00')).toBeInTheDocument();
    expect(complete).toBeDisabled();
    fireEvent.click(screen.getByLabelText('In statement: JV-2 — Rent'));
    expect(complete).toBeEnabled();
    fireEvent.click(complete);
    await waitFor(() => expect(api.completeReconciliation).toHaveBeenCalledWith('rec1'));
    // The ticks were changed and changed back: saved first, then completed.
    expect(api.updateReconciliation).toHaveBeenCalledWith('rec1', {
      ticked: ['a', 'b'],
      statementClosingPaise: 5_20_800_00,
    });
    expect(await screen.findByText('Completed')).toBeInTheDocument();
  });
});
