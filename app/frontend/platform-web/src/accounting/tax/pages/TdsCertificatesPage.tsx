import { FormEvent, useState } from 'react';
import { errorMessages } from '../../../shared/errors';
import { formatDate, formatInr, paiseToInput, parseRupees, todayIso } from '../../../shared/format';
import { Badge, EmptyState, ErrorList, Loading, Modal, PageHeader } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { useEntity } from '../../entityContext';
import {
  createTdsCertificate,
  listTdsCertificates,
  tdsSections,
  updateTdsCertificate,
} from '../taxApi';
import { formatPercent, PAN_FORMAT, parsePercent } from '../taxLabels';
import { TdsCertificate } from '../taxTypes';

/**
 * Lower or nil deduction certificates (s.197) that vendors gave us: TDS at the certificate
 * rate until its amount is used up, then the normal rate.
 */
export function TdsCertificatesPage(): JSX.Element {
  const { entity } = useEntity();
  const data = useAsync(() => listTdsCertificates(entity.id), entity.id);
  const [editing, setEditing] = useState<TdsCertificate | 'new' | null>(null);
  const today = todayIso();
  const rows = data.data ?? [];

  return (
    <>
      <PageHeader
        title="Lower Deduction Certificates"
        subtitle="Certificates from vendors allowing a lower or nil TDS rate (section 197)."
        actions={
          <button type="button" className="primary" onClick={() => setEditing('new')}>
            + Add certificate
          </button>
        }
      />
      <ErrorList errors={data.errors} />
      {data.loading && !data.data && <Loading />}
      {data.data && rows.length === 0 && <EmptyState title="No certificates" />}
      {rows.length > 0 && (
        <section className="card flush">
          <table>
            <thead>
              <tr>
                <th>Certificate</th>
                <th>Deductee</th>
                <th>Section</th>
                <th className="num">Rate</th>
                <th>Valid</th>
                <th className="num">Limit</th>
                <th className="num">Used</th>
                <th className="num">Left</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((c) => {
                const expired = c.validTo < today;
                return (
                  <tr key={c.id} className={c.isActive && !expired ? '' : 'inactive'}>
                    <td>
                      <button type="button" className="link" onClick={() => setEditing(c)}>
                        {c.certificateNo}
                      </button>
                    </td>
                    <td>
                      {c.deducteeName}
                      <div className="muted small">{c.pan}</div>
                    </td>
                    <td>{c.section}</td>
                    <td className="num">{formatPercent(c.rateBp)}</td>
                    <td className="small">
                      {formatDate(c.validFrom)} – {formatDate(c.validTo)}
                    </td>
                    <td className="num">{formatInr(c.limitPaise)}</td>
                    <td className="num">{formatInr(c.usedPaise)}</td>
                    <td className="num">{formatInr(c.remainingPaise)}</td>
                    <td>
                      {!c.isActive ? (
                        <Badge>Inactive</Badge>
                      ) : expired ? (
                        <Badge>Expired</Badge>
                      ) : c.remainingPaise === 0 ? (
                        <Badge tone="warning">Used up</Badge>
                      ) : (
                        <Badge tone="success">In use</Badge>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      )}
      {editing && (
        <CertificateForm
          certificate={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            data.reload();
          }}
        />
      )}
    </>
  );
}

function CertificateForm({
  certificate,
  onClose,
  onSaved,
}: {
  certificate: TdsCertificate | null;
  onClose: () => void;
  onSaved: () => void;
}): JSX.Element {
  const { entity } = useEntity();
  const sections = useAsync(() => tdsSections(), 'sections');
  const [form, setForm] = useState({
    deducteeName: certificate?.deducteeName ?? '',
    pan: certificate?.pan ?? '',
    section: certificate?.section ?? '194J(b)',
    certificateNo: certificate?.certificateNo ?? '',
    rate: certificate ? String(certificate.rateBp / 100) : '',
    limit: certificate ? paiseToInput(certificate.limitPaise) : '',
    validFrom: certificate?.validFrom ?? todayIso(),
    validTo: certificate?.validTo ?? '',
    notes: certificate?.notes ?? '',
    isActive: certificate?.isActive ?? true,
  });
  const [errors, setErrors] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const set = (key: keyof typeof form, value: string | boolean) =>
    setForm((f) => ({ ...f, [key]: value }));

  async function submit(event: FormEvent) {
    event.preventDefault();
    const rateBp = parsePercent(form.rate);
    const limitPaise = parseRupees(form.limit);
    const pan = form.pan.trim().toUpperCase();
    const problems = [
      ...(!PAN_FORMAT.test(pan) ? ['PAN must look like ABCDE1234F'] : []),
      ...(rateBp === null ? ['Rate must be a percentage (0 for nil deduction)'] : []),
      ...(!limitPaise ? ['Enter the amount the certificate covers'] : []),
      ...(!form.validTo || form.validTo < form.validFrom
        ? ['Valid to must be on or after valid from']
        : []),
    ];
    setErrors(problems);
    if (problems.length) return;
    setSaving(true);
    try {
      if (certificate)
        await updateTdsCertificate(certificate.id, {
          deducteeName: form.deducteeName,
          rateBp: rateBp!,
          limitPaise: limitPaise!,
          validFrom: form.validFrom,
          validTo: form.validTo,
          notes: form.notes || undefined,
          isActive: form.isActive,
        });
      else
        await createTdsCertificate(entity.id, {
          deducteeName: form.deducteeName.trim(),
          pan,
          section: form.section,
          certificateNo: form.certificateNo.trim(),
          rateBp: rateBp!,
          limitPaise: limitPaise!,
          validFrom: form.validFrom,
          validTo: form.validTo,
          notes: form.notes || undefined,
        });
      onSaved();
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      title={certificate ? `Certificate ${certificate.certificateNo}` : 'Add certificate'}
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form="ldc-form" className="primary" disabled={saving}>
            {saving ? 'Saving…' : 'Save'}
          </button>
        </>
      }
    >
      <ErrorList errors={[...errors, ...sections.errors]} />
      <form id="ldc-form" className="stack" onSubmit={submit}>
        <label>
          Deductee name*
          <input
            required
            value={form.deducteeName}
            onChange={(e) => set('deducteeName', e.target.value)}
          />
        </label>
        <div className="grid">
          <label>
            PAN*
            <input
              required
              maxLength={10}
              disabled={!!certificate}
              value={form.pan}
              onChange={(e) => set('pan', e.target.value.toUpperCase())}
            />
          </label>
          <label>
            Section*
            <select
              value={form.section}
              disabled={!!certificate}
              onChange={(e) => set('section', e.target.value)}
            >
              {(sections.data ?? []).map((s) => (
                <option key={s.section} value={s.section}>
                  {s.section}
                </option>
              ))}
            </select>
          </label>
          <label>
            Certificate number*
            <input
              required
              disabled={!!certificate}
              value={form.certificateNo}
              onChange={(e) => set('certificateNo', e.target.value)}
            />
          </label>
        </div>
        <div className="grid">
          <label>
            Rate %*
            <input
              required
              inputMode="decimal"
              value={form.rate}
              onChange={(e) => set('rate', e.target.value)}
            />
          </label>
          <label>
            Covers up to ₹*
            <input
              required
              inputMode="decimal"
              value={form.limit}
              onChange={(e) => set('limit', e.target.value)}
            />
          </label>
          <label>
            Valid from*
            <input
              type="date"
              required
              value={form.validFrom}
              onChange={(e) => set('validFrom', e.target.value)}
            />
          </label>
          <label>
            Valid to*
            <input
              type="date"
              required
              value={form.validTo}
              onChange={(e) => set('validTo', e.target.value)}
            />
          </label>
        </div>
        <label>
          Notes
          <textarea rows={2} value={form.notes} onChange={(e) => set('notes', e.target.value)} />
        </label>
        {certificate && (
          <label className="inline">
            <input
              type="checkbox"
              checked={form.isActive}
              onChange={(e) => set('isActive', e.target.checked)}
            />
            Active
          </label>
        )}
      </form>
    </Modal>
  );
}
