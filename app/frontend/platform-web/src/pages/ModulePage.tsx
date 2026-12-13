import { Link } from 'react-router-dom';
import { MODULE_UI, PlatformModule, STATUS_LABEL } from '../modules';

/** Placeholder for a module whose screens are not built yet, inside the shared shell. */
export function ModulePage({ module }: { module: PlatformModule }): JSX.Element {
  const ui = MODULE_UI[module.path];
  return (
    <main className="cos-page">
      <div className="cos-card cos-empty">
        <span className="icon" aria-hidden="true">
          {ui?.icon}
        </span>
        <h1>{module.title}</h1>
        <p>{ui?.blurb}</p>
        <p>
          <span className={`cos-pill ${ui?.status ?? 'planned'}`}>
            {STATUS_LABEL[ui?.status ?? 'planned']}
          </span>{' '}
          Reference: {module.reference}. Backend: <code>{module.service}</code>.
        </p>
        <p>Not built yet. Its screens will appear here, under this same address.</p>
        <p>
          <Link to="/">Back to Home</Link>
        </p>
      </div>
    </main>
  );
}
