import { FormEvent, useEffect, useState } from 'react';
import { errorMessages } from '../../../shared/errors';
import { formatDate } from '../../../shared/format';
import { Badge, EmptyState, ErrorList, Loading, Modal, PageHeader } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { useEntity } from '../../entityContext';
import {
  createGstRegistration,
  listGstRegistrations,
  updateGstRegistration,
  validateGstin,
} from '../taxApi';
import { REGISTRATION_TYPE_LABELS, STATE_NAMES } from '../taxLabels';
import { GstinCheck, GstRegistration, RegistrationType } from '../taxTypes';

/** Settings → GST registrations: one row per GSTIN (Zoho "GST settings", per branch). */
export function GstRegistrationsPage(): JSX.Element {
  const { entity } = useEntity();
  const data = useAsync(() => listGstRegistrations(entity.id), entity.id);
  const [editing, setEditing] = useState<GstRegistration | 'new' | null>(null);
  const [errors, setErrors] = useState<string[]>([]);

  async function makePrimary(registration: GstRegistration) {
    setErrors([]);
    try {
      await updateGstRegistration(registration.id, { isPrimary: true });
      data.reload();
    } catch (error) {
      setErrors(errorMessages(error));
    }
  }

  const rows = data.data ?? [];
  return (
    <>
      <PageHeader
        title="GST Registrations"
        subtitle="Each GSTIN of the company. The primary one is used by default on invoices and bills."
        actions={
          <button type="button" className="primary" onClick={() => setEditing('new')}>
            + Add GSTIN
          </button>
        }
      />
      <ErrorList errors={[...data.errors, ...errors]} />
      {data.loading && !data.data && <Loading />}
      {data.data && rows.length === 0 && (
        <EmptyState title="No GST registration yet">
          <p className="muted">
            Add the company&apos;s GSTIN to compute GST on invoices and bills. The GSTIN must carry
            the company PAN{entity.pan ? ` (${entity.pan})` : ''}.
          </p>
        </EmptyState>
      )}
      {rows.length > 0 && (
        <section className="card flush">
          <table>
            <thead>
              <tr>
                <th>GSTIN</th>
                <th>State</th>
                <th>Type</th>
                <th>Returns</th>
                <th>Registered from</th>
                <th>E-invoice from</th>
                <th>LUT</th>
                <th>Status</th>
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className={r.isActive ? '' : 'inactive'}>
                  <td>
                    <button type="button" className="link" onClick={() => setEditing(r)}>
                      {r.gstin}
                    </button>
                    {r.tradeName && <div className="muted small">{r.tradeName}</div>}
                  </td>
                  <td>
                    {r.stateCode} · {STATE_NAMES[r.stateCode] ?? ''}
                  </td>
                  <td>{REGISTRATION_TYPE_LABELS[r.registrationType]}</td>
                  <td>{r.filingFrequency === 'monthly' ? 'Monthly' : 'Quarterly (QRMP)'}</td>
                  <td>{formatDate(r.effectiveFrom)}</td>
                  <td>
                    {r.einvoiceFrom ? formatDate(r.einvoiceFrom) : <span className="muted">—</span>}
                  </td>
                  <td>
                    {r.lutNumber ? (
                      <>
                        {r.lutNumber}
                        <div className="muted small">
                          {formatDate(r.lutValidFrom)} –{' '}
                          {r.lutValidTo ? formatDate(r.lutValidTo) : 'open'}
                        </div>
                      </>
                    ) : (
                      <span className="muted">—</span>
                    )}
                  </td>
                  <td>
                    {r.isPrimary && <Badge tone="info">Primary</Badge>}{' '}
                    {r.cancelledOn ? (
                      <Badge tone="danger">Cancelled {formatDate(r.cancelledOn)}</Badge>
                    ) : r.isActive ? (
                      <Badge tone="success">Active</Badge>
                    ) : (
                      <Badge>Inactive</Badge>
                    )}
                  </td>
                  <td className="row-actions">
                    {!r.isPrimary && r.isActive && (
                      <button type="button" onClick={() => makePrimary(r)}>
                        Make primary
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
      {editing && (
        <RegistrationForm
          registration={editing === 'new' ? null : editing}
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

interface FormState {
  gstin: string;
  tradeName: string;
  legalName: string;
  registrationType: RegistrationType;
  filingFrequency: 'monthly' | 'quarterly';
  effectiveFrom: string;
  cancelledOn: string;
  aatoAbove5Cr: boolean;
  einvoiceFrom: string;
  ewayBillEnabled: boolean;
  lutNumber: string;
  lutValidFrom: string;
  lutValidTo: string;
  roundOff: boolean;
  itcStrict: boolean;
  portalUsername: string;
  line1: string;
  city: string;
  pincode: string;
  isActive: boolean;
}

function initialForm(r: GstRegistration | null, entityName: string): FormState {
  return {
    gstin: r?.gstin ?? '',
    tradeName: r?.tradeName ?? entityName,
    legalName: r?.legalName ?? '',
    registrationType: r?.registrationType ?? 'regular',
    filingFrequency: r?.filingFrequency ?? 'monthly',
    effectiveFrom: r?.effectiveFrom ?? '',
    cancelledOn: r?.cancelledOn ?? '',
    aatoAbove5Cr: r?.aatoAbove5Cr ?? false,
    einvoiceFrom: r?.einvoiceFrom ?? '',
    ewayBillEnabled: r?.ewayBillEnabled ?? true,
    lutNumber: r?.lutNumber ?? '',
    lutValidFrom: r?.lutValidFrom ?? '',
    lutValidTo: r?.lutValidTo ?? '',
    roundOff: r?.roundOff ?? true,
    itcStrict: r?.itcStrict ?? true,
    portalUsername: r?.portalUsername ?? '',
    line1: r?.address?.line1 ?? '',
    city: r?.address?.city ?? '',
    pincode: r?.address?.pincode ?? '',
    isActive: r?.isActive ?? true,
  };
}

/** Add or edit a GSTIN; the GSTIN is checked as it is typed (state, PAN, check character). */
function RegistrationForm({
  registration,
  onClose,
  onSaved,
}: {
  registration: GstRegistration | null;
  onClose: () => void;
  onSaved: () => void;
}): JSX.Element {
  const { entity } = useEntity();
  const [form, setForm] = useState<FormState>(() => initialForm(registration, entity.name));
  const [check, setCheck] = useState<GstinCheck | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const set = <K extends keyof FormState>(key: K, value: FormState[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  const gstin = form.gstin.trim().toUpperCase();
  useEffect(() => {
    if (registration || gstin.length !== 15) {
      setCheck(null);
      return;
    }
    let active = true;
    validateGstin(gstin, entity.pan)
      .then((result) => active && setCheck(result))
      .catch(() => active && setCheck(null));
    return () => {
      active = false;
    };
  }, [gstin, entity.pan, registration]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setErrors([]);
    const problems: string[] = [];
    if (!registration && check && !check.valid) problems.push(...check.problems);
    if (!form.effectiveFrom) problems.push('Enter the date the registration starts');
    if (form.lutNumber && !form.lutValidFrom) problems.push('Enter the LUT start date');
    if (problems.length) return setErrors(problems);

    const optional = (value: string) => (value === '' ? null : value);
    const address =
      form.line1 || form.city || form.pincode
        ? {
            line1: form.line1 || undefined,
            city: form.city || undefined,
            pincode: form.pincode || undefined,
          }
        : undefined;
    const fields = {
      tradeName: form.tradeName,
      ...(form.legalName ? { legalName: form.legalName } : {}),
      registrationType: form.registrationType,
      filingFrequency: form.filingFrequency,
      effectiveFrom: form.effectiveFrom,
      cancelledOn: optional(form.cancelledOn),
      aatoAbove5Cr: form.aatoAbove5Cr,
      einvoiceFrom: optional(form.einvoiceFrom),
      ewayBillEnabled: form.ewayBillEnabled,
      lutNumber: optional(form.lutNumber.trim()),
      lutValidFrom: optional(form.lutValidFrom),
      lutValidTo: optional(form.lutValidTo),
      roundOff: form.roundOff,
      itcStrict: form.itcStrict,
      portalUsername: optional(form.portalUsername.trim()),
      address,
      isActive: form.isActive,
    };
    setSaving(true);
    try {
      if (registration) await updateGstRegistration(registration.id, fields);
      else
        await createGstRegistration(entity.id, {
          ...fields,
          gstin,
          cancelledOn: undefined,
          einvoiceFrom: fields.einvoiceFrom ?? undefined,
          lutNumber: fields.lutNumber ?? undefined,
          lutValidFrom: fields.lutValidFrom ?? undefined,
          lutValidTo: fields.lutValidTo ?? undefined,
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
      title={registration ? `Edit ${registration.gstin}` : 'Add GSTIN'}
      onClose={onClose}
      wide
      footer={
        <>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form="gst-form" className="primary" disabled={saving}>
            {saving ? 'Saving…' : 'Save'}
          </button>
        </>
      }
    >
      <ErrorList errors={errors} />
      <form id="gst-form" onSubmit={submit}>
        <div className="grid">
          <label>
            GSTIN*
            <input
              required
              maxLength={15}
              disabled={!!registration}
              value={form.gstin}
              placeholder="27AAACG1234K1Z5"
              onChange={(e) => set('gstin', e.target.value.toUpperCase())}
            />
            {check && (
              <span className={check.valid ? 'ok small' : 'danger small'} role="status">
                {check.valid
                  ? `Valid · ${check.stateName} · PAN ${check.pan}`
                  : check.problems.join('; ')}
              </span>
            )}
          </label>
          <label>
            Trade name
            <input value={form.tradeName} onChange={(e) => set('tradeName', e.target.value)} />
          </label>
          <label>
            Legal name (as on GST certificate)
            <input
              value={form.legalName}
              placeholder={entity.legalName}
              onChange={(e) => set('legalName', e.target.value)}
            />
          </label>
          <label>
            Registration type
            <select
              value={form.registrationType}
              onChange={(e) => set('registrationType', e.target.value as RegistrationType)}
            >
              {Object.entries(REGISTRATION_TYPE_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Return filing
            <select
              value={form.filingFrequency}
              onChange={(e) => set('filingFrequency', e.target.value as 'monthly' | 'quarterly')}
            >
              <option value="monthly">Monthly</option>
              <option value="quarterly">Quarterly (QRMP)</option>
            </select>
          </label>
          <label>
            Registered from*
            <input
              type="date"
              required
              value={form.effectiveFrom}
              onChange={(e) => set('effectiveFrom', e.target.value)}
            />
          </label>
          {registration && (
            <label>
              Cancelled on
              <input
                type="date"
                value={form.cancelledOn}
                onChange={(e) => set('cancelledOn', e.target.value)}
              />
            </label>
          )}
        </div>

        <h3>Invoicing</h3>
        <div className="grid">
          <label>
            E-invoicing from
            <input
              type="date"
              value={form.einvoiceFrom}
              onChange={(e) => set('einvoiceFrom', e.target.value)}
            />
            <span className="muted small">Leave empty if e-invoicing does not apply.</span>
          </label>
          <label className="inline">
            <input
              type="checkbox"
              checked={form.aatoAbove5Cr}
              onChange={(e) => set('aatoAbove5Cr', e.target.checked)}
            />
            Last year&apos;s turnover above ₹5 crore (6-digit HSN codes)
          </label>
          <label className="inline">
            <input
              type="checkbox"
              checked={form.ewayBillEnabled}
              onChange={(e) => set('ewayBillEnabled', e.target.checked)}
            />
            Flag e-way bills for goods above ₹50,000
          </label>
          <label className="inline">
            <input
              type="checkbox"
              checked={form.roundOff}
              onChange={(e) => set('roundOff', e.target.checked)}
            />
            Round invoice totals to the rupee
          </label>
        </div>

        <h3>Returns</h3>
        <div className="grid">
          <label className="inline">
            <input
              type="checkbox"
              checked={form.itcStrict}
              onChange={(e) => set('itcStrict', e.target.checked)}
            />
            Claim ITC in GSTR-3B only for bills the vendor reported (in GSTR-2B)
          </label>
          <label>
            GST portal user name
            <input
              value={form.portalUsername}
              onChange={(e) => set('portalUsername', e.target.value)}
              autoComplete="off"
            />
            <span className="muted small">
              For the GSP connection later. Books never stores the password or OTP.
            </span>
          </label>
        </div>

        <h3>Letter of undertaking (exports and SEZ without tax)</h3>
        <div className="grid">
          <label>
            LUT / ARN number
            <input value={form.lutNumber} onChange={(e) => set('lutNumber', e.target.value)} />
          </label>
          <label>
            Valid from
            <input
              type="date"
              value={form.lutValidFrom}
              onChange={(e) => set('lutValidFrom', e.target.value)}
            />
          </label>
          <label>
            Valid to
            <input
              type="date"
              value={form.lutValidTo}
              min={form.lutValidFrom || undefined}
              onChange={(e) => set('lutValidTo', e.target.value)}
            />
          </label>
        </div>

        <h3>Place of business</h3>
        <div className="grid">
          <label>
            Address
            <input value={form.line1} onChange={(e) => set('line1', e.target.value)} />
          </label>
          <label>
            City
            <input value={form.city} onChange={(e) => set('city', e.target.value)} />
          </label>
          <label>
            PIN code
            <input
              inputMode="numeric"
              maxLength={6}
              value={form.pincode}
              onChange={(e) => set('pincode', e.target.value)}
            />
          </label>
        </div>
        {registration && (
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
