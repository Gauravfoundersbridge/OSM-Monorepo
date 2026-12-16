import { FormEvent, useState } from 'react';
import { Link } from 'react-router-dom';
import { errorMessages } from '../../../shared/errors';
import { Badge, EmptyState, ErrorList, Loading, Modal, PageHeader } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { useEntity } from '../../entityContext';
import { ruleLabel } from '../documentLabels';
import {
  createReminderRule,
  deleteReminderRule,
  listReminderRules,
  runReminders,
  updateReminderRule,
} from '../documentsApi';
import { ReminderRule, ReminderRunSummary } from '../documentTypes';

type When = 'before' | 'on' | 'after';

/** Payment reminder rules (Zoho: Settings → Reminders): days before or after the due date. */
export function ReminderRulesPage(): JSX.Element {
  const { entity } = useEntity();
  const rules = useAsync(() => listReminderRules(entity.id), entity.id);
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const [deleting, setDeleting] = useState<ReminderRule | null>(null);
  const [summary, setSummary] = useState<ReminderRunSummary | null>(null);

  async function act(work: () => Promise<unknown>) {
    setErrors([]);
    setBusy(true);
    try {
      await work();
      rules.reload();
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader
        title="Payment reminders"
        subtitle="Books emails customers about unpaid invoices on the days you choose."
        actions={
          <>
            <button
              type="button"
              disabled={busy || !rules.data?.some((r) => r.isActive)}
              onClick={() =>
                act(async () => {
                  setSummary(null);
                  setSummary(await runReminders(entity.id));
                })
              }
            >
              Send due reminders now
            </button>
            <button type="button" className="primary" onClick={() => setAdding(true)}>
              + New rule
            </button>
          </>
        }
      />
      <p className="notice">
        Every morning at 08:15 Books checks posted invoices with a balance. Each rule sends one
        reminder per invoice (missed days are caught up for a week). Customers without an email
        address are listed on the invoice as <em>No email address</em>. To pause reminders for one
        invoice, use <strong>Stop reminders</strong> on that invoice. The wording is in{' '}
        <Link to="/accounting/settings/templates">message templates</Link>.
      </p>
      <ErrorList errors={[...rules.errors, ...errors]} />
      {summary && (
        <p className="notice" role="status">
          Reminders queued: {summary.queued}. Customers with no email address: {summary.noContact}.
          {summary.failed > 0 && ` Failed: ${summary.failed}.`}
          {summary.queued + summary.noContact + summary.failed === 0 && ' Nothing was due today.'}
        </p>
      )}
      {rules.loading && !rules.data && <Loading />}
      {rules.data && rules.data.length === 0 && (
        <EmptyState title="No reminder rules yet">
          <p>
            Nothing is sent until you add a rule, for example 3 days before the due date and 7 days
            after it.
          </p>
        </EmptyState>
      )}
      {rules.data && rules.data.length > 0 && (
        <section className="card flush">
          <table>
            <thead>
              <tr>
                <th>Name</th>
                <th>When</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rules.data.map((r) => (
                <tr key={r.id}>
                  <td>{r.name}</td>
                  <td>{r.label}</td>
                  <td>{r.isActive ? <Badge tone="success">On</Badge> : <Badge>Off</Badge>}</td>
                  <td className="num">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        act(() => updateReminderRule(r.id, r.version, { isActive: !r.isActive }))
                      }
                    >
                      {r.isActive ? 'Turn off' : 'Turn on'}
                    </button>{' '}
                    <button
                      type="button"
                      className="danger"
                      disabled={busy}
                      onClick={() => setDeleting(r)}
                    >
                      Delete
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
      {adding && (
        <NewRuleModal
          onClose={() => setAdding(false)}
          onSave={(days, name) =>
            createReminderRule(entity.id, days, name).then(() => {
              setAdding(false);
              rules.reload();
            })
          }
        />
      )}
      {deleting && (
        <Modal
          title={`Delete "${deleting.name}"?`}
          onClose={() => setDeleting(null)}
          footer={
            <>
              <button type="button" onClick={() => setDeleting(null)}>
                Cancel
              </button>
              <button
                type="button"
                className="primary danger"
                onClick={() => {
                  const id = deleting.id;
                  setDeleting(null);
                  void act(() => deleteReminderRule(id));
                }}
              >
                Delete
              </button>
            </>
          }
        >
          <p>No more reminders go out for this rule. Reminders already sent stay in the log.</p>
        </Modal>
      )}
    </>
  );
}

function NewRuleModal({
  onClose,
  onSave,
}: {
  onClose: () => void;
  onSave: (daysOffset: number, name?: string) => Promise<void>;
}): JSX.Element {
  const [when, setWhen] = useState<When>('after');
  const [days, setDays] = useState('7');
  const [name, setName] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const n = Number(days);
  const offset = when === 'on' ? 0 : when === 'before' ? -n : n;
  const daysOk =
    when === 'on' || (Number.isInteger(n) && n >= 1 && n <= (when === 'before' ? 60 : 365));

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!daysOk) return;
    setErrors([]);
    setBusy(true);
    try {
      await onSave(offset, name.trim() || undefined);
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title="New reminder rule"
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form="rule-form" className="primary" disabled={busy || !daysOk}>
            Save
          </button>
        </>
      }
    >
      <ErrorList errors={errors} />
      <form id="rule-form" className="stack" onSubmit={submit}>
        <label>
          Send the reminder
          <select value={when} onChange={(e) => setWhen(e.target.value as When)}>
            <option value="before">before the due date</option>
            <option value="on">on the due date</option>
            <option value="after">after the due date (overdue)</option>
          </select>
        </label>
        {when !== 'on' && (
          <label>
            Days*
            <input
              type="number"
              min={1}
              max={when === 'before' ? 60 : 365}
              required
              value={days}
              onChange={(e) => setDays(e.target.value)}
            />
          </label>
        )}
        <label>
          Name
          <input
            value={name}
            maxLength={80}
            placeholder={daysOk ? ruleLabel(offset) : ''}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        {!daysOk && (
          <p className="muted small">
            Days must be a whole number from 1 to {when === 'before' ? 60 : 365}.
          </p>
        )}
      </form>
    </Modal>
  );
}
