import { Link } from 'react-router-dom';

const ADMIN_LINKS = [
  {
    to: '/warehouse/setup/users',
    icon: '👤',
    title: 'Warehouse users & roles',
    text: 'Add people and give them roles at a warehouse.',
  },
  {
    to: '/warehouse/setup/locations',
    icon: '🏬',
    title: 'Warehouses & locations',
    text: 'Create and open warehouses; default ship-from.',
  },
  {
    to: '/health',
    icon: '♥',
    title: 'Service health',
    text: 'Which backend services are up on this machine.',
  },
];

/** Platform admin. Organisation settings and portal API keys (step 4) will join these. */
export function AdminPage(): JSX.Element {
  return (
    <main className="cos-page">
      <h1>Admin</h1>
      <p className="cos-muted">
        Users, roles, organisation settings and external portal API keys will live here.
      </p>
      <div className="cos-grid">
        {ADMIN_LINKS.map((l) => (
          <Link key={l.to} to={l.to} className="cos-card cos-quick">
            <span className="icon" aria-hidden="true">
              {l.icon}
            </span>
            <span>
              <strong>{l.title}</strong>
              <span>{l.text}</span>
            </span>
          </Link>
        ))}
      </div>
    </main>
  );
}
