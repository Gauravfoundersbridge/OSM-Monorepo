import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { errorMessages } from '../../../shared/errors';
import { formatDate, formatInr } from '../../../shared/format';
import { ErrorList, Loading, PageHeader } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { getBankAccount, importStatement, listImports } from '../bankingApi';
import {
  AccountFormState,
  hasMapping,
  mappingInput,
  mappingProblems,
  PARSER_LABELS,
} from '../bankingForm';
import { BankAccount, CsvMapping, ImportResult, StatementParser } from '../bankingTypes';
import { MappingFields } from '../components/MappingFields';

const MAX_BYTES = 2_000_000;

/** The file's text (UTF-8); FileReader works in every browser. */
function readText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error(`Could not read ${file.name}`));
    reader.readAsText(file);
  });
}

/** Statement import: choose the CSV, check the preview, then import (duplicates never added). */
export function StatementImportPage(): JSX.Element {
  const { id = '' } = useParams();
  const account = useAsync(() => getBankAccount(id), `bank-account|${id}`);
  if (account.loading && !account.data) return <Loading />;
  if (!account.data) return <ErrorList errors={account.errors} />;
  return <Importer account={account.data} />;
}

function Importer({ account }: { account: BankAccount }): JSX.Element {
  const history = useAsync(() => listImports(account.id), `imports|${account.id}`);
  const [file, setFile] = useState<{ name: string; content: string } | null>(null);
  const [parser, setParser] = useState<StatementParser>(account.statementParser);
  const [mapping, setMapping] = useState<AccountFormState['mapping']>(() => ({
    date: '',
    narration: '',
    valueDate: '',
    reference: '',
    debit: '',
    credit: '',
    amount: '',
    drCr: '',
    balance: '',
    dateFormat: 'dd/mm/yyyy',
    ...(account.csvMapping ?? {}),
  }));
  const [preview, setPreview] = useState<ImportResult | null>(null);
  const [done, setDone] = useState<ImportResult | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  async function choose(chosen: File | undefined) {
    setPreview(null);
    setDone(null);
    setErrors([]);
    if (!chosen) return setFile(null);
    if (chosen.size > MAX_BYTES)
      return setErrors(['The file is larger than 2 MB: download a shorter period from the bank']);
    try {
      setFile({ name: chosen.name, content: await readText(chosen) });
    } catch (error) {
      setErrors(errorMessages(error));
    }
  }

  async function send(previewOnly: boolean) {
    if (!file) return;
    const problems = parser === 'generic' ? mappingProblems(mapping) : [];
    if (problems.length) return setErrors(problems);
    setBusy(true);
    setErrors([]);
    try {
      const result = await importStatement(account.id, {
        fileName: file.name,
        content: file.content,
        parser,
        mapping:
          parser === 'generic' && hasMapping(mapping)
            ? (mappingInput(mapping) as CsvMapping)
            : undefined,
        preview: previewOnly,
      });
      if (previewOnly) setPreview(result);
      else {
        setDone(result);
        setPreview(null);
        history.reload();
      }
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setBusy(false);
    }
  }

  const firstLines = file?.content.split(/\r?\n/).slice(0, 12).join('\n');

  return (
    <>
      <PageHeader
        title={`Import statement — ${account.name}`}
        subtitle="Download the statement from the bank's net banking as CSV, choose it here, check the preview, then import."
        actions={
          <Link className="button" to={`/accounting/banking/${account.id}`}>
            Back to the account
          </Link>
        }
      />
      <ErrorList errors={errors} />
      {done && (
        <div className="notice">
          <strong>Imported.</strong> {done.rowsNew} new line{done.rowsNew === 1 ? '' : 's'}
          {done.rowsDuplicate > 0 && `, ${done.rowsDuplicate} already imported before (left out)`}
          {done.rowsBeforeOpening > 0 &&
            `, ${done.rowsBeforeOpening} on or before the opening balance date (left out)`}
          .{' '}
          {done.closingBalancePaise !== null && (
            <>Closing balance {formatInr(done.closingBalancePaise)}. </>
          )}
          <Link to={`/accounting/banking/${account.id}`}>Deal with the new lines →</Link>
        </div>
      )}
      <section className="card stack">
        <label>
          Statement file (CSV)
          <input
            type="file"
            accept=".csv,text/csv,.txt"
            onChange={(e) => choose(e.target.files?.[0])}
          />
        </label>
        <label>
          Layout
          <select value={parser} onChange={(e) => setParser(e.target.value as StatementParser)}>
            {(['hdfc', 'icici', 'generic'] as const).map((p) => (
              <option key={p} value={p}>
                {PARSER_LABELS[p]}
              </option>
            ))}
          </select>
        </label>
        {parser === 'generic' && (
          <>
            <p className="small muted">
              Type the column headings as they appear in the file (its first lines are shown below
              once chosen). To skip this next time, save them on the account (Edit).
            </p>
            <MappingFields mapping={mapping} onChange={setMapping} headers={preview?.headers} />
          </>
        )}
        {firstLines && (
          <details>
            <summary className="small">First lines of {file?.name}</summary>
            <pre className="file-head">{firstLines}</pre>
          </details>
        )}
        <div>
          <button type="button" disabled={!file || busy} onClick={() => send(true)}>
            Preview
          </button>{' '}
          <button
            type="button"
            className="primary"
            disabled={!preview || busy || preview.problems.length > 0 || preview.rowsNew === 0}
            onClick={() => send(false)}
          >
            Import {preview ? `${preview.rowsNew} new line${preview.rowsNew === 1 ? '' : 's'}` : ''}
          </button>
        </div>
      </section>

      {preview && <PreviewResult result={preview} />}

      <section className="card flush">
        <h3 className="pad">Earlier imports</h3>
        {history.loading && !history.data && <Loading />}
        {history.data && !history.data.length && <p className="pad muted">None yet.</p>}
        {!!history.data?.length && (
          <table>
            <thead>
              <tr>
                <th>When</th>
                <th>File</th>
                <th>Period</th>
                <th className="num">Lines</th>
                <th className="num">New</th>
                <th className="num">Duplicates</th>
                <th className="num">Closing balance</th>
              </tr>
            </thead>
            <tbody>
              {history.data.map((h) => (
                <tr key={h.id}>
                  <td>{formatDate(h.createdAt)}</td>
                  <td>
                    {h.fileName} <span className="small muted">{PARSER_LABELS[h.parser]}</span>
                  </td>
                  <td>
                    {formatDate(h.statementFrom)} – {formatDate(h.statementTo)}
                  </td>
                  <td className="num">{h.rowsTotal}</td>
                  <td className="num">{h.rowsImported}</td>
                  <td className="num">{h.rowsDuplicate}</td>
                  <td className="num">
                    {h.closingBalancePaise === null ? '' : formatInr(h.closingBalancePaise)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </>
  );
}

function PreviewResult({ result: r }: { result: ImportResult }): JSX.Element {
  return (
    <section className="card import-result" aria-label="Preview">
      <h3>Preview (nothing saved yet)</h3>
      <ul className="facts">
        <li>
          Lines read: <strong>{r.rowsRead}</strong>
        </li>
        <li>
          New: <strong>{r.rowsNew}</strong>
        </li>
        <li>Already imported: {r.rowsDuplicate}</li>
        {r.rowsBeforeOpening > 0 && <li>Inside the opening balance: {r.rowsBeforeOpening}</li>}
        <li>Skipped (headers, footers, blanks): {r.rowsSkipped}</li>
        {r.from && (
          <li>
            Period: {formatDate(r.from)} – {formatDate(r.to)}
          </li>
        )}
        {r.closingBalancePaise !== null && (
          <li>Closing balance: {formatInr(r.closingBalancePaise)}</li>
        )}
        {r.headerRow > 0 && <li>Column headings found on row {r.headerRow}</li>}
      </ul>
      {r.problems.length > 0 && (
        <div className="notice warning">
          <strong>Fix these first:</strong>
          <ul>
            {r.problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </div>
      )}
      {r.warnings.length > 0 && (
        <div className="notice warning">
          <strong>Check:</strong>
          <ul>
            {r.warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </div>
      )}
      {r.sample.length > 0 && (
        <>
          <p className="small muted">
            First lines as Books read them — check the dates and amounts:
          </p>
          <table>
            <thead>
              <tr>
                <th>Row</th>
                <th>Date</th>
                <th>Narration</th>
                <th>Reference</th>
                <th className="num">Money out</th>
                <th className="num">Money in</th>
                <th className="num">Balance</th>
              </tr>
            </thead>
            <tbody>
              {r.sample.map((s) => (
                <tr key={s.rowNo}>
                  <td className="muted">{s.rowNo}</td>
                  <td>{formatDate(s.txnDate)}</td>
                  <td>{s.narration}</td>
                  <td className="small">{s.reference ?? ''}</td>
                  <td className="num">{s.debitPaise ? formatInr(s.debitPaise) : ''}</td>
                  <td className="num">{s.creditPaise ? formatInr(s.creditPaise) : ''}</td>
                  <td className="num">
                    {s.balancePaise === null ? '' : formatInr(s.balancePaise)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </section>
  );
}
