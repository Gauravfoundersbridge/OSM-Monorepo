import { FormEvent, ReactNode, useState } from 'react';
import { errorMessages } from '../../../shared/errors';
import { formatDate, formatInr, parseRupees, todayIso } from '../../../shared/format';
import { Badge, ErrorList, Loading, Modal, PageHeader, Tabs } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { useEntity } from '../../entityContext';
import { createTaxRate, listTaxRates, reviseTaxRate, updateTaxRate } from '../taxApi';
import { formatPercent, parsePercent, TAX_KIND_LABELS } from '../taxLabels';
import { TaxKind, TaxRate } from '../taxTypes';

type View = 'current' | 'history';

/**
 * Settings → Taxes (Zoho "Taxes"): the GST rates the company uses. A rate change gets a
 * start date; the old version stays for documents dated before it.
 */
export function TaxRatesPage(): JSX.Element {
  const { entity } = useEntity();
  const [view, setView] = useState<View>('current');
  const data = useAsync(() => listTaxRates(entity.id, view === 'history'), `${entity.id}|${view}`);
  const [modal, setModal] = useState<
    { kind: 'new' } | { kind: 'revise'; rate: TaxRate } | { kind: 'edit'; rate: TaxRate } | null
  >(null);

  const rows = data.data ?? [];
  const close = () => setModal(null);
  const saved = () => {
    setModal(null);
    data.reload();
  };

  return (
    <>
      <PageHeader
        title="Taxes"
        subtitle="GST rates used on invoices and bills. When the government changes a rate, use “Change rate” with the date it applies from."
        actions={
          <button type="button" className="primary" onClick={() => setModal({ kind: 'new' })}>
            + New tax
          </button>
        }
      />
      <Tabs
        items={[
          { value: 'current', label: 'In use today' },
          { value: 'history', label: 'All, incl. inactive and old versions' },
        ]}
        value={view}
        onChange={setView}
      />
      <ErrorList errors={data.errors} />
      {data.loading && !data.data && <Loading />}
      {rows.length > 0 && (
        <section className="card flush">
          <table>
            <thead>
              <tr>
                <th>Code</th>
                <th>Name</th>
                <th>Type</th>
                <th className="num">Rate</th>
                <th className="num">Cess</th>
                <th>Applies</th>
                <th>Status</th>
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const current = !r.effectiveTo;
                return (
                  <tr key={r.id} className={r.isActive ? '' : 'inactive'}>
                    <td>
                      <strong>{r.code}</strong>
                    </td>
                    <td>{r.name}</td>
                    <td>{TAX_KIND_LABELS[r.kind]}</td>
                    <td className="num">{r.kind === 'gst' ? formatPercent(r.rateBp) : '—'}</td>
                    <td className="num">
                      {[
                        r.cessBp ? formatPercent(r.cessBp) : '',
                        r.cessPerUnitPaise ? `${formatInr(r.cessPerUnitPaise)}/unit` : '',
                      ]
                        .filter(Boolean)
                        .join(' + ') || <span className="muted">—</span>}
                    </td>
                    <td className="small">
                      from {formatDate(r.effectiveFrom)}
                      {r.effectiveTo && <> to {formatDate(r.effectiveTo)}</>}
                    </td>
                    <td>
                      {!current ? (
                        <Badge>Old version</Badge>
                      ) : r.isActive ? (
                        <Badge tone="success">Active</Badge>
                      ) : (
                        <Badge>Inactive</Badge>
                      )}
                      {r.isSystem && <span className="muted small"> · standard</span>}
                    </td>
                    <td className="row-actions">
                      {current && r.kind === 'gst' && r.isActive && (
                        <button type="button" onClick={() => setModal({ kind: 'revise', rate: r })}>
                          Change rate
                        </button>
                      )}
                      {current && (
                        <button type="button" onClick={() => setModal({ kind: 'edit', rate: r })}>
                          Edit
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      )}
      {modal?.kind === 'new' && <NewTaxForm onClose={close} onSaved={saved} />}
      {modal?.kind === 'revise' && <ReviseForm rate={modal.rate} onClose={close} onSaved={saved} />}
      {modal?.kind === 'edit' && <EditForm rate={modal.rate} onClose={close} onSaved={saved} />}
    </>
  );
}

function FormModal({
  title,
  id,
  saving,
  errors,
  onClose,
  onSubmit,
  children,
  submitLabel = 'Save',
}: {
  title: string;
  id: string;
  saving: boolean;
  errors: string[];
  onClose: () => void;
  onSubmit: (event: FormEvent) => void;
  children: ReactNode;
  submitLabel?: string;
}): JSX.Element {
  return (
    <Modal
      title={title}
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form={id} className="primary" disabled={saving}>
            {saving ? 'Saving…' : submitLabel}
          </button>
        </>
      }
    >
      <ErrorList errors={errors} />
      <form id={id} className="stack" onSubmit={onSubmit}>
        {children}
      </form>
    </Modal>
  );
}

function useSubmit(onSaved: () => void) {
  const [errors, setErrors] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  async function run(problems: string[], work: () => Promise<unknown>) {
    setErrors(problems);
    if (problems.length) return;
    setSaving(true);
    try {
      await work();
      onSaved();
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setSaving(false);
    }
  }
  return { errors, saving, run };
}

function NewTaxForm({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const { entity } = useEntity();
  const [form, setForm] = useState({
    name: '',
    code: '',
    kind: 'gst' as TaxKind,
    rate: '',
    cess: '',
    cessPerUnit: '',
    from: todayIso(),
  });
  const { errors, saving, run } = useSubmit(onSaved);
  const gst = form.kind === 'gst';

  function submit(event: FormEvent) {
    event.preventDefault();
    const rateBp = gst ? parsePercent(form.rate) : 0;
    const cessBp = gst && form.cess ? parsePercent(form.cess) : 0;
    const cessPerUnit = gst && form.cessPerUnit ? parseRupees(form.cessPerUnit) : 0;
    const code = form.code.trim().toUpperCase();
    const problems = [
      ...(rateBp === null ? ['Rate must be a percentage like 18 or 0.25'] : []),
      ...(cessBp === null ? ['Cess must be a percentage'] : []),
      ...(cessPerUnit === null ? ['Cess per unit must be an amount in rupees'] : []),
      ...(!/^[A-Z0-9._-]{1,32}$/.test(code) ? ['Code: capital letters, digits, dot or dash'] : []),
    ];
    void run(problems, () =>
      createTaxRate(entity.id, {
        code,
        name: form.name.trim(),
        kind: form.kind,
        rateBp: rateBp ?? 0,
        cessBp: cessBp ?? 0,
        cessPerUnitPaise: cessPerUnit ?? 0,
        effectiveFrom: form.from,
      }),
    );
  }

  return (
    <FormModal
      title="New tax"
      id="tax-new"
      saving={saving}
      errors={errors}
      onClose={onClose}
      onSubmit={submit}
    >
      <label>
        Tax name*
        <input
          required
          value={form.name}
          placeholder="GST 18% + cess 12%"
          onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
        />
      </label>
      <label>
        Code*
        <input
          required
          value={form.code}
          placeholder="GST18-CESS12"
          onChange={(e) => setForm((f) => ({ ...f, code: e.target.value.toUpperCase() }))}
        />
        <span className="muted small">
          Short code used on items and documents; cannot change later.
        </span>
      </label>
      <label>
        Type
        <select
          value={form.kind}
          onChange={(e) => setForm((f) => ({ ...f, kind: e.target.value as TaxKind }))}
        >
          {Object.entries(TAX_KIND_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      {gst && (
        <div className="grid">
          <label>
            GST rate %*
            <input
              required
              inputMode="decimal"
              value={form.rate}
              onChange={(e) => setForm((f) => ({ ...f, rate: e.target.value }))}
            />
          </label>
          <label>
            Cess %
            <input
              inputMode="decimal"
              value={form.cess}
              onChange={(e) => setForm((f) => ({ ...f, cess: e.target.value }))}
            />
          </label>
          <label>
            Cess ₹ per unit
            <input
              inputMode="decimal"
              value={form.cessPerUnit}
              onChange={(e) => setForm((f) => ({ ...f, cessPerUnit: e.target.value }))}
            />
          </label>
        </div>
      )}
      <label>
        Applies from*
        <input
          type="date"
          required
          value={form.from}
          onChange={(e) => setForm((f) => ({ ...f, from: e.target.value }))}
        />
      </label>
    </FormModal>
  );
}

function ReviseForm({
  rate,
  onClose,
  onSaved,
}: {
  rate: TaxRate;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [from, setFrom] = useState(todayIso());
  const [newRate, setNewRate] = useState('');
  const [name, setName] = useState(rate.name);
  const { errors, saving, run } = useSubmit(onSaved);

  function submit(event: FormEvent) {
    event.preventDefault();
    const rateBp = parsePercent(newRate);
    const problems = [
      ...(rateBp === null ? ['New rate must be a percentage like 5 or 0.25'] : []),
      ...(from <= rate.effectiveFrom
        ? [`The new rate must start after ${formatDate(rate.effectiveFrom)}`]
        : []),
    ];
    void run(problems, () =>
      reviseTaxRate(rate.id, {
        effectiveFrom: from,
        rateBp: rateBp ?? 0,
        ...(name !== rate.name ? { name } : {}),
      }),
    );
  }

  return (
    <FormModal
      title={`Change rate of ${rate.code}`}
      id="tax-revise"
      saving={saving}
      errors={errors}
      onClose={onClose}
      onSubmit={submit}
      submitLabel="Change rate"
    >
      <p className="notice">
        Now {formatPercent(rate.rateBp)} since {formatDate(rate.effectiveFrom)}. Documents dated
        before the new date keep {formatPercent(rate.rateBp)}.
      </p>
      <label>
        New rate %*
        <input
          required
          inputMode="decimal"
          value={newRate}
          onChange={(e) => setNewRate(e.target.value)}
        />
      </label>
      <label>
        Applies from*
        <input type="date" required value={from} onChange={(e) => setFrom(e.target.value)} />
      </label>
      <label>
        Name
        <input value={name} onChange={(e) => setName(e.target.value)} />
      </label>
    </FormModal>
  );
}

function EditForm({
  rate,
  onClose,
  onSaved,
}: {
  rate: TaxRate;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState(rate.name);
  const [active, setActive] = useState(rate.isActive);
  const { errors, saving, run } = useSubmit(onSaved);

  function submit(event: FormEvent) {
    event.preventDefault();
    void run([], () => updateTaxRate(rate.id, { name, isActive: active }));
  }

  return (
    <FormModal
      title={`Edit ${rate.code}`}
      id="tax-edit"
      saving={saving}
      errors={errors}
      onClose={onClose}
      onSubmit={submit}
    >
      <label>
        Name*
        <input required value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <label className="inline">
        <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
        Active (inactive taxes cannot be used on new documents)
      </label>
    </FormModal>
  );
}
