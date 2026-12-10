import { FormEvent, useEffect, useState } from 'react';
import { errorMessages } from '../../../shared/errors';
import { formatDate, formatInr, todayIso } from '../../../shared/format';
import { ErrorList, Loading, PageHeader } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { useEntity } from '../../entityContext';
import { getTaxSettings, tdsSections, updateTaxSettings } from '../taxApi';
import { formatPercent, TAN_FORMAT, THRESHOLD_MODE_LABELS } from '../taxLabels';
import { TaxSettings } from '../taxTypes';

const CATEGORIES: Array<[string, string]> = [
  ['company', 'Company'],
  ['firm', 'Firm / LLP'],
  ['individual_huf', 'Individual / HUF'],
  ['others', 'Others'],
];

/** Settings → TDS: deductor details (for 26Q and Form 16A later) and the sections in force. */
export function TdsSettingsPage(): JSX.Element {
  const { entity } = useEntity();
  const settings = useAsync(() => getTaxSettings(entity.id), entity.id);
  const [asOf, setAsOf] = useState(todayIso());
  const sections = useAsync(() => tdsSections(asOf), asOf);
  const [form, setForm] = useState<TaxSettings | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (settings.data) setForm(settings.data);
  }, [settings.data]);

  const set = <K extends keyof TaxSettings>(key: K, value: TaxSettings[K]) => {
    setSaved(false);
    setForm((f) => (f ? { ...f, [key]: value } : f));
  };

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!form) return;
    const tan = (form.tan ?? '').trim().toUpperCase();
    if (tan && !TAN_FORMAT.test(tan)) return setErrors(['TAN must look like ABCD12345E']);
    setErrors([]);
    setSaving(true);
    try {
      const result = await updateTaxSettings({
        entityId: entity.id,
        tan: tan || null,
        deductorCategory: form.deductorCategory,
        responsiblePerson: form.responsiblePerson || null,
        responsibleDesignation: form.responsibleDesignation || null,
        tdsEnabled: form.tdsEnabled,
        deducts194Q: form.deducts194Q,
        tcs206C1HEnabled: form.tcs206C1HEnabled,
      });
      settings.setData(result);
      setSaved(true);
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <PageHeader
        title="TDS Settings"
        subtitle="Deductor details and which TDS rules apply to this company."
      />
      <ErrorList errors={[...settings.errors, ...errors]} />
      {!form && settings.loading && <Loading />}
      {form && (
        <form className="card" onSubmit={submit}>
          <div className="grid">
            <label>
              TAN
              <input
                maxLength={10}
                value={form.tan ?? ''}
                placeholder="MUMG12345B"
                onChange={(e) => set('tan', e.target.value.toUpperCase())}
              />
            </label>
            <label>
              Deductor type
              <select
                value={form.deductorCategory}
                onChange={(e) => set('deductorCategory', e.target.value)}
              >
                {CATEGORIES.map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Person responsible
              <input
                value={form.responsiblePerson ?? ''}
                onChange={(e) => set('responsiblePerson', e.target.value)}
              />
            </label>
            <label>
              Designation
              <input
                value={form.responsibleDesignation ?? ''}
                onChange={(e) => set('responsibleDesignation', e.target.value)}
              />
            </label>
          </div>
          <div className="stack">
            <label className="inline">
              <input
                type="checkbox"
                checked={form.tdsEnabled}
                onChange={(e) => set('tdsEnabled', e.target.checked)}
              />
              Deduct TDS on vendor bills and payments
            </label>
            <label className="inline">
              <input
                type="checkbox"
                checked={form.deducts194Q}
                onChange={(e) => set('deducts194Q', e.target.checked)}
              />
              Last year&apos;s turnover above ₹10 crore: deduct 194Q on purchases of goods
            </label>
            <label className="inline">
              <input
                type="checkbox"
                checked={form.tcs206C1HEnabled}
                onChange={(e) => set('tcs206C1HEnabled', e.target.checked)}
              />
              Collect TCS under 206C(1H) on sales (only for dates up to 31 Mar 2025)
            </label>
          </div>
          <div className="actions">
            <button type="submit" className="primary" disabled={saving}>
              {saving ? 'Saving…' : 'Save'}
            </button>
            {saved && (
              <span className="ok" role="status">
                Saved
              </span>
            )}
          </div>
        </form>
      )}

      <section className="card flush">
        <div className="group-head">
          <h2>TDS sections</h2>
          <label className="small">
            Rules on{' '}
            <input
              type="date"
              value={asOf}
              onChange={(e) => e.target.value && setAsOf(e.target.value)}
            />
          </label>
        </div>
        <ErrorList errors={sections.errors} />
        <table>
          <thead>
            <tr>
              <th>Section</th>
              <th>For</th>
              <th className="num">Individual / HUF</th>
              <th className="num">Others</th>
              <th className="num">No PAN</th>
              <th>Limit</th>
              <th>Since</th>
            </tr>
          </thead>
          <tbody>
            {(sections.data ?? []).map((s) => (
              <tr key={s.section}>
                <td>
                  <strong>{s.section}</strong>
                </td>
                <td>
                  {s.name}
                  <div className="muted small">{s.basis}</div>
                </td>
                <td className="num">{formatPercent(s.rateIndividualBp)}</td>
                <td className="num">{formatPercent(s.rateOtherBp)}</td>
                <td className="num">{formatPercent(s.noPanRateBp)}</td>
                <td className="small">
                  {s.singleLimitPaise ? `${formatInr(s.singleLimitPaise)} a bill or ` : ''}
                  {s.limitPaise ? formatInr(s.limitPaise) : ''}
                  <div className="muted">{THRESHOLD_MODE_LABELS[s.mode]}</div>
                </td>
                <td className="small">{formatDate(s.from)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="muted small pad">
          Rates and limits come from the tax rule tables in the service, kept by date. Ask your CA
          if a rate looks wrong; it is changed in one place for every company.
        </p>
      </section>
    </>
  );
}
