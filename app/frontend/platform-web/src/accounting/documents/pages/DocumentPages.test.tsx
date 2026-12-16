import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { AxiosError, AxiosHeaders } from 'axios';
import { vi } from 'vitest';
import { renderWithEntity } from '../../test/renderWithEntity';
import { RemindersCard } from '../components/RemindersCard';
import { SendModal } from '../components/SendModal';
import { StatementCard } from '../components/StatementCard';
import * as api from '../documentsApi';
import { ImportResult, MessageTemplateView, ReminderRule, Statement } from '../documentTypes';
import { ImportExportPage } from './ImportExportPage';
import { MessageTemplatesPage } from './MessageTemplatesPage';
import { ReminderRulesPage } from './ReminderRulesPage';

vi.mock('../documentsApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../documentsApi')>()),
  messageDraft: vi.fn(),
  sendMessage: vi.fn(),
  listMessages: vi.fn(),
  getStatement: vi.fn(),
  listReminderRules: vi.fn(),
  createReminderRule: vi.fn(),
  runReminders: vi.fn(),
  invoiceReminders: vi.fn(),
  stopReminders: vi.fn(),
  listMessageTemplates: vi.fn(),
  saveMessageTemplate: vi.fn(),
  importCsv: vi.fn(),
}));

/** A 422 as the service sends it: every problem in `errors[]`. */
function refused(errors: string[]): AxiosError {
  const headers = new AxiosHeaders();
  return new AxiosError('422', 'ERR_BAD_REQUEST', { headers }, null, {
    status: 422,
    statusText: 'Unprocessable Entity',
    headers,
    config: { headers },
    data: { errors },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.listMessages).mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 50 });
});

