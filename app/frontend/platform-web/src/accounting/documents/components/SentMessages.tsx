import { useState } from 'react';
import { formatDate } from '../../../shared/format';
import { Badge, ErrorList } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { useEntity } from '../../entityContext';
import {
  CHANNEL_LABELS,
  MESSAGE_STATUS_LABELS,
  MESSAGE_STATUS_TONES,
  messageKindLabel,
} from '../documentLabels';
import { listMessages } from '../documentsApi';
import { OutboundMessage } from '../documentTypes';
import { MessageModal } from './MessageModal';

/** Messages sent for one document (or one customer's statements); hidden when there are none. */
export function SentMessages({
  documentId,
  refreshKey = 0,
}: {
  documentId: string;
  /** Change it after sending to load the list again. */
  refreshKey?: number;
}): JSX.Element | null {
  const { entity } = useEntity();
  const data = useAsync(
    () => listMessages(entity.id, { documentId, pageSize: 50 }),
    `${entity.id}|${documentId}|${refreshKey}`,
  );
  const [open, setOpen] = useState<OutboundMessage | null>(null);
  if (data.errors.length) return <ErrorList errors={data.errors} />;
  if (!data.data || data.data.items.length === 0) return null;
  return (
    <section className="card flush">
      <h3 className="pad">Sent messages</h3>
      <table>
        <thead>
          <tr>
            <th>Date</th>
            <th>Type</th>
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
              <td>{messageKindLabel(m.documentKind)}</td>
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
      {open && <MessageModal message={open} onClose={() => setOpen(null)} />}
    </section>
  );
}
