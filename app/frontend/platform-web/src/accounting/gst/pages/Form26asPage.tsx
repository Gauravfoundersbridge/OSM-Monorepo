import { ChangeEvent, useState } from 'react';
import { errorMessages } from '../../../shared/errors';
import { formatDate, formatInr, todayIso } from '../../../shared/format';
import { Badge, EmptyState, ErrorList, Loading, Modal, PageHeader } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { listContacts } from '../../contacts/contactsApi';
import { useEntity } from '../../entityContext';
import { fyOf, fyOptions, MATCH_LABELS } from '../gstForm';
import { import26as, link26as, list26as } from '../gstApi';
import { Form26asEntry } from '../gstTypes';
import { readFile } from '../useGstinPeriod';

/** Spec 3 §8.2 "26AS reconciliation": TDS your customers deducted from you, against Books. */
export function Form26asPage(): JSX.Element {
  const { entity } = useEntity();
  const [fy, setFy] = useState(fyOf(todayIso()));
  const data = useAsync(() => list26as(entity.id, fy), `${entity.id}|26as|${fy}`);
  const [errors, setErrors] = useState<string[]>([]);
  const [notes, setNotes] = useState<string[]>([]);
  const [linking, setLinking] = useState<Form26asEntry | null>(null);
  const v = data.data;

  async function upload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setErrors([]);
    try {
      const view = await import26as(entity.id, fy, await readFile(file), file.name);
      setNotes(view.problems ?? []);
      data.setData(view);
    } catch (error) {
      setErrors(errorMessages(error));
    }
  }

  return (
    <>
      <PageHeader
        title="Form 26AS"
        subtitle="Customers and marketplaces deduct TDS when they pay you; it is your tax credit. 26AS (or AIS) shows what they reported. Match it to the TDS recorded on payments received."
        actions={
          <label className="button primary">
            Upload 26AS / AIS (CSV)
            <input type="file" accept=".csv,text/csv" hidden onChange={upload} />
          </label>
        }
      />
      <div className="filters">
        <label>
          Financial year
          <select value={fy} onChange={(e) => setFy(e.target.value)}>
            {fyOptions(todayIso()).map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>
        </label>
      </div>
      <ErrorList errors={[...data.errors, ...errors]} />
      {notes.map((n) => (
        <p key={n} className="notice warning">
          {n}
        </p>
      ))}
      {data.loading && !data.data ? (
        <Loading />
      ) : !v?.entries.length ? (
        <EmptyState title={`No 26AS uploaded for ${fy}`}>
          <p className="muted">
            On the income-tax portal: e-File → Income Tax Returns → View Form 26AS (or AIS) → the
            TDS part, saved as CSV with its column headers.
          </p>
        </EmptyState>
      ) : (
        <>
          <div className="cards">
            <div className="card stat">
              <span className="muted">TDS in 26AS</span>
              <strong>{formatInr(v.totalPaise)}</strong>
            </div>
            <div className="card stat">
              <span className="muted">Matched</span>
              <strong>{v.counts.matched}</strong>
            </div>
            <div className="card stat">
              <span className="muted">Amounts differ</span>
              <strong>{v.counts.mismatch}</strong>
            </div>
            <div className="card stat">
              <span className="muted">Not in books</span>
              <strong>{v.counts.notInBooks}</strong>
            </div>
          </div>
          <div className="card flush">
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Deductor</th>
                    <th>Section</th>
                    <th>Date</th>
                    <th className="num">Paid / credited</th>
                    <th className="num">TDS</th>
                    <th>Customer in Books</th>
                    <th>Status</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {v.entries.map((e) => (
                    <tr key={e.id}>
                      <td>
                        {e.deductorName}
                        <div className="small muted">{e.deductorTan}</div>
                      </td>
                      <td>{e.section}</td>
                      <td className="nowrap">{formatDate(e.txnDate)}</td>
                      <td className="num">{formatInr(e.amountPaidPaise)}</td>
                      <td className="num">{formatInr(e.taxPaise)}</td>
                      <td>{e.contactName ?? <span className="muted">—</span>}</td>
                      <td>
                        <Badge tone={MATCH_LABELS[e.matchStatus].tone}>
                          {MATCH_LABELS[e.matchStatus].label}
                        </Badge>
                        {e.note && <div className="small muted">{e.note}</div>}
                      </td>
                      <td className="row-actions">
                        <button type="button" className="link" onClick={() => setLinking(e)}>
                          {e.contactId ? 'Change customer' : 'Link customer'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          <p className="small muted">
            Matched per deductor and quarter against the TDS entered on payments received. A
            difference usually means a payment recorded without its TDS, or TDS the customer has not
            deposited yet.
          </p>
        </>
      )}
      {linking && (
        <LinkModal
          entry={linking}
          onClose={() => setLinking(null)}
          onLinked={(view) => {
            setLinking(null);
            data.setData(view);
          }}
        />
      )}
    </>
  );
}

function LinkModal({
  entry,
  onClose,
  onLinked,
}: {
  entry: Form26asEntry;
  onClose: () => void;
  onLinked: (v: Awaited<ReturnType<typeof link26as>>) => void;
}): JSX.Element {
  const { entity } = useEntity();
  const customers = useAsync(
    () => listContacts(entity.id, { kind: 'customer', pageSize: 500 }),
    `${entity.id}|customers-all`,
  );
  const [contactId, setContactId] = useState(entry.contactId ?? '');
  const [errors, setErrors] = useState<string[]>([]);
  async function save() {
    if (!contactId) return setErrors(['Choose the customer']);
    try {
      onLinked(await link26as(entry.id, contactId));
    } catch (error) {
      setErrors(errorMessages(error));
    }
  }
  return (
    <Modal
      title={`Who is ${entry.deductorName}?`}
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="primary" onClick={save}>
            Link
          </button>
        </>
      }
    >
      <ErrorList errors={errors} />
      <p className="small muted">
        Every row with TAN {entry.deductorTan} is matched to this customer, now and in later
        uploads.
      </p>
      {customers.loading && !customers.data ? (
        <Loading />
      ) : (
        <label>
          Customer
          <select value={contactId} onChange={(e) => setContactId(e.target.value)}>
            <option value="">Choose…</option>
            {(customers.data?.items ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.displayName}
              </option>
            ))}
          </select>
        </label>
      )}
    </Modal>
  );
}