describe('Send dialog', () => {
  it('starts from the filled-in template, sends with every address, shows refusals', async () => {
    vi.mocked(api.messageDraft).mockResolvedValue({
      channel: 'email',
      to: ['ap@nykaa.example'],
      subject: 'Invoice INV/26-27/00001 from Glow Labs',
      body: 'Dear Nykaa Retail, ...',
      documentNo: 'INV/26-27/00001',
      customerId: 'c1',
      customerName: 'Nykaa Retail',
    });
    vi.mocked(api.sendMessage)
      .mockRejectedValueOnce(refused(['"bad" is not an email address']))
      .mockResolvedValueOnce({ id: 'm1', status: 'queued' } as never);
    const onSent = vi.fn();
    renderWithEntity(
      <SendModal
        title="Send INV/26-27/00001"
        target={{ entityId: 'ent-1', documentKind: 'invoice', documentId: 'i1' }}
        onClose={() => undefined}
        onSent={onSent}
      />,
    );
    // The fields fill in just after the form appears: wait for the value itself.
    const to = await screen.findByDisplayValue('ap@nykaa.example');
    expect(to).toBe(screen.getByLabelText(/^To/));
    expect(screen.getByLabelText(/Subject/)).toHaveValue('Invoice INV/26-27/00001 from Glow Labs');

    fireEvent.change(screen.getByLabelText('Cc'), { target: { value: 'bad' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByText('"bad" is not an email address')).toBeInTheDocument();

    fireEvent.change(to, { target: { value: 'ap@nykaa.example; ceo@nykaa.example' } });
    fireEvent.change(screen.getByLabelText('Cc'), { target: { value: '' } });
    fireEvent.click(screen.getByLabelText('Attach the PDF'));
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(onSent).toHaveBeenCalled());
    expect(api.sendMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({
        channel: 'email',
        documentKind: 'invoice',
        documentId: 'i1',
        to: ['ap@nykaa.example', 'ceo@nykaa.example'],
        cc: [],
        attachPdf: false,
      }),
    );
  });

  it('WhatsApp has no subject or copies', async () => {
    vi.mocked(api.messageDraft).mockImplementation(async (input) => ({
      channel: input.channel,
      to: input.channel === 'whatsapp' ? ['+919876543210'] : [],
      subject: 'S',
      body: 'B',
      documentNo: 'X',
      customerId: 'c1',
      customerName: 'C',
    }));
    renderWithEntity(
      <SendModal
        title="Send"
        target={{ entityId: 'ent-1', documentKind: 'invoice', documentId: 'i1' }}
        onClose={() => undefined}
        onSent={() => undefined}
      />,
    );
    await screen.findByDisplayValue('S');
    fireEvent.click(screen.getByRole('tab', { name: 'WhatsApp' }));
    expect(await screen.findByDisplayValue('+919876543210')).toBeInTheDocument();
    expect(screen.queryByLabelText(/Subject/)).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Cc')).not.toBeInTheDocument();
  });
});

describe('Statement', () => {
  it('shows opening, movements with running balance, closing and ageing', async () => {
    const statement: Statement = {
      from: '2026-04-01',
      to: '2026-12-10',
      customerId: 'c1',
      customerName: 'Nykaa Retail',
      customerEmail: null,
      openingPaise: 0,
      rows: [
        {
          date: '2026-11-01',
          type: 'invoice',
          number: 'INV/26-27/00001',
          detail: 'Due 01 Dec 2026',
          debitPaise: 11_800_00,
          creditPaise: 0,
          documentId: 'i1',
          balancePaise: 11_800_00,
        },
        {
          date: '2026-11-20',
          type: 'payment',
          number: 'RCPT/26-27/00001',
          detail: 'bank transfer',
          debitPaise: 0,
          creditPaise: 5_000_00,
          documentId: 'p1',
          balancePaise: 6_800_00,
        },
      ],
      invoicedPaise: 11_800_00,
      receivedPaise: 5_000_00,
      closingPaise: 6_800_00,
      ageing: [
        ['Current', 0],
        ['1-15 days', 6_800_00],
        ['16-30 days', 0],
        ['31-45 days', 0],
        ['Over 45 days', 0],
      ],
      unusedCreditsPaise: 0,
    };
    vi.mocked(api.getStatement).mockResolvedValue(statement);
    renderWithEntity(<StatementCard customerId="c1" />);
    expect(await screen.findByRole('link', { name: 'RCPT/26-27/00001' })).toHaveAttribute(
      'href',
      '/accounting/payments-received/p1',
    );
    expect(api.getStatement).toHaveBeenCalledWith(
      'ent-1',
      'c1',
      expect.stringMatching(/-04-01$/),
      expect.any(String),
    );
    const card = screen.getByRole('region', { name: 'Statement of account' });
    expect(within(card).getAllByText('₹6,800.00').length).toBeGreaterThanOrEqual(3);
    expect(within(card).getByText('Payment received')).toBeInTheDocument();
    expect(within(card).getByRole('columnheader', { name: 'Over 45 days' })).toBeInTheDocument();
  });
});

describe('Payment reminder rules', () => {
  const rule: ReminderRule = {
    id: 'r1',
    name: '3 days before due',
    daysOffset: -3,
    isActive: true,
    version: 1,
    label: '3 days before due',
  };

  it('adds a rule before the due date and sends due reminders now', async () => {
    vi.mocked(api.listReminderRules).mockResolvedValueOnce([]).mockResolvedValue([rule]);
    vi.mocked(api.createReminderRule).mockResolvedValue(rule);
    vi.mocked(api.runReminders).mockResolvedValue({ queued: 2, noContact: 1, failed: 0 });
    renderWithEntity(<ReminderRulesPage />);
    expect(await screen.findByText('No reminder rules yet')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '+ New rule' }));
    fireEvent.change(screen.getByLabelText('Send the reminder'), { target: { value: 'before' } });
    fireEvent.change(screen.getByLabelText(/Days/), { target: { value: '3' } });
    expect(screen.getByLabelText('Name')).toHaveAttribute('placeholder', '3 days before due');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(api.createReminderRule).toHaveBeenCalledWith('ent-1', -3, undefined),
    );
    expect(await screen.findAllByRole('cell', { name: '3 days before due' })).toHaveLength(2);

    fireEvent.click(screen.getByRole('button', { name: 'Send due reminders now' }));
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Reminders queued: 2. Customers with no email address: 1.',
    );
  });

  it('stops reminders for one invoice only with a reason', async () => {
    vi.mocked(api.invoiceReminders).mockResolvedValue([
      {
        id: 'l1',
        ruleId: 'r1',
        ruleName: '7 days overdue',
        remindedOn: '2026-12-08',
        outcome: 'no_contact',
        messageId: null,
        note: null,
      },
    ]);
    vi.mocked(api.stopReminders).mockResolvedValue({});
    const onChanged = vi.fn();
    renderWithEntity(
      <RemindersCard invoiceId="i1" stopped={false} stopReason={null} onChanged={onChanged} />,
    );
    expect(await screen.findByText('No email address')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Stop reminders' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/Reason/), {
      target: { value: 'Customer disputes' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Stop reminders' }));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(api.stopReminders).toHaveBeenCalledWith('i1', 'Customer disputes');
  });
});

