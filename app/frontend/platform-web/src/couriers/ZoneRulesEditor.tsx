import { useState } from 'react';
import { ZONE_RULE_LABELS, ZoneRule, ZoneRuleKind } from './types';

interface Row {
  zone: string;
  kind: ZoneRuleKind;
  from: string;
  to: string;
}

const list = (value: unknown): string =>
  Array.isArray(value) ? value.join(', ') : typeof value === 'string' ? value : '';
const split = (value: string): string[] =>
  value
    .split(/[\s,]+/)
    .map((v) => v.trim())
    .filter(Boolean);

function toRow(rule: ZoneRule): Row {
  const p = rule.params ?? {};
  return {
    zone: rule.zone,
    kind: rule.kind,
    from: list(p.fromPincodes ?? p.pincodes),
    to: list(p.toPincodes),
  };
}

/** Rows → rules; order is priority (1 first). `pincode_list` keeps either one list or from/to. */
function rowsToRules(rows: Row[]): ZoneRule[] {
  return rows.map((r, i) => {
    const rule: ZoneRule = { zone: r.zone.trim(), kind: r.kind, priority: i + 1 };
    if (r.kind === 'pincode_list') {
      rule.params = r.to.trim()
        ? { fromPincodes: split(r.from), toPincodes: split(r.to) }
        : { pincodes: split(r.from) };
    }
    return rule;
  });
}

/** Zone rules for a custom scheme (§8.5): evaluated top to bottom, first match wins, fallback roi. */
export function ZoneRulesEditor({
  rules,
  readOnly,
  busy,
  onSave,
}: {
  rules: ZoneRule[];
  readOnly: boolean;
  busy?: boolean;
  onSave: (rules: ZoneRule[]) => void;
}): JSX.Element {
  const [rows, setRows] = useState<Row[]>(() =>
    [...rules].sort((a, b) => (a.priority ?? 0) - (b.priority ?? 0)).map(toRow),
  );
  const patch = (i: number, changes: Partial<Row>) =>
    setRows((all) => all.map((r, j) => (j === i ? { ...r, ...changes } : r)));
  const move = (i: number, by: number) =>
    setRows((all) => {
      const next = [...all];
      const [row] = next.splice(i, 1);
      next.splice(i + by, 0, row);
      return next;
    });

  return (
    <div>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>#</th>
              <th>Zone</th>
              <th>Rule</th>
              <th>Pincodes (from / list)</th>
              <th>To pincodes (optional)</th>
              {!readOnly && <th />}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                <td>{i + 1}</td>
                <td>
                  <input
                    aria-label={`Rule ${i + 1} zone`}
                    className="short"
                    disabled={readOnly}
                    value={r.zone}
                    onChange={(e) => patch(i, { zone: e.target.value })}
                  />
                </td>
                <td>
                  <select
                    aria-label={`Rule ${i + 1} kind`}
                    disabled={readOnly}
                    value={r.kind}
                    onChange={(e) => patch(i, { kind: e.target.value as ZoneRuleKind })}
                  >
                    {Object.entries(ZONE_RULE_LABELS).map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                </td>
                <td>
                  {r.kind === 'pincode_list' ? (
                    <input
                      aria-label={`Rule ${i + 1} pincodes`}
                      disabled={readOnly}
                      placeholder="110001, 110002"
                      value={r.from}
                      onChange={(e) => patch(i, { from: e.target.value })}
                    />
                  ) : (
                    <span className="faint">—</span>
                  )}
                </td>
                <td>
                  {r.kind === 'pincode_list' ? (
                    <input
                      aria-label={`Rule ${i + 1} to pincodes`}
                      disabled={readOnly}
                      value={r.to}
                      onChange={(e) => patch(i, { to: e.target.value })}
                    />
                  ) : (
                    <span className="faint">—</span>
                  )}
                </td>
                {!readOnly && (
                  <td className="nowrap">
                    <button
                      type="button"
                      className="ghost"
                      disabled={i === 0}
                      onClick={() => move(i, -1)}
                      aria-label="Move up"
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      className="ghost"
                      disabled={i === rows.length - 1}
                      onClick={() => move(i, 1)}
                      aria-label="Move down"
                    >
                      ↓
                    </button>
                    <button
                      type="button"
                      className="ghost"
                      onClick={() => setRows((all) => all.filter((_, j) => j !== i))}
                    >
                      Remove
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length === 0 && (
        <p className="faint">No rules yet. Every lane falls back to rest of India.</p>
      )}
      {!readOnly && (
        <div className="toolbar row-gap">
          <button
            type="button"
            onClick={() =>
              setRows((all) => [...all, { zone: '', kind: 'pincode_list', from: '', to: '' }])
            }
          >
            Add rule
          </button>
          <button
            type="button"
            className="primary"
            disabled={busy || rows.some((r) => !r.zone.trim())}
            onClick={() => onSave(rowsToRules(rows))}
          >
            {busy ? 'Saving…' : 'Save zone rules'}
          </button>
        </div>
      )}
    </div>
  );
}
