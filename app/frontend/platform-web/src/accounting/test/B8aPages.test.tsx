import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ReportsHomePage } from '../reports/pages/ReportsHomePage';
import { ReportViewerPage } from '../reports/pages/ReportViewerPage';
import { SchedulesPage } from '../reports/pages/SchedulesPage';
import * as api from '../reports/reportsApi';
import { renderWithEntity } from './renderWithEntity';

const CATALOGUE: api.Catalogue = {
  groups: { business_overview: 'Business Overview', gst: 'GST' },
  reports: [
    {
      code: 'profit_and_loss',
      group: 'business_overview',
      name: 'Profit and Loss',
      description: 'Income, costs and profit.',
      runnable: true,
      options: { dates: 'period', compare: true, columns: true, format: true },
      explain: ['Income = credits minus debits on income accounts.'],
    },
    {
      code: 'gstr1',
      group: 'gst',
      name: 'GSTR-1 Summary',
      description: 'Outward supplies.',
      runnable: false,
      path: '/accounting/gst/gstr1',
      explain: [],
    },
  ],
};

const PL: api.ReportResult = {
  code: 'profit_and_loss',
  title: 'Profit and Loss',
  entityName: 'Glow Labs Private Limited',
  subtitle: 'Nov 2026',
  basis: 'accrual',
  columns: [
    { key: 'label', label: 'Account', kind: 'text' },
    { key: 'c0', label: 'Nov 2026', kind: 'money', from: '2026-11-01', to: '2026-11-30' },
  ],
  rows: [
    { key: 'sec:income', label: 'Operating Income', level: 0, style: 'section', cells: {} },
    {
      key: 'acct:a1',
      label: 'Sales - website',
      level: 1,
      style: 'account',
      accountCode: '4010',
      cells: { c0: 500000 },
      drill: { kind: 'ledger', accountId: 'a1' },
    },
    {
      key: 'net_profit',
      label: 'Net Profit/Loss',
      level: 0,
      style: 'grand_total',
      cells: { c0: -2900000 },
      formula: 'Operating profit + non operating income − non operating expense',
    },
  ],
  checks: [{ label: 'Ties to the trial balance', ok: true, detail: 'Same dates' }],
  explain: ['Income = credits minus debits on income accounts.'],
  params: { entityId: 'ent-1', preset: 'this_month', from: '2026-11-01', to: '2026-11-30' },
  generatedAt: '2026-12-17T10:00:00Z',
};

vi.mock('../reports/reportsApi', async (o) => ({
  ...(await o<typeof import('../reports/reportsApi')>()),
  reportCatalogue: vi.fn(),
  runReport: vi.fn(),
  exportReport: vi.fn(),
  listViews: vi.fn(),
  createView: vi.fn(),
  listSchedules: vi.fn(),
  saveSchedule: vi.fn(),
  sendScheduleNow: vi.fn(),
}));
vi.mock('../api', async (o) => ({
  ...(await o<typeof import('../api')>()),
  listAccounts: vi.fn().mockResolvedValue([
    { id: 'hdfc', code: '1100.01', name: 'HDFC Current', accountType: 'bank', isActive: true },
    { id: 'rent', code: '6710', name: 'Rent', accountType: 'expense', isActive: true },
  ]),
  accountTypes: vi.fn().mockResolvedValue([]),
}));
vi.mock('../gst/useGstinPeriod', async (o) => ({
  ...(await o<typeof import('../gst/useGstinPeriod')>()),
  saveFile: vi.fn(),
}));

