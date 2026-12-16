import { FormEvent, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { errorMessages } from '../../../shared/errors';
import { formatDate, formatInr, todayIso } from '../../../shared/format';
import { Badge, ErrorList, Loading, Modal, PageHeader } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { formatPercent, STATE_NAMES, TREATMENT_LABELS } from '../../tax/taxLabels';
import {
  ACTION_BUTTONS,
  CHALLAN_TYPE_LABELS,
  convertLines,
  DOC_STATUS_LABELS,
  DOC_STATUS_TONES,
  KINDS,
  leftToInvoice,
  NOTE_ACTIONS,
} from '../salesDocForm';
import {
  convertToInvoice,
  convertToSalesOrder,
  deleteSalesDoc,
  getSalesDoc,
  salesDocAction,
} from '../salesDocsApi';
import { SalesDocAction, SalesDocKind, SalesDocView } from '../salesDocTypes';
import { DocumentButtons } from '../../documents/components/DocumentButtons';
import { SentMessages } from '../../documents/components/SentMessages';

/** One estimate, sales order or challan with its actions (Zoho document view). */
export function SalesDocDetailPage({ kind }: { kind: SalesDocKind }): JSX.Element {
  const config = KINDS[kind];
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const data = useAsync(() => getSalesDoc(id), id);
  const [errors, setErrors] = useState<string[]>(
    () => (location.state as { errors?: string[] } | null)?.errors ?? [],
  );
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<SalesDocAction | null>(null);
  const [sent, setSent] = useState(0);

  if (data.loading && !data.data) return <Loading />;
  if (!data.data) return <ErrorList errors={data.errors} />;
  const d = data.data;
  const can = (a: SalesDocAction) => d.actions.includes(a);

  async function run(work: () => Promise<SalesDocView | void>) {
    setErrors([]);
    setBusy(true);
    try {
      const result = await work();
      if (result) data.setData(result);
      setDialog(null);
    } catch (error) {
      setErrors(errorMessages(error));
      setDialog(null);
    } finally {
      setBusy(false);
    }
  }

  const tracksInvoicing = kind !== 'estimate' && d.status !== 'draft';
  return (
    <>
      <PageHeader
        title={
          <>
            {d.documentNo ?? `Draft ${config.one}`}{' '}
            <Badge tone={DOC_STATUS_TONES[d.displayStatus]}>
              {DOC_STATUS_LABELS[d.displayStatus]}
            </Badge>
          </>
        }
        subtitle={
          <>
            <Link to={`/accounting/customers/${d.customerId}`}>{d.customerName}</Link> ·{' '}
            {formatDate(d.documentDate)}
            {d.challanType && ` · ${CHALLAN_TYPE_LABELS[d.challanType]}`}
          </>
        }
        actions={
          <>
            <Link className="button" to={config.path}>
              Back
            </Link>
            <DocumentButtons
              resource="sales-documents"
              id={d.id}
              label={d.documentNo ?? config.one}
              sendAs={d.status !== 'draft' ? kind : undefined}
              onErrors={setErrors}
              onSent={() => setSent((x) => x + 1)}
            />
            {can('delete') && (
              <button
                type="button"
                className="danger"
                disabled={busy}
                onClick={() => setDialog('delete')}
              >
                Delete
              </button>
            )}
            {can('edit') && (
              <Link className="button" to={`${config.path}/${d.id}/edit`}>
                Edit
              </Link>
            )}
            {(Object.keys(ACTION_BUTTONS) as SalesDocAction[]).filter(can).map((a) => (
              <button
                key={a}
                type="button"
                className={a === 'cancel' ? 'danger' : ''}
                disabled={busy}
                onClick={() =>
                  NOTE_ACTIONS.includes(a)
                    ? setDialog(a)
                    : run(() => salesDocAction(d.id, ACTION_BUTTONS[a]!.path))
                }
              >
                {ACTION_BUTTONS[a]!.label}
              </button>
            ))}
            {can('convert_to_sales_order') && (
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    const order = await convertToSalesOrder(d.id);
                    navigate(`/accounting/sales-orders/${order.id}`);
                  })
                }
              >
                Convert to sales order
              </button>
            )}
            {can('issue') && (
              <button
                type="button"
                className="primary"
                disabled={busy}
                onClick={() => run(() => salesDocAction(d.id, 'issue'))}
              >
                {config.issueLabel}
              </button>
            )}
            {can('convert_to_invoice') && (
              <button
                type="button"
                className="primary"
                disabled={busy}
                onClick={() => setDialog('convert_to_invoice')}
              >
                Convert to invoice
              </button>
            )}
          </>
        }
      />
      <ErrorList errors={errors} />
      {d.status === 'draft' && (
        <p className="notice">
          Draft: no number yet. <strong>{config.issueLabel}</strong> numbers it. Nothing is booked
          in the accounts until it becomes an invoice.
        </p>
      )}
      {d.statusNote && (
        <p className="notice">
          {DOC_STATUS_LABELS[d.displayStatus]}: {d.statusNote}
        </p>
      )}
      {d.issues.length > 0 && (
        <ul className="notice warning">
          {d.issues.map((issue, i) => (
            <li key={i}>{issue.message}</li>
          ))}
        </ul>
      )}

      <section className="card">
        <div className="grid">
          <div className="details">
            <h3>Details</h3>
            <dl>
              <dt>{kind === 'sales_order' ? 'Customer PO' : 'Reference'}</dt>
              <dd>{d.referenceNo ?? '—'}</dd>
              {config.dateLabel && (
                <>
                  <dt>{config.dateLabel}</dt>
                  <dd>
                    {formatDate(
                      (kind === 'estimate' ? d.expiryDate : d.expectedDate) ?? undefined,
                    ) || '—'}
                  </dd>
                </>
              )}
              {d.sourceDocumentId && (
                <>
                  <dt>Made from</dt>
                  <dd>
                    <Link to={`/accounting/estimates/${d.sourceDocumentId}`}>
                      {d.sourceDocumentNo}
                    </Link>
                  </dd>
                </>
              )}
              {d.convertedDocumentId && (
                <>
                  <dt>Became</dt>
                  <dd>
                    <Link to={`/accounting/sales-orders/${d.convertedDocumentId}`}>
                      {d.convertedDocumentNo ?? 'Sales order (draft)'}
                    </Link>
                  </dd>
                </>
              )}
            </dl>
          </div>
          <div className="details">
            <h3>Tax</h3>
            <dl>
              <dt>Treatment</dt>
              <dd>{TREATMENT_LABELS[d.gstTreatment]}</dd>
              <dt>Customer GSTIN</dt>
              <dd>{d.customerGstin ?? '—'}</dd>
              <dt>Place of supply</dt>
              <dd>
                {d.placeOfSupply} · {STATE_NAMES[d.placeOfSupply] ?? ''}
              </dd>
            </dl>
          </div>
        </div>
      </section>

      <section className="card flush">
        <table>
          <thead>
            <tr>
              <th>#</th>
              <th>Item and description</th>
              <th>HSN/SAC</th>
              <th className="num">Qty</th>
              {tracksInvoicing && <th className="num">Invoiced</th>}
              <th className="num">Rate</th>
              <th className="num">Taxable</th>
              <th className="num">GST</th>
              <th className="num">Amount</th>
            </tr>
          </thead>
          <tbody>
            {d.lines.map((l) => (
              <tr key={l.id}>
                <td>{l.lineNo}</td>
                <td>{l.description}</td>
                <td>{l.hsnSac ?? ''}</td>
                <td className="num">
                  {l.quantity} {l.unit ?? ''}
                </td>
                {tracksInvoicing && <td className="num">{l.invoicedQuantity}</td>}
                <td className="num">{formatInr(l.unitPricePaise)}</td>
                <td className="num">{formatInr(l.taxablePaise)}</td>
                <td className="num">
                  {formatInr(l.cgstPaise + l.sgstPaise + l.igstPaise + l.cessPaise)}
                  <div className="muted small">
                    {l.rateBp ? formatPercent(l.rateBp) : l.taxCode}
                  </div>
                </td>
                <td className="num">{formatInr(l.amountPaise)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <div className="grid two">
        <section className="card flush">
          <h3 className="pad">Invoices</h3>
          {d.invoices.length === 0 ? (
            <p className="muted small pad">None yet.</p>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Invoice#</th>
                  <th>Status</th>
                  <th className="num">Amount</th>
                </tr>
              </thead>
              <tbody>
                {d.invoices.map((i) => (
                  <tr key={i.id} className={i.status === 'void' ? 'inactive' : ''}>
                    <td>{formatDate(i.invoiceDate)}</td>
                    <td>
                      <Link to={`/accounting/invoices/${i.id}`}>{i.invoiceNo ?? 'Draft'}</Link>
                    </td>
                    <td className="small">
                      {{ draft: 'Draft', posted: 'Posted', void: 'Void' }[i.status] ?? i.status}
                    </td>
                    <td className="num">{formatInr(i.totalPaise)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {(d.customerNotes || d.terms) && (
            <div className="pad small">
              {d.customerNotes && <p>{d.customerNotes}</p>}
              {d.terms && <p className="muted">{d.terms}</p>}
            </div>
          )}
        </section>
        <section className="card totals" aria-label={`${config.one} totals`}>
          <dl>
            <dt>Taxable value</dt>
            <dd>{formatInr(d.taxablePaise)}</dd>
            {d.cgstPaise > 0 && (
              <>
                <dt>CGST</dt>
                <dd>{formatInr(d.cgstPaise)}</dd>
                <dt>SGST</dt>
                <dd>{formatInr(d.sgstPaise)}</dd>
              </>
            )}
            {d.igstPaise > 0 && (
              <>
                <dt>IGST</dt>
                <dd>{formatInr(d.igstPaise)}</dd>
              </>
            )}
            {d.cessPaise > 0 && (
              <>
                <dt>Cess</dt>
                <dd>{formatInr(d.cessPaise)}</dd>
              </>
            )}
            {d.roundOffPaise !== 0 && (
              <>
                <dt>Round off</dt>
                <dd>{formatInr(d.roundOffPaise)}</dd>
              </>
            )}
            <dt className="grand">Total</dt>
            <dd className="grand">{formatInr(d.totalPaise)}</dd>
          </dl>
        </section>
      </div>

      <SentMessages documentId={d.id} refreshKey={sent} />
      {dialog === 'convert_to_invoice' && (
        <ConvertModal
          doc={d}
          onClose={() => setDialog(null)}
          onDone={(invoiceId) => navigate(`/accounting/invoices/${invoiceId}`)}
        />
      )}
      {dialog && NOTE_ACTIONS.includes(dialog) && (
        <NoteModal
          title={`${ACTION_BUTTONS[dialog]!.label}: ${d.documentNo}`}
          action={ACTION_BUTTONS[dialog]!.label}
          busy={busy}
          onClose={() => setDialog(null)}
          onSubmit={(note) => run(() => salesDocAction(d.id, ACTION_BUTTONS[dialog]!.path, note))}
        />
      )}
      {dialog === 'delete' && (
        <Modal
          title="Delete this draft?"
          onClose={() => setDialog(null)}
          footer={
            <>
              <button type="button" onClick={() => setDialog(null)}>
                Cancel
              </button>
              <button
                type="button"
                className="primary danger"
                onClick={() =>
                  run(async () => {
                    await deleteSalesDoc(d.id);
                    navigate(config.path);
                  })
                }
              >
                Delete
              </button>
            </>
          }
        >
          <p>The draft is removed for good. It has no number yet.</p>
        </Modal>
      )}
    </>
  );
}

function NoteModal({
  title,
  action,
  busy,
  onSubmit,
  onClose,
}: {
  title: string;
  action: string;
  busy: boolean;
  onSubmit: (note: string) => void;
  onClose: () => void;
}): JSX.Element {
  const [note, setNote] = useState('');
  return (
    <Modal
      title={title}
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form="note-form" className="primary" disabled={busy}>
            {action}
          </button>
        </>
      }
    >
      <form
        id="note-form"
        className="stack"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          onSubmit(note.trim());
        }}
      >
        <label>
          Note (optional)
          <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
        </label>
      </form>
    </Modal>
  );
}

/** Invoice date, post now or keep as draft; for orders and challans how much of each line. */
function ConvertModal({
  doc,
  onClose,
  onDone,
}: {
  doc: SalesDocView;
  onClose: () => void;
  onDone: (invoiceId: string) => void;
}): JSX.Element {
  const partial = doc.kind !== 'estimate';
  const open = doc.lines.filter((l) => !partial || leftToInvoice(l) > 0);
  const [date, setDate] = useState(todayIso());
  const [post, setPost] = useState(false);
  const [typed, setTyped] = useState<Record<string, string>>(() =>
    Object.fromEntries(open.map((l) => [l.id, String(leftToInvoice(l))])),
  );
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const chosen = partial ? convertLines(doc.lines, typed) : { lines: undefined, problems: [] };
    if (chosen.problems.length) return setErrors(chosen.problems);
    setBusy(true);
    try {
      const invoice = await convertToInvoice(doc.id, {
        invoiceDate: date,
        lines: chosen.lines,
        post,
      });
      onDone(invoice.id);
    } catch (error) {
      setErrors(errorMessages(error));
      setBusy(false);
    }
  }

  return (
    <Modal
      title={`Invoice ${doc.documentNo}`}
      wide={partial}
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form="convert-form" className="primary" disabled={busy}>
            {post ? 'Create and post invoice' : 'Create draft invoice'}
          </button>
        </>
      }
    >
      <ErrorList errors={errors} />
      <form id="convert-form" className="stack" onSubmit={submit}>
        <label className="pair-even">
          Invoice date
          <input type="date" required value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
        <label className="inline">
          <input type="checkbox" checked={post} onChange={(e) => setPost(e.target.checked)} />
          Post it now (otherwise a draft to check first)
        </label>
        {partial && (
          <table>
            <thead>
              <tr>
                <th>#</th>
                <th>Item</th>
                <th className="num">Ordered</th>
                <th className="num">Invoiced</th>
                <th className="num">Invoice now</th>
              </tr>
            </thead>
            <tbody>
              {open.map((l) => (
                <tr key={l.id}>
                  <td>{l.lineNo}</td>
                  <td>{l.description}</td>
                  <td className="num">{l.quantity}</td>
                  <td className="num">{l.invoicedQuantity}</td>
                  <td className="num">
                    <input
                      aria-label={`Invoice now for line ${l.lineNo}`}
                      className="num"
                      inputMode="decimal"
                      value={typed[l.id] ?? ''}
                      onChange={(e) => setTyped((t) => ({ ...t, [l.id]: e.target.value }))}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {!partial && (
          <p className="muted small">
            All lines go on the invoice. The estimate is then marked converted.
          </p>
        )}
      </form>
    </Modal>
  );
}
