import { useState } from 'react';
import { Link } from 'react-router-dom';
import { errorMessages } from '../../../shared/errors';
import { formatDate, formatInr } from '../../../shared/format';
import { Badge, EmptyState, ErrorList, Loading, PageHeader } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { GstinPeriodBar } from '../components/GstinPeriodBar';
import { totalHeads } from '../gstForm';
import { rcmRegister, selfInvoices } from '../gstApi';
import { useGstinPeriod } from '../useGstinPeriod';

/** Spec 3 §8.1 "Reverse charge register": purchases where you pay the GST, with self-invoices. */
export function RcmPage(): JSX.Element {
  const gp = useGstinPeriod();
  const data = useAsync(
    async () => (gp.reg ? rcmRegister(gp.reg.id, gp.period) : []),
    `rcm|${gp.reg?.id}|${gp.period}`,
  );
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const rows = data.data ?? [];
  const missing = rows.filter((r) => !r.selfInvoiceNo).length;

  async function generate() {
    if (!gp.reg) return;
    setBusy(true);
    setErrors([]);
    try {
      data.setData(await selfInvoices(gp.reg.id, gp.period));
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setBusy(false);
    }
  }

  if (gp.loading) return <Loading />;
  return (
    <>
      <PageHeader
        title="Reverse Charge"
        subtitle="Purchases where you, the buyer, pay the GST: freight by a GTA, legal services, foreign services such as ad platforms, and some unregistered vendors. Each needs a self-invoice; the tax is paid in cash in GSTR-3B and claimed back as credit."
        actions={
          !!missing && (
            <button type="button" className="primary" disabled={busy} onClick={generate}>
              Number {missing} self-invoice{missing === 1 ? '' : 's'}
            </button>
          )
        }
      />
      <GstinPeriodBar state={gp} />
      <ErrorList errors={[...gp.errors, ...data.errors, ...errors]} />
      {data.loading && !data.data ? (
        <Loading />
      ) : !rows.length ? (
        <EmptyState title="No reverse-charge purchases this month">
          <p className="muted">
            A bill from an overseas vendor, or one marked reverse charge, appears here.
          </p>
        </EmptyState>
      ) : (
        <div className="card flush">
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Self-invoice</th>
                  <th>Vendor document</th>
                  <th>Date</th>
                  <th>Supplier</th>
                  <th className="num">Taxable</th>
                  <th className="num">Tax payable</th>
                  <th>ITC</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.sourceId}>
                    <td>{r.selfInvoiceNo ?? <Badge tone="warning">Not numbered</Badge>}</td>
                    <td>
                      <Link
                        to={`/accounting/${r.sourceKind === 'bill' ? 'bills' : 'expenses'}/${r.sourceId}`}
                      >
                        {r.documentNo}
                      </Link>
                    </td>
                    <td className="nowrap">{formatDate(r.date)}</td>
                    <td>
                      {r.supplierName}
                      <div className="small muted">
                        {r.supplierGstin ?? 'Unregistered / overseas'}
                      </div>
                    </td>
                    <td className="num">{formatInr(r.taxablePaise)}</td>
                    <td className="num">{formatInr(totalHeads(r))}</td>
                    <td>
                      {r.itcClaimed ? (
                        <Badge tone="success">Claimed</Badge>
                      ) : (
                        <Badge>Blocked</Badge>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </>
  );
}
