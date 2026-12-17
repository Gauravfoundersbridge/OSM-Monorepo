import { ChangeEvent, FormEvent, useState } from 'react';
import { Link } from 'react-router-dom';
import { errorMessages } from '../../../shared/errors';
import { formatDate, formatInr } from '../../../shared/format';
import { Badge, EmptyState, ErrorList, Loading, Modal, PageHeader, Tabs } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { GstinPeriodBar } from '../components/GstinPeriodBar';
import { ACTION_LABELS, MATCH_LABELS, mailtoLink, periodLabel, totalHeads } from '../gstForm';
import { act2b, get2b, import2b, link2b } from '../gstApi';
import { Gstr2bEntry, Gstr2bView } from '../gstTypes';
import { readFile, useGstinPeriod } from '../useGstinPeriod';

type Tab = 'all' | 'matched' | 'mismatch' | 'not_in_books' | 'not_in_2b';

/** Spec 3 §8.1 "GSTR-2B reconciliation": what vendors reported against the bills in Books. */
export function Gstr2bPage(): JSX.Element {
  const gp = useGstinPeriod();
  const key = `gstr2b|${gp.reg?.id}|${gp.period}`;
  const data = useAsync(async () => (gp.reg ? get2b(gp.reg.id, gp.period) : null), key);
  const [tab, setTab] = useState<Tab>('all');
  const [errors, setErrors] = useState<string[]>([]);
  const [notes, setNotes] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [disputing, setDisputing] = useState<Gstr2bEntry | null>(null);
  const [linking, setLinking] = useState<Gstr2bEntry | null>(null);
  const v = data.data;

  async function upload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !gp.reg) return;
    setBusy(true);
    setErrors([]);
    setNotes([]);
    try {
      const view = await import2b(gp.reg.id, await readFile(file), file.name);
      setNotes([
        `Read ${view.entries.length} documents for ${periodLabel(view.period)}.`,
        ...(view.problems ?? []),
      ]);
      if (view.period !== gp.period) gp.setPeriod(view.period);
      else data.setData(view);
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setBusy(false);
    }
  }

  async function act(
    entry: Gstr2bEntry,
    action: 'accepted' | 'disputed' | 'pending',
    note?: string,
  ) {
    setErrors([]);
    try {
      await act2b(entry.id, action, note);
      data.reload();
    } catch (error) {
      setErrors(errorMessages(error));
    }
  }

  if (gp.loading) return <Loading />;
  const entries = (v?.entries ?? []).filter((e) => tab === 'all' || e.matchStatus === tab);

  return (
    <>
      <PageHeader
        title="GSTR-2B Matching"
        subtitle="GSTR-2B is what your vendors reported selling you. Matching it to your bills decides which input tax credit can be claimed in GSTR-3B."
        actions={
          gp.reg && (
            <label className="button primary">
              {busy ? 'Reading…' : 'Upload GSTR-2B JSON'}
              <input
                type="file"
                accept=".json,application/json"
                hidden
                disabled={busy}
                onChange={upload}
              />
            </label>
          )
        }
      />
      <GstinPeriodBar state={gp} />
      <ErrorList errors={[...gp.errors, ...data.errors, ...errors]} />
      {notes.map((n) => (
        <p key={n} className="notice">
          {n}
        </p>
      ))}
      {data.loading && !data.data ? (
        <Loading />
      ) : !v || (!v.lastImport && !v.notIn2b.length) ? (
        <EmptyState title="No GSTR-2B for this period yet">
          <p className="muted">
            On the GST portal: Returns → GSTR-2B → choose the month → Download JSON. Then upload it
            here.
          </p>
        </EmptyState>
      ) : (
        <>
          {v.lastImport && (
            <p className="small muted">
              {v.lastImport.fileName ?? 'GSTR-2B'} (generated {formatDate(v.lastImport.generatedOn)}
              ), {v.lastImport.rowsRead} documents, uploaded{' '}
              {formatDate(v.lastImport.importedAt.slice(0, 10))} by {v.lastImport.importedBy}.
              Uploading again keeps your accept and dispute decisions.
            </p>
          )}
          <Tabs<Tab>
            items={[
              { value: 'all', label: 'All', count: v.entries.length },
              { value: 'matched', label: 'Matched', count: v.counts.matched },
              { value: 'mismatch', label: 'Amounts differ', count: v.counts.mismatch },
              { value: 'not_in_books', label: 'Not in books', count: v.counts.notInBooks },
              { value: 'not_in_2b', label: 'Vendor has not filed', count: v.counts.notIn2b },
            ]}
            value={tab}
            onChange={setTab}
          />
          {tab === 'not_in_2b' ? (
            <NotIn2b view={v} />
          ) : !entries.length ? (
            <EmptyState title="Nothing here" />
          ) : (
            <div className="card flush">
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Vendor</th>
                      <th>Their invoice</th>
                      <th>Bill in Books</th>
                      <th className="num">Taxable</th>
                      <th className="num">Tax</th>
                      <th>Status</th>
                      <th>Decision</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {entries.map((e) => (
                      <tr key={e.id}>
                        <td>
                          {e.supplierName ?? '—'}
                          <div className="small muted">{e.supplierGstin}</div>
                        </td>
                        <td>
                          {e.docType === 'inv'
                            ? ''
                            : e.docType === 'cn'
                              ? 'Credit note '
                              : 'Debit note '}
                          {e.invoiceNo}
                          <div className="small muted nowrap">{formatDate(e.invoiceDate)}</div>
                        </td>
                        <td>
                          {e.billId ? (
                            <Link to={`/accounting/bills/${e.billId}`}>{e.bookNo}</Link>
                          ) : (
                            (e.bookNo ?? <span className="muted">—</span>)
                          )}
                          {e.differences.map((d) => (
                            <div key={d} className="small muted nowrap">
                              {d}
                            </div>
                          ))}
                        </td>
                        <td className="num">{formatInr(e.taxablePaise)}</td>
                        <td className="num">
                          {formatInr(totalHeads(e))}
                          {!e.itcAvailable && (
                            <div className="small off">
                              ITC not available{e.itcReason ? ` (${e.itcReason})` : ''}
                            </div>
                          )}
                        </td>
                        <td>
                          <Badge tone={MATCH_LABELS[e.matchStatus].tone}>
                            {MATCH_LABELS[e.matchStatus].label}
                          </Badge>
                        </td>
                        <td>
                          <Badge tone={ACTION_LABELS[e.action].tone}>
                            {ACTION_LABELS[e.action].label}
                          </Badge>
                          {e.actionNote && <div className="small muted clip">{e.actionNote}</div>}
                        </td>
                        <td className="row-actions">
                          {e.matchStatus === 'not_in_books' && e.docType === 'inv' && (
                            <>
                              <Link className="button" to="/accounting/bills/new">
                                Create bill
                              </Link>
                              <button type="button" onClick={() => setLinking(e)}>
                                Link
                              </button>
                            </>
                          )}
                          {e.matchStatus !== 'matched' && e.action !== 'accepted' && (
                            <button type="button" onClick={() => act(e, 'accepted')}>
                              Accept
                            </button>
                          )}
                          {e.action !== 'disputed' && (
                            <button
                              type="button"
                              className="danger"
                              onClick={() => setDisputing(e)}
                            >
                              Dispute
                            </button>
                          )}
                          {e.action !== 'pending' && (
                            <button
                              type="button"
                              className="link"
                              onClick={() => act(e, 'pending')}
                            >
                              Undo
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
          <p className="small muted">
            Accept a line whose amounts differ to claim it at the lower of the two amounts; dispute
            a line to keep it out of GSTR-3B and follow it up with the vendor.
          </p>
        </>
      )}
      {disputing && (
        <DisputeModal
          entry={disputing}
          onClose={() => setDisputing(null)}
          onSave={async (note) => {
            await act(disputing, 'disputed', note);
            setDisputing(null);
          }}
        />
      )}
      {linking && v && (
        <LinkModal
          entry={linking}
          bills={v.notIn2b.filter((b) => b.vendorGstin === linking.supplierGstin)}
          onClose={() => setLinking(null)}
          onLinked={() => {
            setLinking(null);
            data.reload();
          }}
        />
      )}
    </>
  );
}

function NotIn2b({ view }: { view: Gstr2bView }): JSX.Element {
  if (!view.notIn2b.length) return <EmptyState title="Every bill with ITC is in GSTR-2B" />;
  return (
    <>
      <p className="notice warning">
        These bills are in Books but in no GSTR-2B yet: the vendor has not reported them. Their ITC
        waits until they do. Send each vendor a reminder.
      </p>
      {view.followUps.map((f) => (
        <div key={f.vendorId} className="card">
          <div className="section-head">
            <h3>{f.vendorName}</h3>
            <a className="button" href={mailtoLink(f.email, f.subject, f.body)}>
              Email the vendor
            </a>
            {!f.email && (
              <span className="small muted">
                No email on the vendor: the message opens empty-addressed.
              </span>
            )}
          </div>
          <table>
            <thead>
              <tr>
                <th>Bill</th>
                <th>Date</th>
                <th className="num">Total</th>
                <th className="num">ITC waiting</th>
              </tr>
            </thead>
            <tbody>
              {view.notIn2b
                .filter((b) => b.vendorId === f.vendorId)
                .map((b) => (
                  <tr key={b.billId}>
                    <td>
                      <Link to={`/accounting/bills/${b.billId}`}>{b.billNo}</Link>
                    </td>
                    <td className="nowrap">{formatDate(b.billDate)}</td>
                    <td className="num">{formatInr(b.totalPaise)}</td>
                    <td className="num">{formatInr(b.itcPaise)}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      ))}
    </>
  );
}

function DisputeModal({
  entry,
  onClose,
  onSave,
}: {
  entry: Gstr2bEntry;
  onClose: () => void;
  onSave: (note: string) => Promise<void>;
}): JSX.Element {
  const [note, setNote] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (note.trim().length < 3)
      return setErrors(['Say why (it goes into the follow-up with the vendor)']);
    await onSave(note.trim());
  }
  return (
    <Modal
      title={`Dispute ${entry.invoiceNo}`}
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form="dispute" className="primary">
            Dispute
          </button>
        </>
      }
    >
      <form id="dispute" onSubmit={submit} className="stack">
        <ErrorList errors={errors} />
        <p className="muted small">A disputed line is not claimed in GSTR-3B.</p>
        <label>
          Why
          <textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} autoFocus />
        </label>
      </form>
    </Modal>
  );
}

function LinkModal({
  entry,
  bills,
  onClose,
  onLinked,
}: {
  entry: Gstr2bEntry;
  bills: Gstr2bView['notIn2b'];
  onClose: () => void;
  onLinked: () => void;
}): JSX.Element {
  const [billId, setBillId] = useState(bills[0]?.billId ?? '');
  const [errors, setErrors] = useState<string[]>([]);
  async function submit(e: FormEvent) {
    e.preventDefault();
    try {
      await link2b(entry.id, billId);
      onLinked();
    } catch (error) {
      setErrors(errorMessages(error));
    }
  }
  return (
    <Modal
      title={`Link ${entry.invoiceNo} to a bill`}
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form="link-bill" className="primary" disabled={!billId}>
            Link
          </button>
        </>
      }
    >
      <form id="link-bill" onSubmit={submit} className="stack">
        <ErrorList errors={errors} />
        {!bills.length ? (
          <p className="muted">
            No unmatched bill of {entry.supplierGstin} in Books. Create the bill instead.
          </p>
        ) : (
          <label>
            Bill of {entry.supplierName ?? entry.supplierGstin}
            <select value={billId} onChange={(e) => setBillId(e.target.value)}>
              {bills.map((b) => (
                <option key={b.billId} value={b.billId}>
                  {b.billNo} · {formatDate(b.billDate)} · {formatInr(b.totalPaise)}
                </option>
              ))}
            </select>
          </label>
        )}
      </form>
    </Modal>
  );
}
