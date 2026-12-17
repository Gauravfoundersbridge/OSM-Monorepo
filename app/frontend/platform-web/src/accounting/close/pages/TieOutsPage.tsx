import { useState } from 'react';
import { Link } from 'react-router-dom';
import { formatDate, formatInr, todayIso } from '../../../shared/format';
import { Badge, EmptyState, ErrorList, Loading, Modal, PageHeader } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { useEntity } from '../../entityContext';
import { getOpenItems, getTieOuts, TieOutRow } from '../closeApi';
import { BUCKETS, controlGroup, TIE_STATUS } from '../closeForm';

const DOC_PATHS: Record<string, string> = {
  invoice: '/accounting/invoices',
  bill: '/accounting/bills',
  purchase_receive: '/accounting/purchase-receives',
};

/**
 * Control account tie-outs (Spec 3 §8.3, §16). Money owed by Amazon, Razorpay or a courier
 * sits in a control account until their settlement clears it, order by order. A control is
 * tied when every rupee in it belongs to a named order, AWB, document or settlement.
 */
export function TieOutsPage(): JSX.Element {
  const { entity } = useEntity();
  const [asOf, setAsOf] = useState(todayIso());
  const data = useAsync(() => getTieOuts(entity.id, asOf), `${entity.id}|tie-outs|${asOf}`);
  const [open, setOpen] = useState<TieOutRow | null>(null);
  const v = data.data;
  const groups = v
    ? [...new Set(v.rows.map((r) => controlGroup(r)))].map((g) => ({
        title: g,
        rows: v.rows.filter((r) => controlGroup(r) === g),
      }))
    : [];
  return (
    <>
      <PageHeader
        title="Control Tie-outs"
        subtitle="What each marketplace, payment gateway and courier still owes, order by order, and the other control accounts. Open items should clear with the next settlements; old ones need a follow-up."
      />
      <div className="filters">
        <label>
          As of
          <input type="date" value={asOf} onChange={(e) => setAsOf(e.target.value)} />
        </label>
      </div>
      <ErrorList errors={data.errors} />
      {data.loading && !v ? (
        <Loading />
      ) : !v?.rows.length ? (
        <EmptyState title={`No control balances on ${formatDate(asOf)}`}>
          <p className="muted">
            They appear once orders, settlements and goods receipts are posted.
          </p>
        </EmptyState>
      ) : (
        <>
          <div className="cards">
            <div className="card stat">
              <span className="muted">Tied</span>
              <strong>{v.tied}</strong>
            </div>
            <div className="card stat">
              <span className="muted">Not tied</span>
              <strong className={v.notTied ? 'loss' : undefined}>{v.notTied}</strong>
            </div>
          </div>
          {groups.map((g) => (
            <section key={g.title} className="card flush">
              <h3 className="pad">{g.title}</h3>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Account</th>
                      <th className="num">Balance</th>
                      <th className="num">Open items</th>
                      {BUCKETS.map((b) => (
                        <th key={b} className="num">
                          {b} days
                        </th>
                      ))}
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {g.rows.map((r) => (
                      <tr key={r.accountId}>
                        <td>
                          <button type="button" className="link" onClick={() => setOpen(r)}>
                            {r.code} {r.name}
                          </button>
                          {r.unreferencedPaise !== 0 && (
                            <div className="small loss">
                              {formatInr(Math.abs(r.unreferencedPaise))} without an order or
                              document
                            </div>
                          )}
                          {r.mismatches > 0 && (
                            <div className="small loss">
                              {r.mismatches} documents disagree with their balance
                            </div>
                          )}
                        </td>
                        <td className="num">{formatInr(r.balancePaise)}</td>
                        <td className="num">
                          {r.mode === 'balance' ? '—' : r.openItems}
                          {r.staleItems > 0 && (
                            <div className="small loss">{r.staleItems} over 45 days</div>
                          )}
                        </td>
                        {BUCKETS.map((b) => (
                          <td key={b} className="num">
                            {r.mode === 'balance' || !r.buckets[b] ? '' : formatInr(r.buckets[b])}
                          </td>
                        ))}
                        <td className="nowrap">
                          <Badge tone={TIE_STATUS[r.status].tone}>
                            {TIE_STATUS[r.status].label}
                          </Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          ))}
          <p className="small muted">
            Balances: debit positive (owed to you), credit negative (you owe). "Tied elsewhere": TDS
            and TCS receivable tie to 26AS and the GST portal, inventory to the WMS valuation.
          </p>
        </>
      )}
      {open && (
        <ItemsModal row={open} entityId={entity.id} asOf={asOf} onClose={() => setOpen(null)} />
      )}
    </>
  );
}

function ItemsModal({
  row,
  entityId,
  asOf,
  onClose,
}: {
  row: TieOutRow;
  entityId: string;
  asOf: string;
  onClose: () => void;
}): JSX.Element {
  const items = useAsync(
    () => getOpenItems(entityId, row.accountId, asOf),
    `${row.accountId}|${asOf}|items`,
  );
  return (
    <Modal
      title={`${row.code} ${row.name}: open items on ${formatDate(asOf)}`}
      onClose={onClose}
      wide
    >
      <ErrorList errors={items.errors} />
      {items.loading && !items.data ? (
        <Loading />
      ) : !items.data?.length ? (
        <EmptyState title="Nothing open" />
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Reference</th>
                <th>Party</th>
                <th>Since</th>
                <th className="num">Days</th>
                <th className="num">Amount</th>
              </tr>
            </thead>
            <tbody>
              {items.data.map((i) => (
                <tr key={`${i.kind}|${i.ref}|${i.partyId}`}>
                  <td>
                    {i.kind && DOC_PATHS[i.kind] && i.ref ? (
                      <Link to={`${DOC_PATHS[i.kind]}/${i.ref}`}>{i.label}</Link>
                    ) : (
                      i.label
                    )}
                    {i.mismatch && (
                      <div className="small loss">
                        Document balance {formatInr(i.documentBalancePaise ?? 0)}
                      </div>
                    )}
                  </td>
                  <td>{i.partyName ?? <span className="muted">—</span>}</td>
                  <td className="nowrap">{formatDate(i.firstDate)}</td>
                  <td className="num">{i.ageDays}</td>
                  <td className="num">{formatInr(i.netPaise)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Modal>
  );
}
