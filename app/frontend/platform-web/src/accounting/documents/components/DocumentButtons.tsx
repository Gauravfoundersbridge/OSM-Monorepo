import { useState } from 'react';
import { errorMessages } from '../../../shared/errors';
import { useEntity } from '../../entityContext';
import { documentPdf } from '../documentsApi';
import { OutboundMessage, PdfResource, TemplateKey } from '../documentTypes';
import { openFile, saveFile } from '../fileActions';
import { SendModal } from './SendModal';

/**
 * PDF, Download and Send buttons for a document's header. `sendAs` is the template the
 * message uses; leave it out where the document cannot be sent yet (drafts, void).
 */
export function DocumentButtons({
  resource,
  id,
  label,
  sendAs,
  onErrors,
  onSent,
}: {
  resource: PdfResource;
  id: string;
  /** Shown in the send dialog's title, e.g. "INV/26-27/00001". */
  label: string;
  sendAs?: TemplateKey;
  onErrors: (errors: string[]) => void;
  onSent?: (message: OutboundMessage) => void;
}): JSX.Element {
  const { entity } = useEntity();
  const [busy, setBusy] = useState(false);
  const [sending, setSending] = useState(false);

  async function run(work: () => Promise<void>) {
    onErrors([]);
    setBusy(true);
    try {
      await work();
    } catch (error) {
      onErrors(errorMessages(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        disabled={busy}
        title="Open the PDF to view or print"
        onClick={() => run(() => openFile(() => documentPdf(resource, id)))}
      >
        PDF / Print
      </button>
      <button
        type="button"
        disabled={busy}
        onClick={() => run(async () => saveFile(await documentPdf(resource, id)))}
      >
        Download
      </button>
      {sendAs && (
        <button type="button" disabled={busy} onClick={() => setSending(true)}>
          Send
        </button>
      )}
      {sending && sendAs && (
        <SendModal
          title={`Send ${label}`}
          target={{ entityId: entity.id, documentKind: sendAs, documentId: id }}
          onClose={() => setSending(false)}
          onSent={(message) => {
            setSending(false);
            onSent?.(message);
          }}
        />
      )}
    </>
  );
}