describe('Message templates', () => {
  it('edits the wording, lists the fields, and saves', async () => {
    const view = (key: MessageTemplateView['key'], isDefault = true): MessageTemplateView => ({
      key,
      subject: `${key} {{documentNo}}`,
      body: 'Dear {{customerName}}',
      isDefault,
      fields: ['customerName', 'companyName', 'documentNo'],
    });
    vi.mocked(api.listMessageTemplates).mockResolvedValue([view('invoice'), view('reminder')]);
    vi.mocked(api.saveMessageTemplate).mockResolvedValue({
      ...view('invoice', false),
      subject: 'Bill {{documentNo}}',
    });
    renderWithEntity(<MessageTemplatesPage />);
    const subject = await screen.findByLabelText(/Subject/);
    expect(screen.getByText('{{companyName}}')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    fireEvent.change(subject, { target: { value: 'Bill {{documentNo}}' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Template saved.')).toBeInTheDocument();
    expect(api.saveMessageTemplate).toHaveBeenCalledWith(
      'ent-1',
      'invoice',
      'Bill {{documentNo}}',
      'Dear {{customerName}}',
    );
    expect(screen.getByText('Edited')).toBeInTheDocument();
  });
});

describe('Import', () => {
  it('checks the file first, then imports only the good rows', async () => {
    const checked: ImportResult = {
      kind: 'customers',
      total: 2,
      valid: 1,
      invalid: 1,
      rows: [
        { row: 2, name: 'Purplle', problems: [] },
        { row: 3, name: 'Walk-in', problems: ['GST treatment "wholesale" is not one of …'] },
      ],
      created: 0,
      fileProblems: [],
    };
    vi.mocked(api.importCsv)
      .mockResolvedValueOnce(checked)
      .mockResolvedValueOnce({ ...checked, created: 1 });
    renderWithEntity(<ImportExportPage />);
    const csv = 'Display Name,GST Treatment\nPurplle,registered\nWalk-in,wholesale';
    const file = new File([csv], 'customers.csv', { type: 'text/csv' });
    fireEvent.change(screen.getByLabelText('CSV file'), { target: { files: [file] } });
    const check = screen.getByRole('button', { name: 'Check file' });
    await waitFor(() => expect(check).toBeEnabled());
    fireEvent.click(check);

    expect(await screen.findByText(/2 rows · 1 ready · 1 with problems/)).toBeInTheDocument();
    expect(screen.getByText('GST treatment "wholesale" is not one of …')).toBeInTheDocument();
    expect(screen.getByRole('cell', { name: 'Walk-in' })).toBeInTheDocument();
    expect(api.importCsv).toHaveBeenLastCalledWith('ent-1', 'customers', csv, false);

    fireEvent.click(screen.getByRole('button', { name: 'Import the 1 good row' }));
    expect(
      await screen.findByText(
        /Imported 1 customer from customers.csv. 1 row with problems was left out./,
      ),
    ).toBeInTheDocument();
    expect(api.importCsv).toHaveBeenLastCalledWith('ent-1', 'customers', csv, true, true);
  });

  it('refuses files over 1 MB before sending them', async () => {
    renderWithEntity(<ImportExportPage />);
    const big = new File(['x'.repeat(1024 * 1024 + 1)], 'big.csv', { type: 'text/csv' });
    fireEvent.change(screen.getByLabelText('CSV file'), { target: { files: [big] } });
    expect(await screen.findByText(/larger than 1 MB/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Check file' })).toBeDisabled();
  });
});
