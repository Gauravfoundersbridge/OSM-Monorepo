import { FormEvent, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { errorMessages } from '../../shared/errors';
import { fiscalYearOf, todayIso } from '../../shared/format';
import { ErrorList, PageHeader } from '../../shared/ui';
import { createEntity } from '../api';
import { ENTITY_STORAGE_KEY } from '../entityContext';
import { GST_STATES } from '../states';

/**
 * New company (legal entity). Creating one seeds the D2C chart of accounts, the fiscal
 * year with 12 monthly periods and journal numbering, like Zoho's organisation setup.
 */
export function SetupPage({
  onCreated,
  first = false,
}: {
  onCreated: () => void;
  first?: boolean;
}): JSX.Element {
  const navigate = useNavigate();
  const [form, setForm] = useState({
    name: '',
    legalName: '',
    pan: '',
    stateCode: '27',
    booksBeginDate: fiscalYearOf(todayIso()).from,
  });
  const [errors, setErrors] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const set = (field: keyof typeof form) => (value: string) =>
    setForm((f) => ({ ...f, [field]: value }));

  async function submit(event: FormEvent) {
    event.preventDefault();
    setErrors([]);
    setSaving(true);
    try {
      const entity = await createEntity({
        name: form.name.trim(),
        legalName: form.legalName.trim() || form.name.trim(),
        pan: form.pan.trim().toUpperCase() || undefined,
        stateCode: form.stateCode,
        booksBeginDate: form.booksBeginDate,
      });
      localStorage.setItem(ENTITY_STORAGE_KEY, entity.id);
      onCreated();
      navigate('/accounting/accounts');
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <PageHeader
        title={first ? 'Set up your books' : 'Add a company'}
        subtitle="Each legal entity keeps its own chart of accounts, financial year and numbering."
      />
      <ErrorList errors={errors} />
      <form className="card" onSubmit={submit}>
        <div className="grid">
          <label>
            Company name*
            <input required value={form.name} onChange={(e) => set('name')(e.target.value)} />
          </label>
          <label>
            Legal name (as on PAN)
            <input
              value={form.legalName}
              placeholder={form.name}
              onChange={(e) => set('legalName')(e.target.value)}
            />
          </label>
          <label>
            PAN
            <input
              value={form.pan}
              maxLength={10}
              placeholder="ABCDE1234F"
              onChange={(e) => set('pan')(e.target.value.toUpperCase())}
            />
          </label>
          <label>
            State of registered office*
            <select value={form.stateCode} onChange={(e) => set('stateCode')(e.target.value)}>
              {GST_STATES.map(([code, name]) => (
                <option key={code} value={code}>
                  {code} · {name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Books start on*
            <input
              type="date"
              required
              value={form.booksBeginDate}
              onChange={(e) => set('booksBeginDate')(e.target.value)}
            />
          </label>
        </div>
        <p className="muted">
          We will create the D2C chart of accounts (bank, marketplace, gateway and courier
          receivables, GST, TDS, TCS, fees and more) and the April–March financial year containing
          this date.
        </p>
        <div className="actions">
          <button type="submit" className="primary" disabled={saving || !form.name.trim()}>
            {saving ? 'Creating…' : 'Create company'}
          </button>
        </div>
      </form>
    </>
  );
}
