import { useState } from 'react';
import { Check, NumberField, OptionalNumberField, RupeeField, SaveBar, Shell } from './form';
import { toCode } from './helpers';
import { useSection } from './useSection';
import { AutoRelease, ConfirmationAndRiskSettings, RISK_RULE_LABELS, RuleToggle } from './types';

type Rules = ConfirmationAndRiskSettings['rules'];
const TIERS = [
  ['metro', 'Metro'],
  ['tier2', 'Tier 2'],
  ['rest', 'Rest of India'],
] as const;

/** Order settings → Confirmation and risk (§8.8, §10; ClickPost COD verification). */
export function ConfirmationRiskSettingsPage(): JSX.Element {
  const { form, set, errors, message, busy, save } = useSection(
    'confirmationAndRisk',
    'Confirmation and risk settings saved.',
  );

  const setRule = <K extends keyof Rules>(key: K, changes: Partial<Rules[K]>) =>
    form && set('rules', { ...form.rules, [key]: { ...form.rules[key], ...changes } });

  const ruleRow = <K extends keyof Rules>(key: K, extra?: JSX.Element) => {
    if (!form) return null;
    const rule: RuleToggle = form.rules[key];
    return (
      <div key={key} className="rule-row" style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
        <Check
          label={RISK_RULE_LABELS[key]}
          checked={rule.enabled}
          onChange={(v) => setRule(key, { enabled: v } as Partial<Rules[K]>)}
        />
        {rule.enabled && (
          <>
            <NumberField
              label="Weight"
              value={rule.weight}
              max={100}
              onChange={(v) => setRule(key, { weight: Math.round(v) } as Partial<Rules[K]>)}
            />
            {extra}
          </>
        )}
      </div>
    );
  };

  const maxScore = form
    ? Math.min(
        100,
        Object.values(form.rules).reduce((sum, r) => sum + (r.enabled ? r.weight : 0), 0),
      )
    : 0;

  return (
    <Shell
      title="Confirmation and risk"
      intro="Which orders confirm on their own, which COD orders the customer must confirm on WhatsApp, and which go to the desk for a call. Each order gets a score from 0 to 100 from the rules below."
      errors={errors}
      message={message}
      loading={!form}
    >
      {form && (
        <section className="card settings-form">
          <fieldset className="rule-section">
            <legend>Auto-confirm</legend>
            <Check
              label="Confirm prepaid orders automatically (low risk)"
              checked={form.autoConfirmPrepaid}
              onChange={(v) => set('autoConfirmPrepaid', v)}
            />
            <RupeeField
              label="Confirm low-risk COD orders below (₹)"
              hint="0 = every COD order waits for confirmation"
              paise={form.autoConfirmCodBelowPaise}
              onChange={(v) => set('autoConfirmCodBelowPaise', v)}
            />
          </fieldset>

          <fieldset className="rule-section">
            <legend>COD limits</legend>
            <RupeeField
              label="COD limit per order (₹)"
              hint="Orders above this are held with reason “COD limit”"
              paise={form.codLimitPerOrderPaise}
              onChange={(v) => set('codLimitPerOrderPaise', v)}
            />
            <p className="faint">Limit by pincode class:</p>
            {TIERS.map(([tier, label]) => (
              <RupeeField
                key={tier}
                label={`${label} (₹)`}
                paise={form.codLimitByPincodeTierPaise[tier]}
                onChange={(v) =>
                  set('codLimitByPincodeTierPaise', {
                    ...form.codLimitByPincodeTierPaise,
                    [tier]: v,
                  })
                }
              />
            ))}
          </fieldset>

          <fieldset className="rule-section">
            <legend>Risk rules</legend>
            <Check
              label="Score orders for RTO risk"
              checked={form.riskEnabled}
              onChange={(v) => set('riskEnabled', v)}
            />
            {form.riskEnabled && (
              <>
                {ruleRow(
                  'codHighValue',
                  <RupeeField
                    label="Order value above (₹)"
                    paise={form.rules.codHighValue.thresholdPaise}
                    onChange={(v) => setRule('codHighValue', { thresholdPaise: v })}
                  />,
                )}
                {ruleRow(
                  'pincodeRtoRate',
                  <NumberField
                    label="RTO rate above (%)"
                    value={form.rules.pincodeRtoRate.thresholdPercent}
                    max={100}
                    onChange={(v) => setRule('pincodeRtoRate', { thresholdPercent: v })}
                  />,
                )}
                {ruleRow('newCustomerCod')}
                {ruleRow(
                  'addressQuality',
                  <NumberField
                    label="Quality below (0–1)"
                    value={form.rules.addressQuality.threshold}
                    max={1}
                    step={0.05}
                    onChange={(v) =>
                      setRule('addressQuality', { threshold: Math.round(v * 100) / 100 })
                    }
                  />,
                )}
                {ruleRow('phoneInvalid')}
                {ruleRow(
                  'repeatRto',
                  <>
                    <NumberField
                      label="RTOs at least"
                      value={form.rules.repeatRto.count}
                      min={1}
                      max={20}
                      onChange={(v) => setRule('repeatRto', { count: Math.round(v) })}
                    />
                    <NumberField
                      label="Within days"
                      value={form.rules.repeatRto.days}
                      min={1}
                      max={365}
                      onChange={(v) => setRule('repeatRto', { days: Math.round(v) })}
                    />
                  </>,
                )}
                {ruleRow(
                  'duplicateOrder',
                  <NumberField
                    label="Within hours"
                    value={form.rules.duplicateOrder.hours}
                    min={1}
                    max={168}
                    onChange={(v) => setRule('duplicateOrder', { hours: Math.round(v) })}
                  />,
                )}
                {ruleRow(
                  'stateMismatchHighValue',
                  <RupeeField
                    label="Order value above (₹)"
                    paise={form.rules.stateMismatchHighValue.thresholdPaise}
                    onChange={(v) => setRule('stateMismatchHighValue', { thresholdPaise: v })}
                  />,
                )}
                <p className="faint">
                  Highest possible score with these rules: {maxScore} (capped at 100).
                </p>
                <p className="faint">Pincode RTO rate when there is too little history (%):</p>
                {TIERS.map(([tier, label]) => (
                  <NumberField
                    key={tier}
                    label={label}
                    value={form.pincodeTierRtoDefaults[tier]}
                    max={100}
                    onChange={(v) =>
                      set('pincodeTierRtoDefaults', { ...form.pincodeTierRtoDefaults, [tier]: v })
                    }
                  />
                ))}
              </>
            )}
          </fieldset>

          <fieldset className="rule-section">
            <legend>Bands and timeouts</legend>
            <NumberField
              label="Medium band from score"
              hint="Customer confirms on WhatsApp (Confirm / Cancel)"
              value={form.bands.medium}
              max={100}
              onChange={(v) => set('bands', { ...form.bands, medium: Math.round(v) })}
            />
            <NumberField
              label="High band from score"
              hint="Desk verifies by call"
              value={form.bands.high}
              max={100}
              onChange={(v) => set('bands', { ...form.bands, high: Math.round(v) })}
            />
            {form.bands.high <= form.bands.medium && (
              <p className="danger">The high band must start above the medium band.</p>
            )}
            <NumberField
              label="No WhatsApp reply after (hours)"
              value={form.mediumTimeoutHours}
              min={1}
              max={168}
              onChange={(v) => set('mediumTimeoutHours', Math.round(v))}
            />
            <label>
              Then
              <select
                value={form.mediumTimeoutAction}
                onChange={(e) =>
                  set(
                    'mediumTimeoutAction',
                    e.target.value as ConfirmationAndRiskSettings['mediumTimeoutAction'],
                  )
                }
              >
                <option value="confirm">Confirm the order</option>
                <option value="cancel">Cancel the order</option>
              </select>
            </label>
            <OptionalNumberField
              label="Cancel high-risk orders not verified after (hours)"
              value={form.highAutoCancelAfterHours}
              max={720}
              onChange={(v) => set('highAutoCancelAfterHours', v)}
            />
          </fieldset>

          <SaveBar
            busy={busy}
            label="Save confirmation and risk settings"
            onSave={() => void save(form)}
          />
        </section>
      )}
    </Shell>
  );
}

