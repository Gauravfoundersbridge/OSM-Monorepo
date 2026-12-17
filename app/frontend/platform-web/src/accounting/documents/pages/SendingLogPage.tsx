import { useState } from 'react';
import { Link } from 'react-router-dom';
import { formatDate } from '../../../shared/format';
import { Badge, EmptyState, ErrorList, Loading, PageHeader, Pager, Tabs } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { useEntity } from '../../entityContext';
import { MessageModal } from '../components/MessageModal';
import {
  CHANNEL_LABELS,
  documentPath,
  MESSAGE_STATUS_LABELS,
  MESSAGE_STATUS_TONES,
  messageKindLabel,
} from '../documentLabels';
import { listMessages } from '../documentsApi';
import { MessageStatus, OutboundMessage } from '../documentTypes';

type Tab = '' | MessageStatus;
const PAGE_SIZE = 50;

/** Every email and WhatsApp message Books recorded, newest first. */
export function SendingLogPage(): JSX.Element {
  const { entity } = useEntity();
  const [tab, setTab] = useState<Tab>('');
  const [page, setPage] = useState(1);
  const data = useAsync(
    () => listMessages(entity.id, { status: tab, page, pageSize: PAGE_SIZE }),
    `${entity.id}|${tab}|${page}`,
  );
  const [open, setOpen] = useState<OutboundMessage | null>(null);

  return (
    <>
      <PageHeader
        title="Sending log"
        subtitle="Emails and WhatsApp messages sent from Books: documents, statements and payment reminders."
      />
      <p className="notice">
        Email and WhatsApp delivery is not connected yet: messages are recorded here as{' '}
        <strong>Queued</strong> and go out once the platform&apos;s delivery service is switched on.
      </p>
      <Tabs<Tab>
        items={[
          { value: '', label: 'All' },
          { value: 'queued', label: 'Queued' },
          { value: 'sent', label: 'Sent' },
          { value: 'failed', label: 'Failed' },
        ]}
        value={tab}
        onChange={(t) => {
          setTab(t);
          setPage(1);
        }}
      />
      <ErrorList errors={data.errors} />
      {data.loading && !data.data && <Loading />}
      {data.data && data.data.items.length === 0 && (
        <EmptyState title="Nothing sent yet">
          <p>
            Use Send on an invoice, credit note, estimate or payment, or on a customer&apos;s
            statement.
          </p>
        </EmptyState>
      )}
      {data.data && data.data.items.length > 0 && (
        <section className="card flush">
          <table>
            <thead>
              <tr>
                <th>Date</th>
                <th>Document</th>
                <th>By</th>
                <th>To</th>
                <th>Subject</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {data.data.items.map((m) => (
                <tr key={m.id}>
                  <td>{formatDate(m.createdAt.slice(0, 10))}</td>
                  <td>
                    {messageKindLabel(m.documentKind)}{' '}
                    <Link to={documentPath(m.documentKind, m.documentId)}>
                      {m.documentNo ?? 'open'}
                    </Link>
                  </td>
                  <td>{CHANNEL_LABELS[m.channel]}</td>
                  <td>{m.to.join(', ')}</td>
                  <td>
                    <button type="button" className="link" onClick={() => setOpen(m)}>
                      {m.channel === 'email' ? m.subject : 'View message'}
                    </button>
                  </td>
                  <td>
                    <Badge tone={MESSAGE_STATUS_TONES[m.status]}>
                      {MESSAGE_STATUS_LABELS[m.status]}
                    </Badge>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <Pager page={page} pageSize={PAGE_SIZE} total={data.data.total} onPage={setPage} />
        </section>
      )}
      {open && <MessageModal message={open} onClose={() => setOpen(null)} />}
    </>
  );
}
