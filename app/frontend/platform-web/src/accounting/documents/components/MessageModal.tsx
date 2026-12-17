import { formatDate } from '../../../shared/format';
import { Badge, Modal } from '../../../shared/ui';
import {
  CHANNEL_LABELS,
  MESSAGE_STATUS_LABELS,
  MESSAGE_STATUS_TONES,
  messageKindLabel,
} from '../documentLabels';
import { OutboundMessage } from '../documentTypes';

/** One message from the sending log, as it was recorded. */
export function MessageModal({
  message: m,
  onClose,
}: {
  message: OutboundMessage;
  onClose: () => void;
}): JSX.Element {
  return (
    <Modal title={`${CHANNEL_LABELS[m.channel]} message`} wide onClose={onClose}>
      <div className="details">
        <dl>
          <dt>Status</dt>
          <dd>
            <Badge tone={MESSAGE_STATUS_TONES[m.status]}>{MESSAGE_STATUS_LABELS[m.status]}</Badge>
            {m.status === 'queued' && m.provider === 'none' && (
              <span className="muted small"> · delivery not connected yet</span>
            )}
            {m.error && <span className="muted small"> · {m.error}</span>}
          </dd>
          <dt>Document</dt>
          <dd>
            {messageKindLabel(m.documentKind)} {m.documentNo ?? ''}
            {m.periodFrom && ` · ${formatDate(m.periodFrom)} to ${formatDate(m.periodTo)}`}
          </dd>
          <dt>To</dt>
          <dd>{m.to.join(', ')}</dd>
          {m.cc.length > 0 && (
            <>
              <dt>Cc</dt>
              <dd>{m.cc.join(', ')}</dd>
            </>
          )}
          {m.channel === 'email' && (
            <>
              <dt>Subject</dt>
              <dd>{m.subject}</dd>
            </>
          )}
          <dt>PDF attached</dt>
          <dd>{m.attachPdf ? 'Yes' : 'No'}</dd>
          <dt>Recorded</dt>
          <dd>
            {formatDate(m.createdAt.slice(0, 10))} by{' '}
            {m.createdBy.startsWith('reminder:') ? 'automatic reminder' : m.createdBy}
          </dd>
        </dl>
      </div>
      <pre className="message-body">{m.body}</pre>
    </Modal>
  );
}
