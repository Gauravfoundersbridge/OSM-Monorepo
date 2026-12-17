import { FormEvent, ReactNode, useState } from 'react';
import { Link } from 'react-router-dom';
import { errorMessages } from '../../../shared/errors';
import { formatDate, formatInr, paiseToInput, parseRupees } from '../../../shared/format';
import { Badge, EmptyState, ErrorList, Loading, PageHeader } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { listBankAccounts } from '../../banking/bankingApi';
import { useEntity } from '../../entityContext';
import { FileModal } from '../components/FileModal';
import { GstinPeriodBar } from '../components/GstinPeriodBar';
import { headsFromInputs, periodLabel, totalHeads } from '../gstForm';
import { getReturn, listReturns, prepareGstr3b } from '../gstApi';
import { GstReturn, Heads, TaxableHeads } from '../gstTypes';
import { useGstinPeriod } from '../useGstinPeriod';

type HeadInputs = Record<'igst' | 'cgst' | 'sgst' | 'cess', string>;
const BLANK: HeadInputs = { igst: '', cgst: '', sgst: '', cess: '' };
const toInputs = (h?: Heads | null): HeadInputs =>
  h
    ? {
        igst: paiseToInput(h.igstPaise),
        cgst: paiseToInput(h.cgstPaise),
        sgst: paiseToInput(h.sgstPaise),
        cess: paiseToInput(h.cessPaise),
      }
    : BLANK;

/** Spec 3 §8.1 "GSTR-3B": the month's tax, input credit, how the credit is used, and the cash to pay. */
export function Gstr3bPage(): JSX.Element {
  const { entity } = useEntity();
  const gp = useGstinPeriod();
  const key = `${entity.id}|gstr3b|${gp.reg?.id}|${gp.period}`;
  const current = useAsync(async () => {
    if (!gp.reg) return null;
    const list = await listReturns(entity.id, gp.reg.id, 'gstr3b');
    const hit = list.find((r) => r.period === gp.period);
    return hit ? getReturn(hit.id) : null;
  }, key);
  const banks = useAsync(() => listBankAccounts(entity.id), `${entity.id}|bank-accounts`);
  const r = current.data;

  if (gp.loading) return <Loading />;
  return (
    <>
      <PageHeader
        title={
          <>
            GSTR-3B{' '}
            {r && (
              <Badge tone={r.status === 'filed' ? 'success' : 'info'}>
                {r.status === 'filed' ? 'Filed' : 'Prepared'}
              </Badge>
            )}
          </>
        }
        subtitle="The monthly summary: tax on sales, input tax credit (ITC), how the credit pays the tax, and the cash to pay."
      />
      <GstinPeriodBar state={gp} />
      <ErrorList errors={[...gp.errors, ...current.errors]} />
      {current.loading && !current.data ? (
        <Loading />
      ) : (
        gp.reg && (
          <Workings
            key={key}
            ret={r}
            regId={gp.reg.id}
            period={gp.period}
            periodText={periodLabel(gp.period, gp.reg.filingFrequency)}
            banks={(banks.data ?? [])
              .filter((b) => b.isActive)
              .map((b) => ({ accountId: b.accountId, name: b.name }))}
            onChange={current.setData}
          />
        )
      )}
    </>
  );
}

