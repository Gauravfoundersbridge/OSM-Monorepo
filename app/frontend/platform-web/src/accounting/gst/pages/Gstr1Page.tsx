import { ReactNode, useState } from 'react';
import { Link } from 'react-router-dom';
import { errorMessages } from '../../../shared/errors';
import { formatDate, formatInr } from '../../../shared/format';
import { Badge, EmptyState, ErrorList, Loading, PageHeader, Tabs } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { useEntity } from '../../entityContext';
import { GstinPeriodBar } from '../components/GstinPeriodBar';
import { FileModal } from '../components/FileModal';
import { periodLabel } from '../gstForm';
import { getReturn, gstr1Json, listReturns, prepareGstr1 } from '../gstApi';
import { Gstr1Section, Gstr1SectionRow, SectionSummary } from '../gstTypes';
import { saveFile, useGstinPeriod } from '../useGstinPeriod';

const n = (v: unknown) => (typeof v === 'number' ? v : 0);
const tax = (r: Gstr1SectionRow) =>
  n(r.igstPaise) + n(r.cgstPaise) + n(r.sgstPaise) + n(r.cessPaise);
const docLink = (section: string, r: Gstr1SectionRow) =>
  `/accounting/${section === 'cdnr' || section === 'cdnur' ? 'credit-notes' : 'invoices'}/${r.id}`;

