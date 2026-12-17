import { useState } from 'react';
import { Link } from 'react-router-dom';
import { errorMessages } from '../../shared/errors';
import { Badge, EmptyState, ErrorList, Loading, Modal, PageHeader } from '../../shared/ui';
import { useAsync } from '../../shared/useAsync';
import { useEntity } from '../entityContext';
import {
  Catalogue,
  CatalogueRow,
  getCatalogue,
  getSample,
  IngestResult,
  installDefaults,
  PostingSettings,
  saveSettings,
  sendSample,
} from './automationApi';

const SOURCES: Array<{ prefix: string; title: string; text: string }> = [
  {
    prefix: 'oms.',
    title: 'Orders (OMS)',
    text: 'Orders invoiced, shipped, delivered, cancelled, returned and refunded.',
  },
  {
    prefix: 'wms.',
    title: 'Warehouse (WMS)',
    text: 'Cost of goods at dispatch, returns graded, stock adjustments and transfers.',
  },
  {
    prefix: 'recon.',
    title: 'Reconciliation (Recon)',
    text: 'Settlements, COD remittances, courier invoices, recoveries and accepted differences.',
  },
];

const OUTCOME: Record<IngestResult['outcome'], string> = {
  posted: 'Posted',
  exception: 'Could not post — see Posting Exceptions',
  duplicate: 'Already received',
  ignored: 'Ignored',
  skipped: 'Recorded; this rule posts nothing',
};

/**
 * Spec 3 §9 "Automatic postings": the entry Books writes for each event from OMS, WMS and
 * Recon. The rules ship with the D2C chart; the accountant may change accounts (a new
 * version), never the events.
 */
