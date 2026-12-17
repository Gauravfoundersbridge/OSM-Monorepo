import { useState } from 'react';
import { Link } from 'react-router-dom';
import { errorMessages } from '../../../shared/errors';
import { formatDate } from '../../../shared/format';
import { Badge, EmptyState, ErrorList, Loading, Modal, PageHeader } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { useEntity } from '../../entityContext';
import { saveFile } from '../../gst/useGstinPeriod';
import { ScheduleModal } from '../components/ScheduleModal';
import {
  deleteSchedule,
  listRuns,
  listSchedules,
  reportCatalogue,
  ReportSchedule,
  runFile,
  saveSchedule,
  sendScheduleNow,
} from '../reportsApi';
import { paramsSummary, scheduleWhen } from '../reportsForm';

const STATUS = {
  sent: { tone: 'success', label: 'Sent' },
  queued: { tone: 'info', label: 'Waiting to send' },
  failed: { tone: 'danger', label: 'Failed' },
} as const;

/** Reports emailed on a schedule: what goes out, when, to whom, and the files sent. */
export function SchedulesPage(): JSX.Element {
  const { entity } = useEntity();
  const schedules = useAsync(() => listSchedules(entity.id), `${entity.id}|report-schedules`);
  const catalogue = useAsync(reportCatalogue, 'reports-catalogue');
  const [editing, setEditing] = useState<ReportSchedule | null>(null);
  const [history, setHistory] = useState<ReportSchedule | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [done, setDone] = useState('');
  const nameOf = (code: string) =>
    catalogue.data?.reports.find((r) => r.code === code)?.name ?? code;

  async function act(work: () => Promise<unknown>, message = '') {
    setErrors([]);
    setDone('');
    try {
      await work();
      setDone(message);
      schedules.reload();
    } catch (error) {
      setErrors(errorMessages(error));
    }
  }

  return (
    <>
      <PageHeader
        title="Scheduled Reports"
        subtitle="Reports emailed every week or month, with the period worked out on the day (for example last month's P&L on the 1st). To add one, open a report and press Schedule."
        actions={
          <Link className="button" to="/accounting/reports">
            All reports
          </Link>
        }
      />
      <p className="notice">
        Emails are kept in the <Link to="/accounting/sending-log">Sending Log</Link> as “Waiting to
        send” until email delivery is switched on for the platform. The files are here to download
        meanwhile.
      </p>
      <ErrorList errors={[...schedules.errors, ...errors]} />
      {done && <p className="notice">{done}</p>}
      {schedules.loading && !schedules.data ? (
        <Loading />
      ) : !schedules.data?.length ? (
        <EmptyState title="No scheduled reports yet">Open a report and press Schedule.</EmptyState>
      ) : (
        <div className="card flush">
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Schedule</th>
                  <th>When</th>
                  <th>To</th>
                  <th>Next</th>
                  <th>Last</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {schedules.data.map((s) => (
                  <tr key={s.id}>
                    <td>
                      <Link
                        to={`/accounting/reports/view/${s.reportCode}?${new URLSearchParams(s.params)}`}
                      >
                        {s.name}
                      </Link>
                      <div className="small muted">
                        {nameOf(s.reportCode)} · {paramsSummary(s.params)} ·{' '}
                        {s.fileFormat.toUpperCase()}
                      </div>
                    </td>
                    <td>{scheduleWhen(s)}</td>
                    <td className="small">{s.recipients.join(', ')}</td>
                    <td className="nowrap">
                      {s.isActive ? formatDate(s.nextRunOn) : <Badge>Paused</Badge>}
                    </td>
                    <td>
                      {s.lastStatus ? (
                        <Badge tone={STATUS[s.lastStatus].tone}>{STATUS[s.lastStatus].label}</Badge>
                      ) : (
                        <span className="muted">Not yet</span>
                      )}
                      {s.lastError && <div className="small loss">{s.lastError}</div>}
                    </td>
                    <td className="row-actions stack">
                      <button
                        type="button"
                        className="link"
                        onClick={() =>
                          act(
                            () => sendScheduleNow(s.id),
                            `${s.name}: made and sent to the Sending Log`,
                          )
                        }
                      >
                        Send now
                      </button>
                      <button type="button" className="link" onClick={() => setHistory(s)}>
                        Files sent
                      </button>
                      <button type="button" className="link" onClick={() => setEditing(s)}>
                        Edit
                      </button>
                      <button
                        type="button"
                        className="link"
                        onClick={() =>
                          act(() =>
                            saveSchedule(
                              {
                                entityId: s.entityId,
                                reportCode: s.reportCode,
                                name: s.name,
                                params: s.params,
                                fileFormat: s.fileFormat,
                                frequency: s.frequency,
                                dayOfWeek: s.dayOfWeek,
                                dayOfMonth: s.dayOfMonth,
                                recipients: s.recipients,
                                isActive: !s.isActive,
                              },
                              s.id,
                            ),
                          )
                        }
                      >
                        {s.isActive ? 'Pause' : 'Resume'}
                      </button>
                      <button
                        type="button"
                        className="link danger"
                        onClick={() => act(() => deleteSchedule(s.id))}
                      >
                        Delete
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      {editing && (
        <ScheduleModal
          reportCode={editing.reportCode}
          reportName={nameOf(editing.reportCode)}
          params={editing.params}
          existing={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            schedules.reload();
          }}
        />
      )}
      {history && <RunsModal schedule={history} onClose={() => setHistory(null)} />}
    </>
  );
}

function RunsModal({
  schedule,
  onClose,
}: {
  schedule: ReportSchedule;
  onClose: () => void;
}): JSX.Element {
  const runs = useAsync(() => listRuns(schedule.id), `runs|${schedule.id}`);
  const [errors, setErrors] = useState<string[]>([]);
  return (
    <Modal title={`Files sent: ${schedule.name}`} onClose={onClose} wide>
      <ErrorList errors={[...runs.errors, ...errors]} />
      {runs.loading && !runs.data ? (
        <Loading />
      ) : !runs.data?.length ? (
        <EmptyState title="Nothing sent yet" />
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Made on</th>
                <th>Period</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {runs.data.map((run) => (
                <tr key={run.id}>
                  <td className="nowrap">{formatDate(run.createdAt.slice(0, 10))}</td>
                  <td>{run.subtitle}</td>
                  <td>
                    <Badge tone={STATUS[run.status].tone}>{STATUS[run.status].label}</Badge>
                  </td>
                  <td className="row-actions">
                    <button
                      type="button"
                      className="link"
                      onClick={async () => {
                        try {
                          const file = await runFile(run);
                          saveFile(file.fileName, file.blob);
                        } catch (error) {
                          setErrors(errorMessages(error));
                        }
                      }}
                    >
                      Download
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Modal>
  );
}
