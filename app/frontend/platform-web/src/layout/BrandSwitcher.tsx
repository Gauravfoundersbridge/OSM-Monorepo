import { configuredBrands, selectBrand } from '../api/brands';
import { organisationId } from '../api/client';

/**
 * Header brand switcher: each brand is one organisation with its own couriers, rate cards and
 * pickup addresses. Switching reloads the app on the dashboard so no screen keeps the old brand's data.
 */
export function BrandSwitcher({ onSwitch }: { onSwitch?: (id: string) => void }) {
  const brands = configuredBrands();
  const current = organisationId();
  const currentBrand = brands.find((b) => b.id === current);
  if (brands.length < 2) {
    return currentBrand ? <span className="brand-pill">{currentBrand.name}</span> : null;
  }
  return (
    <label className="brand-switcher">
      <span className="brand-switcher-label">Brand</span>
      <select
        aria-label="Brand"
        value={currentBrand ? current : ''}
        onChange={(event) => {
          const id = event.target.value;
          selectBrand(id);
          if (onSwitch) onSwitch(id);
          else window.location.assign('/orders');
        }}
      >
        {!currentBrand && <option value="">Choose brand</option>}
        {brands.map((brand) => (
          <option key={brand.id} value={brand.id}>
            {brand.name}
          </option>
        ))}
      </select>
    </label>
  );
}
