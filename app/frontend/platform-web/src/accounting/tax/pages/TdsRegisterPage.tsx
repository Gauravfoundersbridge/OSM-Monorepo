import { FormEvent, useState } from 'react';
import { Link } from 'react-router-dom';
import { errorMessages } from '../../../shared/errors';
import { formatDate, formatInr, todayIso } from '../../../shared/format';
import {
  Badge,
  EmptyState,
  ErrorList,
  Loading,
  Modal,
  PageHeader,
  Pager,
} from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { useEntity } from '../../entityContext';
import { DeducteeFields } from '../components/DeducteeFields';
import { TdsResultPanel } from '../components/TdsResultPanel';
import { blankDeductee, deducteeInput, DeducteeForm } from '../deductee';
import {
  computeTds,
  listTdsDeductions,
  recordTds,
  reverseTds,
  tdsSections,
  TdsFilters,
} from '../taxApi';
import {
  financialYearOf,
  financialYears,
  formatPercent,
  QUARTER_LABELS,
  TDS_REASON_LABELS,
} from '../taxLabels';
import { TdsComputation, TdsDeduction, TdsSection } from '../taxTypes';

const PAGE_SIZE = 50;

/** TDS register: every deduction (and below-limit amount) by year and quarter. */
export function TdsRegisterPage(): JSX.Element {
  const { entity } = useEntity();
  const [filters, setFilters] = useState<TdsFilters>({ fy: financialYearOf(todayIso()), page: 1 });
  const data = useAsync(
    () => listTdsDeductions(entity.id, { ...filters, pageSize: PAGE_SIZE }),
    `${entity.id}|${JSON.stringify(filters)}`,
  );
  const sections = useAsync(() => tdsSections(), 'sections');
  const [recording, setRecording] = useState(false);
  const [reversing, setReversing] = useState<TdsDeduction | null>(null);
  const update = (change: Partial<TdsFilters>) => setFilters((f) => ({ ...f, page: 1, ...change }));

  const page = data.data;
  return (
    <>
      <PageHeader
        title="TDS Register"
        subtitle={
          <>
            TDS deducted on bills and payments. Amounts below the limit are listed too: they count
            towards the year&apos;s limit. See{' '}
            <Link to="/accounting/tax/tds/thresholds">limits by vendor</Link>.
          </>
        }
        actions={
          <button type="button" className="primary" onClick={() => setRecording(true)}>
            + Record deduction
          </button>
        }
      />
      <div className="filters">
        <label>
          Financial year
          <select value={filters.fy} onChange={(e) => update({ fy: e.target.value })}>
            {financialYears(entity.booksBeginDate, todayIso()).map((fy) => (
              <option key={fy} value={fy}>
                FY {fy}
              </option>
            ))}
          </select>
        </label>
        <label>
          Quarter
          <select
            value={filters.quarter ?? ''}
            onChange={(e) =>
              update({ quarter: e.target.value ? Number(e.target.value) : undefined })
            }
          >
            <option value="">All</option>
            {[1, 2, 3, 4].map((q) => (
              <option key={q} value={q}>
                {QUARTER_LABELS[q]}
              </option>
            ))}
          </select>
        </label>
        <label>
          Section
          <select
            value={filters.section ?? ''}
            onChange={(e) => update({ section: e.target.value || undefined })}
          >
            <option value="">All</option>
            {(sections.data ?? []).map((s) => (
              <option key={s.section} value={s.section}>
                {s.section}
              </option>
            ))}
          </select>
        </label>
        <label>
          Status
          <select
            value={filters.status ?? ''}
            onChange={(e) =>
              update({ status: (e.target.value || undefined) as TdsFilters['status'] })
            }
          >
            <option value="">All</option>
            <option value="active">Active</option>
            <option value="reversed">Reversed</option>
          </select>
        </label>
        <label>
          Search
          <input
            type="search"
            placeholder="Name, PAN or reference"
            value={filters.search ?? ''}
            onChange={(e) => update({ search: e.target.value || undefined })}
          />
        </label>
      </div>
      <ErrorList errors={[...data.errors, ...sections.errors]} />
      {data.loading && !page && <Loading />}
      {page && page.total === 0 && (
        <EmptyState title="No TDS entries for these filters">
          <p className="muted">
            Bills and vendor payments will add entries here from B4. You can record one by hand now.
          </p>
        </EmptyState>
      )}
      {page && page.total > 0 && (
        <>
          <div className="cards">
            <div className="card stat">
              <span className="muted">Amount paid (active)</span>
              <strong>{formatInr(page.totals.basePaise)}</strong>
            </div>
            <div className="card stat">
              <span className="muted">TDS deducted (active)</span>
              <strong>{formatInr(page.totals.tdsPaise)}</strong>
            </div>
            <div className="card stat">
              <span className="muted">Entries</span>
              <strong>{page.total}</strong>
            </div>
          </div>
          <section className="card flush">
            <table>
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Deductee</th>
                  <th>PAN</th>
                  <th>Section</th>
                  <th className="num">Amount</th>
                  <th className="num">TDS on</th>
                  <th className="num">Rate</th>
                  <th className="num">TDS</th>
                  <th>Why</th>
                  <th>Source</th>
                  <th aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {page.items.map((d) => (
                  <tr key={d.id} className={d.status === 'reversed' ? 'inactive' : ''}>
                    <td>
                      {formatDate(d.txnDate)}
                      <div className="muted small">Q{d.quarter}</div>
                    </td>
                    <td>{d.deducteeName}</td>
                    <td>{d.pan ?? <Badge tone="warning">No PAN</Badge>}</td>
                    <td>{d.section}</td>
                    <td className="num">{formatInr(d.basePaise)}</td>
                    <td className="num">
                      {d.taxableBasePaise ? formatInr(d.taxableBasePaise) : '—'}
                    </td>
                    <td className="num">{d.tdsPaise ? formatPercent(d.rateBp) : '—'}</td>
                    <td className="num">
                      <strong>{formatInr(d.tdsPaise)}</strong>
                    </td>
                    <td>
                      {d.status === 'reversed' ? (
                        <Badge tone="danger">Reversed</Badge>
                      ) : (
                        <Badge
                          tone={
                            d.reason === 'below_threshold'
                              ? 'neutral'
                              : d.reason === 'normal'
                                ? 'info'
                                : 'warning'
                          }
                        >
                          {TDS_REASON_LABELS[d.reason]}
                        </Badge>
                      )}
                      {d.reversalReason && <div className="muted small">{d.reversalReason}</div>}
                    </td>
                    <td className="small">
                      {d.sourceKind}
                      {d.reference && <div className="muted">{d.reference}</div>}
                    </td>
                    <td className="row-actions">
                      {d.status === 'active' && !d.challanId && (
                        <button type="button" onClick={() => setReversing(d)}>
                          Reverse
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
          <Pager
            page={page.page}
            pageSize={page.pageSize}
            total={page.total}
            onPage={(p) => setFilters((f) => ({ ...f, page: p }))}
          />
        </>
      )}
      {recording && (
        <RecordModal
          sections={sections.data ?? []}
          onClose={() => setRecording(false)}
          onSaved={(fy) => {
            setRecording(false);
            if (fy !== filters.fy) update({ fy });
            else data.reload();
          }}
        />
      )}
      {reversing && (
        <ReverseModal
          deduction={reversing}
          onClose={() => setReversing(null)}
          onSaved={() => {
            setReversing(null);
            data.reload();
          }}
        />
      )}
    </>
  );
}

function RecordModal({
  sections,
  onClose,
  onSaved,
}: {
  sections: TdsSection[];
  onClose: () => void;
  onSaved: (fy: string) => void;
}): JSX.Element {
  const { entity } = useEntity();
  const [form, setForm] = useState<DeducteeForm>(() => blankDeductee(todayIso()));
  const [sourceKind, setSourceKind] = useState<'bill' | 'payment' | 'advance' | 'manual'>('manual');
  const [reference, setReference] = useState('');
  const [preview, setPreview] = useState<TdsComputation | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const change = (next: DeducteeForm) => {
    setForm(next);
    setPreview(null);
  };

  async function check() {
    const { input, problems } = deducteeInput(entity.id, form);
    setErrors(problems);
    if (!input) return;
    setBusy(true);
    try {
      setPreview(await computeTds(input));
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setBusy(false);
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const { input, problems } = deducteeInput(entity.id, form);
    setErrors(problems);
    if (!input) return;
    setBusy(true);
    try {
      const saved = await recordTds({
        ...input,
        sourceKind,
        reference: reference.trim() || undefined,
      });
      onSaved(saved.fy);
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title="Record TDS deduction"
      onClose={onClose}
      wide
      footer={
        <>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="button" onClick={check} disabled={busy}>
            Work out TDS
          </button>
          <button type="submit" form="tds-record" className="primary" disabled={busy}>
            Record
          </button>
        </>
      }
    >
      <ErrorList errors={errors} />
      <form id="tds-record" onSubmit={submit}>
        <DeducteeFields form={form} sections={sections} onChange={change} />
        <div className="grid">
          <label>
            For
            <select
              value={sourceKind}
              onChange={(e) => setSourceKind(e.target.value as typeof sourceKind)}
            >
              <option value="manual">Manual entry</option>
              <option value="bill">Bill</option>
              <option value="payment">Payment</option>
              <option value="advance">Advance</option>
            </select>
          </label>
          <label>
            Reference
            <input
              value={reference}
              maxLength={64}
              placeholder="Bill number"
              onChange={(e) => setReference(e.target.value)}
            />
          </label>
        </div>
      </form>
      {preview && <TdsResultPanel result={preview} />}
    </Modal>
  );
}

function ReverseModal({
  deduction,
  onClose,
  onSaved,
}: {
  deduction: TdsDeduction;
  onClose: () => void;
  onSaved: () => void;
}): JSX.Element {
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      await reverseTds(deduction.id, reason.trim());
      onSaved();
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title="Reverse TDS entry"
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form="tds-reverse" className="primary danger" disabled={busy}>
            Reverse
          </button>
        </>
      }
    >
      <ErrorList errors={errors} />
      <p>
        {deduction.deducteeName} · {deduction.section} · {formatInr(deduction.basePaise)} on{' '}
        {formatDate(deduction.txnDate)}. It will stop counting towards the limit.
      </p>
      <form id="tds-reverse" className="stack" onSubmit={submit}>
        <label>
          Reason*
          <input
            required
            minLength={3}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Bill cancelled"
          />
        </label>
      </form>
    </Modal>
  );
}
