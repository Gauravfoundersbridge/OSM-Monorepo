import { FormEvent, useState } from 'react';
import { Link } from 'react-router-dom';
import { errorMessages } from '../../../shared/errors';
import { formatDate } from '../../../shared/format';
import { Badge, ErrorList, Modal } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { OUTCOME_LABELS, OUTCOME_TONES } from '../documentLabels';
import { invoiceReminders, resumeReminders, stopReminders } from '../documentsApi';

/** Payment reminders of one posted invoice: what was sent, and stop/resume (e.g. disputed). */
export function RemindersCard({
  invoiceId,
  stopped,
  stopReason,
  onChanged,
}: {
  invoiceId: string;
  stopped: boolean;
  stopReason: string | null;
  onChanged: () => void;
}): JSX.Element {
  const log = useAsync(() => invoiceReminders(invoiceId), `${invoiceId}|${stopped}`);
  const [errors, setErrors] = useState<string[]>([]);
  const [stopping, setStopping] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  async function change(work: () => Promise<unknown>) {
    setErrors([]);
    setBusy(true);
    try {
      await work();
      setStopping(false);
      onChanged();
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card flush">
      <div className="group-head">
        <h3>Payment reminders</h3>
        <span className="actions">
          {stopped ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => change(() => resumeReminders(invoiceId))}
            >
              Resume reminders
            </button>
          ) : (
            <button type="button" disabled={busy} onClick={() => setStopping(true)}>
              Stop reminders
            </button>
          )}
        </span>
      </div>
      <ErrorList errors={[...log.errors, ...(stopping ? [] : errors)]} />
      {stopped && (
        <p className="notice warning pad">
          Reminders are stopped for this invoice{stopReason ? `: ${stopReason}` : ''}.
        </p>
      )}
      {log.data && log.data.length === 0 && (
        <p className="muted pad">
          No reminders yet. They follow the{' '}
          <Link to="/accounting/settings/reminders">payment reminder rules</Link>.
        </p>
      )}
      {log.data && log.data.length > 0 && (
        <table>
          <thead>
            <tr>
              <th>Date</th>
              <th>Rule</th>
              <th>Result</th>
            </tr>
          </thead>
          <tbody>
            {log.data.map((r) => (
              <tr key={r.id}>
                <td>{formatDate(r.remindedOn)}</td>
                <td>{r.ruleName}</td>
                <td>
                  <Badge tone={OUTCOME_TONES[r.outcome]}>{OUTCOME_LABELS[r.outcome]}</Badge>
                  {r.outcome === 'no_contact' && (
                    <span className="muted small"> · add an email address to the customer</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {stopping && (
        <Modal
          title="Stop payment reminders"
          onClose={() => setStopping(false)}
          footer={
            <>
              <button type="button" onClick={() => setStopping(false)}>
                Cancel
              </button>
              <button type="submit" form="stop-reminders" className="primary" disabled={busy}>
                Stop reminders
              </button>
            </>
          }
        >
          <ErrorList errors={errors} />
          <form
            id="stop-reminders"
            className="stack"
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              void change(() => stopReminders(invoiceId, reason.trim()));
            }}
          >
            <p>No more reminders go out for this invoice until you resume them.</p>
            <label>
              Reason*
              <input
                required
                minLength={3}
                value={reason}
                placeholder="e.g. Customer disputes the amount"
                onChange={(e) => setReason(e.target.value)}
              />
            </label>
          </form>
        </Modal>
      )}
    </section>
  );
}
