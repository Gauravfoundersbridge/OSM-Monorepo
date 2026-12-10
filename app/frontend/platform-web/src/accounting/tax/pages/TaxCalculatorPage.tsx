import { FormEvent, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { errorMessages } from '../../../shared/errors';
import { formatInr, todayIso } from '../../../shared/format';
import { Badge, EmptyState, ErrorList, Loading, PageHeader, Tabs } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { useEntity } from '../../entityContext';
import { DeducteeFields } from '../components/DeducteeFields';
import { TdsResultPanel } from '../components/TdsResultPanel';
import { blankDeductee, deducteeInput, DeducteeForm } from '../deductee';
import { blankGstRow, GstRow, gstLinesFrom } from '../gstLines';
import { computeGst, computeTds, listGstRegistrations, listTaxRates, tdsSections } from '../taxApi';
import {
  formatPercent,
  GSTR1_TABLE_LABELS,
  POSTING_HEAD_LABELS,
  STATE_NAMES,
  TREATMENT_LABELS,
} from '../taxLabels';
import { GstComputation, GstDirection, GstTreatment, TdsComputation } from '../taxTypes';

type Mode = 'gst' | 'tds';

/**
 * Try the tax engine: GST on a sale or purchase, or TDS on a vendor payment. Nothing is
 * saved; invoices (B3) and bills (B4) will use the same calculation.
 */
export function TaxCalculatorPage(): JSX.Element {
  const [params, setParams] = useSearchParams();
  const mode: Mode = params.get('mode') === 'tds' ? 'tds' : 'gst';
  return (
    <>
      <PageHeader
        title="Tax Calculator"
        subtitle="See exactly what tax applies before invoices and bills use it. Nothing here is saved."
      />
      <Tabs
        items={[
          { value: 'gst', label: 'GST on a sale or purchase' },
          { value: 'tds', label: 'TDS on a vendor payment' },
        ]}
        value={mode}
        onChange={(m) => setParams(m === 'gst' ? {} : { mode: m }, { replace: true })}
      />
      {mode === 'gst' ? <GstCalculator /> : <TdsCalculator />}
    </>
  );
}

// ---------------------------------------------------------------- GST

function GstCalculator(): JSX.Element {
  const { entity } = useEntity();
  const setup = useAsync(async () => {
    const [registrations, rates] = await Promise.all([
      listGstRegistrations(entity.id),
      listTaxRates(entity.id),
    ]);
    return { registrations: registrations.filter((r) => r.isActive), rates };
  }, entity.id);
  const [form, setForm] = useState({
    registrationId: '',
    date: todayIso(),
    direction: 'sale' as GstDirection,
    treatment: 'b2c' as GstTreatment,
    counterpartyGstin: '',
    placeOfSupply: '',
    reverseCharge: false,
  });
  const [rows, setRows] = useState<GstRow[]>(() => [blankGstRow()]);
  const [result, setResult] = useState<GstComputation | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  if (setup.loading && !setup.data) return <Loading />;
  if (setup.errors.length) return <ErrorList errors={setup.errors} />;
  const registrations = setup.data?.registrations ?? [];
  const rates = setup.data?.rates ?? [];
  if (registrations.length === 0)
    return (
      <EmptyState title="Add a GST registration first">
        <p className="muted">
          GST is worked out from the company&apos;s GSTIN.{' '}
          <Link to="/accounting/tax/gst">Add a GSTIN</Link>.
        </p>
      </EmptyState>
    );

  const registration =
    registrations.find((r) => r.id === form.registrationId) ??
    registrations.find((r) => r.isPrimary) ??
    registrations[0];
  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) => {
    setResult(null);
    setForm((f) => ({ ...f, [key]: value }));
  };
  const setRow = (key: number, change: Partial<GstRow>) => {
    setResult(null);
    setRows((list) => list.map((r) => (r.key === key ? { ...r, ...change } : r)));
  };
  const exporting = form.treatment.startsWith('export');
  const purchase = form.direction === 'purchase';

  async function submit(event: FormEvent) {
    event.preventDefault();
    const { lines, problems } = gstLinesFrom(rows);
    setErrors(problems);
    if (problems.length) return;
    setBusy(true);
    try {
      setResult(
        await computeGst({
          entityId: entity.id,
          gstRegistrationId: registration.id,
          date: form.date,
          direction: form.direction,
          treatment: form.treatment,
          counterpartyGstin: form.counterpartyGstin.trim().toUpperCase() || undefined,
          placeOfSupply: exporting ? undefined : form.placeOfSupply || undefined,
          reverseCharge: form.reverseCharge || undefined,
          lines,
        }),
      );
    } catch (error) {
      setErrors(errorMessages(error));
      setResult(null);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit}>
      <section className="card">
        <div className="grid">
          <label>
            Our GSTIN
            <select value={registration.id} onChange={(e) => set('registrationId', e.target.value)}>
              {registrations.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.gstin} ({r.stateCode})
                </option>
              ))}
            </select>
          </label>
          <label>
            Document date
            <input
              type="date"
              value={form.date}
              onChange={(e) => e.target.value && set('date', e.target.value)}
            />
          </label>
          <label>
            This is a
            <select
              value={form.direction}
              onChange={(e) => set('direction', e.target.value as GstDirection)}
            >
              <option value="sale">Sale (invoice)</option>
              <option value="purchase">Purchase (bill)</option>
            </select>
          </label>
          <label>
            {purchase ? 'Vendor' : 'Customer'}
            <select
              value={form.treatment}
              onChange={(e) => set('treatment', e.target.value as GstTreatment)}
            >
              {(purchase
                ? (['b2b', 'b2c'] as GstTreatment[])
                : (Object.keys(TREATMENT_LABELS) as GstTreatment[])
              ).map((t) => (
                <option key={t} value={t}>
                  {purchase && t === 'b2b'
                    ? 'Registered vendor'
                    : purchase && t === 'b2c'
                      ? 'Unregistered vendor'
                      : TREATMENT_LABELS[t]}
                </option>
              ))}
            </select>
          </label>
          <label>
            {purchase ? 'Vendor' : 'Customer'} GSTIN
            <input
              maxLength={15}
              value={form.counterpartyGstin}
              placeholder={form.treatment === 'b2c' ? 'Not needed' : '07AAPFU0939F1ZX'}
              onChange={(e) => set('counterpartyGstin', e.target.value.toUpperCase())}
            />
          </label>
          <label>
            Place of supply
            <select
              value={exporting ? '96' : form.placeOfSupply}
              disabled={exporting}
              onChange={(e) => set('placeOfSupply', e.target.value)}
            >
              <option value="">
                Automatic (
                {form.counterpartyGstin.length >= 2 ? 'customer GSTIN state' : 'our state'})
              </option>
              {Object.entries(STATE_NAMES).map(([code, name]) => (
                <option key={code} value={code}>
                  {code} · {name}
                </option>
              ))}
            </select>
          </label>
          <label className="inline">
            <input
              type="checkbox"
              checked={form.reverseCharge}
              onChange={(e) => set('reverseCharge', e.target.checked)}
            />
            Reverse charge (recipient pays the GST)
          </label>
        </div>
      </section>

      <section className="card flush">
        <table className="lines">
          <thead>
            <tr>
              <th>Item or service</th>
              <th>HSN / SAC</th>
              <th>Service?</th>
              <th className="num">Qty</th>
              <th className="num">Price ₹</th>
              <th className="num">Discount ₹</th>
              <th>Tax</th>
              {purchase && <th>No ITC (17(5))</th>}
              <th aria-label="Remove" />
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => (
              <tr key={row.key}>
                <td>
                  <input
                    aria-label={`Description for line ${i + 1}`}
                    value={row.description}
                    onChange={(e) => setRow(row.key, { description: e.target.value })}
                  />
                </td>
                <td>
                  <input
                    aria-label={`HSN for line ${i + 1}`}
                    inputMode="numeric"
                    maxLength={8}
                    value={row.hsnSac}
                    onChange={(e) => setRow(row.key, { hsnSac: e.target.value })}
                  />
                </td>
                <td className="center">
                  <input
                    type="checkbox"
                    aria-label={`Service line ${i + 1}`}
                    checked={row.isService}
                    onChange={(e) => setRow(row.key, { isService: e.target.checked })}
                  />
                </td>
                <td>
                  <input
                    aria-label={`Quantity for line ${i + 1}`}
                    className="num"
                    inputMode="decimal"
                    value={row.quantity}
                    onChange={(e) => setRow(row.key, { quantity: e.target.value })}
                  />
                </td>
                <td>
                  <input
                    aria-label={`Price for line ${i + 1}`}
                    className="num"
                    inputMode="decimal"
                    value={row.price}
                    onChange={(e) => setRow(row.key, { price: e.target.value })}
                  />
                </td>
                <td>
                  <input
                    aria-label={`Discount for line ${i + 1}`}
                    className="num"
                    inputMode="decimal"
                    value={row.discount}
                    onChange={(e) => setRow(row.key, { discount: e.target.value })}
                  />
                </td>
                <td>
                  <select
                    aria-label={`Tax for line ${i + 1}`}
                    value={row.taxCode}
                    onChange={(e) => setRow(row.key, { taxCode: e.target.value })}
                  >
                    {rates.map((r) => (
                      <option key={r.id} value={r.code}>
                        {r.name}
                      </option>
                    ))}
                  </select>
                </td>
                {purchase && (
                  <td className="center">
                    <input
                      type="checkbox"
                      aria-label={`Blocked credit line ${i + 1}`}
                      checked={row.itcBlocked}
                      onChange={(e) => setRow(row.key, { itcBlocked: e.target.checked })}
                    />
                  </td>
                )}
                <td>
                  {rows.length > 1 && (
                    <button
                      type="button"
                      className="icon"
                      aria-label={`Remove line ${i + 1}`}
                      onClick={() => setRows((list) => list.filter((r) => r.key !== row.key))}
                    >
                      ×
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="pad actions">
          <button type="button" onClick={() => setRows((list) => [...list, blankGstRow()])}>
            + Add line
          </button>
          <button type="submit" className="primary" disabled={busy}>
            {busy ? 'Working…' : 'Calculate GST'}
          </button>
        </div>
      </section>
      <ErrorList errors={errors} />
      {result && <GstResultPanel result={result} />}
    </form>
  );
}

function GstResultPanel({ result }: { result: GstComputation }): JSX.Element {
  const t = result.totals;
  const accountName = (key: string) => {
    const account = result.accounts.find((a) => a.systemKey === key);
    return account?.code ? `${account.code} · ${account.name}` : key;
  };
  return (
    <section className="card" aria-label="GST result">
      <div className="group-head">
        <h2>
          Total {formatInr(t.totalPaise)}{' '}
          {result.ok ? <Badge tone="success">OK</Badge> : <Badge tone="danger">Needs fixing</Badge>}
        </h2>
        <span className="muted">
          {result.supplyType === 'intra' ? 'Within the state: CGST + SGST' : 'Inter-state: IGST'} ·
          place of supply {result.placeOfSupply} {STATE_NAMES[result.placeOfSupply] ?? ''}
        </span>
      </div>
      {result.issues.length > 0 && (
        <div className={result.ok ? 'notice warning' : 'notice'} role="alert">
          <ul>
            {result.issues.map((issue, i) => (
              <li key={i} className={issue.level === 'error' ? 'danger' : ''}>
                {issue.line ? `Line ${issue.line}: ` : ''}
                {issue.message}
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="cards">
        <Stat label="Taxable value" value={t.taxablePaise} />
        {t.cgstPaise > 0 && <Stat label="CGST" value={t.cgstPaise} />}
        {t.sgstPaise > 0 && <Stat label="SGST" value={t.sgstPaise} />}
        {t.igstPaise > 0 && <Stat label="IGST" value={t.igstPaise} />}
        {t.cessPaise > 0 && <Stat label="Cess" value={t.cessPaise} />}
        {t.roundOffPaise !== 0 && <Stat label="Round off" value={t.roundOffPaise} />}
        {t.itcPaise > 0 && <Stat label="Input tax credit" value={t.itcPaise} />}
      </div>
      <ul className="facts">
        {result.zeroRated && <li>Zero-rated supply: no tax charged (under LUT).</li>}
        {result.reverseCharge && (
          <li>
            Reverse charge: GST of {formatInr(t.taxPaise)} is paid by the recipient, not added to
            the total.
          </li>
        )}
        {result.gstr1Table && (
          <li>GSTR-1: table {GSTR1_TABLE_LABELS[result.gstr1Table] ?? result.gstr1Table}</li>
        )}
        <li>E-invoice: {result.einvoiceRequired ? <strong>needed</strong> : 'not needed'}</li>
        <li>
          E-way bill:{' '}
          {result.ewayBillRequired ? <strong>needed (goods above ₹50,000)</strong> : 'not needed'}
        </li>
      </ul>
      <table>
        <thead>
          <tr>
            <th>Line</th>
            <th>HSN</th>
            <th>Tax</th>
            <th className="num">Taxable</th>
            <th className="num">CGST</th>
            <th className="num">SGST</th>
            <th className="num">IGST</th>
            <th className="num">Cess</th>
            <th className="num">Line total</th>
          </tr>
        </thead>
        <tbody>
          {result.lines.map((line) => (
            <tr key={line.index}>
              <td>{line.index}</td>
              <td>{line.hsnSac ?? ''}</td>
              <td>
                {line.rateCode} {line.kind === 'gst' ? `(${formatPercent(line.rateBp)})` : ''}
              </td>
              <td className="num">{formatInr(line.taxablePaise)}</td>
              <td className="num">{formatInr(line.cgstPaise)}</td>
              <td className="num">{formatInr(line.sgstPaise)}</td>
              <td className="num">{formatInr(line.igstPaise)}</td>
              <td className="num">{formatInr(line.cessPaise)}</td>
              <td className="num">{formatInr(line.totalPaise)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {result.postingLines.length > 0 && (
        <>
          <h3>Tax lines in the journal</h3>
          <table>
            <thead>
              <tr>
                <th>Account</th>
                <th>For</th>
                <th className="num">Debit</th>
                <th className="num">Credit</th>
              </tr>
            </thead>
            <tbody>
              {result.postingLines.map((p, i) => (
                <tr key={i}>
                  <td>{accountName(p.systemKey)}</td>
                  <td>{POSTING_HEAD_LABELS[p.head] ?? p.head}</td>
                  <td className="num">{p.debitPaise ? formatInr(p.debitPaise) : ''}</td>
                  <td className="num">{p.creditPaise ? formatInr(p.creditPaise) : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="muted small">
            The customer/vendor and sales/expense lines are added by the invoice or bill itself.
          </p>
        </>
      )}
    </section>
  );
}

function Stat({ label, value }: { label: string; value: number }): JSX.Element {
  return (
    <div className="card stat">
      <span className="muted">{label}</span>
      <strong>{formatInr(value)}</strong>
    </div>
  );
}

// ---------------------------------------------------------------- TDS

function TdsCalculator(): JSX.Element {
  const { entity } = useEntity();
  const sections = useAsync(() => tdsSections(), 'sections');
  const [form, setForm] = useState<DeducteeForm>(() => blankDeductee(todayIso()));
  const [result, setResult] = useState<TdsComputation | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const { input, problems } = deducteeInput(entity.id, form);
    setErrors(problems);
    if (!input) return;
    setBusy(true);
    try {
      setResult(await computeTds(input));
    } catch (error) {
      setErrors(errorMessages(error));
      setResult(null);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit}>
      <section className="card">
        <p className="muted small">
          Earlier payments to the same PAN (or name) recorded in the TDS register this year are
          counted towards the limit.
        </p>
        <DeducteeFields
          form={form}
          sections={sections.data ?? []}
          onChange={(next) => {
            setForm(next);
            setResult(null);
          }}
        />
        <div className="actions">
          <button type="submit" className="primary" disabled={busy}>
            {busy ? 'Working…' : 'Calculate TDS'}
          </button>
        </div>
      </section>
      <ErrorList errors={[...sections.errors, ...errors]} />
      {result && <TdsResultPanel result={result} />}
    </form>
  );
}
