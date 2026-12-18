import { useNavigate } from 'react-router-dom';
import { Screen } from '../components/Shell';
import { useFloor } from '../floor-state';

/**
 * Exceptions inbox (P6-FL-04): actions the server refused, with its reason, plus what is still
 * waiting to be sent. A refused action is final on the server (replays come back as duplicates),
 * so the fix is done again by hand or on the web; Dismiss clears it from this device.
 */
export function ExceptionsScreen() {
  const f = useFloor();
  const navigate = useNavigate();
  return (
    <Screen title="Exceptions" onBack={() => navigate('/floor')}>
      <section>
        <h2>Refused by the server ({f.exceptions.length})</h2>
        {f.exceptions.length === 0 ? (
          <p className="fl-empty">Nothing refused.</p>
        ) : (
          <ul className="fl-exceptions">
            {f.exceptions.map((e) => (
              <li key={e.clientEventId}>
                <b>{e.summary}</b>
                <span className="fl-error-text">{e.error}</span>
                <small>
                  Done {new Date(e.occurredAt).toLocaleString()}
                  {e.rejectedAt ? ` · refused ${new Date(e.rejectedAt).toLocaleString()}` : ''}
                </small>
                <button
                  className="fl-btn small"
                  type="button"
                  onClick={() => void f.dismissException(e.clientEventId)}
                >
                  Dismiss
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section>
        <h2>Waiting to send ({f.pending.length})</h2>
        {f.pending.length === 0 ? (
          <p className="fl-empty">Everything is sent.</p>
        ) : (
          <ul className="fl-lines">
            {f.pending.map((e) => (
              <li key={e.clientEventId}>
                {e.summary}
                {e.userId !== f.session?.user.userId ? ' (another user)' : ''}
              </li>
            ))}
          </ul>
        )}
        <button
          className="fl-btn block"
          type="button"
          disabled={f.syncing}
          onClick={() => void f.syncNow()}
        >
          {f.syncing ? 'Syncing…' : 'Sync now'}
        </button>
      </section>
    </Screen>
  );
}

/** Help (task.md §11 Home): the few rules the floor needs. */
export function HelpScreen() {
  const navigate = useNavigate();
  return (
    <Screen title="Help" onBack={() => navigate('/floor')}>
      <ul className="fl-help">
        <li>Every action starts with a scan. If a label won't scan, use “Type code”.</li>
        <li>
          One short beep = OK. Two beeps = check the message. Long buzz and red screen = stop and
          read.
        </li>
        <li>Pause is the only way out of a task; your progress on that screen is not kept.</li>
        <li>
          No signal? Keep working. Your actions are saved on the device and sent when it reconnects.
        </li>
        <li>After 4 hours without a sync, new tasks are blocked until the device syncs.</li>
        <li>The screen locks after 10 idle minutes; enter your PIN to carry on.</li>
        <li>Refused actions appear under Exceptions with the reason. Tell your supervisor.</li>
      </ul>
    </Screen>
  );
}
