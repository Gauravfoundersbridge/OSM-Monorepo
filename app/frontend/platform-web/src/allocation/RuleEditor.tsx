import { useState } from 'react';
import { ErrorList } from '../components/ErrorList';
import { Location } from '../orders/types';
import { Dialog } from '../shipments/ui';
import { RuleDraft, buildRuleInput, draftErrors, emptyDraft } from './rules';
import { CourierMode, RuleInput, STRATEGY_LABELS, Strategy } from './types';

export interface CourierOption {
  id: string;
  label: string;
}

const CHANNELS = ['shopify', 'amazon', 'flipkart', 'myntra', 'nykaa', 'manual', 'csv', 'api'];
const cap = (v: string) => (v === 'csv' ? 'CSV import' : v[0].toUpperCase() + v.slice(1));

function toggle<T>(list: T[], value: T): T[] {
  return list.includes(value) ? list.filter((v) => v !== value) : [...list, value];
}

/**
 * Rule editor (§8.7): conditions builder (all set conditions must match) and the outcome — one
 * courier + mode, an ordered preference list (first serviceable wins, as in ClickPost), or a
 * strategy with allow / block lists.
 */
export function RuleEditor({
  title,
  initial,
  couriers,
  locations,
  busy,
  errors: serverErrors,
  onSave,
  onSimulate,
  onClose,
}: {
  title: string;
  initial?: RuleDraft;
  couriers: CourierOption[];
  locations: Location[];
  busy?: boolean;
  errors?: string[];
  onSave: (input: RuleInput) => void;
  onSimulate?: (input: RuleInput) => void;
  onClose: () => void;
}): JSX.Element {
  const [d, setD] = useState<RuleDraft>(initial ?? emptyDraft());
  const [touched, setTouched] = useState(false);
  const [adding, setAdding] = useState('');
  const set = (changes: Partial<RuleDraft>) => setD((current) => ({ ...current, ...changes }));
  const problems = draftErrors(d);
  const nameOf = (id: string) => couriers.find((c) => c.id === id)?.label ?? id.slice(0, 8);
  const input = buildRuleInput(d);

  function save() {
    setTouched(true);
    if (problems.length) return;
    onSave(input);
  }

  const moveItem = (index: number, by: number) => {
    const next = [...d.priorityList];
    const [item] = next.splice(index, 1);
    next.splice(index + by, 0, item);
    set({ priorityList: next });
  };

  return (
    <Dialog title={title} onClose={onClose} wide>
      {touched && problems.length > 0 && <ErrorList errors={problems} />}
      {serverErrors && serverErrors.length > 0 && <ErrorList errors={serverErrors} />}
      <div className="grid">
        <label className="span-2">
          Rule name
          <input
            autoFocus
            maxLength={80}
            value={d.name}
            placeholder="e.g. COD above ₹3,000 to Delhivery"
            onChange={(e) => set({ name: e.target.value })}
          />
        </label>
      </div>

      <fieldset className="rule-section">
        <legend>When the order matches all of these</legend>
        <div className="rule-row">
          <span className="fact-label">Channel</span>
          <div className="check-row">
            {CHANNELS.map((c) => (
              <label key={c} className="check">
                <input
                  type="checkbox"
                  checked={d.channels.includes(c)}
                  onChange={() => set({ channels: toggle(d.channels, c) })}
                />
                {cap(c)}
              </label>
            ))}
          </div>
        </div>
        <div className="rule-row">
          <span className="fact-label">Payment</span>
          <div className="check-row">
            {(['cod', 'prepaid'] as const).map((p) => (
              <label key={p} className="check">
                <input
                  type="checkbox"
                  checked={d.paymentModes.includes(p)}
                  onChange={() => set({ paymentModes: toggle(d.paymentModes, p) })}
                />
                {p === 'cod' ? 'COD' : 'Prepaid'}
              </label>
            ))}
          </div>
        </div>
        <div className="grid">
          <label>
            Order value from (₹)
            <input
              type="number"
              min={0}
              value={d.minValue}
              onChange={(e) => set({ minValue: e.target.value })}
            />
          </label>
          <label>
            Order value to (₹)
            <input
              type="number"
              min={0}
              value={d.maxValue}
              onChange={(e) => set({ maxValue: e.target.value })}
            />
          </label>
          <label>
            Weight from (kg)
            <input
              type="number"
              min={0}
              step="0.1"
              value={d.minWeightKg}
              onChange={(e) => set({ minWeightKg: e.target.value })}
            />
          </label>
          <label>
            Weight to (kg)
            <input
              type="number"
              min={0}
              step="0.1"
              value={d.maxWeightKg}
              onChange={(e) => set({ maxWeightKg: e.target.value })}
            />
          </label>
          <label>
            Destination states
            <input
              value={d.states}
              placeholder="Assam, Meghalaya"
              onChange={(e) => set({ states: e.target.value })}
            />
          </label>
          <label>
            Zones
            <input
              value={d.zones}
              placeholder="A, B, E"
              onChange={(e) => set({ zones: e.target.value })}
            />
          </label>
          <label>
            Pincodes
            <input
              value={d.pincodes}
              placeholder="110001, 400001"
              onChange={(e) => set({ pincodes: e.target.value })}
            />
          </label>
          <label>
            Pincode prefixes
            <input
              value={d.pincodePrefixes}
              placeholder="78, 79"
              onChange={(e) => set({ pincodePrefixes: e.target.value })}
            />
          </label>
          <label>
            SKU codes (any line)
            <input
              value={d.skuCodes}
              placeholder="SAREE-SLK-01"
              onChange={(e) => set({ skuCodes: e.target.value })}
            />
          </label>
          <label>
            Priority orders
            <select
              value={d.priority}
              onChange={(e) => set({ priority: e.target.value as RuleDraft['priority'] })}
            >
              <option value="">Any</option>
              <option value="yes">Priority only</option>
              <option value="no">Not priority</option>
            </select>
          </label>
          <label>
            B2B
            <select
              value={d.b2b}
              onChange={(e) => set({ b2b: e.target.value as RuleDraft['b2b'] })}
            >
              <option value="">Any</option>
              <option value="yes">B2B only</option>
              <option value="no">B2C only</option>
            </select>
          </label>
        </div>
        {locations.length > 0 && (
          <div className="rule-row">
            <span className="fact-label">Ship-from</span>
            <div className="check-row">
              {locations.map((l) => (
                <label key={l.id} className="check">
                  <input
                    type="checkbox"
                    checked={d.locationIds.includes(l.id)}
                    onChange={() => set({ locationIds: toggle(d.locationIds, l.id) })}
                  />
                  {l.name}
                </label>
              ))}
            </div>
          </div>
        )}
        <p className="faint">Leave everything empty to match every order.</p>
      </fieldset>

      <fieldset className="rule-section">
        <legend>Then allocate</legend>
        <div className="segmented" role="radiogroup" aria-label="Outcome">
          {(
            [
              ['priority_list', 'Courier preference list'],
              ['courier', 'One courier'],
              ['strategy', 'Strategy'],
              ['weighted_split', 'Weighted split'],
            ] as const
          ).map(([kind, label]) => (
            <button
              key={kind}
              type="button"
              role="radio"
              aria-checked={d.outcomeKind === kind}
              aria-pressed={d.outcomeKind === kind}
              onClick={() => set({ outcomeKind: kind })}
            >
              {label}
            </button>
          ))}
        </div>

        {d.outcomeKind === 'courier' && (
          <div className="grid">
            <label>
              Courier
              <select
                value={d.courierAccountId}
                onChange={(e) => set({ courierAccountId: e.target.value })}
              >
                <option value="">Choose a courier</option>
                {couriers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Mode
              <select value={d.mode} onChange={(e) => set({ mode: e.target.value as CourierMode })}>
                <option value="surface">Surface</option>
                <option value="air">Air</option>
              </select>
            </label>
          </div>
        )}

        {d.outcomeKind === 'priority_list' && (
          <>
            <p className="faint">
              Tried top to bottom; the first courier that services the pincode, payment mode and
              weight wins. If none can, the order falls through to the next rule.
            </p>
            <ol className="pref-list" aria-label="Courier preference list">
              {d.priorityList.map((id, i) => (
                <li key={id}>
                  <span>{nameOf(id)}</span>
                  <span>
                    <button
                      type="button"
                      className="ghost small"
                      aria-label={`Move ${nameOf(id)} up`}
                      disabled={i === 0}
                      onClick={() => moveItem(i, -1)}
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      className="ghost small"
                      aria-label={`Move ${nameOf(id)} down`}
                      disabled={i === d.priorityList.length - 1}
                      onClick={() => moveItem(i, 1)}
                    >
                      ↓
                    </button>
                    <button
                      type="button"
                      className="ghost small"
                      aria-label={`Remove ${nameOf(id)}`}
                      onClick={() => set({ priorityList: d.priorityList.filter((x) => x !== id) })}
                    >
                      ×
                    </button>
                  </span>
                </li>
              ))}
            </ol>
            <div className="inline-form">
              <select
                aria-label="Add courier to list"
                value={adding}
                onChange={(e) => setAdding(e.target.value)}
              >
                <option value="">Add a courier…</option>
                {couriers
                  .filter((c) => !d.priorityList.includes(c.id))
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label}
                    </option>
                  ))}
              </select>
              <button
                type="button"
                disabled={!adding}
                onClick={() => {
                  set({ priorityList: [...d.priorityList, adding] });
                  setAdding('');
                }}
              >
                Add
              </button>
            </div>
          </>
        )}

        {d.outcomeKind === 'weighted_split' && (
          <>
            <p className="faint">
              Shares orders between couriers by percent (stable per order). If the picked courier
              cannot service an order, the next row is tried.
            </p>
            <table aria-label="Weighted split">
              <thead>
                <tr>
                  <th>Courier</th>
                  <th>Mode</th>
                  <th className="num">Percent</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {d.weighted.map((w, i) => (
                  <tr key={i}>
                    <td>
                      <select
                        aria-label={`Split courier ${i + 1}`}
                        value={w.courierAccountId}
                        onChange={(e) =>
                          set({
                            weighted: d.weighted.map((x, j) =>
                              j === i ? { ...x, courierAccountId: e.target.value } : x,
                            ),
                          })
                        }
                      >
                        <option value="">Choose a courier</option>
                        {couriers.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.label}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td>
                      <select
                        aria-label={`Split mode ${i + 1}`}
                        value={w.mode}
                        onChange={(e) =>
                          set({
                            weighted: d.weighted.map((x, j) =>
                              j === i ? { ...x, mode: e.target.value as CourierMode } : x,
                            ),
                          })
                        }
                      >
                        <option value="surface">Surface</option>
                        <option value="air">Air</option>
                      </select>
                    </td>
                    <td className="num">
                      <input
                        type="number"
                        min={1}
                        max={100}
                        className="qty-input"
                        aria-label={`Split percent ${i + 1}`}
                        value={w.percent}
                        onChange={(e) =>
                          set({
                            weighted: d.weighted.map((x, j) =>
                              j === i ? { ...x, percent: e.target.value } : x,
                            ),
                          })
                        }
                      />
                    </td>
                    <td>
                      <button
                        type="button"
                        className="ghost small"
                        aria-label={`Remove split row ${i + 1}`}
                        disabled={d.weighted.length <= 2}
                        onClick={() => set({ weighted: d.weighted.filter((_, j) => j !== i) })}
                      >
                        ×
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="toolbar">
              <button
                type="button"
                className="ghost"
                onClick={() =>
                  set({
                    weighted: [
                      ...d.weighted,
                      { courierAccountId: '', mode: 'surface', percent: '' },
                    ],
                  })
                }
              >
                + Add courier
              </button>
              <span
                className={
                  d.weighted.reduce((a, w) => a + (Number(w.percent) || 0), 0) === 100
                    ? 'faint'
                    : 'danger'
                }
              >
                Total {d.weighted.reduce((a, w) => a + (Number(w.percent) || 0), 0)}%
              </span>
            </div>
          </>
        )}

        {d.outcomeKind === 'strategy' && (
          <>
            <label>
              Strategy
              <select
                value={d.strategy}
                onChange={(e) => set({ strategy: e.target.value as Strategy })}
              >
                {Object.entries(STRATEGY_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <div className="rule-row">
              <span className="fact-label">Only these couriers</span>
              <div className="check-row">
                {couriers.map((c) => (
                  <label key={c.id} className="check">
                    <input
                      type="checkbox"
                      aria-label={`Allow ${c.label}`}
                      checked={d.allow.includes(c.id)}
                      onChange={() => set({ allow: toggle(d.allow, c.id) })}
                    />
                    {c.label}
                  </label>
                ))}
              </div>
            </div>
            <div className="rule-row">
              <span className="fact-label">Never these couriers</span>
              <div className="check-row">
                {couriers.map((c) => (
                  <label key={c.id} className="check">
                    <input
                      type="checkbox"
                      aria-label={`Block ${c.label}`}
                      checked={d.block.includes(c.id)}
                      onChange={() => set({ block: toggle(d.block, c.id) })}
                    />
                    {c.label}
                  </label>
                ))}
              </div>
            </div>
          </>
        )}
      </fieldset>

      <label className="check">
        <input
          type="checkbox"
          checked={d.isActive}
          onChange={(e) => set({ isActive: e.target.checked })}
        />
        Active
      </label>

      <details className="json-preview">
        <summary>Rule as sent to the API</summary>
        <pre data-testid="rule-json">
          {JSON.stringify({ conditions: input.conditions, outcome: input.outcome }, null, 2)}
        </pre>
      </details>

      <div className="toolbar">
        <button type="button" onClick={onClose}>
          Cancel
        </button>
        <span className="actions">
          {onSimulate && (
            <button
              type="button"
              disabled={problems.length > 0 || busy}
              onClick={() => onSimulate(input)}
            >
              Simulate with this rule
            </button>
          )}
          <button type="button" className="primary" disabled={busy} onClick={save}>
            {busy ? 'Saving…' : 'Save rule'}
          </button>
        </span>
      </div>
    </Dialog>
  );
}
