import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ErrorList } from '../components/ErrorList';
import { loadAccounts, loadLocations, withSample } from '../couriers/data';
import { errorMessages, isConflict } from '../orders/api';
import { formatDateTime } from '../orders/format';
import { SampleBanner } from '../orders/shared';
import { Location } from '../orders/types';
import { createRule, deleteRule, listRules, reorderRules, simulateRules, updateRule } from './api';
import { CourierOption, RuleEditor } from './RuleEditor';
import { describeConditions, describeOutcome, draftFromRule } from './rules';
import {
  SAMPLE_COURIER_OPTIONS,
  sampleDeleteRule,
  sampleReorderRules,
  sampleRules,
  sampleSaveRule,
  sampleSimulation,
} from './sampleAllocation';
import { SimulationPanel } from './SimulationPanel';
import { AllocationRule, RuleInput, SimulationResult } from './types';

const toInput = (r: AllocationRule): RuleInput => ({
  name: r.name,
  conditions: r.conditions,
  outcome: r.outcome,
  isActive: r.isActive,
});

/**
 * Allocation rules (§8.7): evaluated top to bottom, the first active match decides; orders no
 * rule matches fall through to the balanced strategy. Simulate replays the last 30 days.
 */
export function RulesPage(): JSX.Element {
  const [rules, setRules] = useState<AllocationRule[] | null>(null);
  const [sample, setSample] = useState(false);
  const [couriers, setCouriers] = useState<CourierOption[]>([]);
  const [locations, setLocations] = useState<Location[]>([]);
  const [errors, setErrors] = useState<string[]>([]);
  const [editorErrors, setEditorErrors] = useState<string[]>([]);
  const [editing, setEditing] = useState<AllocationRule | 'new' | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [simulation, setSimulation] = useState<{ result: SimulationResult; draft: boolean } | null>(
    null,
  );
  const [simulating, setSimulating] = useState(false);

  const load = useCallback(async () => {
    try {
      const loaded = await withSample(listRules, sampleRules);
      setRules([...loaded.items].sort((a, b) => a.priority - b.priority));
      setSample(loaded.sample);
    } catch (error) {
      setErrors(errorMessages(error));
    }
  }, []);

  useEffect(() => {
    void load();
    loadAccounts()
      .then((loaded) =>
        setCouriers(
          loaded.items.length
            ? loaded.items.map((a) => ({ id: a.id, label: a.label }))
            : SAMPLE_COURIER_OPTIONS,
        ),
      )
      .catch(() => setCouriers([]));
    loadLocations()
      .then((loaded) => setLocations(loaded.items))
      .catch(() => undefined);
  }, [load]);

  const active = (rules ?? []).filter((r) => r.isActive);
  const inactive = (rules ?? []).filter((r) => !r.isActive);
  const courierName = (id: string) => couriers.find((c) => c.id === id)?.label ?? id.slice(0, 8);
  const locationName = (id: string) => locations.find((l) => l.id === id)?.name ?? id.slice(0, 8);

  async function move(index: number, by: number) {
    const ids = active.map((r) => r.id);
    const [id] = ids.splice(index, 1);
    ids.splice(index + by, 0, id);
    setBusy(true);
    setErrors([]);
    try {
      if (sample) sampleReorderRules(ids);
      else await reorderRules(ids);
      await load();
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setBusy(false);
    }
  }

  async function save(input: RuleInput) {
    const rule = editing === 'new' ? null : editing;
    setBusy(true);
    setEditorErrors([]);
    try {
      const saved = sample
        ? sampleSaveRule(rule?.id ?? null, input)
        : rule
          ? await updateRule(rule.id, rule.version, input)
          : await createRule(input);
      setEditing(null);
      setMessage(`Saved "${saved.name}" (version ${saved.version}).`);
      await load();
    } catch (error) {
      setEditorErrors(
        isConflict(error)
          ? ['Someone else changed this rule. Close the editor, reload and try again.']
          : errorMessages(error),
      );
    } finally {
      setBusy(false);
    }
  }

  async function deactivate(rule: AllocationRule) {
    setBusy(true);
    setErrors([]);
    try {
      if (sample) sampleDeleteRule(rule.id);
      else await deleteRule(rule.id);
      setMessage(`"${rule.name}" is switched off and removed from the order.`);
      await load();
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setBusy(false);
    }
  }

  async function simulate(draftRule?: RuleInput) {
    setSimulating(true);
    setErrors([]);
    const rule = editing && editing !== 'new' ? editing : null;
    // Draft set: current active rules with the edited rule swapped in (or appended).
    const draftSet = draftRule
      ? rule
        ? active.map((r) => (r.id === rule.id ? draftRule : toInput(r)))
        : [...active.map(toInput), draftRule]
      : undefined;
    try {
      const result = sample
        ? sampleSimulation(draftSet)
        : await simulateRules(draftSet ? { rules: draftSet } : {});
      setSimulation({ result, draft: !!draftSet });
      if (draftRule) setEditing(null);
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setSimulating(false);
    }
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Allocation rules</h1>
          <p>
            Rules run top to bottom and the first match decides the courier. Orders no rule matches
            use the balanced strategy from{' '}
            <Link to="/orders/settings/allocation">allocation settings</Link>.
          </p>
        </div>
        <div className="actions">
          <button type="button" disabled={simulating} onClick={() => void simulate()}>
            {simulating ? 'Simulating…' : 'Simulate'}
          </button>
          <button
            type="button"
            className="primary"
            onClick={() => {
              setEditorErrors([]);
              setEditing('new');
            }}
          >
            New rule
          </button>
        </div>
      </div>
      {sample && <SampleBanner />}
      {errors.length > 0 && <ErrorList errors={errors} />}
      {message && (
        <div className="notice" role="status">
          {message}
        </div>
      )}

      {simulation && (
        <SimulationPanel
          result={simulation.result}
          draft={simulation.draft}
          onClose={() => setSimulation(null)}
        />
      )}

      <section className="card">
        {!rules && <p className="muted">Loading…</p>}
        {rules && active.length === 0 && (
          <div className="empty">
            <strong>No allocation rules yet</strong>
            Without rules, the balanced strategy weighs cost, speed and lane performance for every
            order.
          </div>
        )}
        {active.length > 0 && (
          <div className="table-wrap">
            <table aria-label="Allocation rules">
              <thead>
                <tr>
                  <th className="num">#</th>
                  <th>Rule name</th>
                  <th>Conditions</th>
                  <th>Outcome</th>
                  <th className="num">Version</th>
                  <th className="num">Matched (30 d)</th>
                  <th>Updated</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {active.map((rule, i) => (
                  <tr key={rule.id}>
                    <td className="num">{i + 1}</td>
                    <td className="strong">{rule.name}</td>
                    <td>{describeConditions(rule.conditions ?? {}, locationName)}</td>
                    <td>{describeOutcome(rule.outcome, courierName)}</td>
                    <td className="num">v{rule.version}</td>
                    <td className="num">{rule.matched30d ?? '—'}</td>
                    <td className="muted nowrap">
                      {formatDateTime(rule.updatedAt)}
                      {rule.updatedBy ? <div className="cell-sub">{rule.updatedBy}</div> : null}
                    </td>
                    <td className="nowrap">
                      <button
                        type="button"
                        className="ghost small"
                        aria-label={`Move ${rule.name} up`}
                        disabled={i === 0 || busy}
                        onClick={() => void move(i, -1)}
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        className="ghost small"
                        aria-label={`Move ${rule.name} down`}
                        disabled={i === active.length - 1 || busy}
                        onClick={() => void move(i, 1)}
                      >
                        ↓
                      </button>
                      <button
                        type="button"
                        className="ghost small"
                        onClick={() => {
                          setEditorErrors([]);
                          setEditing(rule);
                        }}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        className="ghost small danger"
                        disabled={busy}
                        onClick={() => void deactivate(rule)}
                      >
                        Switch off
                      </button>
                    </td>
                  </tr>
                ))}
                <tr className="faint">
                  <td className="num">—</td>
                  <td>Fall-through</td>
                  <td>Every other order</td>
                  <td>Balanced strategy</td>
                  <td colSpan={4} />
                </tr>
              </tbody>
            </table>
          </div>
        )}
        {inactive.length > 0 && (
          <details>
            <summary className="muted">Switched off ({inactive.length})</summary>
            <ul>
              {inactive.map((r) => (
                <li key={r.id}>
                  {r.name} <span className="faint">v{r.version}</span>{' '}
                  <button
                    type="button"
                    className="ghost small"
                    onClick={() => {
                      setEditorErrors([]);
                      setEditing(r);
                    }}
                  >
                    Edit
                  </button>
                </li>
              ))}
            </ul>
          </details>
        )}
      </section>

      {editing && (
        <RuleEditor
          title={
            editing === 'new'
              ? 'New allocation rule'
              : `Edit "${editing.name}" (v${editing.version})`
          }
          initial={editing === 'new' ? undefined : draftFromRule(editing)}
          couriers={couriers}
          locations={locations}
          busy={busy || simulating}
          errors={editorErrors}
          onClose={() => setEditing(null)}
          onSave={(input) => void save(input)}
          onSimulate={(input) => void simulate(input)}
        />
      )}
    </>
  );
}
