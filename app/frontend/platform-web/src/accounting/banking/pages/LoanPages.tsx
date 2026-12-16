import { FormEvent, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { errorMessages } from '../../../shared/errors';
import { formatDate, formatInr } from '../../../shared/format';
import { Badge, EmptyState, ErrorList, Loading, PageHeader } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { useEntity } from '../../entityContext';
import { createLoan, getLoan, listBankAccounts, listLoans, previewLoan } from '../bankingApi';
import { addDays, blankLoan, buildLoan, LoanFormState } from '../bankingForm';
import { LoanInstallment, LoanPreview } from '../bankingTypes';

/** Loans and EMIs: each loan's schedule, what is paid and what is still owed. */
export function LoansPage(): JSX.Element {
  const { entity } = useEntity();
  const loans = useAsync(() => listLoans(entity.id), `${entity.id}|loans`);
  return (
    <>
      <PageHeader
        title="Loans and EMIs"
        subtitle="Term loans paid by EMI. Each EMI line on the statement is split into principal and interest by the schedule."
        actions={
          <Link className="button primary" to="/accounting/loans/new">
            + New loan
          </Link>
        }
      />
      <ErrorList errors={loans.errors} />
      {loans.loading && !loans.data && <Loading />}
      {loans.data && !loans.data.length && (
        <EmptyState title="No loans yet">
          <p>Add a loan with its amount, interest rate, tenure and first EMI date.</p>
        </EmptyState>
      )}
      {!!loans.data?.length && (
        <section className="card flush">
          <table>
            <thead>
              <tr>
                <th>Loan</th>
                <th>Lender</th>
                <th className="num">Amount</th>
                <th className="num">Rate</th>
                <th className="num">EMI</th>
                <th>Paid</th>
                <th className="num">Principal owed</th>
                <th>Next EMI</th>
              </tr>
            </thead>
            <tbody>
              {loans.data.map((l) => (
                <tr key={l.id} className={l.status === 'closed' ? 'inactive' : ''}>
                  <td>
                    <Link to={`/accounting/loans/${l.id}`}>{l.name}</Link>{' '}
                    {l.status === 'closed' && <Badge tone="success">Closed</Badge>}
                  </td>
                  <td>{l.lender ?? ''}</td>
                  <td className="num">{formatInr(l.principalPaise)}</td>
                  <td className="num">{(l.annualRateBp / 100).toFixed(2)}%</td>
                  <td className="num">{formatInr(l.emiPaise)}</td>
                  <td>
                    {l.paidCount} of {l.tenureMonths}
                  </td>
                  <td className="num">{formatInr(l.outstandingPrincipalPaise)}</td>
                  <td>{l.nextDue ? formatDate(l.nextDue.dueDate) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </>
  );
}

export function LoanFormPage(): JSX.Element {
  const { entity } = useEntity();
  const navigate = useNavigate();
  const banks = useAsync(() => listBankAccounts(entity.id), `${entity.id}|bank-accounts`);
  const [form, setForm] = useState<LoanFormState>(() => blankLoan(''));
  const [preview, setPreview] = useState<LoanPreview | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof LoanFormState>(key: K, value: LoanFormState[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  // The schedule as the service will make it, refreshed as the terms are typed.
  useEffect(() => {
    const built = buildLoan({ ...form, name: form.name || 'Preview', recordDisbursement: false });
    if (!built.input) return setPreview(null);
    let active = true;
    const timer = setTimeout(() => {
      previewLoan(entity.id, built.input!)
        .then((p) => active && setPreview(p))
        .catch(() => active && setPreview(null));
    }, 300);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [entity.id, form]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const built = buildLoan(form);
    if (!built.input) return setErrors(built.problems);
    setBusy(true);
    try {
      const loan = await createLoan(entity.id, built.input);
      navigate(`/accounting/loans/${loan.id}`);
    } catch (error) {
      setErrors(errorMessages(error));
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit}>
      <PageHeader
        title="New loan"
        subtitle="Books makes a ledger account for it under Long-term borrowings and works out the EMI schedule."
        actions={
          <>
            <Link className="button" to="/accounting/loans">
              Cancel
            </Link>
            <button type="submit" className="primary" disabled={busy}>
              Save loan
            </button>
          </>
        }
      />
      <ErrorList errors={errors} />
      <section className="card">
        <div className="grid">
          <label>
            Loan name
            <input
              value={form.name}
              placeholder="HDFC term loan 998877"
              onChange={(e) => set('name', e.target.value)}
            />
          </label>
          <label>
            Lender
            <input
              value={form.lender}
              placeholder="HDFC Bank"
              onChange={(e) => set('lender', e.target.value)}
            />
          </label>
          <label>
            Loan amount (₹)
            <input
              className="num"
              inputMode="decimal"
              value={form.principal}
              onChange={(e) => set('principal', e.target.value)}
            />
          </label>
          <label>
            Interest rate (% a year)
            <input
              className="num"
              inputMode="decimal"
              value={form.rate}
              onChange={(e) => set('rate', e.target.value)}
            />
          </label>
          <label>
            Tenure (months)
            <input
              className="num"
              inputMode="numeric"
              value={form.tenure}
              onChange={(e) => set('tenure', e.target.value)}
            />
          </label>
          <label>
            First EMI date
            <input
              type="date"
              value={form.firstEmiDate}
              onChange={(e) => set('firstEmiDate', e.target.value)}
            />
          </label>
          <label>
            EMI (₹)
            <input
              className="num"
              inputMode="decimal"
              value={form.emi}
              placeholder={preview ? String(preview.emiPaise / 100) : 'Worked out'}
              onChange={(e) => set('emi', e.target.value)}
            />
            <span className="small muted">
              Leave empty to work it out; type the bank&apos;s figure if it differs.
            </span>
          </label>
          <label>
            EMIs paid from
            <select
              value={form.bankAccountId}
              onChange={(e) => set('bankAccountId', e.target.value)}
            >
              <option value="">Choose a bank account</option>
              {banks.data?.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label className="inline">
          <input
            type="checkbox"
            checked={form.recordDisbursement}
            onChange={(e) => {
              set('recordDisbursement', e.target.checked);
              if (e.target.checked && !form.disbursedOn && form.firstEmiDate)
                set('disbursedOn', addDays(form.firstEmiDate, -30));
            }}
          />
          Record the loan money received now (Dr bank, Cr the loan)
        </label>
        {form.recordDisbursement && (
          <label>
            Received on
            <input
              type="date"
              value={form.disbursedOn}
              onChange={(e) => set('disbursedOn', e.target.value)}
            />
            <span className="small muted">
              Leave this off if the money came before your books started (it is then in the opening
              balances) or you will match its statement line instead.
            </span>
          </label>
        )}
        <label>
          Notes
          <input value={form.notes} onChange={(e) => set('notes', e.target.value)} />
        </label>
      </section>
      {preview && (
        <section className="card flush">
          <h3 className="pad">
            Schedule: EMI {formatInr(preview.emiPaise)} × {preview.installments.length}
          </h3>
          <Schedule rows={preview.installments} />
        </section>
      )}
    </form>
  );
}

export function LoanDetailPage(): JSX.Element {
  const { id = '' } = useParams();
  const data = useAsync(() => getLoan(id), `loan|${id}`);
  if (data.loading && !data.data) return <Loading />;
  if (!data.data) return <ErrorList errors={data.errors} />;
  const l = data.data;
  return (
    <>
      <PageHeader
        title={
          <>
            {l.name}{' '}
            {l.status === 'closed' ? (
              <Badge tone="success">Closed</Badge>
            ) : (
              <Badge tone="info">Active</Badge>
            )}
          </>
        }
        subtitle={`${l.lender ?? ''} · ${formatInr(l.principalPaise)} at ${(l.annualRateBp / 100).toFixed(2)}% for ${l.tenureMonths} months`}
        actions={
          <Link className="button" to="/accounting/loans">
            Back
          </Link>
        }
      />
      <div className="cards">
        <div className="card stat">
          <span className="muted">EMI</span>
          <strong>{formatInr(l.emiPaise)}</strong>
        </div>
        <div className="card stat">
          <span className="muted">Paid</span>
          <strong>
            {l.paidCount} of {l.tenureMonths}
          </strong>
        </div>
        <div className="card stat">
          <span className="muted">Principal still owed</span>
          <strong>{formatInr(l.outstandingPrincipalPaise)}</strong>
        </div>
        <div className="card stat">
          <span className="muted">Interest paid so far</span>
          <strong>{formatInr(l.interestPaidPaise)}</strong>
        </div>
      </div>
      <section className="card details">
        <dl>
          <dt>Loan account</dt>
          <dd>{l.loanAccountName}</dd>
          <dt>Interest to</dt>
          <dd>{l.interestAccountName}</dd>
          <dt>EMIs paid from</dt>
          <dd>{l.bankAccountName ?? '—'}</dd>
          <dt>Loan received</dt>
          <dd>
            {l.disbursementJournalId ? (
              <Link to={`/accounting/journals/${l.disbursementJournalId}`}>
                {formatDate(l.disbursedOn)}
              </Link>
            ) : (
              'Not recorded here'
            )}
          </dd>
          {l.notes && (
            <>
              <dt>Notes</dt>
              <dd>{l.notes}</dd>
            </>
          )}
        </dl>
      </section>
      <section className="card flush">
        <h3 className="pad">Schedule</h3>
        <Schedule rows={l.installments} />
      </section>
    </>
  );
}

function Schedule({ rows }: { rows: LoanInstallment[] }): JSX.Element {
  return (
    <table>
      <thead>
        <tr>
          <th className="num">No.</th>
          <th>Due</th>
          <th className="num">EMI</th>
          <th className="num">Principal</th>
          <th className="num">Interest</th>
          <th className="num">Owed after</th>
          <th>Status</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.installmentNo}>
            <td className="num">{r.installmentNo}</td>
            <td>{formatDate(r.dueDate)}</td>
            <td className="num">{formatInr(r.emiPaise)}</td>
            <td className="num">{formatInr(r.principalPaise)}</td>
            <td className="num">{formatInr(r.interestPaise)}</td>
            <td className="num">{formatInr(r.balanceAfterPaise)}</td>
            <td>
              {r.status === 'paid' ? (
                <>
                  <Badge tone="success">Paid</Badge>{' '}
                  {r.journalId && (
                    <Link className="small" to={`/accounting/journals/${r.journalId}`}>
                      {formatDate(r.paidOn)}
                    </Link>
                  )}
                </>
              ) : r.status === 'due' ? (
                <Badge>Due</Badge>
              ) : null}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
