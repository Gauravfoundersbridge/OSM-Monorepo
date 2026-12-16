import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, vi } from 'vitest';
import { AccountingSection } from './AccountingSection';
import * as api from './api';
import { ENTITY } from './test/renderWithEntity';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./api')>()),
  listEntities: vi.fn(),
  listAccounts: vi.fn().mockResolvedValue([]),
  accountTypes: vi.fn().mockResolvedValue([]),
  listJournals: vi.fn().mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 1 }),
  listExceptions: vi.fn().mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 50 }),
  listRecurring: vi.fn().mockResolvedValue([]),
  listPeriods: vi.fn().mockResolvedValue([]),
}));

/** Mounted the way App mounts it: under /accounting. */
vi.mock('./banking/bankingApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./banking/bankingApi')>()),
  listBankAccounts: vi.fn().mockResolvedValue([]),
}));

const renderAt = (route: string) =>
  render(
    <MemoryRouter initialEntries={[`/accounting${route === '/' ? '' : route}`]}>
      <Routes>
        <Route path="/accounting/*" element={<AccountingSection />} />
      </Routes>
    </MemoryRouter>,
  );
beforeEach(() => localStorage.clear());
afterEach(cleanup);

it('asks to set up the books when there is no company yet', async () => {
  vi.mocked(api.listEntities).mockResolvedValue([]);
  renderAt('/');
  expect(await screen.findByText('Set up your books')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Create company' })).toBeDisabled();
});

it('shows the Books sidebar, the company in the context bar and the dashboard', async () => {
  vi.mocked(api.listEntities).mockResolvedValue([ENTITY]);
  renderAt('/');
  expect(await screen.findByRole('heading', { name: 'Glow Labs' })).toBeInTheDocument();
  const side = screen.getByRole('complementary', { name: 'Books navigation' });
  expect(within(side).getByRole('link', { name: 'Dashboard' })).toHaveAttribute(
    'aria-current',
    'page',
  );
  for (const group of ['Sales', 'Purchases', 'Banking', 'GST & TDS', 'Accountant', 'Reports'])
    expect(within(side).getByRole('button', { name: group })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
  // A closed group's screens are not reachable; opening it shows them.
  expect(screen.queryByRole('link', { name: 'Manual Journals' })).not.toBeInTheDocument();
  fireEvent.click(within(side).getByRole('button', { name: 'Accountant' }));
  expect(screen.getByRole('link', { name: 'Manual Journals' })).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Chart of Accounts' })).toBeInTheDocument();
  // The company is chosen in the context bar, with the environment shown beside it.
  expect(screen.getByRole('combobox', { name: 'Company' })).toHaveValue(ENTITY.id);
  expect(screen.getByText('Local dev · auth off')).toBeInTheDocument();
  expect(await screen.findByText('Posting exceptions')).toBeInTheDocument();
});

it('opens the group of the current screen and shows where you are', async () => {
  vi.mocked(api.listEntities).mockResolvedValue([ENTITY]);
  renderAt('/accounts');
  const side = await screen.findByRole('complementary', { name: 'Books navigation' });
  expect(within(side).getByRole('button', { name: 'Accountant' })).toHaveAttribute(
    'aria-expanded',
    'true',
  );
  expect(within(side).getByRole('link', { name: 'Chart of Accounts' })).toHaveAttribute(
    'aria-current',
    'page',
  );
  expect(screen.getByRole('navigation', { name: 'Breadcrumb' })).toHaveTextContent(
    'Books / Accountant / Chart of Accounts',
  );
});

it('collapses to the icon rail and back, and remembers it', async () => {
  vi.mocked(api.listEntities).mockResolvedValue([ENTITY]);
  const { container } = renderAt('/');
  fireEvent.click(await screen.findByRole('button', { name: 'Collapse sidebar' }));
  expect(container.querySelector('.accounting.books')).toHaveClass('collapsed');
  expect(localStorage.getItem('books.sidebar')).toBe('rail');
  // In the rail a group goes straight to its first screen.
  fireEvent.click(screen.getByRole('button', { name: 'Banking' }));
  expect(await screen.findByRole('navigation', { name: 'Breadcrumb' })).toHaveTextContent(
    'Bank Accounts',
  );
  fireEvent.click(screen.getByRole('button', { name: 'Expand sidebar' }));
  expect(container.querySelector('.accounting.books')).not.toHaveClass('collapsed');
});
