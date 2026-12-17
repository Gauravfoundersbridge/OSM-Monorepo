import { FormEvent, useState } from 'react';
import { Link } from 'react-router-dom';
import { errorMessages } from '../../../shared/errors';
import { formatDate, formatInr, monthOf, todayIso } from '../../../shared/format';
import { Badge, EmptyState, ErrorList, Loading, Modal, PageHeader, Tabs } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { useEntity } from '../../entityContext';
import { CancelModal } from '../components/CancelModal';
import { EDOC_STATUS, within24h } from '../gstForm';
import {
  cancelIrn,
  generateIrn,
  generateIrns,
  gspStatus,
  irpJson,
  listEDocs,
  recordIrn,
} from '../gstApi';
import { EDocRow, EIssue } from '../gstTypes';
import { saveFile } from '../useGstinPeriod';

type Tab = 'all' | EDocRow['status'];

/** Spec 3 §8.1 "E-invoices": every invoice and credit note that needs an IRN. */
export function EInvoicesPage(): JSX.Element {
  const { entity } = useEntity();
  const month = monthOf(todayIso());
  const [from, setFrom] = useState(month.from);
  const [to, setTo] = useState(month.to);
  const [tab, setTab] = useState<Tab>('all');
  const status = useAsync(() => gspStatus(), 'gsp-status');
  const docs = useAsync(() => listEDocs(entity.id, from, to), `${entity.id}|edocs|${from}|${to}`);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [errors, setErrors] = useState<string[]>([]);
  const [issues, setIssues] = useState<{ doc: string; list: EIssue[] } | null>(null);
  const [message, setMessage] = useState('');
  const [recording, setRecording] = useState<EDocRow | null>(null);
  const [cancelling, setCancelling] = useState<EDocRow | null>(null);
  const [busy, setBusy] = useState(false);
  const direct = !!status.data?.direct;
  const rows = docs.data ?? [];
  const shown = rows.filter((r) => tab === 'all' || r.status === tab);
  const count = (s: EDocRow['status']) => rows.filter((r) => r.status === s).length;
  const open = shown.filter((r) => r.status === 'pending' || r.status === 'failed');
  const now = new Date();

  async function run(work: () => Promise<unknown>) {
    setErrors([]);
    setMessage('');
    setBusy(true);
    try {
      await work();
      docs.reload();
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setBusy(false);
    }
  }

  const generate = (r: EDocRow) =>
    run(async () => {
      const e = await generateIrn(r.documentKind, r.documentId);
      setMessage(
        e.status === 'generated'
          ? `IRN generated for ${r.documentNo}.`
          : `${r.documentNo} not sent: ${e.errorMessage}`,
      );
    });
  const bulk = () =>
    run(async () => {
      const results = await generateIrns(
        open
          .filter((r) => selected.has(r.documentId))
          .map((r) => ({ documentKind: r.documentKind, documentId: r.documentId })),
      );
      const done = results.filter((x) => x.status === 'generated').length;
      setMessage(
        `${done} of ${results.length} IRNs generated${done < results.length ? '; see the failed ones below' : ''}.`,
      );
      setSelected(new Set());
    });
  const download = (r: EDocRow) =>
    run(async () => {
      const j = await irpJson(r.documentKind, r.documentId);
      setIssues(j.issues.length ? { doc: r.documentNo, list: j.issues } : null);
      saveFile(j.fileName, JSON.stringify(j.payload, null, 2));
    });

  return (
    <>
      <PageHeader
        title="E-Invoices"
        subtitle="B2B, SEZ and export invoices (and their credit notes) need an IRN from the government's IRP before they go to the customer, once your turnover is above the limit."
        actions={
          direct &&
          !!selected.size && (
            <button type="button" className="primary" disabled={busy} onClick={bulk}>
              Generate {selected.size} IRN{selected.size === 1 ? '' : 's'}
            </button>
          )
        }
      />
      {status.data && (
        <p className={status.data.mode === 'mock' ? 'notice warning' : 'notice'}>
          {status.data.note}
        </p>
      )}
      <div className="filters">
        <label>
          From
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label>
          To
          <input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </label>
      </div>
      <Tabs<Tab>
        items={[
          { value: 'all', label: 'All', count: rows.length },
          { value: 'pending', label: 'IRN pending', count: count('pending') },
          { value: 'failed', label: 'Failed', count: count('failed') },
          { value: 'generated', label: 'Generated', count: count('generated') },
          { value: 'cancelled', label: 'Cancelled', count: count('cancelled') },
        ]}
        value={tab}
        onChange={setTab}
      />
      <ErrorList errors={[...docs.errors, ...errors]} />
      {message && <p className="notice">{message}</p>}
      {issues && (
        <div className="notice warning">
          <strong>{issues.doc}: the IRP will refuse this JSON until these are fixed</strong>
          <ul>
            {issues.list.map((i) => (
              <li key={i.code}>
                {i.message} — {i.guidance}
              </li>
            ))}
          </ul>
        </div>
      )}
      {docs.loading && !docs.data ? (
        <Loading />
      ) : !shown.length ? (
        <EmptyState title="No documents need an IRN in these dates">
          <p className="muted">
            Set the e-invoicing date on your GSTIN (GST & TDS → GST Registrations) once your
            turnover crosses the limit.
          </p>
        </EmptyState>
      ) : (
        <div className="card flush">
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  {direct && (
                    <th className="center">
                      <input
                        type="checkbox"
                        aria-label="Select all"
                        checked={!!open.length && open.every((r) => selected.has(r.documentId))}
                        onChange={(e) =>
                          setSelected(
                            new Set(e.target.checked ? open.map((r) => r.documentId) : []),
                          )
                        }
                      />
                    </th>
                  )}
                  <th>Document</th>
                  <th>Date</th>
                  <th>Customer</th>
                  <th className="num">Total</th>
                  <th>Status</th>
                  <th>IRN / Ack</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => (
                  <tr key={r.documentId}>
                    {direct && (
                      <td className="center">
                        {(r.status === 'pending' || r.status === 'failed') && (
                          <input
                            type="checkbox"
                            aria-label={`Select ${r.documentNo}`}
                            checked={selected.has(r.documentId)}
                            onChange={(e) => {
                              const next = new Set(selected);
                              if (e.target.checked) next.add(r.documentId);
                              else next.delete(r.documentId);
                              setSelected(next);
                            }}
                          />
                        )}
                      </td>
                    )}
                    <td>
                      <Link
                        to={`/accounting/${r.documentKind === 'invoice' ? 'invoices' : 'credit-notes'}/${r.documentId}`}
                      >
                        {r.documentNo}
                      </Link>
                      {r.documentKind === 'credit_note' && (
                        <div className="small muted">Credit note</div>
                      )}
                    </td>
                    <td className="nowrap">{formatDate(r.date)}</td>
                    <td>
                      {r.customer}
                      <div className="small muted">{r.customerGstin ?? 'Export'}</div>
                    </td>
                    <td className="num">{formatInr(r.totalPaise)}</td>
                    <td className="status-note">
                      <Badge tone={EDOC_STATUS[r.status].tone}>{EDOC_STATUS[r.status].label}</Badge>
                      {r.source === 'test' && r.status !== 'pending' && (
                        <>
                          {' '}
                          <Badge tone="danger">TEST</Badge>
                        </>
                      )}
                      {r.error && <div className="small off">{r.error}</div>}
                      {r.guidance && <div className="small muted">{r.guidance}</div>}
                    </td>
                    <td className="small">
                      {r.irn && <span title={r.irn}>{r.irn.slice(0, 12)}…</span>}
                      {r.ackNo && <div className="muted">Ack {r.ackNo}</div>}
                    </td>
                    <td className="row-actions stack">
                      {(r.status === 'pending' ||
                        r.status === 'failed' ||
                        r.status === 'cancelled') && (
                        <>
                          {direct && r.status !== 'cancelled' && (
                            <button
                              type="button"
                              className="primary"
                              disabled={busy}
                              onClick={() => generate(r)}
                            >
                              Generate IRN
                            </button>
                          )}
                          <button type="button" disabled={busy} onClick={() => download(r)}>
                            JSON
                          </button>
                          {r.status !== 'cancelled' && (
                            <button type="button" onClick={() => setRecording(r)}>
                              Record IRN
                            </button>
                          )}
                        </>
                      )}
                      {r.status === 'generated' && within24h(r.ackDate, now) && (
                        <button type="button" className="danger" onClick={() => setCancelling(r)}>
                          Cancel IRN
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      {!direct && (
        <p className="small muted">
          Without a GSP: download the JSON, upload it with the IRP&apos;s bulk generation tool
          (einvoice1.gst.gov.in), then record the IRN, acknowledgement number and signed QR it
          returns.
        </p>
      )}
      {recording && (
        <RecordModal
          row={recording}
          onClose={() => setRecording(null)}
          onDone={() => {
            setRecording(null);
            docs.reload();
          }}
        />
      )}
      {cancelling && (
        <CancelModal
          title={`Cancel IRN of ${cancelling.documentNo}`}
          note="Allowed for 24 hours after the IRN, and not while an e-way bill is active. Void the document afterwards (or issue a fresh one)."
          action={(code, remarks) => cancelIrn(cancelling.einvoiceId!, code, remarks)}
          onClose={() => setCancelling(null)}
          onDone={() => {
            setCancelling(null);
            docs.reload();
          }}
        />
      )}
    </>
  );
}

function RecordModal({
  row,
  onClose,
  onDone,
}: {
  row: EDocRow;
  onClose: () => void;
  onDone: () => void;
}): JSX.Element {
  const [irn, setIrn] = useState('');
  const [ackNo, setAckNo] = useState('');
  const [ackDate, setAckDate] = useState('');
  const [qr, setQr] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  async function submit(e: FormEvent) {
    e.preventDefault();
    const problems: string[] = [];
    if (!/^[0-9a-fA-F]{64}$/.test(irn.trim())) problems.push('The IRN is 64 letters and digits');
    if (!/^\d{12,20}$/.test(ackNo.trim()))
      problems.push('The acknowledgement number is digits only');
    if (!ackDate) problems.push('Enter the acknowledgement date and time');
    if (problems.length) return setErrors(problems);
    try {
      await recordIrn({
        documentKind: row.documentKind,
        documentId: row.documentId,
        irn: irn.trim(),
        ackNo: ackNo.trim(),
        ackDate: new Date(ackDate).toISOString(),
        signedQr: qr.trim() || undefined,
      });
      onDone();
    } catch (error) {
      setErrors(errorMessages(error));
    }
  }
  return (
    <Modal
      title={`Record IRN of ${row.documentNo}`}
      onClose={onClose}
      wide
      footer={
        <>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form="record-irn" className="primary">
            Save
          </button>
        </>
      }
    >
      <form id="record-irn" onSubmit={submit} className="stack">
        <ErrorList errors={errors} />
        <p className="small muted">
          Copy these from the IRP portal or the bulk tool&apos;s result file.
        </p>
        <label>
          IRN
          <input value={irn} onChange={(e) => setIrn(e.target.value)} placeholder="64 characters" />
        </label>
        <div className="grid">
          <label>
            Ack number
            <input value={ackNo} onChange={(e) => setAckNo(e.target.value)} />
          </label>
          <label>
            Ack date and time
            <input
              type="datetime-local"
              value={ackDate}
              onChange={(e) => setAckDate(e.target.value)}
            />
          </label>
        </div>
        <label>
          Signed QR code (optional, printed on the invoice)
          <textarea rows={3} value={qr} onChange={(e) => setQr(e.target.value)} />
        </label>
      </form>
    </Modal>
  );
}