const setup = () => {
  vi.mocked(api.reportCatalogue).mockResolvedValue(CATALOGUE);
  vi.mocked(api.runReport).mockResolvedValue(PL);
  vi.mocked(api.listViews).mockResolvedValue([]);
};

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('Reports home', () => {
  it('lists reports by group, viewer or own screen, and finds them', async () => {
    setup();
    renderWithEntity(<ReportsHomePage />);
    expect(await screen.findByRole('link', { name: 'Profit and Loss' })).toHaveAttribute(
      'href',
      '/accounting/reports/view/profit_and_loss',
    );
    expect(screen.getByRole('link', { name: 'GSTR-1 Summary' })).toHaveAttribute(
      'href',
      '/accounting/gst/gstr1',
    );
    fireEvent.change(screen.getByLabelText('Find a report'), { target: { value: 'gstr' } });
    expect(screen.queryByRole('link', { name: 'Profit and Loss' })).not.toBeInTheDocument();
  });
});

describe('Report viewer', () => {
  it('runs the report with the URL choices, links numbers to the ledger, shows checks and Explain', async () => {
    setup();
    renderWithEntity(<ReportViewerPage />, {
      path: '/accounting/reports/view/:code',
      route: '/accounting/reports/view/profit_and_loss?preset=last_month&format=schedule3',
    });
    expect(await screen.findByText('Sales - website')).toBeInTheDocument();
    expect(api.runReport).toHaveBeenCalledWith('profit_and_loss', {
      entityId: 'ent-1',
      preset: 'last_month',
      format: 'schedule3',
    });
    expect(screen.getByRole('link', { name: '₹5,000.00' })).toHaveAttribute(
      'href',
      '/accounting/reports/general-ledger?accountId=a1&from=2026-11-01&to=2026-11-30',
    );
    expect(screen.getByText('Ties to the trial balance')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Explain these numbers' }));
    expect(screen.getByText(/Operating profit \+ non operating income/)).toBeInTheDocument();
  });

  it('switches period choices and downloads Excel', async () => {
    setup();
    vi.mocked(api.exportReport).mockResolvedValue({ blob: new Blob(['x']), fileName: 'P&L.xlsx' });
    renderWithEntity(<ReportViewerPage />, {
      path: '/accounting/reports/view/:code',
      route: '/accounting/reports/view/profit_and_loss',
    });
    await screen.findByText('Sales - website');
    fireEvent.change(screen.getByLabelText('Compare with'), { target: { value: 'previous_year' } });
    await waitFor(() =>
      expect(api.runReport).toHaveBeenLastCalledWith('profit_and_loss', {
        entityId: 'ent-1',
        preset: 'this_month',
        compare: 'previous_year',
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Excel' }));
    await waitFor(() =>
      expect(api.exportReport).toHaveBeenCalledWith(
        'profit_and_loss',
        { entityId: 'ent-1', preset: 'this_month', compare: 'previous_year' },
        'xlsx',
      ),
    );
  });

  it('schedules the report with a moving period', async () => {
    setup();
    vi.mocked(api.saveSchedule).mockResolvedValue({} as api.ReportSchedule);
    renderWithEntity(<ReportViewerPage />, {
      path: '/accounting/reports/view/:code',
      route: '/accounting/reports/view/profit_and_loss?from=2026-11-01&to=2026-11-30',
    });
    await screen.findByText('Sales - website');
    fireEvent.click(screen.getByRole('button', { name: 'Schedule' }));
    fireEvent.change(screen.getByLabelText(/Email to/), {
      target: { value: 'ca@firm.in, founder@glow.in' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create schedule' }));
    await waitFor(() =>
      expect(api.saveSchedule).toHaveBeenCalledWith(
        expect.objectContaining({
          reportCode: 'profit_and_loss',
          params: { preset: 'last_month' },
          frequency: 'monthly',
          dayOfMonth: 1,
          dayOfWeek: null,
          fileFormat: 'xlsx',
          recipients: ['ca@firm.in', 'founder@glow.in'],
        }),
        undefined,
      ),
    );
  });
});

describe('B8b reports in the viewer', () => {
  const entry = (code: string, options: api.ReportOptions): api.CatalogueEntry => ({
    code,
    group: 'banking',
    name: code,
    description: '',
    runnable: true,
    options,
    explain: [],
  });

  it('a report as of today has no period; an account picker lists the bank accounts', async () => {
    vi.mocked(api.reportCatalogue).mockResolvedValue({
      groups: {},
      reports: [
        entry('customer_balances', { dates: 'today' }),
        entry('bank_book', { dates: 'period', account: 'bank' }),
      ],
    });
    vi.mocked(api.listViews).mockResolvedValue([]);
    vi.mocked(api.runReport).mockResolvedValue({ ...PL, notes: ['Today’s balances.'], rows: [] });
    renderWithEntity(<ReportViewerPage />, {
      path: '/accounting/reports/view/:code',
      route: '/accounting/reports/view/customer_balances?preset=last_month',
    });
    expect(await screen.findByText('Nothing to show for these choices')).toBeInTheDocument();
    expect(api.runReport).toHaveBeenCalledWith('customer_balances', { entityId: 'ent-1' });
    expect(screen.queryByLabelText('Period')).not.toBeInTheDocument();
    cleanup();
    renderWithEntity(<ReportViewerPage />, {
      path: '/accounting/reports/view/:code',
      route: '/accounting/reports/view/bank_book',
    });
    const picker = await screen.findByLabelText('Account');
    await waitFor(() =>
      expect(screen.getByRole('option', { name: '1100.01 HDFC Current' })).toBeInTheDocument(),
    );
    expect(screen.queryByRole('option', { name: '6710 Rent' })).not.toBeInTheDocument();
    fireEvent.change(picker, { target: { value: 'hdfc' } });
    await waitFor(() =>
      expect(api.runReport).toHaveBeenLastCalledWith('bank_book', {
        entityId: 'ent-1',
        preset: 'this_month',
        accountId: 'hdfc',
      }),
    );
  });

  it('the P&L switches to cash basis and shows the note', async () => {
    setup();
    vi.mocked(api.reportCatalogue).mockResolvedValue({
      groups: {},
      reports: [{ ...CATALOGUE.reports[0], options: { dates: 'period', cashBasis: true } }],
    });
    vi.mocked(api.runReport).mockResolvedValue({
      ...PL,
      basis: 'cash',
      notes: ['Cash basis: an invoice counts when paid.'],
    });
    renderWithEntity(<ReportViewerPage />, {
      path: '/accounting/reports/view/:code',
      route: '/accounting/reports/view/profit_and_loss?accounting=cash',
    });
    expect(await screen.findByText('Cash basis: an invoice counts when paid.')).toBeInTheDocument();
    expect(screen.getByText(/· Cash basis/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Basis'), { target: { value: 'accrual' } });
    await waitFor(() =>
      expect(api.runReport).toHaveBeenLastCalledWith('profit_and_loss', {
        entityId: 'ent-1',
        preset: 'this_month',
      }),
    );
  });
});

describe('Scheduled reports', () => {
  it('lists schedules and sends one now', async () => {
    setup();
    vi.mocked(api.listSchedules).mockResolvedValue([
      {
        id: 's1',
        entityId: 'ent-1',
        reportCode: 'profit_and_loss',
        name: 'P&L for the founder',
        params: { preset: 'last_month' },
        fileFormat: 'xlsx',
        frequency: 'monthly',
        dayOfWeek: null,
        dayOfMonth: 1,
        recipients: ['founder@glow.in'],
        isActive: true,
        nextRunOn: '2027-01-01',
        lastRunAt: null,
        lastStatus: null,
        lastError: null,
      },
    ]);
    vi.mocked(api.sendScheduleNow).mockResolvedValue({} as api.ReportRun);
    renderWithEntity(<SchedulesPage />);
    expect(await screen.findByText('P&L for the founder')).toBeInTheDocument();
    expect(screen.getByText('On the 1st of each month')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Send now' }));
    await waitFor(() => expect(api.sendScheduleNow).toHaveBeenCalledWith('s1'));
    expect(await screen.findByText(/made and sent to the Sending Log/)).toBeInTheDocument();
  });
});
