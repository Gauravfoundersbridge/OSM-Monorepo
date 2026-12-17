import { useState } from 'react';
import { Link } from 'react-router-dom';
import { errorMessages } from '../../../shared/errors';
import { Badge } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { useEntity } from '../../entityContext';
import { EDOC_STATUS } from '../gstForm';
import { generateIrn, gspStatus, listEDocs } from '../gstApi';
import { EDocKind } from '../gstTypes';

/** IRN status of one invoice or credit note, with Generate when a GSP (or TEST) is connected. */
export function EInvoiceStatus({
  kind,
  id,
  date,
  onChange,
}: {
  kind: EDocKind;
  id: string;
  date: string;
  onChange?: () => void;
}): JSX.Element {
  const { entity } = useEntity();
  const row = useAsync(
    async () => (await listEDocs(entity.id, date, date)).find((r) => r.documentId === id) ?? null,
    `edoc|${kind}|${id}`,
  );
  const status = useAsync(() => gspStatus(), 'gsp-status');
  const [error, setError] = useState('');
  const r = row.data;
  if (!r) return <span className="muted">IRN needed</span>;
  async function generate() {
    setError('');
    try {
      const e = await generateIrn(kind, id);
      if (e.status === 'failed') setError(`${e.errorMessage} — ${e.guidance}`);
      row.reload();
      onChange?.();
    } catch (err) {
      setError(errorMessages(err).join(' '));
    }
  }
  return (
    <span>
      <Badge tone={EDOC_STATUS[r.status].tone}>{EDOC_STATUS[r.status].label}</Badge>
      {r.source === 'test' && r.status === 'generated' && (
        <>
          {' '}
          <Badge tone="danger">TEST</Badge>
        </>
      )}
      {r.irn && (
        <span className="small muted" title={r.irn}>
          {' '}
          {r.irn.slice(0, 12)}… · Ack {r.ackNo}
        </span>
      )}{' '}
      {(r.status === 'pending' || r.status === 'failed') &&
        (status.data?.direct ? (
          <button type="button" className="link" onClick={generate}>
            Generate IRN
          </button>
        ) : (
          <Link to="/accounting/gst/einvoices">Record IRN</Link>
        ))}
      {(error || r.guidance) && <span className="small off"> {error || r.guidance}</span>}
    </span>
  );
}
