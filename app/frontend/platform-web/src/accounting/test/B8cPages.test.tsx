import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as api from '../audit/auditApi';
import { AuditPage } from '../audit/pages/AuditPage';
import { renderWithEntity } from './renderWithEntity';

vi.mock('../audit/auditApi', async (o) => ({
  ...(await o<typeof import('../audit/auditApi')>()),
  listPacks: vi.fn(),
  listEngagements: vi.fn(),
  buildPack: vi.fn(),
  createEngagement: vi.fn(),
}));

const PACK: api.AuditorPack = {
  id: 'p1',
  entityId: 'ent-1',
  yearFrom: '2026-04-01',
  yearTo: '2027-03-31',
  fileName: 'Auditor pack - Glow Labs Private Limited - FY 2026-27.zip',
  contents: [
    {
      name: '01 Trial Balance.xlsx',
      report: 'Trial Balance',
      rows: 40,
      checks: [{ label: 'Debits equal credits', ok: true }],
    },
    {
      name: '19 Bank Reconciliation at Year End.xlsx',
      report: 'Bank Reconciliation Statement',
      rows: 6,
      checks: [{ label: 'HDFC: worked-out balance equals the statement', ok: false }],
    },
  ],
  warnings: ['3 of the year’s 12 months are not locked: entries can still be posted into them.'],
  bytes: 48_000,
  createdBy: 'satyam',
  createdAt: '2026-12-17T10:00:00Z',
};

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('Audit page', () => {
  it('prepares a pack for the chosen year and shows its contents and warnings', async () => {
    vi.mocked(api.listPacks).mockResolvedValue([]);
    vi.mocked(api.listEngagements).mockResolvedValue([]);
    vi.mocked(api.buildPack).mockResolvedValue(PACK);
    renderWithEntity(<AuditPage />);
    expect(await screen.findByText('No packs made yet')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Financial year'), { target: { value: '2026-04-01' } });
    fireEvent.click(screen.getByRole('button', { name: 'Prepare pack' }));
    await waitFor(() => expect(api.buildPack).toHaveBeenCalledWith('ent-1', '2026-04-01'));
    expect(await screen.findByText('Before relying on this pack')).toBeInTheDocument();
    expect(screen.getByText('Not tied')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Download 47 KB' })).toBeInTheDocument();
  });

  it('gives an auditor access to a year', async () => {
    vi.mocked(api.listPacks).mockResolvedValue([PACK]);
    vi.mocked(api.listEngagements).mockResolvedValue([]);
    vi.mocked(api.createEngagement).mockResolvedValue({} as api.Engagement);
    renderWithEntity(<AuditPage />);
    expect(await screen.findByText('1 not tied')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Give an auditor access' }));
    fireEvent.change(screen.getByLabelText('Auditor’s name'), { target: { value: 'R. Iyer' } });
    fireEvent.change(screen.getByLabelText(/Email/), { target: { value: 'audit@firm.in' } });
    fireEvent.click(screen.getByRole('button', { name: 'Give access' }));
    await waitFor(() =>
      expect(api.createEngagement).toHaveBeenCalledWith({
        entityId: 'ent-1',
        auditorName: 'R. Iyer',
        firm: '',
        email: 'audit@firm.in',
        yearContaining: expect.stringMatching(/-04-01$/),
      }),
    );
  });
});
