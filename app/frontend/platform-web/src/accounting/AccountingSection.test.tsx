import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { MemoryRouter } from 'react-router-dom';
import { vi } from 'vitest';
import { AccountingSection } from './AccountingSection';
import * as api from './api';
import { ENTITY } from './test/renderWithEntity';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./api')>()),
  listEntities: vi.fn(),
  listAccounts: vi.fn().mockResolvedValue([]),
  listJournals: vi.fn().mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 1 }),
  listExceptions: vi.fn().mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 50 }),
  listRecurring: vi.fn().mockResolvedValue([]),
  listPeriods: vi.fn().mockResolvedValue([]),
}));

const renderAt = (route: string) =>
  render(
    <MemoryRouter initialEntries={[route]}>
      <AccountingSection />
    </MemoryRouter>,
  );

it('asks to set up the books when there is no company yet', async () => {
  vi.mocked(api.listEntities).mockResolvedValue([]);
  renderAt('/');
  expect(await screen.findByText('Set up your books')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Create company' })).toBeDisabled();
});

it('shows the company switcher, the Zoho-style menu and the overview', async () => {
  vi.mocked(api.listEntities).mockResolvedValue([ENTITY]);
  renderAt('/');
  expect(await screen.findByRole('heading', { name: 'Glow Labs' })).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Manual Journals' })).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Chart of Accounts' })).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Trial Balance' })).toBeInTheDocument();
  expect(await screen.findByText('Posting exceptions')).toBeInTheDocument();
});
