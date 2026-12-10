import { EmptyState, PageHeader, StatusBadge } from '../components';
import { WarehouseSection } from '../sections';

/** Section shell until its phase lands: says what comes, when, and from which spec section. */
export function PlaceholderPage({ section }: { section: WarehouseSection }): JSX.Element {
  return (
    <>
      <PageHeader
        title={section.label}
        subtitle={section.summary}
        crumbs={[{ label: 'Warehouse', to: '/warehouse/dashboard' }, { label: section.label }]}
        actions={<StatusBadge status="pending" label={`Planned: ${section.phase}`} />}
      />
      <div className="wms-card">
        <EmptyState title={`${section.label} arrives in ${section.phase}`}>
          Spec {section.spec}. Screens planned for this section:
        </EmptyState>
        <ul style={{ columns: 2, maxWidth: 640, margin: '0 auto 8px' }}>
          {section.screens.map((screen) => (
            <li key={screen}>{screen}</li>
          ))}
        </ul>
      </div>
    </>
  );
}
