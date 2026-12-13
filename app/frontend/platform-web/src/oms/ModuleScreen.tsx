import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { SAMPLE_CONNECTED, firstTabShowsAll, sampleDataEnabled, sampleRows } from './sample';
import type { ScreenConfig } from './screens';

const SOON = (phase: number) => `Available in Phase ${phase}`;

/** Status-like columns render as a badge. */
const BADGE_COLUMNS = new Set(['Status', 'Listing status', 'Approval']);

/**
 * Renders one OMS screen from its spec layout. Data and actions arrive in the phase named on the
 * screen. Until then, in sample mode the table shows marked sample rows; otherwise it is empty.
 */
export function ModuleScreen({
  screen,
  sample = sampleDataEnabled(),
}: {
  screen: ScreenConfig;
  sample?: boolean;
}): JSX.Element {
  const [tab, setTab] = useState(screen.tabs?.[0] ?? '');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const soon = SOON(screen.phase);

  const rows = useMemo(
    () => (sample && screen.kind === 'table' ? sampleRows(screen) : []),
    [sample, screen],
  );
  const showsAll = firstTabShowsAll(screen);
  const countFor = (name: string) =>
    showsAll && name === screen.tabs?.[0] ? rows.length : rows.filter((r) => r.tab === name).length;
  const visible = showsAll && tab === screen.tabs?.[0] ? rows : rows.filter((r) => r.tab === tab);
  const allSelected = visible.length > 0 && visible.every((r) => selected.has(r.id));

  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const toggleAll = () => setSelected(allSelected ? new Set() : new Set(visible.map((r) => r.id)));

  return (
    <>
      <div className="page-head">
        <div>
          <h1>
            {screen.title} <span className="phase-pill">Phase {screen.phase}</span>
          </h1>
          <p>
            {screen.description} <span className="faint">Spec {screen.spec}</span>
          </p>
        </div>
        {screen.primaryActions && (
          <div className="actions">
            {screen.primaryActions.map((label, index) => (
              <button
                key={label}
                type="button"
                className={index === 0 ? 'primary' : undefined}
                disabled
                title={soon}
              >
                {label}
              </button>
            ))}
          </div>
        )}
      </div>

      {sample && screen.kind !== 'groups' && (
        <div className="sample-banner" role="note">
          <strong>Sample data.</strong> These rows are made up for demos and UI testing. Real data
          arrives in Phase {screen.phase}.
        </div>
      )}

      {screen.kind === 'table' && (
        <section className="card">
          {screen.tabs && (
            <div className="status-tabs" role="tablist" aria-label={`${screen.title} status`}>
              {screen.tabs.map((name) => (
                <button
                  key={name}
                  type="button"
                  role="tab"
                  aria-selected={tab === name}
                  className={tab === name ? 'active' : undefined}
                  onClick={() => {
                    setTab(name);
                    setSelected(new Set());
                  }}
                >
                  {name} <span className="count">{countFor(name)}</span>
                </button>
              ))}
            </div>
          )}
          <div className="toolbar">
            <div className="filters">
              {screen.searchPlaceholder && (
                <input
                  type="search"
                  aria-label="Search"
                  placeholder={screen.searchPlaceholder}
                  disabled
                  title={soon}
                />
              )}
              {screen.filters?.map((name) => (
                <button key={name} type="button" className="filter-chip" disabled title={soon}>
                  {name}
                </button>
              ))}
            </div>
          </div>
          {screen.bulkActions && (
            <div className="bulk-bar" aria-label="Bulk actions">
              <span className="faint">
                {selected.size > 0 ? `${selected.size} selected` : 'Bulk actions'}
              </span>
              {screen.bulkActions.map((name) => (
                <button key={name} type="button" className="ghost" disabled title={soon}>
                  {name}
                </button>
              ))}
            </div>
          )}
          <div className="table-wrap">
            <table className="module-table">
              <thead>
                <tr>
                  <th className="check">
                    <input
                      type="checkbox"
                      aria-label="Select all"
                      checked={allSelected}
                      disabled={visible.length === 0}
                      onChange={toggleAll}
                    />
                  </th>
                  {screen.columns?.map((column) => (
                    <th key={column}>{column}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {visible.length === 0 ? (
                  <tr>
                    <td colSpan={(screen.columns?.length ?? 0) + 1}>
                      <div className="empty">
                        <strong>{sample ? `Nothing in ${tab}` : screen.emptyTitle}</strong>
                        {sample ? 'Pick another tab.' : `${screen.emptyDetail} ${soon}.`}
                      </div>
                    </td>
                  </tr>
                ) : (
                  visible.map((row) => (
                    <tr key={row.id}>
                      <td className="check">
                        <input
                          type="checkbox"
                          aria-label={`Select ${row.cells[0]}`}
                          checked={selected.has(row.id)}
                          onChange={() => toggle(row.id)}
                        />
                      </td>
                      {row.cells.map((cell, index) => {
                        const column = screen.columns?.[index] ?? '';
                        return (
                          <td key={column} className={index === 0 ? 'mono' : undefined}>
                            {BADGE_COLUMNS.has(column) ? (
                              <span className="badge">{cell}</span>
                            ) : (
                              cell
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {screen.kind === 'cards' && (
        <>
          {!sample && (
            <div className="notice">
              <strong>{screen.emptyTitle}.</strong> {screen.emptyDetail} {soon}.
            </div>
          )}
          <div className="provider-grid">
            {screen.items?.map((item) => {
              const connected = sample && SAMPLE_CONNECTED.has(item.title);
              return (
                <article key={item.title} className="card provider-card">
                  <div className="provider-head">
                    <span className="provider-mark" aria-hidden="true">
                      {item.title.slice(0, 2).toUpperCase()}
                    </span>
                    <div>
                      <strong>{item.title}</strong>
                      <small>{item.detail}</small>
                    </div>
                  </div>
                  {connected && (
                    <dl className="provider-stats">
                      <div>
                        <dt>Today</dt>
                        <dd>{(item.title.length * 37) % 180} </dd>
                      </div>
                      <div>
                        <dt>Last sync</dt>
                        <dd>{(item.title.length % 9) + 1} min ago</dd>
                      </div>
                      <div>
                        <dt>Failures</dt>
                        <dd>{item.title.length % 3}</dd>
                      </div>
                    </dl>
                  )}
                  <div className="provider-foot">
                    <span className={`badge${connected ? ' ok' : ''}`}>
                      {connected ? 'Connected' : 'Not connected'}
                    </span>
                    <button type="button" disabled title={soon}>
                      {connected ? 'Settings' : 'Connect'}
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        </>
      )}

      {screen.kind === 'groups' && (
        <div className="group-grid">
          {screen.items?.map((item) =>
            item.to ? (
              <Link key={item.title} className="card group-card" to={item.to}>
                <strong>{item.title}</strong>
                <small>{item.detail}</small>
              </Link>
            ) : (
              <button
                key={item.title}
                type="button"
                className="card group-card"
                disabled
                title={soon}
              >
                <strong>{item.title}</strong>
                <small>{item.detail}</small>
              </button>
            ),
          )}
        </div>
      )}
    </>
  );
}
