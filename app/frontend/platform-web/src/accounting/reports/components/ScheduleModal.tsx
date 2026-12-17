import { useState } from 'react';
import { errorMessages } from '../../../shared/errors';
import { ErrorList, Modal } from '../../../shared/ui';
import { useEntity } from '../../entityContext';
import { FileFormat, ReportSchedule, saveSchedule } from '../reportsApi';
import { FILE_FORMATS, paramsSummary, PRESETS, WEEKDAYS } from '../reportsForm';

/** Email a report weekly or monthly (Spec 3 §16 "schedule by email"). */
export function ScheduleModal({
  reportCode,
  reportName,
  params,
  existing,
  onClose,
  onSaved,
}: {
  reportCode: string;
  reportName: string;
  params: Record<string, string>;
  existing?: ReportSchedule;
  onClose: () => void;
  onSaved: (schedule: ReportSchedule) => void;
}): JSX.Element {
  const { entity } = useEntity();
  const fixedDates = params.preset === 'custom' || (!params.preset && !!params.from);
  const [name, setName] = useState(existing?.name ?? reportName);
  const [preset, setPreset] = useState(fixedDates ? 'last_month' : (params.preset ?? 'last_month'));
  const [fileFormat, setFileFormat] = useState<FileFormat>(existing?.fileFormat ?? 'xlsx');
  const [frequency, setFrequency] = useState<'weekly' | 'monthly'>(
    existing?.frequency ?? 'monthly',
  );
  const [dayOfWeek, setDayOfWeek] = useState(existing?.dayOfWeek ?? 1);
  const [dayOfMonth, setDayOfMonth] = useState(existing?.dayOfMonth ?? 1);
  const [recipients, setRecipients] = useState(existing?.recipients.join(', ') ?? '');
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const chosen: Record<string, string> = { ...params, preset };
  delete chosen.from;
  delete chosen.to;

  async function save() {
    setErrors([]);
    setBusy(true);
    try {
      const schedule = await saveSchedule(
        {
          entityId: entity.id,
          reportCode,
          name: name.trim(),
          params: chosen,
          fileFormat,
          frequency,
          dayOfWeek: frequency === 'weekly' ? dayOfWeek : null,
          dayOfMonth: frequency === 'monthly' ? dayOfMonth : null,
          recipients: recipients
            .split(/[,;\s]+/)
            .map((r) => r.trim())
            .filter(Boolean),
          isActive: existing?.isActive ?? true,
        },
        existing?.id,
      );
      onSaved(schedule);
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title={`Email ${reportName} on a schedule`}
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="primary" disabled={busy} onClick={save}>
            {existing ? 'Save schedule' : 'Create schedule'}
          </button>
        </>
      }
    >
      <ErrorList errors={errors} />
      <div className="grid two">
        <label>
          Name
          <input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
        </label>
        <label>
          Period in each email
          <select value={preset} onChange={(e) => setPreset(e.target.value)}>
            {PRESETS.filter(([value]) => value !== 'custom').map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label>
          How often
          <select
            value={frequency}
            onChange={(e) => setFrequency(e.target.value as 'weekly' | 'monthly')}
          >
            <option value="monthly">Every month</option>
            <option value="weekly">Every week</option>
          </select>
        </label>
        {frequency === 'weekly' ? (
          <label>
            On
            <select value={dayOfWeek} onChange={(e) => setDayOfWeek(Number(e.target.value))}>
              {WEEKDAYS.map((day, i) => (
                <option key={day} value={i + 1}>
                  {day}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <label>
            On day
            <select value={dayOfMonth} onChange={(e) => setDayOfMonth(Number(e.target.value))}>
              {Array.from({ length: 28 }, (_, i) => i + 1).map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          File
          <select value={fileFormat} onChange={(e) => setFileFormat(e.target.value as FileFormat)}>
            {FILE_FORMATS.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Email to (up to 10, separated by commas)
          <input
            value={recipients}
            placeholder="founder@yourbrand.in, ca@firm.in"
            onChange={(e) => setRecipients(e.target.value)}
          />
        </label>
      </div>
      <p className="small muted">
        Sends {paramsSummary(chosen) || 'the report'}, worked out on the day it goes out (early
        morning, India time).{' '}
        {fixedDates && 'Fixed dates cannot repeat, so the period is a moving one. '}
        Emails wait in the Sending Log until email delivery is switched on for the platform.
      </p>
    </Modal>
  );
}
