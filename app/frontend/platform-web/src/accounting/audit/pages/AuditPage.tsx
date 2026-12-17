import { useState } from 'react';
import { Link } from 'react-router-dom';
import { errorMessages } from '../../../shared/errors';
import { formatDate, todayIso } from '../../../shared/format';
import { Badge, EmptyState, ErrorList, Loading, Modal, PageHeader } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { useEntity } from '../../entityContext';
import { saveFile } from '../../gst/useGstinPeriod';
import {
  AuditorPack,
  buildPack,
  closeEngagement,
  createEngagement,
  fiscalYears,
  listEngagements,
  listPacks,
  packFile,
} from '../auditApi';
import { setViewAsAuditor } from '../viewAs';

const size = (bytes: number) =>
  bytes > 1024 * 1024
    ? `${(bytes / 1024 / 1024).toFixed(1)} MB`
    : `${Math.max(1, Math.round(bytes / 1024))} KB`;

/**
 * Audit (Spec 3 §2, §16): the auditor pack (the year's reports in one download) and
 * auditors' read-only access to the year under audit.
 */
export function AuditPage(): JSX.Element {
  const { entity } = useEntity();
  const years = fiscalYears(entity.booksBeginDate, todayIso(), entity.fyStartMonth);
  const [year, setYear] = useState(years[1]?.from ?? years[0].from);
  const packs = useAsync(() => listPacks(entity.id), `${entity.id}|packs`);
  const engagements = useAsync(() => listEngagements(entity.id), `${entity.id}|engagements`);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [open, setOpen] = useState<AuditorPack | null>(null);
  const [adding, setAdding] = useState(false);
  const yearName = (from: string) => years.find((y) => y.from === from)?.name ?? formatDate(from);

  async function prepare() {
    setErrors([]);
    setBusy(true);
    try {
      const pack = await buildPack(entity.id, year);
      packs.reload();
      setOpen(pack);
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setBusy(false);
    }
  }

  async function download(pack: AuditorPack) {
    setErrors([]);
    try {
      const file = await packFile(pack);
      saveFile(file.fileName, file.blob);
    } catch (error) {
      setErrors(errorMessages(error));
    }
  }

  return (
    <>
      <PageHeader
        title="Audit"
        subtitle="Everything the statutory auditor asks for at year end, in one download, and read-only access for the auditor to the year under audit."
      />
      <ErrorList errors={[...packs.errors, ...engagements.errors, ...errors]} />

      <section className="card">
        <h3>Auditor pack</h3>
        <p className="small muted">
          One ZIP with the year’s trial balance, Schedule III statements, cash flow, general ledger,
          journals, sales and purchase registers, ageing, bank reconciliation, GST and TDS reports
          and the audit trail — each an Excel file — plus a contents sheet that shows whether every
          report ties. Best made after the year is locked.
        </p>
        <div className="filters">
          <label>
            Financial year
            <select value={year} onChange={(e) => setYear(e.target.value)}>
              {years.map((y) => (
                <option key={y.from} value={y.from}>
                  {y.name}
                </option>
              ))}
            </select>
          </label>
          <button type="button" className="primary" disabled={busy} onClick={prepare}>
            {busy ? 'Preparing… (this can take a minute)' : 'Prepare pack'}
          </button>
        </div>
        {packs.loading && !packs.data ? (
          <Loading />
        ) : !packs.data?.length ? (
          <EmptyState title="No packs made yet" />
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Year</th>
                  <th>Made</th>
                  <th>By</th>
                  <th>Reports</th>
                  <th>Warnings</th>
                  <th className="num">Size</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {packs.data.map((p) => {
                  const failed = p.contents.filter(
                    (c) => c.error || c.checks.some((k) => !k.ok),
                  ).length;
                  return (
                    <tr key={p.id}>
                      <td>{yearName(p.yearFrom)}</td>
                      <td className="nowrap">{formatDate(p.createdAt.slice(0, 10))}</td>
                      <td>{p.createdBy}</td>
                      <td>
                        {p.contents.length}{' '}
                        {failed ? (
                          <Badge tone="danger">{failed} not tied</Badge>
                        ) : (
                          <Badge tone="success">All tied</Badge>
                        )}
                      </td>
                      <td>
                        {p.warnings.length ? (
                          <Badge tone="warning">{p.warnings.length}</Badge>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="num nowrap">{size(p.bytes)}</td>
                      <td className="row-actions stack">
                        <button type="button" className="link" onClick={() => setOpen(p)}>
                          Contents
                        </button>
                        <button type="button" className="link" onClick={() => download(p)}>
                          Download
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="card">
        <h3>Auditors</h3>
        <p className="small muted">
          Give the auditor read-only access to one financial year: they can open every report, the
          ledger and the entries of that year, and download its pack, but nothing else and nothing
          can be changed. They sign in with this email once platform login is switched on.
        </p>
        <div className="actions">
          <button type="button" className="primary" onClick={() => setAdding(true)}>
            Give an auditor access
          </button>
        </div>
        {!engagements.data?.length ? (
          <EmptyState title="No auditors yet" />
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Auditor</th>
                  <th>Email</th>
                  <th>Year</th>
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {engagements.data.map((e) => (
                  <tr key={e.id}>
                    <td>
                      {e.auditorName}
                      {e.firm && <div className="small muted">{e.firm}</div>}
                    </td>
                    <td>{e.email}</td>
                    <td>{yearName(e.yearFrom)}</td>
                    <td>
                      {e.status === 'active' ? (
                        <Badge tone="success">Has access</Badge>
                      ) : (
                        <Badge>
                          Closed {e.closedAt ? formatDate(e.closedAt.slice(0, 10)) : ''}
                        </Badge>
                      )}
                    </td>
                    <td className="row-actions stack">
                      {e.status === 'active' && (
                        <>
                          <button
                            type="button"
                            className="link"
                            title="Local development only: see Books as this auditor"
                            onClick={() => {
                              setViewAsAuditor(e.email);
                              window.location.assign('/accounting/reports');
                            }}
                          >
                            Try as this auditor
                          </button>
                          <button
                            type="button"
                            className="link danger"
                            onClick={async () => {
                              try {
                                await closeEngagement(e.id);
                                engagements.reload();
                              } catch (error) {
                                setErrors(errorMessages(error));
                              }
                            }}
                          >
                            End access
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {open && (
        <Modal
          title={`Auditor pack: ${yearName(open.yearFrom)}`}
          onClose={() => setOpen(null)}
          wide
        >
          {open.warnings.length > 0 && (
            <div className="notice warning">
              <strong>Before relying on this pack</strong>
              <ul>
                {open.warnings.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
              <Link to="/accounting/close">Close Checklist</Link>
            </div>
          )}
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>File</th>
                  <th className="num">Rows</th>
                  <th>Checks</th>
                </tr>
              </thead>
              <tbody>
                {open.contents.map((c) => (
                  <tr key={c.name}>
                    <td>{c.name}</td>
                    <td className="num">{c.rows}</td>
                    <td>
                      {c.error ? (
                        <Badge tone="danger">Not made: {c.error}</Badge>
                      ) : c.checks.length ? (
                        c.checks.map((k) => (
                          <div key={k.label}>
                            <Badge tone={k.ok ? 'success' : 'danger'}>
                              {k.ok ? 'Tied' : 'Not tied'}
                            </Badge>{' '}
                            <span className="small">{k.label}</span>
                          </div>
                        ))
                      ) : (
                        <span className="muted">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="actions">
            <button type="button" className="primary" onClick={() => download(open)}>
              Download {size(open.bytes)}
            </button>
          </div>
        </Modal>
      )}
      {adding && (
        <EngagementModal
          years={years}
          initial={year}
          onClose={() => setAdding(false)}
          onSave={async (input) => {
            await createEngagement({ entityId: entity.id, ...input });
            setAdding(false);
            engagements.reload();
          }}
        />
      )}
    </>
  );
}

function EngagementModal({
  years,
  initial,
  onClose,
  onSave,
}: {
  years: Array<{ from: string; name: string }>;
  initial: string;
  onClose: () => void;
  onSave: (input: {
    auditorName: string;
    firm: string;
    email: string;
    yearContaining: string;
  }) => Promise<void>;
}): JSX.Element {
  const [auditorName, setName] = useState('');
  const [firm, setFirm] = useState('');
  const [email, setEmail] = useState('');
  const [year, setYear] = useState(initial);
  const [errors, setErrors] = useState<string[]>([]);
  const save = async () => {
    setErrors([]);
    try {
      await onSave({ auditorName, firm, email, yearContaining: year });
    } catch (error) {
      setErrors(errorMessages(error));
    }
  };
  return (
    <Modal
      title="Give an auditor access"
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="primary" onClick={save}>
            Give access
          </button>
        </>
      }
    >
      <ErrorList errors={errors} />
      <div className="grid two">
        <label>
          Auditor’s name
          <input value={auditorName} maxLength={120} onChange={(e) => setName(e.target.value)} />
        </label>
        <label>
          Firm
          <input
            value={firm}
            maxLength={160}
            placeholder="Iyer & Co, Chartered Accountants"
            onChange={(e) => setFirm(e.target.value)}
          />
        </label>
        <label>
          Email (they sign in with it)
          <input
            type="email"
            value={email}
            maxLength={200}
            placeholder="audit@firm.in"
            onChange={(e) => setEmail(e.target.value)}
          />
        </label>
        <label>
          Year under audit
          <select value={year} onChange={(e) => setYear(e.target.value)}>
            {years.map((y) => (
              <option key={y.from} value={y.from}>
                {y.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className="small muted">
        Read-only, that year only. End the access when the audit is signed.
      </p>
    </Modal>
  );
}
