import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { errorMessages } from '../../shared/errors';
import { formatAmount, todayIso } from '../../shared/format';
import { EmptyState, ErrorList, Loading, Modal, PageHeader } from '../../shared/ui';
import { useAsync } from '../../shared/useAsync';
import {
  applyTemplate,
  createTemplate,
  deleteTemplate,
  listTemplates,
  updateTemplate,
} from '../api';
import { LinesEditor } from '../components/LinesEditor';
import { useEntity } from '../entityContext';
import { checkLines, LineRow, rowsFrom } from '../journalLines';
import { Chart, useChart } from '../useChart';
import { JournalTemplate } from '../types';

/** Zoho "Journal Templates": saved entries (salary, rent, depreciation) to reuse. */
export function TemplatesPage(): JSX.Element {
  const { entity } = useEntity();
  const chart = useChart(entity.id);
  const list = useAsync(() => listTemplates(entity.id), entity.id);
  const [editing, setEditing] = useState<JournalTemplate | 'new' | null>(null);
  const [using, setUsing] = useState<JournalTemplate | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const names = useMemo(
    () => new Map((chart.data?.accounts ?? []).map((a) => [a.id, `${a.code} · ${a.name}`])),
    [chart.data],
  );

  async function remove(template: JournalTemplate) {
    if (!window.confirm(`Delete template "${template.name}"?`)) return;
    try {
      await deleteTemplate(template.id);
      list.reload();
    } catch (error) {
      setErrors(errorMessages(error));
    }
  }

  return (
    <>
      <PageHeader
        title="Journal Templates"
        subtitle="Save entries you post often. Leave amounts empty to fill them in each time."
        actions={
          <button type="button" className="primary" onClick={() => setEditing('new')}>
            + New template
          </button>
        }
      />
      <ErrorList errors={[...list.errors, ...chart.errors, ...errors]} />
      <section className="card flush">
        {list.loading && !list.data && <Loading what="templates" />}
        {list.data?.length === 0 && <EmptyState title="No templates yet" />}
        {(list.data?.length ?? 0) > 0 && (
          <table>
            <thead>
              <tr>
                <th>Template</th>
                <th>Lines</th>
                <th className="num">Amount</th>
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {list.data?.map((t) => (
                <tr key={t.id}>
                  <td>
                    <strong>{t.name}</strong>
                    {t.narration && <div className="muted small">{t.narration}</div>}
                  </td>
                  <td className="muted small">
                    {t.lines.map((l) => names.get(l.accountId) ?? '…').join(', ')}
                  </td>
                  <td className="num">
                    {t.lines.some((l) => l.debitPaise)
                      ? formatAmount(t.lines.reduce((s, l) => s + l.debitPaise, 0))
                      : 'Fill when used'}
                  </td>
                  <td className="row-actions">
                    <button type="button" className="primary" onClick={() => setUsing(t)}>
                      Use
                    </button>
                    <button type="button" onClick={() => setEditing(t)}>
                      Edit
                    </button>
                    <button type="button" className="danger" onClick={() => remove(t)}>
                      Delete
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
      {editing && chart.data && (
        <TemplateForm
          entityId={entity.id}
          template={editing === 'new' ? null : editing}
          chart={chart.data}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            list.reload();
          }}
        />
      )}
      {using && <UseTemplate template={using} names={names} onClose={() => setUsing(null)} />}
    </>
  );
}

function TemplateForm({
  entityId,
  template,
  chart,
  onClose,
  onSaved,
}: {
  entityId: string;
  template: JournalTemplate | null;
  chart: Chart;
  onClose: () => void;
  onSaved: () => void;
}): JSX.Element {
  const [name, setName] = useState(template?.name ?? '');
  const [narration, setNarration] = useState(template?.narration ?? '');
  const [referenceNo, setReferenceNo] = useState(template?.referenceNo ?? '');
  const [rows, setRows] = useState<LineRow[]>(() => rowsFrom(template?.lines ?? []));
  const [errors, setErrors] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const check = useMemo(() => checkLines(rows, { allowZero: true }), [rows]);

  async function save() {
    if (!name.trim()) return setErrors(['Give the template a name']);
    if (check.problems.length) return setErrors(check.problems);
    setSaving(true);
    setErrors([]);
    const input = {
      name: name.trim(),
      narration: narration.trim() || undefined,
      referenceNo: referenceNo.trim() || undefined,
      lines: check.lines,
    };
    try {
      if (template) await updateTemplate(template.id, template.version, input);
      else await createTemplate(entityId, input);
      onSaved();
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      wide
      title={template ? `Edit template "${template.name}"` : 'New journal template'}
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="primary" disabled={saving} onClick={() => void save()}>
            {saving ? 'Saving…' : 'Save template'}
          </button>
        </>
      }
    >
      <ErrorList errors={errors} />
      <div className="grid">
        <label>
          Template name*
          <input value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label>
          Reference#
          <input value={referenceNo} onChange={(e) => setReferenceNo(e.target.value)} />
        </label>
      </div>
      <label>
        Notes
        <input value={narration} onChange={(e) => setNarration(e.target.value)} />
      </label>
      <LinesEditor
        rows={rows}
        onChange={setRows}
        check={check}
        accounts={chart.accounts}
        types={chart.types}
      />
    </Modal>
  );
}

function UseTemplate({
  template,
  names,
  onClose,
}: {
  template: JournalTemplate;
  names: Map<string, string>;
  onClose: () => void;
}): JSX.Element {
  const navigate = useNavigate();
  const [journalDate, setJournalDate] = useState(todayIso());
  const [rows, setRows] = useState<LineRow[]>(() => rowsFrom(template.lines));
  const [post, setPost] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const check = useMemo(() => checkLines(rows), [rows]);

  async function create() {
    const problems = [...check.problems];
    if (post && !check.balanced) problems.push('Debits and credits must be equal before posting');
    if (problems.length) return setErrors(problems);
    setSaving(true);
    setErrors([]);
    try {
      const journal = await applyTemplate(template.id, {
        journalDate,
        post,
        amounts: check.lines.map((l) => ({ debitPaise: l.debitPaise, creditPaise: l.creditPaise })),
      });
      navigate(`/accounting/journals/${journal.id}`);
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setSaving(false);
    }
  }

  const setAmount = (key: string, field: 'debit' | 'credit', value: string) =>
    setRows((current) =>
      current.map((r) =>
        r.key === key
          ? {
              ...r,
              [field]: value,
              ...(value ? { [field === 'debit' ? 'credit' : 'debit']: '' } : {}),
            }
          : r,
      ),
    );

  return (
    <Modal
      wide
      title={`Use template "${template.name}"`}
      onClose={onClose}
      footer={
        <>
          <label className="inline">
            <input type="checkbox" checked={post} onChange={(e) => setPost(e.target.checked)} />{' '}
            Post immediately
          </label>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="primary" disabled={saving} onClick={() => void create()}>
            {saving ? 'Creating…' : post ? 'Create and post' : 'Create draft'}
          </button>
        </>
      }
    >
      <ErrorList errors={errors} />
      <label>
        Journal date*
        <input type="date" value={journalDate} onChange={(e) => setJournalDate(e.target.value)} />
      </label>
      <table className="lines">
        <thead>
          <tr>
            <th>Account</th>
            <th className="num">Debits</th>
            <th className="num">Credits</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={row.key}>
              <td>{names.get(row.accountId) ?? row.accountId}</td>
              <td className="num">
                <input
                  className="num"
                  aria-label={`Debit for line ${i + 1}`}
                  value={row.debit}
                  onChange={(e) => setAmount(row.key, 'debit', e.target.value)}
                />
              </td>
              <td className="num">
                <input
                  className="num"
                  aria-label={`Credit for line ${i + 1}`}
                  value={row.credit}
                  onChange={(e) => setAmount(row.key, 'credit', e.target.value)}
                />
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td className="num">{check.differencePaise === 0 ? 'Balanced' : 'Difference'}</td>
            <td className="num total">{formatAmount(check.debitPaise)}</td>
            <td className="num total">{formatAmount(check.creditPaise)}</td>
          </tr>
        </tfoot>
      </table>
    </Modal>
  );
}