/** Spec 3 §8.1 "GSTR-1": the month's sales, table by table, as the portal wants them. */
export function Gstr1Page(): JSX.Element {
  const { entity } = useEntity();
  const gp = useGstinPeriod();
  const key = `${entity.id}|gstr1|${gp.reg?.id}|${gp.period}`;
  const current = useAsync(async () => {
    if (!gp.reg) return null;
    const list = await listReturns(entity.id, gp.reg.id, 'gstr1');
    const hit = list.find((r) => r.period === gp.period);
    return hit ? getReturn(hit.id) : null;
  }, key);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [filing, setFiling] = useState(false);
  const [tab, setTab] = useState('b2b');
  const r = current.data;

  async function prepare() {
    if (!gp.reg) return;
    setBusy(true);
    setErrors([]);
    try {
      current.setData(await prepareGstr1(gp.reg.id, gp.period));
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setBusy(false);
    }
  }

  async function download() {
    if (!r) return;
    try {
      const file = await gstr1Json(r.id);
      saveFile(file.fileName, file.blob);
    } catch (error) {
      setErrors(errorMessages(error));
    }
  }

  if (gp.loading) return <Loading />;
  const sections = r?.summary.sections ?? [];
  const errorsInReturn = (r?.issues ?? []).filter((i) => i.level === 'error');
  const warnings = (r?.issues ?? []).filter((i) => i.level === 'warning');
  const active = r?.sections?.find((s) => s.section === tab);
  const summary = sections.find((s) => s.key === tab);

  return (
    <>
      <PageHeader
        title={
          <>
            GSTR-1{' '}
            {r && (
              <Badge tone={r.status === 'filed' ? 'success' : 'info'}>
                {r.status === 'filed' ? 'Filed' : 'Prepared'}
              </Badge>
            )}
          </>
        }
        subtitle="Your sales of the period for the GST portal: prepare it from Books, download the JSON, upload it on the portal, then record the ARN."
        actions={
          gp.reg && (
            <>
              {r && (
                <button type="button" onClick={download}>
                  Download JSON
                </button>
              )}
              {r?.status !== 'filed' && (
                <button
                  type="button"
                  className={r ? '' : 'primary'}
                  disabled={busy}
                  onClick={prepare}
                >
                  {busy ? 'Preparing…' : r ? 'Prepare again' : 'Prepare GSTR-1'}
                </button>
              )}
              {r?.status === 'prepared' && (
                <button
                  type="button"
                  className="primary"
                  disabled={!!errorsInReturn.length}
                  onClick={() => setFiling(true)}
                >
                  Mark as filed
                </button>
              )}
            </>
          )
        }
      />
      <GstinPeriodBar state={gp} />
      <ErrorList errors={[...gp.errors, ...current.errors, ...errors]} />
      {current.loading && !current.data ? (
        <Loading />
      ) : !r ? (
        gp.reg && (
          <EmptyState
            title={`GSTR-1 for ${periodLabel(gp.period, gp.reg.filingFrequency)} is not prepared yet`}
          >
            <p className="muted">
              Books reads every posted invoice and credit note of this GSTIN in the period and
              builds the return's tables.
            </p>
          </EmptyState>
        )
      ) : (
        <>
          {r.status === 'filed' ? (
            <p className="notice">
              Filed on {formatDate(r.filedOn)} with ARN <strong>{r.arn}</strong>. Sales documents of
              this GSTIN dated {formatDate(r.periodFrom)} to {formatDate(r.periodTo)} are locked:
              correct a mistake with a credit note in an open month.
            </p>
          ) : (
            <div className="notice warning">
              <strong>Next steps</strong>
              <ol>
                <li>Check the tables below and fix anything flagged in red.</li>
                <li>
                  Download the JSON and upload it on the GST portal (Returns → GSTR-1 → Prepare
                  offline → Upload).
                </li>
                <li>
                  File it on the portal, then Mark as filed here with the ARN. Prepared on{' '}
                  {formatDate(r.preparedAt.slice(0, 10))}; if a sale changes, prepare again.
                </li>
              </ol>
            </div>
          )}
          {!!errorsInReturn.length && (
            <div className="ui-errors">
              <strong>Fix before filing</strong>
              <ul>
                {errorsInReturn.map((i) => (
                  <li key={`${i.code}|${i.documentId}|${i.message}`}>
                    {i.documentId ? (
                      <Link to={`/accounting/invoices/${i.documentId}`}>{i.message}</Link>
                    ) : (
                      i.message
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {!!warnings.length && (
            <details className="card">
              <summary>
                {warnings.length} warning{warnings.length === 1 ? '' : 's'} to check
              </summary>
              <ul className="plain small">
                {warnings.map((i, k) => (
                  <li key={k}>{i.message}</li>
                ))}
              </ul>
            </details>
          )}
          <div className="cards">
            <div className="card stat">
              <span className="muted">Taxable value</span>
              <strong>{formatInr(r.summary.totals?.taxablePaise ?? 0)}</strong>
              <span className="small muted">net of credit notes</span>
            </div>
            <div className="card stat">
              <span className="muted">IGST</span>
              <strong>{formatInr(r.summary.totals?.igstPaise ?? 0)}</strong>
            </div>
            <div className="card stat">
              <span className="muted">CGST + SGST</span>
              <strong>
                {formatInr((r.summary.totals?.cgstPaise ?? 0) + (r.summary.totals?.sgstPaise ?? 0))}
              </strong>
            </div>
            <div className="card stat">
              <span className="muted">Documents</span>
              <strong>{r.documentIds.length}</strong>
              <span className="small muted">invoices and credit notes</span>
            </div>
          </div>
          <Tabs
            items={sections.map((s) => ({
              value: s.key,
              label: `${s.table.split(',')[0]} ${shortLabel(s)}`,
              count: s.totals.count,
            }))}
            value={tab}
            onChange={setTab}
          />
          {summary && (
            <p className="small muted">
              Table {summary.table}: {summary.label}
            </p>
          )}
          {active && <SectionTable section={active} />}
        </>
      )}
      {filing && r && (
        <FileModal
          title={`Mark GSTR-1 ${periodLabel(r.period)} as filed`}
          ret={r}
          onClose={() => setFiling(false)}
          onFiled={(saved) => {
            setFiling(false);
            current.setData({ ...saved, sections: r.sections });
          }}
        />
      )}
    </>
  );
}

function shortLabel(s: SectionSummary): string {
  const map: Record<string, string> = {
    b2b: 'B2B',
    b2cl: 'B2C large',
    b2cs: 'B2C small',
    exp: 'Exports',
    cdnr: 'Credit notes (reg.)',
    cdnur: 'Credit notes (unreg.)',
    nil: 'Nil / exempt',
    hsn: 'HSN',
    docs: 'Documents',
  };
  return map[s.key] ?? s.label;
}

function SectionTable({ section }: { section: Gstr1Section }): JSX.Element {
  const rows = section.rows;
  if (!rows.length) return <EmptyState title="Nothing in this table for the period" />;
  const key = section.section;
  if (key === 'b2cs')
    return (
      <Table
        head={['Supply', 'Place of supply', 'Rate', 'Taxable', 'IGST', 'CGST', 'SGST', 'Cess']}
      >
        {rows.map((r, i) => (
          <tr key={i}>
            <td>{String(r.supplyType)}</td>
            <td>{String(r.placeOfSupply)}</td>
            <td className="num">{n(r.rateBp) / 100}%</td>
            <Money v={r.taxablePaise} />
            <Money v={r.igstPaise} />
            <Money v={r.cgstPaise} />
            <Money v={r.sgstPaise} />
            <Money v={r.cessPaise} />
          </tr>
        ))}
      </Table>
    );
  if (key === 'nil')
    return (
      <Table head={['Supply', 'Exempt', 'Nil rated', 'Non-GST']}>
        {rows.map((r, i) => (
          <tr key={i}>
            <td>{String(r.supplyType)}</td>
            <Money v={r.exemptPaise} />
            <Money v={r.nilPaise} />
            <Money v={r.nonGstPaise} />
          </tr>
        ))}
      </Table>
    );
  if (key === 'hsn')
    return (
      <Table head={['Tab', 'HSN/SAC', 'Description', 'UQC', 'Quantity', 'Rate', 'Taxable', 'Tax']}>
        {rows.map((r, i) => (
          <tr key={i}>
            <td>{String(r.tab)}</td>
            <td>{String(r.hsn) || <span className="off">missing</span>}</td>
            <td className="clip">{String(r.description)}</td>
            <td>{String(r.uqc)}</td>
            <td className="num">{n(r.quantity)}</td>
            <td className="num">{n(r.rateBp) / 100}%</td>
            <Money v={r.taxablePaise} />
            <td className="num">{formatInr(tax(r))}</td>
          </tr>
        ))}
      </Table>
    );
  if (key === 'docs')
    return (
      <Table head={['Document', 'From', 'To', 'Total', 'Cancelled', 'Net issued']}>
        {rows.map((r, i) => (
          <tr key={i}>
            <td>{String(r.type)}</td>
            <td>{String(r.from)}</td>
            <td>{String(r.to)}</td>
            <td className="num">{n(r.totnum)}</td>
            <td className="num">{n(r.cancel)}</td>
            <td className="num">{n(r.net_issue)}</td>
          </tr>
        ))}
      </Table>
    );
  return (
    <Table
      head={['Number', 'Date', 'Party', 'GSTIN', 'Place of supply', 'Value', 'Taxable', 'Tax']}
    >
      {rows.map((r) => (
        <tr key={String(r.id)}>
          <td>
            <Link to={docLink(key, r)}>{String(r.number)}</Link>
            {r.reverseCharge === true && (
              <>
                {' '}
                <Badge tone="info">RCM</Badge>
              </>
            )}
            {!!r.originalNo && <div className="small muted">against {String(r.originalNo)}</div>}
          </td>
          <td className="nowrap">{formatDate(String(r.date))}</td>
          <td className="clip">{String(r.party ?? '')}</td>
          <td className="small">{String(r.gstin ?? '—')}</td>
          <td>{String(r.placeOfSupply)}</td>
          <Money v={r.valuePaise} />
          <Money v={r.taxablePaise} />
          <td className="num">{formatInr(tax(r))}</td>
        </tr>
      ))}
    </Table>
  );
}

function Table({ head, children }: { head: string[]; children: ReactNode }): JSX.Element {
  return (
    <div className="card flush">
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              {head.map((h, i) => (
                <th key={h} className={i >= head.length - 4 && h !== 'Tab' ? 'num' : undefined}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>{children}</tbody>
        </table>
      </div>
    </div>
  );
}

function Money({ v }: { v: unknown }): JSX.Element {
  return <td className="num">{formatInr(n(v))}</td>;
}
