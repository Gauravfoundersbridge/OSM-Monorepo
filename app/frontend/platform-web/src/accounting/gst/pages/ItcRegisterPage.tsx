import { FormEvent, useState } from 'react';
import { Link } from 'react-router-dom';
import { errorMessages } from '../../../shared/errors';
import { formatDate, formatInr, parseRupees } from '../../../shared/format';
import { Badge, EmptyState, ErrorList, Loading, Modal, PageHeader } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { GstinPeriodBar } from '../components/GstinPeriodBar';
import { ReasonModal } from '../components/ReasonModal';
import { headsFromInputs, ITC_REASONS } from '../gstForm';
import { adjustItc, itcRegister, voidItc } from '../gstApi';
import { ItcReason, ItcRow } from '../gstTypes';
import { useGstinPeriod } from '../useGstinPeriod';

const KIND_LABEL: Record<ItcRow['kind'], string> = {
  bill: 'Bill',
  expense: 'Expense',
  vendor_credit: 'Vendor credit',
  reversal: 'Reversal',
  reclaim: 'Reclaim',
};
const IN2B: Record<
  ItcRow['in2b'],
  { label: string; tone: 'success' | 'warning' | 'danger' | 'neutral' }
> = {
  matched: { label: 'In 2B', tone: 'success' },
  mismatch: { label: '2B differs', tone: 'warning' },
  not_in_2b: { label: 'Not in 2B', tone: 'danger' },
  'n/a': { label: '—', tone: 'neutral' },
};
const DOC_LINK: Partial<Record<ItcRow['kind'], string>> = {
  bill: '/accounting/bills/',
  expense: '/accounting/expenses/',
  vendor_credit: '/accounting/vendor-credits/',
};

