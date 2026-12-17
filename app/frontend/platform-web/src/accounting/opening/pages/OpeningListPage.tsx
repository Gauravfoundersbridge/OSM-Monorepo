import { ChangeEvent, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { errorMessages } from '../../../shared/errors';
import { formatDate } from '../../../shared/format';
import { Badge, EmptyState, ErrorList, Loading, PageHeader } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { useEntity } from '../../entityContext';
import { readFile, saveFile } from '../../gst/useGstinPeriod';
import { createOpening, importOpeningCsv, listOpenings, openingTemplate } from '../openingApi';
import { SOURCE_LABELS } from '../openingForm';

/**
 * Opening balances (Spec 3 §11): what the company had on the day it started keeping books
 * here. Customers and vendors are entered bill by bill so each open bill can be paid later.
 */
export function OpeningListPage(): JSX.Element {
  const { entity } = useEntity();
  const navigate = useNavigate();
  const list = useAsync(() => listOpenings(entity.id), `${entity.id}|openings`);
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  async function upload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setErrors([]);
    setBusy(true);
    try {
      const draft = await importOpeningCsv(entity.id, await readFile(file), file.name);
      navigate(`/accounting/opening-balances/${draft.id}`);
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setBusy(false);
    }
  }

  async function blank() {
    setErrors([]);
    try {
      const draft = await createOpening(entity.id, []);
      navigate(`/accounting/opening-balances/${draft.id}`);
    } catch (error) {
      setErrors(errorMessages(error));
    }
  }

  const posted = list.data?.some((b) => b.status === 'posted');
  return (
    <>
      <PageHeader
        title="Opening Balances"
        subtitle={`The balances on ${formatDate(entity.booksBeginDate)}, the day these books begin: your last trial balance from the old system, with customers and vendors bill by bill.`}
        actions={
          <>
            <button
              type="button"
              onClick={async () => {
                try {
                  saveFile('opening-balances-template.csv', await openingTemplate());
                } catch (error) {
                  setErrors(errorMessages(error));
                }
              }}
            >
              Download the template
            </button>
            <label className={busy ? 'button disabled' : 'button'}>
              Upload CSV
              <input type="file" accept=".csv,text/csv" hidden onChange={upload} disabled={busy} />
            </label>
            <button type="button" className="primary" onClick={blank}>
              {posted ? 'New correction' : 'Type them in'}
            </button>
          </>
        }
      />
      <ErrorList errors={[...list.errors, ...errors]} />
      <div className="notice">
        <strong>How it works</strong>
        <ol>
          <li>
            Fill the template in Excel: one row per account with its debit or credit balance. For
            customers (Accounts receivable) and vendors (Accounts payable), one row per open bill
            with its number and date. Coming from Tally? Use{' '}
            <Link to="/accounting/tally">Tally Import</Link> instead.
          </li>
          <li>
            Upload it: Books shows the draft, checks debits equal credits and lists any problem.
          </li>
          <li>
            Post it: one opening journal dated {formatDate(entity.booksBeginDate)}; each open bill
            becomes an invoice or bill you can record payments against.
          </li>
          <li>Found a mistake later? Upload a corrected file: Books posts only the difference.</li>
        </ol>
      </div>
      {list.loading && !list.data ? (
        <Loading />
      ) : !list.data?.length ? (
        <EmptyState title="No opening balances yet" />
      ) : (
        <div className="card flush">
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Batch</th>
                  <th>From</th>
                  <th>Made</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {list.data.map((b) => (
                  <tr key={b.id}>
                    <td>
                      <Link to={`/accounting/opening-balances/${b.id}`}>
                        {b.kind === 'opening' ? 'Opening balances' : 'Correction'}
                      </Link>
                      {b.fileName && <div className="small muted">{b.fileName}</div>}
                    </td>
                    <td>{SOURCE_LABELS[b.source]}</td>
                    <td className="nowrap">{formatDate(b.createdAt)}</td>
                    <td>
                      {b.status === 'posted' ? (
                        <Badge tone="success">Posted {formatDate(b.postedAt)}</Badge>
                      ) : (
                        <Badge tone="warning">Draft</Badge>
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
