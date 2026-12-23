import { useEffect, useState } from 'react';
import { ErrorList } from '../components/ErrorList';
import { createInvoiceSeries, listInvoiceSeries, updateInvoiceSeries } from '../invoicing/api';
import { InvoiceSeries } from '../invoicing/types';
import { errorMessages, listLocations } from '../orders/api';
import { formatPaise } from '../orders/totals';
import { Location } from '../orders/types';
import {
  BoxPresetInput,
  createBoxPreset,
  deleteBoxPreset,
  listBoxPresets,
  updateBoxPreset,
} from './api';
import { Check, NumberField, RupeeField, SaveBar, Shell } from './form';
import { volumetricGrams } from './helpers';
import { useSection } from './useSection';
import {
  BoxPreset,
  InvoicingSettings,
  NOTIFICATION_EVENTS,
  NOTIFICATION_EVENT_LABELS,
  NotificationChannels,
  PricingSettings,
} from './types';

const GSTIN_RE = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const CHANNELS = ['shopify', 'amazon', 'flipkart', 'myntra', 'manual'];

/** Order settings → Invoicing (§6.6, §8.8): when invoices are issued, series per GSTIN, template. */
export function InvoicingSettingsPage(): JSX.Element {
  const { form, set, errors, message, busy, save } = useSection(
    'invoicing',
    'Invoice settings saved.',
  );
  return (
    <Shell
      title="Invoicing"
      intro="When GST invoices are issued, the gapless number series for each GSTIN, and what prints on the invoice. E-invoice and e-way bill thresholds are set in Accounting."
      errors={errors}
      message={message}
      loading={!form}
    >
      {form && (
        <section className="card settings-form">
          <fieldset className="rule-section">
            <legend>When</legend>
            <label>
              Issue the invoice
              <select
                value={form.invoiceAt}
                onChange={(e) => set('invoiceAt', e.target.value as InvoicingSettings['invoiceAt'])}
              >
                <option value="dispatch">At dispatch (when the shipment is created)</option>
                <option value="confirmation">At confirmation (prepaid orders only)</option>
              </select>
            </label>
            <label>
              Declared value on labels
              <select
                value={form.declaredValueRule}
                onChange={(e) =>
                  set('declaredValueRule', e.target.value as InvoicingSettings['declaredValueRule'])
                }
              >
                <option value="invoice_total">Invoice total (with tax)</option>
                <option value="taxable">Taxable value</option>
              </select>
            </label>
            <RupeeField
              label="B2C inter-state invoices above (₹) carry the buyer's state"
              paise={form.b2cHighValueInterStatePaise}
              onChange={(v) => set('b2cHighValueInterStatePaise', v)}
            />
          </fieldset>
          <fieldset className="rule-section">
            <legend>Template</legend>
            <label>
              Legal entity name
              <input
                value={form.entityName}
                maxLength={120}
                onChange={(e) => set('entityName', e.target.value)}
              />
            </label>
            <label>
              Authorised signatory
              <input
                value={form.signatory}
                maxLength={80}
                onChange={(e) => set('signatory', e.target.value)}
              />
            </label>
            <label>
              Terms printed on the invoice
              <textarea
                rows={3}
                value={form.terms}
                maxLength={1000}
                onChange={(e) => set('terms', e.target.value)}
              />
            </label>
          </fieldset>
          <fieldset className="rule-section">
            <legend>Set in Accounting</legend>
            <p className="faint">
              E-invoice applicable:{' '}
              <strong>
                {form.einvoiceApplicable == null ? '—' : form.einvoiceApplicable ? 'Yes' : 'No'}
              </strong>
              {' · '}E-way bill above:{' '}
              <strong>
                {form.ewayBillThresholdPaise == null
                  ? '—'
                  : formatPaise(form.ewayBillThresholdPaise)}
              </strong>
            </p>
            <p className="faint">These come from Books settings and cannot be changed here.</p>
          </fieldset>
          <SaveBar
            busy={busy}
            label="Save invoice settings"
            onSave={() => {
              const editable: Partial<InvoicingSettings> = { ...form };
              delete editable.ewayBillThresholdPaise;
              delete editable.einvoiceApplicable;
              void save(editable);
            }}
          />
        </section>
      )}
      <InvoiceSeriesCard />
    </Shell>
  );
}

