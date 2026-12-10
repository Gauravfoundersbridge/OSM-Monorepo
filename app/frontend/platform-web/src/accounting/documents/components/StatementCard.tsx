import { useState } from 'react';
import { Link } from 'react-router-dom';
import { errorMessages } from '../../../shared/errors';
import { formatDate, formatInr, todayIso } from '../../../shared/format';
import { ErrorList, Loading } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { useEntity } from '../../entityContext';
import { STATEMENT_TYPE_LABELS, statementPresets } from '../documentLabels';
import { getStatement, statementFile } from '../documentsApi';
import { StatementEntryType } from '../documentTypes';
import { openFile, saveFile } from '../fileActions';
import { SendModal } from './SendModal';
import { SentMessages } from './SentMessages';

const ROW_PATHS: Partial<Record<StatementEntryType, string>> = {
  invoice: '/accounting/invoices',
  payment: '/accounting/payments-received',
  credit_note: '/accounting/credit-notes',
};

/** Customer statement of account (Zoho's "Statement" tab): any period, PDF, CSV, send. */
export function StatementCard({ customerId }: { customerId: string }): JSX.Element {
  const { entity } = useEntity();
  const presets = statementPresets(todayIso());
  const [from, setFrom] = useState(presets[2].from);
  const [to, setTo] = useState(presets[2].to);
  const valid = Boolean(from && to && from <= to);
  const data = useAsync(
    async () => (valid ? getStatement(entity.id, customerId, from, to) : null),
    `${entity.id}|${customerId}|${from}|${to}`,
  );
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(0);

  async function file(format: 'pdf' | 'csv') {
    setErrors([]);
    setBusy(true);
    try {
      const load = () => statementFile(entity.id, customerId, from, to, format);
      if (format === 'pdf') await openFile(load);
      else saveFile(await load());
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setBusy(false);
    }
  }

  const s = data.data;
  return (
    <>
      <section className="card flush" aria-label="Statement of account">
        <div className="group-head">
          <h2>Statement of account</h2>
          <span className="actions">
            <button type="button" disabled={busy || !s} onClick={() => file('pdf')}>
              PDF / Print
            </button>
            <button type="button" disabled={busy || !s} onClick={() => file('csv')}>
              Download CSV
            </button>
            <button type="button" disabled={busy || !s} onClick={() => setSending(true)}>
              Send statement
            </button>
          </span>
        </div>
        <div className="filters pad">
          <select
            aria-label="Period"
            value={presets.find((p) => p.from === from && p.to === to)?.label ?? ''}
            onChange={(e) => {
              const p = presets.find((x) => x.label === e.target.value);
              if (p) {
                setFrom(p.from);
                setTo(p.to);
              }
            }}
          >
            <option value="">Custom period</option>
            {presets.map((p) => (
              <option key={p.label}>{p.label}</option>
            ))}
          </select>
          <label className="inline">
            From <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </label>
          <label className="inline">
            To <input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </label>
        </div>
        <ErrorList
          errors={[
            ...(valid ? [] : ['Choose a period: the start must be on or before the end']),
            ...data.errors,
            ...errors,
          ]}
        />
        {data.loading && !s && <Loading what="statement" />}
        {s && (
          <>
            <div className="grid two pad">
              <div className="details">
                <dl>
                  <dt>Opening balance</dt>
                  <dd>{formatInr(s.openingPaise)}</dd>
                  <dt>Invoiced</dt>
                  <dd>{formatInr(s.invoicedPaise)}</dd>
                  <dt>Received and credited</dt>
                  <dd>{formatInr(s.receivedPaise)}</dd>
                  <dt>
                    <strong>Balance due</strong>
                  </dt>
                  <dd>
                    <strong>{formatInr(s.closingPaise)}</strong>
                  </dd>
                  {s.unusedCreditsPaise > 0 && (
                    <>
                      <dt>Unused credits</dt>
                      <dd>{formatInr(s.unusedCreditsPaise)}</dd>
                    </>
                  )}
                </dl>
              </div>
              <table aria-label="Ageing">
                <thead>
                  <tr>
                    {s.ageing.map(([label]) => (
                      <th key={label} className="num">
                        {label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    {s.ageing.map(([label, paise]) => (
                      <td key={label} className="num">
                        {formatInr(paise)}
                      </td>
                    ))}
                  </tr>
                </tbody>
              </table>
            </div>
            <table>
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Transaction</th>
                  <th>Number</th>
                  <th>Details</th>
                  <th className="num">Amount</th>
                  <th className="num">Payments</th>
                  <th className="num">Balance</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>{formatDate(s.from)}</td>
                  <td colSpan={5}>Opening balance</td>
                  <td className="num">{formatInr(s.openingPaise)}</td>
                </tr>
                {s.rows.map((r) => (
                  <tr key={`${r.type}|${r.documentId}`}>
                    <td>{formatDate(r.date)}</td>
                    <td>{STATEMENT_TYPE_LABELS[r.type]}</td>
                    <td>
                      {ROW_PATHS[r.type] ? (
                        <Link to={`${ROW_PATHS[r.type]}/${r.documentId}`}>{r.number}</Link>
                      ) : (
                        r.number
                      )}
                    </td>
                    <td className="muted small">{r.detail}</td>
                    <td className="num">{r.debitPaise ? formatInr(r.debitPaise) : ''}</td>
                    <td className="num">{r.creditPaise ? formatInr(r.creditPaise) : ''}</td>
                    <td className="num">{formatInr(r.balancePaise)}</td>
                  </tr>
                ))}
                {s.rows.length === 0 && (
                  <tr>
                    <td colSpan={7} className="muted">
                      Nothing in this period.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </>
        )}
      </section>
      <SentMessages documentId={customerId} refreshKey={sent} />
      {sending && (
        <SendModal
          title={`Send statement ${formatDate(from)} to ${formatDate(to)}`}
          target={{
            entityId: entity.id,
            documentKind: 'statement',
            documentId: customerId,
            periodFrom: from,
            periodTo: to,
          }}
          onClose={() => setSending(false)}
          onSent={() => {
            setSending(false);
            setSent((n) => n + 1);
          }}
        />
      )}
    </>
  );
}
