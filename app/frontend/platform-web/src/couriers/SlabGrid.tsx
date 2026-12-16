import { useMemo, useState } from 'react';
import { paiseToRupees, rupeesToPaise } from './data';
import { MODE_LABELS, RateSlab } from './types';

interface Cell {
  fromG: number;
  toG: string;
  charge: string;
  addPerG: string;
  addCharge: string;
  tat: string;
}

const key = (zone: string, mode: string) => `${zone}|${mode}`;

function toCells(slabs: RateSlab[]): { cells: Record<string, Cell>; extras: RateSlab[] } {
  const cells: Record<string, Cell> = {};
  const extras: RateSlab[] = [];
  const sorted = [...slabs].sort((a, b) => a.slabFromG - b.slabFromG);
  for (const s of sorted) {
    const k = key(s.zone, s.mode);
    if (cells[k]) {
      extras.push(s);
      continue;
    }
    cells[k] = {
      fromG: s.slabFromG,
      toG: String(s.slabToG),
      charge: paiseToRupees(s.chargePaise),
      addPerG: s.additionalPerG != null ? String(s.additionalPerG) : '',
      addCharge: paiseToRupees(s.additionalChargePaise),
      tat: s.tatDays != null ? String(s.tatDays) : '',
    };
  }
  return { cells, extras };
}

/** Rebuilds the slab list from the grid; cells without a base charge are left out. */
function cellsToSlabs(
  cells: Record<string, Cell>,
  extras: RateSlab[],
  zones: string[],
  modes: string[],
): RateSlab[] {
  const out: RateSlab[] = [];
  for (const mode of modes) {
    for (const zone of zones) {
      const c = cells[key(zone, mode)];
      const charge = c ? rupeesToPaise(c.charge) : null;
      if (!c || charge == null) continue;
      out.push({
        mode,
        zone,
        slabFromG: c.fromG,
        slabToG: Number(c.toG) || 500,
        chargePaise: charge,
        additionalPerG: c.addPerG ? Number(c.addPerG) : null,
        additionalChargePaise: rupeesToPaise(c.addCharge),
        tatDays: c.tat ? Number(c.tat) : null,
      });
    }
  }
  return [...out, ...extras.filter((s) => modes.includes(s.mode) && zones.includes(s.zone))];
}

/**
 * Slab grid (§8.5): rows are zones, columns are modes. Each cell holds the base slab (first N g
 * for ₹X), the additional step (each further N g for ₹Y) and TAT days. Intermediate slabs from a
 * CSV import are kept as they are and counted under the cell.
 */
export function SlabGrid({
  slabs,
  zones: zoneHint,
  modes: modeHint,
  readOnly,
  busy,
  onSave,
}: {
  slabs: RateSlab[];
  zones: string[];
  modes: string[];
  readOnly: boolean;
  busy?: boolean;
  onSave: (slabs: RateSlab[]) => void;
}): JSX.Element {
  const initial = useMemo(() => toCells(slabs), [slabs]);
  const [cells, setCells] = useState(initial.cells);
  const [extraZones, setExtraZones] = useState<string[]>([]);
  const [newZone, setNewZone] = useState('');
  const zones = [...new Set([...zoneHint, ...slabs.map((s) => s.zone), ...extraZones])].sort();
  const modes = [...new Set([...modeHint, ...slabs.map((s) => s.mode)])];

  const update = (zone: string, mode: string, field: keyof Cell, value: string) =>
    setCells((all) => ({
      ...all,
      [key(zone, mode)]: {
        ...(all[key(zone, mode)] ?? {
          fromG: 0,
          toG: '500',
          charge: '',
          addPerG: '500',
          addCharge: '',
          tat: '',
        }),
        [field]: value,
      },
    }));

  const extrasFor = (zone: string, mode: string) =>
    initial.extras.filter((s) => s.zone === zone && s.mode === mode).length;

  return (
    <div>
      <div className="table-wrap">
        <table className="slab-grid">
          <thead>
            <tr>
              <th>Zone</th>
              {modes.map((m) => (
                <th key={m}>{MODE_LABELS[m] ?? m}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {zones.map((zone) => (
              <tr key={zone}>
                <th scope="row" className="mono">
                  {zone}
                </th>
                {modes.map((mode) => {
                  const c = cells[key(zone, mode)];
                  const label = `Zone ${zone} ${MODE_LABELS[mode] ?? mode}`;
                  const extra = extrasFor(zone, mode);
                  return (
                    <td key={mode}>
                      <div className="slab-cell">
                        <span>
                          First
                          <input
                            aria-label={`${label} base slab (g)`}
                            type="number"
                            disabled={readOnly}
                            value={c?.toG ?? ''}
                            placeholder="500"
                            onChange={(e) => update(zone, mode, 'toG', e.target.value)}
                          />
                          g ₹
                          <input
                            aria-label={`${label} base charge (₹)`}
                            type="number"
                            step="0.01"
                            disabled={readOnly}
                            value={c?.charge ?? ''}
                            onChange={(e) => update(zone, mode, 'charge', e.target.value)}
                          />
                        </span>
                        <span>
                          +₹
                          <input
                            aria-label={`${label} additional charge (₹)`}
                            type="number"
                            step="0.01"
                            disabled={readOnly}
                            value={c?.addCharge ?? ''}
                            onChange={(e) => update(zone, mode, 'addCharge', e.target.value)}
                          />
                          per
                          <input
                            aria-label={`${label} additional step (g)`}
                            type="number"
                            disabled={readOnly}
                            value={c?.addPerG ?? ''}
                            placeholder="500"
                            onChange={(e) => update(zone, mode, 'addPerG', e.target.value)}
                          />
                          g
                        </span>
                        <span>
                          TAT
                          <input
                            aria-label={`${label} TAT (days)`}
                            type="number"
                            disabled={readOnly}
                            value={c?.tat ?? ''}
                            onChange={(e) => update(zone, mode, 'tat', e.target.value)}
                          />
                          d
                        </span>
                        {extra > 0 && (
                          <span className="faint">
                            +{extra} more slab{extra > 1 ? 's' : ''} from CSV
                          </span>
                        )}
                      </div>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!readOnly && (
        <div className="toolbar row-gap">
          <span className="inline-form">
            <input
              aria-label="New zone name"
              placeholder="Add zone (e.g. F or special)"
              value={newZone}
              onChange={(e) => setNewZone(e.target.value)}
            />
            <button
              type="button"
              disabled={!newZone.trim()}
              onClick={() => {
                setExtraZones((z) => [...z, newZone.trim()]);
                setNewZone('');
              }}
            >
              Add zone
            </button>
          </span>
          <button
            type="button"
            className="primary"
            disabled={busy}
            onClick={() => onSave(cellsToSlabs(cells, initial.extras, zones, modes))}
          >
            {busy ? 'Saving…' : 'Save rates'}
          </button>
        </div>
      )}
    </div>
  );
}
