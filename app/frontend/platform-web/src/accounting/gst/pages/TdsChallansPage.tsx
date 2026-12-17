import { FormEvent, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { errorMessages } from '../../../shared/errors';
import { formatDate, formatInr, parseRupees, todayIso } from '../../../shared/format';
import { Badge, EmptyState, ErrorList, Loading, Modal, PageHeader } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { listBankAccounts } from '../../banking/bankingApi';
import { useEntity } from '../../entityContext';
import { ReasonModal } from '../components/ReasonModal';
import { fyOf, fyOptions, QUARTER_LABELS } from '../gstForm';
import { createChallan, listChallans, tdsPayable, voidChallan } from '../gstApi';
import { TdsChallan, TdsPayableRow } from '../gstTypes';

/** Spec 3 §8.2 "challans": TDS deducted is paid to the government; each challan pays deductions. */
export function TdsChallansPage(): JSX.Element {
  const { entity } = useEntity();
  const [fy, setFy] = useState(fyOf(todayIso()));
  const payable = useAsync(() => tdsPayable(entity.id, fy), `${entity.id}|tds-payable|${fy}`);
  const challans = useAsync(() => listChallans(entity.id, fy), `${entity.id}|challans|${fy}`);
  const [paying, setPaying] = useState<string | null>(null);
  const [voiding, setVoiding] = useState<TdsChallan | null>(null);
  const rows = payable.data ?? [];
  const unpaid = rows.filter((r) => !r.challanId);
  const bySection = useMemo(() => {
    const m = new Map<string, TdsPayableRow[]>();
    for (const r of unpaid) m.set(r.section, [...(m.get(r.section) ?? []), r]);
    return [...m.entries()];
  }, [unpaid]);
  const reload = () => {
    payable.reload();
    challans.reload();
  };

  return (
    <>
      <PageHeader
        title="TDS Challans"
        subtitle="TDS you deducted from vendors is paid to the government by the 7th of the next month (March by 30 April) with a challan. Record each challan and the deductions it pays."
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
      <ErrorList errors={[...payable.errors, ...challans.errors]} />
      <h2>To pay</h2>
      {payable.loading && !payable.data ? (
        <Loading />
      ) : !unpaid.length ? (
        <EmptyState title="Every deduction is paid" />
      ) : (
        bySection.map(([section, list]) => (
          <div key={section} className="card">
            <div className="section-head">
              <h3>Section {section}</h3>
              <span className="muted">
                {list.length} deduction{list.length === 1 ? '' : 's'} ·{' '}
                {formatInr(list.reduce((t, r) => t + r.tdsPaise, 0))}
              </span>
              <button type="button" className="primary" onClick={() => setPaying(section)}>
                Record challan
              </button>
            </div>
            <DeductionTable rows={list} />
          </div>
        ))
      )}
      <h2>Challans</h2>
      {challans.loading && !challans.data ? (
        <Loading />
      ) : !(challans.data ?? []).length ? (
        <EmptyState title="No challans this year" />
      ) : (
        <div className="card flush">
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>BSR / date / serial</th>
                  <th>Section</th>
                  <th>Quarter</th>
                  <th className="num">Tax</th>
                  <th className="num">Interest + fee</th>
                  <th className="num">Total</th>
                  <th className="num">Allocated</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {(challans.data ?? []).map((c) => (
                  <tr key={c.id} className={c.status === 'void' ? 'inactive' : undefined}>
                    <td>
                      {c.bsrCode} / {formatDate(c.challanDate)} / {c.challanSerial}{' '}
                      {c.status === 'void' && <Badge>Void</Badge>}
                    </td>
                    <td>{c.section}</td>
                    <td>{QUARTER_LABELS[c.quarter]}</td>
                    <td className="num">
                      {formatInr(c.taxPaise + c.surchargePaise + c.cessPaise)}
                    </td>
                    <td className="num">
                      {formatInr(c.interestPaise + c.feePaise + c.otherPaise)}
                    </td>
                    <td className="num">{formatInr(c.totalPaise)}</td>
                    <td className="num">
                      {formatInr(c.allocatedPaise)}
                      <div className="small muted">{c.deductions} deductions</div>
                    </td>
                    <td className="row-actions">
                      {c.journalId && (
                        <Link to={`/accounting/journals/${c.journalId}`}>Journal</Link>
                      )}
                      {c.status === 'active' && (
                        <button type="button" className="link danger" onClick={() => setVoiding(c)}>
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
      {paying && (
        <ChallanModal
          section={paying}
          rows={unpaid.filter((r) => r.section === paying)}
          onClose={() => setPaying(null)}
          onSaved={() => {
            setPaying(null);
            reload();
          }}
        />
      )}
      {voiding && (
        <ReasonModal
          title="Void challan"
          extra="Its deductions become unpaid again and the payment journal is reversed."
          action={(reason) => voidChallan(voiding.id, reason)}
          onClose={() => setVoiding(null)}
          onDone={() => {
            setVoiding(null);
            reload();
          }}
        />
      )}
    </>
  );
}

function DeductionTable({
  rows,
  picked,
  onPick,
}: {
  rows: TdsPayableRow[];
  picked?: Set<string>;
  onPick?: (id: string, on: boolean) => void;
}): JSX.Element {
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            {onPick && <th />}
            <th>Date</th>
            <th>Deductee</th>
            <th>PAN</th>
            <th>Reference</th>
            <th className="num">Paid / credited</th>
            <th className="num">Rate</th>
            <th className="num">TDS</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              {onPick && (
                <td className="center">
                  <input
                    type="checkbox"
                    aria-label={`Pay ${r.deducteeName} ${r.txnDate}`}
                    checked={picked?.has(r.id) ?? false}
                    onChange={(e) => onPick(r.id, e.target.checked)}
                  />
                </td>
              )}
              <td className="nowrap">{formatDate(r.txnDate)}</td>
              <td>{r.deducteeName}</td>
              <td className="small">{r.pan ?? <span className="off">missing</span>}</td>
              <td className="small">{r.reference ?? '—'}</td>
              <td className="num">{formatInr(r.basePaise)}</td>
              <td className="num">{r.rateBp / 100}%</td>
              <td className="num">{formatInr(r.tdsPaise)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ChallanModal({
  section,
  rows,
  onClose,
  onSaved,
}: {
  section: string;
  rows: TdsPayableRow[];
  onClose: () => void;
  onSaved: () => void;
}): JSX.Element {
  const { entity } = useEntity();
  const banks = useAsync(() => listBankAccounts(entity.id), `${entity.id}|bank-accounts`);
  // One challan pays one quarter: start with the oldest quarter's deductions.
  const firstQuarter = rows[0] ? `${rows[0].fy}Q${rows[0].quarter}` : '';
  const [picked, setPicked] = useState(
    new Set(rows.filter((r) => `${r.fy}Q${r.quarter}` === firstQuarter).map((r) => r.id)),
  );
  const total = rows.filter((r) => picked.has(r.id)).reduce((t, r) => t + r.tdsPaise, 0);
  const [tax, setTax] = useState('');
  const [interest, setInterest] = useState('');
  const [fee, setFee] = useState('');
  const [date, setDate] = useState(todayIso());
  const [bsr, setBsr] = useState('');
  const [serial, setSerial] = useState('');
  const [bank, setBank] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const bankList = (banks.data ?? []).filter((b) => b.isActive);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const taxPaise = tax.trim() ? parseRupees(tax) : total;
    const interestPaise = interest.trim() ? parseRupees(interest) : 0;
    const feePaise = fee.trim() ? parseRupees(fee) : 0;
    const problems: string[] = [];
    if (taxPaise === null || interestPaise === null || feePaise === null)
      problems.push('Amounts must be numbers in rupees');
    if (!/^\d{7}$/.test(bsr))
      problems.push('BSR code is the 7 digits of the bank branch on the challan');
    if (!/^\d{1,5}$/.test(serial)) problems.push('Challan serial number is up to 5 digits');
    if (!picked.size) problems.push('Choose the deductions this challan pays');
    if (problems.length) return setErrors(problems);
    setBusy(true);
    try {
      await createChallan({
        entityId: entity.id,
        section,
        taxPaise: taxPaise!,
        interestPaise: interestPaise!,
        feePaise: feePaise!,
        challanDate: date,
        bsrCode: bsr,
        challanSerial: serial,
        ...(bank ? { paidFromAccountId: bank } : {}),
        deductionIds: [...picked],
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
      title={`Challan for section ${section}`}
      onClose={onClose}
      wide
      footer={
        <>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form="challan" className="primary" disabled={busy}>
            Save challan
          </button>
        </>
      }
    >
      <form id="challan" onSubmit={submit} className="stack">
        <ErrorList errors={errors} />
        <p className="small muted">
          Pay on the income-tax portal (e-Pay Tax, challan ITNS 281, minor head 200), then copy the
          details from the challan receipt.
        </p>
        <DeductionTable
          rows={rows}
          picked={picked}
          onPick={(id, on) => {
            const next = new Set(picked);
            if (on) next.add(id);
            else next.delete(id);
            setPicked(next);
          }}
        />
        <p>
          Chosen: <strong>{formatInr(total)}</strong> of TDS
        </p>
        <div className="grid">
          <label>
            Tax paid (₹)
            <input
              className="num"
              inputMode="decimal"
              value={tax}
              onChange={(e) => setTax(e.target.value)}
              placeholder={(total / 100).toFixed(2)}
            />
          </label>
          <label>
            Interest (₹)
            <input
              className="num"
              inputMode="decimal"
              value={interest}
              onChange={(e) => setInterest(e.target.value)}
            />
          </label>
          <label>
            Late fee (₹)
            <input
              className="num"
              inputMode="decimal"
              value={fee}
              onChange={(e) => setFee(e.target.value)}
            />
          </label>
        </div>
        <div className="grid">
          <label>
            Date of deposit
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </label>
          <label>
            BSR code
            <input
              value={bsr}
              onChange={(e) => setBsr(e.target.value.trim())}
              placeholder="7 digits"
            />
          </label>
          <label>
            Challan serial
            <input
              value={serial}
              onChange={(e) => setSerial(e.target.value.trim())}
              placeholder="up to 5 digits"
            />
          </label>
        </div>
        <label>
          Paid from (posts the payment; leave empty if the bank line will be matched in Banking)
          <select value={bank} onChange={(e) => setBank(e.target.value)}>
            <option value="">Do not post a payment</option>
            {bankList.map((b) => (
              <option key={b.id} value={b.accountId}>
                {b.name}
              </option>
            ))}
          </select>
        </label>
      </form>
    </Modal>
  );
}