export function AutomationPage(): JSX.Element {
  const { entity } = useEntity();
  const data = useAsync(() => getCatalogue(entity.id), `${entity.id}|automation`);
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [sample, setSample] = useState<{ row: CatalogueRow; json: string } | null>(null);
  const [sent, setSent] = useState<{ row: CatalogueRow; result: IngestResult } | null>(null);
  const c = data.data;

  async function install() {
    setBusy(true);
    setErrors([]);
    try {
      await installDefaults(entity.id);
      data.reload();
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setBusy(false);
    }
  }

  async function showSample(row: CatalogueRow) {
    try {
      setSample({ row, json: JSON.stringify(await getSample(entity.id, row.key), null, 2) });
    } catch (error) {
      setErrors(errorMessages(error));
    }
  }

  async function send(row: CatalogueRow) {
    setBusy(true);
    setErrors([]);
    try {
      setSent({ row, result: await sendSample(entity.id, row.key) });
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader
        title="Automatic Postings"
        subtitle="When OMS, WMS or Recon report an event, Books writes the accounting entry itself with these rules. Website and marketplace orders also become invoices, returns credit notes."
        actions={
          c && c.missing > 0 ? (
            <button type="button" className="primary" disabled={busy} onClick={install}>
              Install the default rules ({c.missing})
            </button>
          ) : undefined
        }
      />
      <ErrorList errors={[...data.errors, ...errors]} />
      {sent && (
        <p className={`notice ${sent.result.outcome === 'exception' ? 'warning' : ''}`}>
          Test event for <strong>{sent.row.name}</strong>: {OUTCOME[sent.result.outcome]}.{' '}
          {sent.result.journalId && (
            <Link to={`/accounting/journals/${sent.result.journalId}`}>Open the journal</Link>
          )}
          {sent.result.exceptionId && (
            <Link to="/accounting/exceptions">Open Posting Exceptions</Link>
          )}
        </p>
      )}
      {data.loading && !c ? (
        <Loading />
      ) : !c ? null : (
        <>
          {c.missing > 0 && (
            <p className="notice warning">
              {c.installed === 0
                ? 'The default rules are not installed yet: until they are, every event from OMS, WMS and Recon lands in Posting Exceptions.'
                : `${c.missing} default rules are not installed.`}
            </p>
          )}
          <SettingsCard entityId={entity.id} settings={c.settings} onSaved={data.reload} />
          {SOURCES.map((src) => (
            <RuleGroup
              key={src.prefix}
              title={src.title}
              text={src.text}
              rows={c.rules.filter((r) => r.eventType.startsWith(src.prefix))}
              catalogue={c}
              busy={busy}
              onSample={showSample}
              onSend={send}
            />
          ))}
          <section className="card flush">
            <h3 className="pad">Posted by Books' own documents</h3>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Event</th>
                    <th>Journal</th>
                    <th>Where</th>
                  </tr>
                </thead>
                <tbody>
                  {c.builtIn.map((b) => (
                    <tr key={b.eventType}>
                      <td>
                        {b.name}
                        <div className="small muted">{b.eventType}</div>
                      </td>
                      <td className="small">{b.summary}</td>
                      <td className="small">{b.where}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
      {sample && (
        <Modal title={`Sample event: ${sample.row.name}`} onClose={() => setSample(null)} wide>
          <p className="small muted">
            What {sample.row.eventType.split('.')[0].toUpperCase()} sends for this rule, made out
            for this company. The full contract is in docs/accounting/23-b7-automation-close.md.
          </p>
          <pre className="code">{sample.json}</pre>
        </Modal>
      )}
    </>
  );
}

function RuleGroup({
  title,
  text,
  rows,
  catalogue,
  busy,
  onSample,
  onSend,
}: {
  title: string;
  text: string;
  rows: CatalogueRow[];
  catalogue: Catalogue;
  busy: boolean;
  onSample: (row: CatalogueRow) => void;
  onSend: (row: CatalogueRow) => void;
}): JSX.Element {
  return (
    <section className="card flush">
      <h3 className="pad">
        {title}
        <span className="small muted"> · {text}</span>
      </h3>
      {!rows.length ? (
        <EmptyState title="No rules" />
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Rule</th>
                <th>Journal</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key}>
                  <td>
                    {r.name}
                    <div className="small muted">{r.eventType}</div>
                  </td>
                  <td className="small">{r.summary}</td>
                  <td className="nowrap">
                    {!r.rule ? (
                      <Badge tone="warning">Not installed</Badge>
                    ) : !r.rule.isActive ? (
                      <Badge>Off</Badge>
                    ) : r.rule.changed ? (
                      <Badge tone="info">Changed · v{r.rule.version}</Badge>
                    ) : (
                      <Badge tone="success">Default</Badge>
                    )}
                  </td>
                  <td className="row-actions stack">
                    <button type="button" className="link" onClick={() => onSample(r)}>
                      Sample
                    </button>
                    {catalogue.canSendSamples && r.rule?.isActive && (
                      <button type="button" disabled={busy} onClick={() => onSend(r)}>
                        Send test event
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function SettingsCard({
  entityId,
  settings,
  onSaved,
}: {
  entityId: string;
  settings: PostingSettings;
  onSaved: () => void;
}): JSX.Element {
  const [form, setForm] = useState(settings);
  const [errors, setErrors] = useState<string[]>([]);
  const [saved, setSaved] = useState(false);
  const changed =
    form.revenueRecognition !== settings.revenueRecognition ||
    form.recoveryPosting !== settings.recoveryPosting;

  async function save() {
    setErrors([]);
    try {
      await saveSettings(entityId, form);
      setSaved(true);
      onSaved();
    } catch (error) {
      setErrors(errorMessages(error));
    }
  }

  return (
    <section className="card">
      <h3>Posting settings</h3>
      <ErrorList errors={errors} />
      <div className="grid">
        <label>
          Website revenue (prepaid and COD)
          <select
            value={form.revenueRecognition}
            onChange={(e) => {
              setSaved(false);
              setForm({
                ...form,
                revenueRecognition: e.target.value as PostingSettings['revenueRecognition'],
              });
            }}
          >
            <option value="dispatch">At dispatch (when OMS invoices)</option>
            <option value="delivery">At delivery (deferred until delivered)</option>
          </select>
          <span className="small muted">Marketplace sales are always at dispatch.</span>
        </label>
        <label>
          Recoveries from Recon
          <select
            value={form.recoveryPosting}
            onChange={(e) => {
              setSaved(false);
              setForm({
                ...form,
                recoveryPosting: e.target.value as PostingSettings['recoveryPosting'],
              });
            }}
          >
            <option value="income">As recovery income</option>
            <option value="reverse_expense">As a reduction of the original expense</option>
          </select>
        </label>
      </div>
      <div className="actions">
        <button type="button" className="primary" disabled={!changed} onClick={save}>
          Save settings
        </button>
        {saved && <span className="small muted">Saved. New events follow these settings.</span>}
      </div>
    </section>
  );
}