function InvoiceSeriesCard() {
  const [series, setSeries] = useState<InvoiceSeries[] | null>(null);
  const [locations, setLocations] = useState<Location[]>([]);
  const [errors, setErrors] = useState<string[]>([]);
  const [draft, setDraft] = useState({ locationId: '', gstin: '', prefix: '' });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    listInvoiceSeries()
      .then(setSeries)
      .catch((error: unknown) => {
        setSeries([]);
        setErrors(errorMessages(error));
      });
    listLocations()
      .then(setLocations)
      .catch(() => setLocations([]));
  }, []);

  const gstin = draft.gstin.trim().toUpperCase();
  const valid = draft.locationId && GSTIN_RE.test(gstin) && draft.prefix.trim();

  async function add() {
    setBusy(true);
    setErrors([]);
    try {
      const created = await createInvoiceSeries({
        locationId: draft.locationId,
        gstin,
        prefix: draft.prefix.trim(),
      });
      setSeries((s) => [...(s ?? []), created]);
      setDraft({ locationId: '', gstin: '', prefix: '' });
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setBusy(false);
    }
  }

  async function patch(id: string, changes: { prefix?: string; isActive?: boolean }) {
    setErrors([]);
    try {
      const saved = await updateInvoiceSeries(id, changes);
      setSeries((s) => (s ?? []).map((x) => (x.id === id ? saved : x)));
    } catch (error) {
      setErrors(errorMessages(error));
    }
  }

  const locationName = (id: string) => locations.find((l) => l.id === id)?.name ?? id.slice(0, 8);

  return (
    <section className="card row-gap">
      <div className="card-head">
        <h2>Invoice number series</h2>
      </div>
      <p className="faint">
        One series per pickup location and GSTIN. Numbers are gapless and restart each financial
        year. Orders shipped from a location without a series get the exception “No GSTIN”.
      </p>
      {errors.length > 0 && <ErrorList errors={errors} />}
      {!series && <p className="muted">Loading…</p>}
      {series && series.length > 0 && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Location</th>
                <th>GSTIN</th>
                <th>State</th>
                <th>Prefix</th>
                <th>Year</th>
                <th className="num">Next no</th>
                <th>Active</th>
              </tr>
            </thead>
            <tbody>
              {series.map((s) => (
                <tr key={s.id}>
                  <td>{locationName(s.locationId)}</td>
                  <td className="mono">{s.gstin}</td>
                  <td>{s.stateCode}</td>
                  <td>
                    <input
                      aria-label={`Prefix for ${s.gstin}`}
                      className="short"
                      defaultValue={s.prefix}
                      maxLength={16}
                      onBlur={(e) =>
                        e.target.value.trim() &&
                        e.target.value.trim() !== s.prefix &&
                        void patch(s.id, { prefix: e.target.value.trim() })
                      }
                    />
                  </td>
                  <td>{s.financialYear}</td>
                  <td className="num">{s.nextNo}</td>
                  <td>
                    <input
                      type="checkbox"
                      aria-label={`Active ${s.gstin}`}
                      checked={s.isActive}
                      onChange={(e) => void patch(s.id, { isActive: e.target.checked })}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {series && series.length === 0 && errors.length === 0 && (
        <p className="faint">No series yet. Add one per pickup location below.</p>
      )}
      <form
        className="filters"
        onSubmit={(e) => {
          e.preventDefault();
          if (valid) void add();
        }}
      >
        <select
          aria-label="Pickup location"
          value={draft.locationId}
          onChange={(e) => setDraft({ ...draft, locationId: e.target.value })}
        >
          <option value="">Pickup location</option>
          {locations.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name}
            </option>
          ))}
        </select>
        <input
          aria-label="GSTIN"
          placeholder="GSTIN (15 characters)"
          value={draft.gstin}
          maxLength={15}
          onChange={(e) => setDraft({ ...draft, gstin: e.target.value })}
        />
        <input
          aria-label="Prefix"
          placeholder="Prefix, e.g. MH/"
          className="short"
          value={draft.prefix}
          maxLength={16}
          onChange={(e) => setDraft({ ...draft, prefix: e.target.value })}
        />
        <button type="submit" disabled={!valid || busy}>
          {busy ? 'Adding…' : 'Add series'}
        </button>
        {draft.gstin && !GSTIN_RE.test(gstin) && <span className="danger">Not a valid GSTIN.</span>}
      </form>
    </section>
  );
}

