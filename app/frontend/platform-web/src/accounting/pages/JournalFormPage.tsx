import { FormEvent, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { errorMessages } from '../../shared/errors';
import { todayIso } from '../../shared/format';
import { ErrorList, Loading, PageHeader } from '../../shared/ui';
import { useAsync } from '../../shared/useAsync';
import { createJournal, getJournal, listTemplates, updateJournal } from '../api';
import { LinesEditor } from '../components/LinesEditor';
import { useEntity } from '../entityContext';
import { blankRow, checkLines, LineRow, rowsFrom } from '../journalLines';
import { JournalView } from '../types';
import { useChart } from '../useChart';

/** Zoho "New Journal" / edit draft: date, reference, notes, line grid, save draft or post. */
export function JournalFormPage(): JSX.Element {
  const { id } = useParams();
  const { entity } = useEntity();
  const navigate = useNavigate();
  const chart = useChart(entity.id);
  const templates = useAsync(() => listTemplates(entity.id), entity.id);
  const existing = useAsync<JournalView | null>(
    () => (id ? getJournal(id) : Promise.resolve(null)),
    id ?? 'new',
  );

  const [journalDate, setJournalDate] = useState(todayIso());
  const [referenceNo, setReferenceNo] = useState('');
  const [narration, setNarration] = useState('');
  const [notes, setNotes] = useState('');
  const [rows, setRows] = useState<LineRow[]>(() => [blankRow(), blankRow()]);
  const [errors, setErrors] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [tried, setTried] = useState(false);

  useEffect(() => {
    const journal = existing.data;
    if (!journal) return;
    setJournalDate(journal.journalDate);
    setReferenceNo(journal.referenceNo ?? '');
    setNarration(journal.narration ?? '');
    setNotes(journal.notes ?? '');
    setRows(
      rowsFrom(journal.lines.map((l) => ({ ...l, description: l.description ?? undefined }))),
    );
  }, [existing.data]);

  const check = useMemo(() => checkLines(rows), [rows]);

  function applyTemplate(templateId: string) {
    const template = templates.data?.find((t) => t.id === templateId);
    if (!template) return;
    setRows(rowsFrom(template.lines));
    if (!narration && template.narration) setNarration(template.narration);
    if (!referenceNo && template.referenceNo) setReferenceNo(template.referenceNo);
  }

  async function save(post: boolean) {
    setTried(true);
    setErrors([]);
    const problems = [...check.problems];
    if (post && !check.balanced) problems.push('Debits and credits must be equal before posting');
    if (problems.length) {
      setErrors(problems);
      return;
    }
    setSaving(true);
    try {
      const input = {
        entityId: entity.id,
        journalDate,
        narration: narration.trim() || undefined,
        referenceNo: referenceNo.trim() || undefined,
        notes: notes.trim() || undefined,
        lines: check.lines,
        post,
      };
      const saved = existing.data
        ? await updateJournal(existing.data.id, existing.data.version, input)
        : await createJournal(input);
      navigate(`/accounting/journals/${saved.id}`);
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setSaving(false);
    }
  }

  const submit = (event: FormEvent) => {
    event.preventDefault();
    void save(false);
  };

  if (id && existing.loading) return <Loading what="journal" />;
  if (existing.data && existing.data.status !== 'draft')
    return (
      <>
        <PageHeader title={`Journal ${existing.data.journalNo}`} />
        <p>
          Posted journals cannot be edited. Open it to reverse or clone it.{' '}
          <Link to={`/accounting/journals/${existing.data.id}`}>Open journal</Link>
        </p>
      </>
    );

  return (
    <>
      <PageHeader
        title={existing.data ? 'Edit draft journal' : 'New Journal'}
        actions={
          <Link
            to={existing.data ? `/accounting/journals/${existing.data.id}` : '/accounting/journals'}
          >
            Cancel
          </Link>
        }
      />
      <ErrorList errors={[...chart.errors, ...existing.errors, ...errors]} />
      <form className="card" onSubmit={submit}>
        <div className="grid">
          <label>
            Date*
            <input
              type="date"
              required
              value={journalDate}
              onChange={(e) => setJournalDate(e.target.value)}
            />
          </label>
          <label>
            Journal#
            <input value={existing.data?.journalNo ?? 'Assigned when posted'} disabled />
          </label>
          <label>
            Reference#
            <input
              value={referenceNo}
              maxLength={64}
              onChange={(e) => setReferenceNo(e.target.value)}
            />
          </label>
          {!existing.data && (templates.data?.length ?? 0) > 0 && (
            <label>
              Start from template
              <select defaultValue="" onChange={(e) => applyTemplate(e.target.value)}>
                <option value="">None</option>
                {templates.data?.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        <label>
          Notes
          <textarea
            rows={2}
            maxLength={2000}
            placeholder="What is this entry for? (shown on the journal and in the ledger)"
            value={narration}
            onChange={(e) => setNarration(e.target.value)}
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
        {tried && check.problems.length === 0 && !check.balanced && (
          <p className="muted">
            You can save an unbalanced draft; it must balance before it is posted.
          </p>
        )}
        <label>
          Internal notes
          <textarea
            rows={2}
            maxLength={4000}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
        </label>
        <div className="actions">
          <button type="submit" disabled={saving}>
            Save as Draft
          </button>
          <button
            type="button"
            className="primary"
            disabled={saving}
            onClick={() => void save(true)}
          >
            {saving ? 'Saving…' : 'Save and Post'}
          </button>
        </div>
      </form>
    </>
  );
}
