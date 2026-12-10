import { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { EmptyState } from '../components';
import { useWmsLocation } from '../location';

/** Location-scoped screens render only once a warehouse is chosen in the header. */
export function RequireLocation({
  children,
}: {
  children: (locationId: string) => ReactNode;
}): JSX.Element {
  const { locationId } = useWmsLocation();
  if (!locationId) {
    return (
      <EmptyState
        title="Choose a warehouse"
        action={
          <Link className="wms-btn primary" to="/warehouse/setup/locations/new">
            Create a warehouse
          </Link>
        }
      >
        Pick a location in the header switcher, or create the first warehouse.
      </EmptyState>
    );
  }
  return <>{children(locationId)}</>;
}
