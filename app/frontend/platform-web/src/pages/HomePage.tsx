import { Link } from 'react-router-dom';
import { MODULE_UI, STATUS_LABEL, platformModules } from '../modules';

const QUICK_ACTIONS = [
  {
    to: '/warehouse/catalogue/skus/new',
    icon: '＋',
    title: 'Add a product',
    text: 'New SKU with category, price, tracking and barcodes',
  },
  {
    to: '/warehouse/catalogue/skus/import',
    icon: '⇪',
    title: 'Import products',
    text: 'Many SKUs at once from a CSV file',
  },
  {
    to: '/warehouse/inventory/opening-stock',
    icon: '▤',
    title: 'Load opening stock',
    text: 'Stock you already hold, by bin and batch',
  },
  {
    to: '/warehouse/setup/users',
    icon: '👤',
    title: 'Users & roles',
    text: 'Who works where, in which role',
  },
  {
    to: '/warehouse/inbound/expected',
    icon: '⇣',
    title: 'Receive stock',
    text: 'Expected receipts, GRNs, QC and put-away',
  },
  { to: '/orders/new', icon: '🛒', title: 'Create an order', text: 'Manual order entry' },
];

/** Home: one address for the whole platform; every module and common task starts here. */
export function HomePage(): JSX.Element {
  return (
    <main className="cos-page">
      <section className="cos-hero">
        <h1>Commerce operations, in one place</h1>
        <p>
          Orders, warehouse, accounting, reconciliation and analytics share this one address. Pick a
          module above or start from a common task below.
        </p>
      </section>

      <h2 className="cos-section-title">Modules</h2>
      <div className="cos-grid">
        {platformModules.map((module) => {
          const ui = MODULE_UI[module.path];
          return (
            <Link key={module.path} to={module.path} className="cos-card">
              <span className="icon" aria-hidden="true">
                {ui?.icon}
              </span>
              <h3>{module.title}</h3>
              <p>{ui?.blurb}</p>
              <div className="meta">
                <span className={`cos-pill ${ui?.status ?? 'planned'}`}>
                  {STATUS_LABEL[ui?.status ?? 'planned']}
                </span>
                <span>Like {module.reference}</span>
              </div>
            </Link>
          );
        })}
      </div>

      <h2 className="cos-section-title">Quick actions</h2>
      <div className="cos-grid">
        {QUICK_ACTIONS.map((action) => (
          <Link key={action.to} to={action.to} className="cos-card cos-quick">
            <span className="icon" aria-hidden="true">
              {action.icon}
            </span>
            <span>
              <strong>{action.title}</strong>
              <span>{action.text}</span>
            </span>
          </Link>
        ))}
      </div>
    </main>
  );
}