const EMPTY_BOX: BoxPresetInput = {
  name: '',
  lengthMm: 0,
  widthMm: 0,
  heightMm: 0,
  tareG: 0,
  costPaise: 0,
  isDefault: false,
};

/** Order settings → Packaging (§8.8): box presets and the volumetric divisor. */
export function PackagingSettingsPage(): JSX.Element {
  const { form, set, errors, message, busy, save } = useSection(
    'packaging',
    'Packaging settings saved.',
  );
  const [boxes, setBoxes] = useState<BoxPreset[] | null>(null);
  const [boxErrors, setBoxErrors] = useState<string[]>([]);
  const [draft, setDraft] = useState<BoxPresetInput>(EMPTY_BOX);
  const [editing, setEditing] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    listBoxPresets()
      .then(setBoxes)
      .catch((error: unknown) => {
        setBoxes([]);
        setBoxErrors(errorMessages(error));
      });
  }, []);

  const validBox =
    draft.name.trim() && draft.lengthMm > 0 && draft.widthMm > 0 && draft.heightMm > 0;

  async function submitBox() {
    setSaving(true);
    setBoxErrors([]);
    try {
      const input = { ...draft, name: draft.name.trim() };
      const saved = editing ? await updateBoxPreset(editing, input) : await createBoxPreset(input);
      setBoxes((current) => {
        const rest = (current ?? []).filter((b) => b.id !== saved.id);
        const list = saved.isDefault ? rest.map((b) => ({ ...b, isDefault: false })) : rest;
        return [...list, saved].sort((a, b) => a.name.localeCompare(b.name));
      });
      setDraft(EMPTY_BOX);
      setEditing(null);
    } catch (error) {
      setBoxErrors(errorMessages(error));
    } finally {
      setSaving(false);
    }
  }

  async function removeBox(id: string) {
    setBoxErrors([]);
    try {
      await deleteBoxPreset(id);
      setBoxes((current) => (current ?? []).filter((b) => b.id !== id));
      if (editing === id) {
        setEditing(null);
        setDraft(EMPTY_BOX);
      }
    } catch (error) {
      setBoxErrors(errorMessages(error));
    }
  }

  const divisor = form?.volumetricDivisor ?? 5000;

  return (
    <Shell
      title="Packaging"
      intro="Box presets used to estimate volumetric weight and packaging cost before an order is packed."
      errors={errors}
      message={message}
      loading={!form}
    >
      {form && (
        <section className="card settings-form">
          <fieldset className="rule-section">
            <legend>Estimates</legend>
            <NumberField
              label="Volumetric divisor"
              hint="L × W × H in cm ÷ divisor = kg (5000 is standard; couriers may differ)"
              value={form.volumetricDivisor}
              min={1000}
              max={10000}
              step={500}
              onChange={(v) => set('volumetricDivisor', Math.round(v))}
            />
            <label>
              Default box
              <select
                value={form.defaultBoxPresetId ?? ''}
                onChange={(e) => set('defaultBoxPresetId', e.target.value || null)}
              >
                <option value="">None (SKU weights only)</option>
                {(boxes ?? []).map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </label>
          </fieldset>
          <SaveBar busy={busy} label="Save packaging settings" onSave={() => void save(form)} />
        </section>
      )}

      <section className="card row-gap">
        <div className="card-head">
          <h2>Box presets</h2>
        </div>
        {boxErrors.length > 0 && <ErrorList errors={boxErrors} />}
        {!boxes && <p className="muted">Loading…</p>}
        {boxes && boxes.length === 0 && boxErrors.length === 0 && (
          <p className="faint">No box presets yet.</p>
        )}
        {boxes && boxes.length > 0 && (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Name</th>
                  <th className="num">L × W × H (mm)</th>
                  <th className="num">Tare (g)</th>
                  <th className="num">Volumetric (g)</th>
                  <th className="num">Cost</th>
                  <th>Default</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {boxes.map((b) => (
                  <tr key={b.id}>
                    <td>{b.name}</td>
                    <td className="num">
                      {b.lengthMm} × {b.widthMm} × {b.heightMm}
                    </td>
                    <td className="num">{b.tareG}</td>
                    <td className="num">{volumetricGrams(b, divisor).toLocaleString('en-IN')}</td>
                    <td className="num">{formatPaise(b.costPaise)}</td>
                    <td>{b.isDefault ? 'Yes' : ''}</td>
                    <td>
                      <button
                        type="button"
                        className="ghost small"
                        onClick={() => {
                          setEditing(b.id);
                          setDraft({
                            name: b.name,
                            lengthMm: b.lengthMm,
                            widthMm: b.widthMm,
                            heightMm: b.heightMm,
                            tareG: b.tareG,
                            costPaise: b.costPaise,
                            isDefault: b.isDefault,
                          });
                        }}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        className="ghost small"
                        onClick={() => void removeBox(b.id)}
                      >
                        Delete
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <form
          className="settings-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (validBox) void submitBox();
          }}
        >
          <fieldset className="rule-section">
            <legend>{editing ? 'Edit box' : 'Add box'}</legend>
            <label>
              Name
              <input
                value={draft.name}
                maxLength={60}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              />
            </label>
            <NumberField
              label="Length (mm)"
              value={draft.lengthMm}
              max={3000}
              onChange={(v) => setDraft({ ...draft, lengthMm: Math.round(v) })}
            />
            <NumberField
              label="Width (mm)"
              value={draft.widthMm}
              max={3000}
              onChange={(v) => setDraft({ ...draft, widthMm: Math.round(v) })}
            />
            <NumberField
              label="Height (mm)"
              value={draft.heightMm}
              max={3000}
              onChange={(v) => setDraft({ ...draft, heightMm: Math.round(v) })}
            />
            <NumberField
              label="Tare weight (g)"
              value={draft.tareG}
              max={50000}
              onChange={(v) => setDraft({ ...draft, tareG: Math.round(v) })}
            />
            <RupeeField
              label="Cost per box (₹)"
              paise={draft.costPaise}
              onChange={(v) => setDraft({ ...draft, costPaise: v })}
            />
            <Check
              label="Use as the default box"
              checked={draft.isDefault}
              onChange={(v) => setDraft({ ...draft, isDefault: v })}
            />
            <div className="toolbar">
              <button type="submit" className="primary" disabled={!validBox || saving}>
                {saving ? 'Saving…' : editing ? 'Save box' : 'Add box'}
              </button>
              {editing && (
                <button
                  type="button"
                  className="ghost"
                  onClick={() => {
                    setEditing(null);
                    setDraft(EMPTY_BOX);
                  }}
                >
                  Cancel
                </button>
              )}
            </div>
          </fieldset>
        </form>
      </section>
    </Shell>
  );
}

const MDR: [keyof PricingSettings['gatewayMdrPercent'], string][] = [
  ['upi', 'UPI'],
  ['card', 'Cards'],
  ['wallet', 'Wallets'],
  ['netbanking', 'Net banking'],
  ['emi', 'EMI'],
];

/** Order settings → Expected values: gateway fees, return probability and handling (§10 table). */
export function PricingSettingsPage(): JSX.Element {
  const { form, set, errors, message, busy, save } = useSection(
    'pricing',
    'Expected value settings saved.',
  );
  return (
    <Shell
      title="Expected values"
      intro="Inputs for the expected fees, return cost and margin worked out on every order. Shipping comes from the rate cards, packaging from the box presets and COGS from the SKU default cost."
      errors={errors}
      message={message}
      loading={!form}
    >
      {form && (
        <section className="card settings-form">
          <fieldset className="rule-section">
            <legend>Payment gateway fee (MDR, %)</legend>
            {MDR.map(([key, label]) => (
              <NumberField
                key={key}
                label={label}
                value={form.gatewayMdrPercent[key]}
                max={10}
                step={0.05}
                onChange={(v) =>
                  set('gatewayMdrPercent', {
                    ...form.gatewayMdrPercent,
                    [key]: Math.round(v * 100) / 100,
                  })
                }
              />
            ))}
            <NumberField
              label="GST on fees (%)"
              value={form.gstOnFeesPercent}
              max={28}
              onChange={(v) => set('gstOnFeesPercent', v)}
            />
            <p className="faint">COD orders have no gateway fee.</p>
          </fieldset>
          <fieldset className="rule-section">
            <legend>Returns</legend>
            <NumberField
              label="Return probability (%)"
              hint="Used until there are 100 delivered orders of history"
              value={form.returnProbabilityPercent.default}
              max={100}
              step={0.5}
              onChange={(v) =>
                set('returnProbabilityPercent', { ...form.returnProbabilityPercent, default: v })
              }
            />
            <p className="faint">Per channel (leave empty to use the default):</p>
            {CHANNELS.map((c) => (
              <label key={c}>
                {c}
                <input
                  type="number"
                  className="short"
                  min={0}
                  max={100}
                  placeholder={String(form.returnProbabilityPercent.default)}
                  value={form.returnProbabilityPercent.byChannel[c] ?? ''}
                  onChange={(e) => {
                    const byChannel = { ...form.returnProbabilityPercent.byChannel };
                    if (e.target.value === '') delete byChannel[c];
                    else byChannel[c] = Math.max(0, Math.min(100, Number(e.target.value) || 0));
                    set('returnProbabilityPercent', {
                      ...form.returnProbabilityPercent,
                      byChannel,
                    });
                  }}
                />
              </label>
            ))}
            <RupeeField
              label="Handling cost per return (₹)"
              paise={form.returnHandlingPaise}
              onChange={(v) => set('returnHandlingPaise', v)}
            />
          </fieldset>
          <SaveBar
            busy={busy}
            label="Save expected value settings"
            onSave={() => void save(form)}
          />
        </section>
      )}
    </Shell>
  );
}

const CHANNEL_KEYS: [keyof NotificationChannels, string][] = [
  ['whatsapp', 'WhatsApp'],
  ['email', 'Email'],
  ['sms', 'SMS'],
];

/** Order settings → Notifications (§8.8): which customer messages go out, per event and channel. */
export function NotificationSettingsPage(): JSX.Element {
  const { form, setForm, errors, message, busy, save } = useSection(
    'notifications',
    'Notification settings saved.',
  );
  return (
    <Shell
      title="Notifications"
      intro="Which messages customers get at each step, and on which channel. Templates are managed in the notification service; WhatsApp needs a connected provider."
      errors={errors}
      message={message}
      loading={!form}
    >
      {form && (
        <section className="card settings-form">
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Event</th>
                  {CHANNEL_KEYS.map(([, label]) => (
                    <th key={label}>{label}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {NOTIFICATION_EVENTS.map((event) => (
                  <tr key={event}>
                    <td>{NOTIFICATION_EVENT_LABELS[event]}</td>
                    {CHANNEL_KEYS.map(([channel, label]) => (
                      <td key={channel}>
                        <input
                          type="checkbox"
                          aria-label={`${NOTIFICATION_EVENT_LABELS[event]} by ${label}`}
                          checked={form[event][channel]}
                          onChange={(e) =>
                            setForm((current) =>
                              current
                                ? {
                                    ...current,
                                    [event]: { ...current[event], [channel]: e.target.checked },
                                  }
                                : current,
                            )
                          }
                        />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <SaveBar busy={busy} label="Save notification settings" onSave={() => void save(form)} />
        </section>
      )}
    </Shell>
  );
}
