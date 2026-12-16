import { FormEvent, useState } from 'react';
import { errorMessages } from '../../../shared/errors';
import { paiseToInput, parseRupees } from '../../../shared/format';
import { ErrorList, Loading, PageHeader } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { useEntity } from '../../entityContext';
import { getBankingSettings, saveBankingSettings } from '../bankingApi';
import { BankingSettings } from '../bankingTypes';

/** How close a book entry must be to a statement line to be suggested as its match. */
export function BankingSettingsPage(): JSX.Element {
  const { entity } = useEntity();
  const data = useAsync(() => getBankingSettings(entity.id), `${entity.id}|banking-settings`);
  if (data.loading && !data.data) return <Loading />;
  if (!data.data) return <ErrorList errors={data.errors} />;
  // Same form after saving (its fields already hold what was saved), so "Saved." stays visible.
  return <SettingsForm settings={data.data} onSaved={data.setData} />;
}

function SettingsForm({
  settings,
  onSaved,
}: {
  settings: BankingSettings;
  onSaved: (s: BankingSettings) => void;
}): JSX.Element {
  const { entity } = useEntity();
  const [tolerance, setTolerance] = useState(paiseToInput(settings.amountTolerancePaise) || '0');
  const [days, setDays] = useState(String(settings.dateWindowDays));
  const [errors, setErrors] = useState<string[]>([]);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const paise = parseRupees(tolerance);
    const windowDays = Number(days);
    const problems: string[] = [];
    if (paise === null || paise > 100000) problems.push('Amount tolerance is from ₹0 to ₹1,000');
    if (!Number.isInteger(windowDays) || windowDays < 0 || windowDays > 31)
      problems.push('Date window is from 0 to 31 days');
    setSaved(false);
    if (problems.length) return setErrors(problems);
    setBusy(true);
    try {
      const result = await saveBankingSettings(entity.id, {
        amountTolerancePaise: paise!,
        dateWindowDays: windowDays,
      });
      setErrors([]);
      setSaved(true);
      onSaved(result);
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit}>
      <PageHeader
        title="Banking Settings"
        subtitle="How close a book entry has to be to a statement line to be suggested as its match."
        actions={
          <button type="submit" className="primary" disabled={busy}>
            Save
          </button>
        }
      />
      <ErrorList errors={errors} />
      {saved && <p className="notice">Saved.</p>}
      <section className="card stack">
        <label>
          Amount tolerance (₹)
          <input
            className="num"
            inputMode="decimal"
            value={tolerance}
            onChange={(e) => setTolerance(e.target.value)}
          />
          <span className="small muted">
            An entry up to this much different still counts as the same amount (default ₹2, for
            rounding).
          </span>
        </label>
        <label>
          Date window (days)
          <input
            className="num"
            inputMode="numeric"
            value={days}
            onChange={(e) => setDays(e.target.value)}
          />
          <span className="small muted">
            An entry this many days before or after the bank date is a likely match (default 3, for
            clearing time).
          </span>
        </label>
        <p className="small muted">
          Suggestion strength: reference or document number in the narration = exact; a rule; amount
          and date in the window, or amount and the contact&apos;s name = likely; amount only =
          weakest.
        </p>
      </section>
    </form>
  );
}
