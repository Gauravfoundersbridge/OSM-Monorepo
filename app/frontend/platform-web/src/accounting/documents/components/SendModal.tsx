import { FormEvent, useEffect, useState } from 'react';
import { errorMessages } from '../../../shared/errors';
import { ErrorList, Loading, Modal } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { CHANNEL_LABELS, splitRecipients } from '../documentLabels';
import { messageDraft, sendMessage } from '../documentsApi';
import { Channel, OutboundMessage, SendInput } from '../documentTypes';

type Target = Pick<
  SendInput,
  'entityId' | 'documentKind' | 'documentId' | 'periodFrom' | 'periodTo'
>;

/**
 * Send a document by email or WhatsApp (Zoho's "Send" screen). Starts from the company's
 * template filled in for this document; everything can be changed before sending.
 */
export function SendModal({
  target,
  title,
  onClose,
  onSent,
}: {
  target: Target;
  title: string;
  onClose: () => void;
  onSent: (message: OutboundMessage) => void;
}): JSX.Element {
  const [channel, setChannel] = useState<Channel>('email');
  const draft = useAsync(
    () => messageDraft({ ...target, channel }),
    `${target.documentKind}|${target.documentId}|${target.periodFrom}|${target.periodTo}|${channel}`,
  );
  const [to, setTo] = useState('');
  const [cc, setCc] = useState('');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [attachPdf, setAttachPdf] = useState(true);
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!draft.data) return;
    setTo(draft.data.to.join(', '));
    setSubject(draft.data.subject);
    setBody(draft.data.body);
  }, [draft.data]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setErrors([]);
    setBusy(true);
    try {
      const message = await sendMessage({
        ...target,
        channel,
        to: splitRecipients(to),
        ...(channel === 'email' ? { cc: splitRecipients(cc), subject } : {}),
        body,
        attachPdf,
      });
      onSent(message);
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setBusy(false);
    }
  }

  const email = channel === 'email';
  return (
    <Modal
      title={title}
      wide
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form="send-form" className="primary" disabled={busy || !draft.data}>
            Send
          </button>
        </>
      }
    >
      <ErrorList errors={[...draft.errors, ...errors]} />
      <div className="ui-tabs" role="tablist" aria-label="Send by">
        {(['email', 'whatsapp'] as Channel[]).map((c) => (
          <button
            key={c}
            type="button"
            role="tab"
            aria-selected={c === channel}
            className={c === channel ? 'ui-tab active' : 'ui-tab'}
            onClick={() => setChannel(c)}
          >
            {CHANNEL_LABELS[c]}
          </button>
        ))}
      </div>
      {draft.loading && !draft.data ? (
        <Loading />
      ) : (
        <form id="send-form" className="stack" onSubmit={submit}>
          <label>
            {email ? 'To (email addresses, separated by commas)*' : 'To (mobile numbers)*'}
            <input
              value={to}
              onChange={(e) => setTo(e.target.value)}
              placeholder={email ? 'accounts@customer.com' : '+91 98765 43210'}
            />
          </label>
          {email && (
            <>
              <label>
                Cc
                <input value={cc} onChange={(e) => setCc(e.target.value)} />
              </label>
              <label>
                Subject*
                <input required value={subject} onChange={(e) => setSubject(e.target.value)} />
              </label>
            </>
          )}
          <label>
            Message*
            <textarea required rows={9} value={body} onChange={(e) => setBody(e.target.value)} />
          </label>
          <label className="inline">
            <input
              type="checkbox"
              checked={attachPdf}
              onChange={(e) => setAttachPdf(e.target.checked)}
            />{' '}
            Attach the PDF
          </label>
          <p className="notice small">
            The message is saved in the sending log. Email and WhatsApp delivery is not connected
            yet, so it stays <strong>Queued</strong> until the platform&apos;s delivery service is
            switched on.
          </p>
        </form>
      )}
    </Modal>
  );
}
