import { FormEvent, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { errorMessages } from '../../shared/errors';
import { todayIso } from '../../shared/format';
import { ErrorList, Loading, PageHeader } from '../../shared/ui';
import { createRecurring } from '../api';
import { LinesEditor } from '../components/LinesEditor';
import { useEntity } from '../entityContext';
import { blankRow, checkLines, LineRow } from '../journalLines';
import { FREQUENCY_LABELS } from '../labels';
import { Frequency } from '../types';
import { useChart } from '../useChart';

/** Zoho "New Recurring Journal": schedule plus the journal it creates. */
export function RecurringFormPage(): JSX.Element {
  const { entity } = useEntity();
  const navigate = useNavigate();
  const chart = useChart(entity.id);
  const [name, setName] = useState('');
  const [frequency, setFrequency] = useState<Frequency>('monthly');
  const [every, setEvery] = useState(1);
  const [startDate, setStartDate] = useState(todayIso());
  const [endDate, setEndDate] = useState('');
  const [autoPost, setAutoPost] = useState(true);
  const [narration, setNarration] = useState('');
  const [referenceNo, setReferenceNo] = useState('');
  const [rows, setRows] = useState<LineRow[]>(() => [blankRow(), blankRow()]);
  const [errors, setErrors] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const check = useMemo(() => checkLines(rows), [rows]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const problems = [...check.problems];
    if (!check.balanced) problems.push('Debits and credits must be equal');
    if (endDate && endDate < startDate) problems.push('End date is before the start date');
    if (problems.length) return setErrors(problems);
    setErrors([]);
    setSaving(true);
    try {
      const profile = await createRecurring(entity.id, {
        name: name.trim(),
        frequency,
        every,
        startDate,
        endDate: endDate || undefined,
        autoPost,
        journal: {
          narration: narration.trim() || undefined,
          referenceNo: referenceNo.trim() || undefined,
          lines: check.lines,
        },
      });
      navigate(`/accounting/recurring/${profile.id}`);
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <PageHeader
        title="New Recurring Journal"
        actions={<Link to="/accounting/recurring">Cancel</Link>}
      />
      <ErrorList errors={[...chart.errors, ...errors]} />
      <form className="card" onSubmit={submit}>
        <div className="grid">
          <label>
            Profile name*
            <input
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Warehouse rent"
            />
          </label>
          <label>
            Repeat every*
            <span className="pair">
              <input
                type="number"
                min={1}
                max={36}
                aria-label="Repeat every how many"
                value={every}
                onChange={(e) => setEvery(Math.max(1, Number(e.target.value) || 1))}
              />
              <select
                aria-label="Frequency"
                value={frequency}
                onChange={(e) => setFrequency(e.target.value as Frequency)}
              >
                {Object.entries(FREQUENCY_LABELS).map(([value, [one, many]]) => (
                  <option key={value} value={value}>
                    {every === 1 ? one : many}
                  </option>
                ))}
              </select>
            </span>
          </label>
          <label>
            Starts on*
            <input
              type="date"
              required
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
            />
          </label>
          <label>
            Ends on
            <input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
          </label>
          <label>
            Reference#
            <input value={referenceNo} onChange={(e) => setReferenceNo(e.target.value)} />
          </label>
          <label>
            Each run
            <select
              value={autoPost ? 'post' : 'draft'}
              onChange={(e) => setAutoPost(e.target.value === 'post')}
            >
              <option value="post">Create and post the journal</option>
              <option value="draft">Save as draft for review</option>
            </select>
          </label>
        </div>
        <label>
          Notes
          <input
            value={narration}
            onChange={(e) => setNarration(e.target.value)}
            placeholder="Shown on every journal"
          />
        </label>
        {!chart.data && <Loading what="accounts" />}
        {chart.data && (
          <LinesEditor
            rows={rows}
            onChange={setRows}
            check={check}
            accounts={chart.data.accounts}
            types={chart.data.types}
          />
        )}
        <p className="muted">
          A month-end date such as the 31st runs on the last day of shorter months. If a run falls
          in a soft-closed or locked month it is saved as a draft instead.
        </p>
        <div className="actions">
          <button type="submit" className="primary" disabled={saving || !name.trim()}>
            {saving ? 'Saving…' : 'Save'}
          </button>
        </div>
      </form>
    </>
  );
}