function Workings({
  ret,
  regId,
  period,
  periodText,
  banks,
  onChange,
}: {
  ret: GstReturn | null;
  regId: string;
  period: string;
  periodText: string;
  banks: Array<{ accountId: string; name: string }>;
  onChange: (r: GstReturn) => void;
}): JSX.Element {
  const input = ret?.summary.input;
  const result = ret?.summary.result;
  const carried = !!ret?.summary.openingCreditFrom;
  const [opening, setOpening] = useState<HeadInputs>(
    carried ? BLANK : toInputs(input?.openingCredit),
  );
  const [interest, setInterest] = useState<HeadInputs>(toInputs(input?.interest));
  const suggestion = ret?.summary.lateFeeSuggestionPaise;
  const [fee, setFee] = useState<HeadInputs>(
    input
      ? toInputs(input.lateFee)
      : suggestion
        ? {
            ...BLANK,
            cgst: paiseToInput(suggestion.cgstPaise),
            sgst: paiseToInput(suggestion.sgstPaise),
          }
        : BLANK,
  );
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [filing, setFiling] = useState(false);
  const filed = ret?.status === 'filed';

  async function prepare(e?: FormEvent) {
    e?.preventDefault();
    const o = headsFromInputs(opening, parseRupees);
    const i = headsFromInputs(interest, parseRupees);
    const f = headsFromInputs(fee, parseRupees);
    if (!o || !i || !f) return setErrors(['Amounts must be numbers in rupees']);
    setBusy(true);
    setErrors([]);
    try {
      onChange(
        await prepareGstr3b(regId, period, {
          ...(carried ? {} : { openingCredit: o }),
          interest: i,
          lateFee: f,
        }),
      );
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <ErrorList errors={errors} />
      {filed ? (
        <p className="notice">
          Filed on {formatDate(ret!.filedOn)} with ARN <strong>{ret!.arn}</strong>.{' '}
          {ret!.journalId && (
            <>
              Set-off posted:{' '}
              <Link to={`/accounting/journals/${ret!.journalId}`}>see the journal</Link>.
            </>
          )}
        </p>
      ) : (
        <form className="card" onSubmit={prepare}>
          <h3>{ret ? 'Prepare again' : `Prepare GSTR-3B for ${periodText}`}</h3>
          <p className="small muted">
            Books adds up the period&apos;s posted documents. Interest and late fee are what the
            portal shows; the late fee is suggested when the return is late.
          </p>
          <div className="grid">
            {!carried && (
              <HeadFields
                label="Credit ledger balance before this period (from the portal)"
                value={opening}
                onChange={setOpening}
              />
            )}
            <HeadFields label="Interest" value={interest} onChange={setInterest} />
            <HeadFields label="Late fee" value={fee} onChange={setFee} heads={['cgst', 'sgst']} />
          </div>
          {carried && (
            <p className="small muted">
              Opening credit carried from GSTR-3B {ret?.summary.openingCreditFrom}.
            </p>
          )}
          <div className="actions">
            <button type="submit" className={ret ? '' : 'primary'} disabled={busy}>
              {busy ? 'Preparing…' : ret ? 'Prepare again' : 'Prepare GSTR-3B'}
            </button>
            {ret && !filed && (
              <button type="button" className="primary" onClick={() => setFiling(true)}>
                Mark as filed
              </button>
            )}
          </div>
        </form>
      )}
      {!ret || !input || !result ? (
        !filed && (
          <EmptyState title="Not prepared yet">
            <p className="muted">
              Prepare GSTR-1 first if you have not; GSTR-3B uses the same sales.
            </p>
          </EmptyState>
        )
      ) : (
        <>
          {[...result.warnings, ...(ret.summary.notes ?? [])].map((w) => (
            <p key={w} className="notice warning">
              {w}
            </p>
          ))}
          <div className="cards">
            <div className="card stat">
              <span className="muted">Tax on sales</span>
              <strong>{formatInr(totalHeads(result.outwardTax))}</strong>
            </div>
            <div className="card stat">
              <span className="muted">Credit available</span>
              <strong>{formatInr(totalHeads(result.creditAvailable))}</strong>
              <span className="small muted">opening + ITC of the period − reversals</span>
            </div>
            <div className="card stat">
              <span className="muted">Cash to pay</span>
              <strong>{formatInr(result.totalCashPaise)}</strong>
              <span className="small muted">
                tax after credit + reverse charge + interest + fee
              </span>
            </div>
            <div className="card stat">
              <span className="muted">Credit carried forward</span>
              <strong>{formatInr(totalHeads(result.closingCredit))}</strong>
            </div>
          </div>

          <HeadsTable
            title="3.1 Tax on outward and reverse-charge inward supplies"
            taxable
            rows={[
              ['(a) Taxable outward supplies', input.outwardTaxable],
              ['(b) Zero rated (exports, SEZ)', input.outwardZeroRated],
              [
                '(c) Nil rated and exempt',
                {
                  taxablePaise: input.outwardNilExemptPaise,
                  igstPaise: 0,
                  cgstPaise: 0,
                  sgstPaise: 0,
                  cessPaise: 0,
                },
              ],
              ['(d) Inward supplies under reverse charge', input.inwardRcm],
              [
                '(e) Non-GST outward supplies',
                {
                  taxablePaise: input.outwardNonGstPaise,
                  igstPaise: 0,
                  cgstPaise: 0,
                  sgstPaise: 0,
                  cessPaise: 0,
                },
              ],
            ]}
          />
          {!!input.interStateUnregistered.length && (
            <Section title="3.2 Inter-state sales to unregistered persons">
              <table>
                <thead>
                  <tr>
                    <th>Place of supply</th>
                    <th className="num">Taxable</th>
                    <th className="num">IGST</th>
                  </tr>
                </thead>
                <tbody>
                  {input.interStateUnregistered.map((u) => (
                    <tr key={u.placeOfSupply}>
                      <td>{u.placeOfSupply}</td>
                      <td className="num">{formatInr(u.taxablePaise)}</td>
                      <td className="num">{formatInr(u.igstPaise)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Section>
          )}
          <HeadsTable
            title="4 Eligible ITC"
            rows={[
              ['A(1) Import of goods', input.itc.importGoods],
              ['A(2) Import of services', input.itc.importServices],
              ['A(3) Inward supplies under reverse charge', input.itc.rcm],
              ['A(4) From ISD', input.itc.isd],
              ['A(5) All other ITC', input.itc.other],
              ['B(1) Reversed: rules 38, 42, 43, s.17(5)', input.reversals.rules, true],
              ['B(2) Reversed: others', input.reversals.others, true],
              ['C Net ITC available (A − B)', result.netItc],
              ['D(1) Ineligible: s.17(5) (for information)', input.ineligible.section17_5],
            ]}
          />
          {totalHeads(ret.summary.deferredItc) > 0 && (
            <p className="small muted">
              ITC held back until the vendors report the bills in GSTR-2B:{' '}
              {formatInr(totalHeads(ret.summary.deferredItc))}.{' '}
              <Link to="/accounting/gst/gstr2b">Open GSTR-2B matching</Link>
            </p>
          )}
          <Section title="5 Exempt, nil and non-GST inward supplies">
            <p>
              Inter-state {formatInr(input.exemptInward.interPaise)} · Intra-state{' '}
              {formatInr(input.exemptInward.intraPaise)}
            </p>
          </Section>
          <Section title="6.1 Payment of tax">
            <table>
              <thead>
                <tr>
                  <th>Tax</th>
                  <th className="num">Payable</th>
                  <th className="num">Paid by IGST credit</th>
                  <th className="num">By CGST credit</th>
                  <th className="num">By SGST credit</th>
                  <th className="num">By cess credit</th>
                  <th className="num">Cash</th>
                </tr>
              </thead>
              <tbody>
                {result.utilisation.map((u) => (
                  <tr key={u.head}>
                    <td>{u.head.toUpperCase()}</td>
                    <td className="num">{formatInr(u.liabilityPaise)}</td>
                    <td className="num">{formatInr(u.fromIgstPaise)}</td>
                    <td className="num">{formatInr(u.fromCgstPaise)}</td>
                    <td className="num">{formatInr(u.fromSgstPaise)}</td>
                    <td className="num">{formatInr(u.fromCessPaise)}</td>
                    <td className="num">{formatInr(u.cashPaise)}</td>
                  </tr>
                ))}
                <tr>
                  <td colSpan={6}>Reverse-charge tax (always in cash)</td>
                  <td className="num">{formatInr(totalHeads(result.cashForRcm))}</td>
                </tr>
                <tr>
                  <td colSpan={6}>Interest and late fee</td>
                  <td className="num">
                    {formatInr(totalHeads(input.interest) + totalHeads(input.lateFee))}
                  </td>
                </tr>
                <tr className="grand">
                  <td colSpan={6}>Cash to pay</td>
                  <td className="num">{formatInr(result.totalCashPaise)}</td>
                </tr>
              </tbody>
            </table>
            <p className="small muted">
              Credit is used as the law orders it: IGST credit first (IGST, then CGST and SGST),
              CGST credit for CGST then IGST, SGST credit for SGST then IGST; never CGST for SGST.
            </p>
          </Section>
        </>
      )}
      {filing && ret && (
        <FileModal
          title={`Mark GSTR-3B ${periodText} as filed`}
          ret={ret}
          cashPaise={result?.totalCashPaise}
          bankAccounts={banks}
          onClose={() => setFiling(false)}
          onFiled={(saved) => {
            setFiling(false);
            onChange(saved);
          }}
        />
      )}
    </>
  );
}

function HeadFields({
  label,
  value,
  onChange,
  heads = ['igst', 'cgst', 'sgst', 'cess'],
}: {
  label: string;
  value: HeadInputs;
  onChange: (v: HeadInputs) => void;
  heads?: Array<keyof HeadInputs>;
}): JSX.Element {
  return (
    <fieldset>
      <legend>{label}</legend>
      <div className="pair-even">
        {heads.map((h) => (
          <label key={h}>
            {h.toUpperCase()} (₹)
            <input
              className="num"
              inputMode="decimal"
              value={value[h]}
              onChange={(e) => onChange({ ...value, [h]: e.target.value })}
            />
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }): JSX.Element {
  return (
    <div className="card">
      <h3>{title}</h3>
      <div className="table-wrap">{children}</div>
    </div>
  );
}

function HeadsTable({
  title,
  rows,
  taxable,
}: {
  title: string;
  rows: Array<[string, Heads | TaxableHeads, boolean?]>;
  taxable?: boolean;
}): JSX.Element {
  return (
    <Section title={title}>
      <table>
        <thead>
          <tr>
            <th>Nature</th>
            {taxable && <th className="num">Taxable</th>}
            <th className="num">IGST</th>
            <th className="num">CGST</th>
            <th className="num">SGST</th>
            <th className="num">Cess</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([label, h, minus]) => (
            <tr key={label}>
              <td>{label}</td>
              {taxable && (
                <td className="num">{formatInr((h as TaxableHeads).taxablePaise ?? 0)}</td>
              )}
              {(['igstPaise', 'cgstPaise', 'sgstPaise', 'cessPaise'] as const).map((k) => (
                <td key={k} className="num">
                  {minus && h[k] ? '−' : ''}
                  {formatInr(h[k])}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </Section>
  );
}
