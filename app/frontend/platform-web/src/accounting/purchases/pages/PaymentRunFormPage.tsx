import { FormEvent, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { errorMessages } from '../../../shared/errors';
import { formatDate, formatInr, todayIso } from '../../../shared/format';
import { ErrorList, Loading, PageHeader } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { listAccounts } from '../../api';
import { useEntity } from '../../entityContext';
import { openBills, paidThroughAccounts } from '../purchaseForm';
import { createPaymentRun, listBills } from '../purchasesApi';

/** New payment run: the bank account, the date, and the bills (due by a date, or picked). */
export function PaymentRunFormPage(): JSX.Element {
  const { entity } = useEntity();
  const navigate = useNavigate();
  const [dueBy, setDueBy] = useState(todayIso());
  const [paymentDate, setPaymentDate] = useState(todayIso());
  const [accountId, setAccountId] = useState('');
  const [notes, setNotes] = useState('');
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const accounts = useAsync(
    async () =>
      paidThroughAccounts(await listAccounts(entity.id)).filter((a) => a.accountType !== 'cash'),
    `${entity.id}|run-accounts`,
  );
  const bills = useAsync(
    async () =>
      openBills((await listBills(entity.id, { dueBy: dueBy || undefined, pageSize: 500 })).items),
    `${entity.id}|${dueBy}|run-bills`,
  );
  const list = bills.data ?? [];
  const chosen = list.filter((b) => picked[b.id] ?? true);
  const total = chosen.reduce((a, b) => a + b.balancePaise, 0);
  const bank = accountId || accounts.data?.find((a) => a.isBank)?.id || '';

  async function submit(event: FormEvent) {
    event.preventDefault();
    const problems: string[] = [];
    if (!bank) problems.push('Choose the bank account to pay from');
    if (!chosen.length) problems.push('Pick at least one bill');
    if (problems.length) return setErrors(problems);
    setBusy(true);
    try {
      const run = await createPaymentRun(entity.id, {
        paymentDate,
        paidThroughAccountId: bank,
        bills: chosen.map((b) => ({ billId: b.id })),
        notes: notes.trim() || undefined,
      });
      navigate(`/accounting/payment-runs/${run.id}`);
    } catch (error) {
      setErrors(errorMessages(error));
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit}>
      <PageHeader
        title="New payment run"
        subtitle="Each bill is paid in full (its balance). One payment is made per vendor when the run is paid."
        actions={
          <>
            <Link className="button" to="/accounting/payment-runs">
              Cancel
            </Link>
            <button type="submit" className="primary" disabled={busy}>
              Create run {chosen.length ? `(${formatInr(total)})` : ''}
            </button>
          </>
        }
      />
      <ErrorList errors={[...errors, ...accounts.errors, ...bills.errors]} />
      <section className="card">
        <div className="grid">
          <label>
            Bills due by
            <input type="date" value={dueBy} onChange={(e) => setDueBy(e.target.value)} />
          </label>
          <label>
            Payment date*
            <input
              type="date"
              value={paymentDate}
              onChange={(e) => setPaymentDate(e.target.value)}
            />
          </label>
          <label>
            Pay from*
            <select value={bank} onChange={(e) => setAccountId(e.target.value)}>
              <option value="">Select a bank account</option>
              {(accounts.data ?? []).map((a) => (
                <option key={a.id} value={a.id}>
                  {a.code} {a.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Notes
            <input value={notes} onChange={(e) => setNotes(e.target.value)} />
          </label>
        </div>
      </section>
      <section className="card flush">
        {bills.loading && !bills.data && <Loading />}
        {bills.data && list.length === 0 && (
          <p className="muted pad">No unpaid bills due by then.</p>
        )}
        {list.length > 0 && (
          <table>
            <thead>
              <tr>
                <th aria-label="Pay" />
                <th>Vendor</th>
                <th>Bill#</th>
                <th>Due date</th>
                <th className="num">Balance due</th>
              </tr>
            </thead>
            <tbody>
              {list.map((b) => (
                <tr key={b.id}>
                  <td>
                    <input
                      type="checkbox"
                      aria-label={`Pay ${b.billNo}`}
                      checked={picked[b.id] ?? true}
                      onChange={(e) => setPicked((p) => ({ ...p, [b.id]: e.target.checked }))}
                    />
                  </td>
                  <td>{b.vendorName}</td>
                  <td>
                    <Link to={`/accounting/bills/${b.id}`}>{b.billNo}</Link>
                  </td>
                  <td className={b.displayStatus === 'overdue' ? 'danger' : ''}>
                    {formatDate(b.dueDate)}
                    {b.msmeDueDate && (
                      <span className="small muted"> · MSME {formatDate(b.msmeDueDate)}</span>
                    )}
                  </td>
                  <td className="num">{formatInr(b.balancePaise)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </form>
  );
}
