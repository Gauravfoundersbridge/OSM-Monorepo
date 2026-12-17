import { ChangeEvent, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { errorMessages } from '../../../shared/errors';
import { formatDate, todayIso } from '../../../shared/format';
import { Badge, EmptyState, ErrorList, Loading, PageHeader } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { useEntity } from '../../entityContext';
import { saveFile } from '../../gst/useGstinPeriod';
import { exportTally, importTally, listTallyImports, readBase64 } from '../tallyApi';

/**
 * TallyPrime both ways (Spec 3 §13): bring the ledger list and closing balances in when a
 * company moves to Books, and send masters and vouchers out for a CA who still works in Tally.
 */
export function TallyPage(): JSX.Element {
  const { entity } = useEntity();
  const navigate = useNavigate();
  const list = useAsync(() => listTallyImports(entity.id), `${entity.id}|tally`);
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [from, setFrom] = useState(entity.booksBeginDate);
  const [to, setTo] = useState(todayIso());
  const [exported, setExported] = useState('');

  async function upload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setErrors([]);
    setBusy(true);
    try {
      const made = await importTally(entity.id, await readBase64(file), file.name);
      navigate(`/accounting/tally/${made.id}`);
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setBusy(false);
    }
  }

  async function download(kind: 'masters' | 'vouchers') {
    setErrors([]);
    setExported('');
    try {
      const { blob, count } = await exportTally(entity.id, from, to, kind);
      saveFile(`books-${kind}-${from}-to-${to}.xml`, blob);
      setExported(`${count} ${kind === 'masters' ? 'ledgers' : 'vouchers'} exported.`);
    } catch (error) {
      setErrors(errorMessages(error));
    }
  }

  return (
    <>
      <PageHeader
        title="Tally Import and Export"
        subtitle="Move a company's ledgers and balances from TallyPrime into Books, or give your CA a file TallyPrime can import."
      />
      <ErrorList errors={[...list.errors, ...errors]} />
      <div className="grid two">
        <section className="card">
          <h3>Import from TallyPrime</h3>
          <ol className="small">
            <li>
              In TallyPrime open the company, then{' '}
              <strong>Display More Reports → List of Accounts</strong> (Alt+E to export) → Format{' '}
              <strong>XML (Data Interchange)</strong>, with <em>Include closing balances</em> on.
            </li>
            <li>Upload the .xml file here. Books lists every ledger with what it will become.</li>
            <li>Check the list, change what is wrong, then Commit.</li>
          </ol>
          <label className={busy ? 'button primary disabled' : 'button primary'}>
            {busy ? 'Reading…' : 'Upload Tally XML'}
            <input type="file" accept=".xml,text/xml" hidden disabled={busy} onChange={upload} />
          </label>
        </section>
        <section className="card">
          <h3>Export for TallyPrime</h3>
          <p className="small">
            Import <strong>Ledgers</strong> first, then <strong>Vouchers</strong>, in TallyPrime
            with <strong>Import → Masters</strong> and <strong>Import → Transactions</strong>.
          </p>
          <div className="filters">
            <label>
              From
              <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
            </label>
            <label>
              To
              <input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
            </label>
          </div>
          <div className="actions">
            <button type="button" onClick={() => download('masters')}>
              Download ledgers
            </button>
            <button type="button" onClick={() => download('vouchers')}>
              Download vouchers
            </button>
          </div>
          {exported && <p className="small muted">{exported}</p>}
        </section>
      </div>
      <section className="card flush">
        <h3 className="pad">Imports</h3>
        {list.loading && !list.data ? (
          <Loading />
        ) : !list.data?.length ? (
          <EmptyState title="No Tally files imported yet" />
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>File</th>
                  <th>Company</th>
                  <th className="num">Ledgers</th>
                  <th>Uploaded</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {list.data.map((t) => (
                  <tr key={t.id}>
                    <td>
                      <Link to={`/accounting/tally/${t.id}`}>{t.fileName ?? 'Tally file'}</Link>
                    </td>
                    <td>{t.companyName ?? '—'}</td>
                    <td className="num">{t.summary.ledgers}</td>
                    <td className="nowrap">{formatDate(t.createdAt)}</td>
                    <td>
                      {t.status === 'committed' ? (
                        <Badge tone="success">Committed</Badge>
                      ) : (
                        <Badge tone="warning">To check</Badge>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
