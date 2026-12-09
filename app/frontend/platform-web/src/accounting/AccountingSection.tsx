import { useMemo, useState } from 'react';
import { NavLink, Route, Routes } from 'react-router-dom';
import { ErrorList, Loading } from '../shared/ui';
import { useAsync } from '../shared/useAsync';
import { listEntities } from './api';
import { ENTITY_STORAGE_KEY, EntityContext, EntityState } from './entityContext';
import { AccountsPage } from './pages/AccountsPage';
import { ExceptionsPage } from './pages/ExceptionsPage';
import { GeneralLedgerPage } from './pages/GeneralLedgerPage';
import { JournalDetailPage } from './pages/JournalDetailPage';
import { JournalFormPage } from './pages/JournalFormPage';
import { JournalsPage } from './pages/JournalsPage';
import { OverviewPage } from './pages/OverviewPage';
import { PeriodsPage } from './pages/PeriodsPage';
import { RecurringDetailPage } from './pages/RecurringDetailPage';
import { RecurringFormPage } from './pages/RecurringFormPage';
import { RecurringPage } from './pages/RecurringPage';
import { SetupPage } from './pages/SetupPage';
import { TemplatesPage } from './pages/TemplatesPage';
import { TrialBalancePage } from './pages/TrialBalancePage';
import './accounting.css';

const MENU: Array<{ heading: string; links: Array<{ to: string; label: string; end?: boolean }> }> =
  [
    { heading: '', links: [{ to: '/accounting', label: 'Overview', end: true }] },
    {
      heading: 'Accountant',
      links: [
        { to: '/accounting/journals', label: 'Manual Journals' },
        { to: '/accounting/recurring', label: 'Recurring Journals' },
        { to: '/accounting/templates', label: 'Journal Templates' },
        { to: '/accounting/accounts', label: 'Chart of Accounts' },
        { to: '/accounting/periods', label: 'Periods and Locks' },
        { to: '/accounting/exceptions', label: 'Posting Exceptions' },
      ],
    },
    {
      heading: 'Reports',
      links: [
        { to: '/accounting/reports/trial-balance', label: 'Trial Balance' },
        { to: '/accounting/reports/general-ledger', label: 'General Ledger' },
      ],
    },
  ];

/** Routes under /accounting (Books, Spec 3). */
export function AccountingSection(): JSX.Element {
  const entities = useAsync(listEntities, 'entities');
  const [selectedId, setSelectedId] = useState(
    () => localStorage.getItem(ENTITY_STORAGE_KEY) ?? '',
  );

  /** After a company is created: show it (SetupPage stored its id) and reload the list. */
  const onCreated = () => {
    setSelectedId(localStorage.getItem(ENTITY_STORAGE_KEY) ?? '');
    entities.reload();
  };

  const state = useMemo<EntityState | null>(() => {
    const list = entities.data ?? [];
    const entity = list.find((e) => e.id === selectedId) ?? list[0];
    if (!entity) return null;
    return {
      entities: list,
      entity,
      select: (id: string) => {
        localStorage.setItem(ENTITY_STORAGE_KEY, id);
        setSelectedId(id);
      },
      reload: entities.reload,
    };
  }, [entities.data, entities.reload, selectedId]);

  if (entities.loading && !entities.data)
    return (
      <main className="accounting">
        <Loading what="books" />
      </main>
    );
  if (entities.errors.length)
    return (
      <main className="accounting">
        <h1>Accounting</h1>
        <ErrorList errors={entities.errors} />
      </main>
    );
  if (!state)
    return (
      <main className="accounting">
        <SetupPage onCreated={onCreated} first />
      </main>
    );

  return (
    <EntityContext.Provider value={state}>
      <div className="accounting layout">
        <aside className="sidebar">
          <label className="entity-switch">
            Company
            <select value={state.entity.id} onChange={(e) => state.select(e.target.value)}>
              {state.entities.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
            </select>
          </label>
          <NavLink className="add-company" to="/accounting/setup">
            + Add company
          </NavLink>
          {MENU.map((section) => (
            <nav key={section.heading || 'top'} aria-label={section.heading || 'Accounting'}>
              {section.heading && <h3>{section.heading}</h3>}
              {section.links.map((link) => (
                <NavLink key={link.to} to={link.to} end={link.end}>
                  {link.label}
                </NavLink>
              ))}
            </nav>
          ))}
        </aside>
        <main className="content" key={state.entity.id}>
          <Routes>
            <Route index element={<OverviewPage />} />
            <Route path="setup" element={<SetupPage onCreated={onCreated} />} />
            <Route path="accounts" element={<AccountsPage />} />
            <Route path="journals" element={<JournalsPage />} />
            <Route path="journals/new" element={<JournalFormPage />} />
            <Route path="journals/:id" element={<JournalDetailPage />} />
            <Route path="journals/:id/edit" element={<JournalFormPage />} />
            <Route path="templates" element={<TemplatesPage />} />
            <Route path="recurring" element={<RecurringPage />} />
            <Route path="recurring/new" element={<RecurringFormPage />} />
            <Route path="recurring/:id" element={<RecurringDetailPage />} />
            <Route path="periods" element={<PeriodsPage />} />
            <Route path="exceptions" element={<ExceptionsPage />} />
            <Route path="reports/trial-balance" element={<TrialBalancePage />} />
            <Route path="reports/general-ledger" element={<GeneralLedgerPage />} />
          </Routes>
        </main>
      </div>
    </EntityContext.Provider>
  );
}