const AUTO_RELEASE_LABELS: Record<AutoRelease, string> = {
  none: 'Release by hand',
  on_payment: 'When payment arrives',
  on_stock: 'When stock arrives',
  on_address_fix: 'When the address is fixed',
};

/** Order settings → Holds: auto-hold triggers and the hold reasons catalogue. */
export function HoldsSettingsPage(): JSX.Element {
  const { form, set, errors, message, busy, save } = useSection('holds', 'Hold settings saved.');
  const [newLabel, setNewLabel] = useState('');

  return (
    <Shell
      title="Holds"
      intro="When orders are held automatically, the reasons the desk can pick, and how each hold is released."
      errors={errors}
      message={message}
      loading={!form}
    >
      {form && (
        <section className="card settings-form">
          <fieldset className="rule-section">
            <legend>Hold automatically when</legend>
            <Check
              label="Stock is short at every location"
              checked={form.autoHoldOnStockShort}
              onChange={(v) => set('autoHoldOnStockShort', v)}
            />
            <Check
              label="The address is invalid or not serviceable"
              checked={form.autoHoldOnInvalidAddress}
              onChange={(v) => set('autoHoldOnInvalidAddress', v)}
            />
            <Check
              label="Payment is pending (prepaid not captured)"
              checked={form.autoHoldOnPaymentPending}
              onChange={(v) => set('autoHoldOnPaymentPending', v)}
            />
            <Check
              label="The order is high risk (fraud flag)"
              checked={form.autoHoldOnFraudFlag}
              onChange={(v) => set('autoHoldOnFraudFlag', v)}
            />
          </fieldset>

          <fieldset className="rule-section">
            <legend>Hold reasons</legend>
            {form.reasons.length === 0 && (
              <p className="faint">No custom reasons yet; the built-in reasons are used.</p>
            )}
            {form.reasons.length > 0 && (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Code</th>
                      <th>Label</th>
                      <th>Release</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {form.reasons.map((r, i) => (
                      <tr key={r.code}>
                        <td className="mono">{r.code}</td>
                        <td>
                          <input
                            aria-label={`Label for ${r.code}`}
                            value={r.label}
                            onChange={(e) =>
                              set(
                                'reasons',
                                form.reasons.map((x, j) =>
                                  j === i ? { ...x, label: e.target.value } : x,
                                ),
                              )
                            }
                          />
                        </td>
                        <td>
                          <select
                            aria-label={`Release rule for ${r.code}`}
                            value={r.autoRelease}
                            onChange={(e) =>
                              set(
                                'reasons',
                                form.reasons.map((x, j) =>
                                  j === i
                                    ? { ...x, autoRelease: e.target.value as AutoRelease }
                                    : x,
                                ),
                              )
                            }
                          >
                            {Object.entries(AUTO_RELEASE_LABELS).map(([k, label]) => (
                              <option key={k} value={k}>
                                {label}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td>
                          <button
                            type="button"
                            className="ghost small"
                            onClick={() =>
                              set(
                                'reasons',
                                form.reasons.filter((_, j) => j !== i),
                              )
                            }
                          >
                            Remove
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <form
              className="toolbar"
              onSubmit={(e) => {
                e.preventDefault();
                const code = toCode(newLabel);
                if (!code || form.reasons.some((r) => r.code === code)) return;
                set('reasons', [
                  ...form.reasons,
                  { code, label: newLabel.trim(), autoRelease: 'none' },
                ]);
                setNewLabel('');
              }}
            >
              <input
                aria-label="New hold reason"
                placeholder="New hold reason"
                value={newLabel}
                maxLength={60}
                onChange={(e) => setNewLabel(e.target.value)}
              />
              <button type="submit" disabled={!toCode(newLabel)}>
                Add reason
              </button>
            </form>
          </fieldset>

          <SaveBar busy={busy} label="Save hold settings" onSave={() => void save(form)} />
        </section>
      )}
    </Shell>
  );
}

/** Order settings → Cancellation: self-cancel window, auto-cancel unconfirmed COD, reasons. */
export function CancellationSettingsPage(): JSX.Element {
  const { form, set, errors, message, busy, save } = useSection(
    'cancellation',
    'Cancellation settings saved.',
  );
  const [newLabel, setNewLabel] = useState('');

  return (
    <Shell
      title="Cancellation"
      intro="How long website customers can cancel on their own, when unconfirmed COD orders are cancelled, and the reasons the desk can pick."
      errors={errors}
      message={message}
      loading={!form}
    >
      {form && (
        <section className="card settings-form">
          <fieldset className="rule-section">
            <legend>Rules</legend>
            <NumberField
              label="Customer self-cancel window (hours)"
              hint="Website orders only; 0 = customers cannot cancel"
              value={form.customerSelfCancelWindowHours}
              max={168}
              onChange={(v) => set('customerSelfCancelWindowHours', Math.round(v))}
            />
            <OptionalNumberField
              label="Cancel unconfirmed COD orders after (hours)"
              value={form.autoCancelUnconfirmedCodAfterHours}
              max={720}
              onChange={(v) => set('autoCancelUnconfirmedCodAfterHours', v)}
            />
          </fieldset>
          <fieldset className="rule-section">
            <legend>Cancellation reasons</legend>
            {form.reasons.length === 0 && (
              <p className="faint">No custom reasons yet; the built-in reasons are used.</p>
            )}
            {form.reasons.map((r, i) => (
              <div key={r.code} className="toolbar">
                <span className="mono">{r.code}</span>
                <input
                  aria-label={`Label for ${r.code}`}
                  value={r.label}
                  onChange={(e) =>
                    set(
                      'reasons',
                      form.reasons.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)),
                    )
                  }
                />
                <button
                  type="button"
                  className="ghost small"
                  onClick={() =>
                    set(
                      'reasons',
                      form.reasons.filter((_, j) => j !== i),
                    )
                  }
                >
                  Remove
                </button>
              </div>
            ))}
            <form
              className="toolbar"
              onSubmit={(e) => {
                e.preventDefault();
                const code = toCode(newLabel);
                if (!code || form.reasons.some((r) => r.code === code)) return;
                set('reasons', [...form.reasons, { code, label: newLabel.trim() }]);
                setNewLabel('');
              }}
            >
              <input
                aria-label="New cancellation reason"
                placeholder="New cancellation reason"
                value={newLabel}
                maxLength={60}
                onChange={(e) => setNewLabel(e.target.value)}
              />
              <button type="submit" disabled={!toCode(newLabel)}>
                Add reason
              </button>
            </form>
          </fieldset>
          <SaveBar busy={busy} label="Save cancellation settings" onSave={() => void save(form)} />
        </section>
      )}
    </Shell>
  );
}