/** Spec 3 §8.1 "ITC register": input tax of the month, eligible or not, and its reversals. */
export function ItcRegisterPage(): JSX.Element {
  const gp = useGstinPeriod();
  const data = useAsync(
    async () => (gp.reg ? itcRegister(gp.reg.id, gp.period) : null),
    `itc|${gp.reg?.id}|${gp.period}`,
  );
  const [adding, setAdding] = useState<'reversal' | 'reclaim' | null>(null);
  const [voiding, setVoiding] = useState<ItcRow | null>(null);
  const reg = data.data;

  if (gp.loading) return <Loading />;
  return (
    <>
      <PageHeader
        title="ITC Register"
        subtitle="Input tax credit (ITC): the GST you paid on purchases that reduces the GST you pay. Here by month: what is eligible, blocked, waiting for GSTR-2B, reversed or reclaimed."
        actions={
          gp.reg && (
            <>
              <button type="button" onClick={() => setAdding('reclaim')}>
                Reclaim ITC
              </button>
              <button type="button" className="primary" onClick={() => setAdding('reversal')}>
                Reverse ITC
              </button>
            </>
          )
        }
      />
      <GstinPeriodBar state={gp} />
      <ErrorList errors={[...gp.errors, ...data.errors]} />
      {data.loading && !data.data ? (
        <Loading />
      ) : !reg ? null : (
        <>
          <div className="cards">
            <div className="card stat">
              <span className="muted">Eligible ITC</span>
              <strong>{formatInr(reg.totals.eligiblePaise)}</strong>
              <span className="small muted">bills and expenses, less vendor credits</span>
            </div>
            <div className="card stat">
              <span className="muted">Waiting for GSTR-2B</span>
              <strong>{formatInr(reg.totals.notIn2bPaise)}</strong>
              <span className="small muted">
                {reg.strict ? 'not claimed until the vendor files' : 'claimed anyway (strict off)'}
              </span>
            </div>
            <div className="card stat">
              <span className="muted">Blocked (s.17(5))</span>
              <strong>{formatInr(reg.totals.ineligiblePaise)}</strong>
              <span className="small muted">part of the cost, never claimed</span>
            </div>
            <div className="card stat">
              <span className="muted">Reversed / reclaimed</span>
              <strong>{formatInr(reg.totals.reversedPaise)}</strong>
              <span className="small muted">reclaimed {formatInr(reg.totals.reclaimedPaise)}</span>
            </div>
          </div>
          {!reg.rows.length ? (
            <EmptyState title="No purchases with GST this month" />
          ) : (
            <div className="card flush">
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Kind</th>
                      <th>Document</th>
                      <th>Date</th>
                      <th>Vendor</th>
                      <th className="num">Eligible</th>
                      <th className="num">Blocked</th>
                      <th>GSTR-2B</th>
                      <th>Note</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {reg.rows.map((r) => (
                      <tr
                        key={`${r.kind}|${r.id}`}
                        className={r.status === 'void' ? 'inactive' : undefined}
                      >
                        <td>
                          {KIND_LABEL[r.kind]} {r.status === 'void' && <Badge>Void</Badge>}
                        </td>
                        <td>
                          {DOC_LINK[r.kind] ? (
                            <Link to={`${DOC_LINK[r.kind]}${r.id}`}>{r.documentNo}</Link>
                          ) : (
                            (ITC_REASONS[r.documentNo as ItcReason] ?? r.documentNo)
                          )}
                        </td>
                        <td className="nowrap">{formatDate(r.date)}</td>
                        <td className="clip">{r.party}</td>
                        <td className="num">{formatInr(r.eligiblePaise)}</td>
                        <td className="num">
                          {r.ineligiblePaise ? formatInr(r.ineligiblePaise) : ''}
                        </td>
                        <td>
                          {r.in2b !== 'n/a' && (
                            <Badge tone={IN2B[r.in2b].tone}>{IN2B[r.in2b].label}</Badge>
                          )}
                        </td>
                        <td className="small clip">{r.reason}</td>
                        <td className="row-actions">
                          {r.journalId && (
                            <Link to={`/accounting/journals/${r.journalId}`}>Journal</Link>
                          )}
                          {(r.kind === 'reversal' || r.kind === 'reclaim') &&
                            r.status === 'posted' && (
                              <button
                                type="button"
                                className="link danger"
                                onClick={() => setVoiding(r)}
                              >
                                Void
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
        </>
      )}
      {voiding && (
        <ReasonModal
          title={`Void ${KIND_LABEL[voiding.kind].toLowerCase()}`}
          extra="The journal is reversed. Allowed until that month's GSTR-3B is filed."
          action={(reason) => voidItc(voiding.id, reason)}
          onClose={() => setVoiding(null)}
          onDone={() => {
            setVoiding(null);
            data.reload();
          }}
        />
      )}
      {adding && gp.reg && (
        <AdjustModal
          kind={adding}
          regId={gp.reg.id}
          period={gp.period}
          onClose={() => setAdding(null)}
          onSaved={() => {
            setAdding(null);
            data.reload();
          }}
        />
      )}
    </>
  );
}

function AdjustModal({
  kind,
  regId,
  period,
  onClose,
  onSaved,
}: {
  kind: 'reversal' | 'reclaim';
  regId: string;
  period: string;
  onClose: () => void;
  onSaved: () => void;
}): JSX.Element {
  const [reasonCode, setReasonCode] = useState<ItcReason>(
    kind === 'reversal' ? 'rule_37' : 'rule_37',
  );
  const [reason, setReason] = useState('');
  const [heads, setHeads] = useState({ igst: '', cgst: '', sgst: '', cess: '' });
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    const h = headsFromInputs(heads, parseRupees);
    const problems: string[] = [];
    if (!h) problems.push('Amounts must be numbers in rupees');
    else if (h.igstPaise + h.cgstPaise + h.sgstPaise + h.cessPaise === 0)
      problems.push('Enter the tax to ' + (kind === 'reversal' ? 'reverse' : 'reclaim'));
    if (reason.trim().length < 3)
      problems.push('Write the reason (it shows in the register and the journal)');
    if (problems.length) return setErrors(problems);
    setBusy(true);
    try {
      await adjustItc({
        gstRegistrationId: regId,
        period,
        kind,
        reasonCode,
        reason: reason.trim(),
        ...h!,
      });
      onSaved();
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      title={kind === 'reversal' ? 'Reverse ITC' : 'Reclaim ITC'}
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form="itc-adjust" className="primary" disabled={busy}>
            Post
          </button>
        </>
      }
    >
      <form id="itc-adjust" onSubmit={submit} className="stack">
        <ErrorList errors={errors} />
        <p className="small muted">
          {kind === 'reversal'
            ? 'Takes credit back out (Dr Ineligible input GST, Cr Input GST), e.g. a vendor still unpaid after 180 days. It shows in GSTR-3B table 4B.'
            : 'Claims again credit reversed earlier, e.g. once the vendor is paid (Dr Input GST, Cr Ineligible input GST).'}
        </p>
        <label>
          Reason
          <select value={reasonCode} onChange={(e) => setReasonCode(e.target.value as ItcReason)}>
            {Object.entries(ITC_REASONS).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <div className="pair-even">
          {(['igst', 'cgst', 'sgst', 'cess'] as const).map((h) => (
            <label key={h}>
              {h.toUpperCase()} (₹)
              <input
                className="num"
                inputMode="decimal"
                value={heads[h]}
                onChange={(e) => setHeads({ ...heads, [h]: e.target.value })}
              />
            </label>
          ))}
        </div>
        <label>
          Details
          <textarea
            rows={2}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="e.g. PRB-121 unpaid after 180 days"
          />
        </label>
      </form>
    </Modal>
  );
}
