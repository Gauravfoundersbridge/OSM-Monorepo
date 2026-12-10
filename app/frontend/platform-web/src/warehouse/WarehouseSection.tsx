import { Navigate, Route, Routes } from 'react-router-dom';
import { WarehouseLayout } from './layout/WarehouseLayout';
import { SkuDetailPage } from './pages/catalogue/SkuDetailPage';
import { SkusPage } from './pages/catalogue/SkusPage';
import { DashboardPage } from './pages/DashboardPage';
import { KitPage } from './pages/KitPage';
import { PlaceholderPage } from './pages/PlaceholderPage';
import { BinBulkCreatePage } from './pages/setup/BinBulkCreatePage';
import { BinDetailPage } from './pages/setup/BinDetailPage';
import { BinImportPage } from './pages/setup/BinImportPage';
import { BinsPage } from './pages/setup/BinsPage';
import { BinTypesPage } from './pages/setup/BinTypesPage';
import { ReasonsPage } from './pages/setup/ReasonsPage';
import { SetupHomePage } from './pages/setup/SetupHomePage';
import { ThresholdsPage } from './pages/setup/ThresholdsPage';
import { WarehouseDetailPage } from './pages/setup/WarehouseDetailPage';
import { WarehouseFormPage } from './pages/setup/WarehouseFormPage';
import { WarehousesPage } from './pages/setup/WarehousesPage';
import { ZonesPage } from './pages/setup/ZonesPage';
import { WAREHOUSE_SECTIONS } from './sections';
import './warehouse.css';

/** Sections with real screens; the rest show their planned-phase placeholder. */
const BUILT = new Set(['dashboard', 'setup', 'catalogue']);

/** Routes under /warehouse (task.md P1-FE-02, P2-FE-01..06). */
export function WarehouseSectionRoutes(): JSX.Element {
  return (
    <Routes>
      <Route element={<WarehouseLayout />}>
        <Route index element={<Navigate to="dashboard" replace />} />
        <Route path="dashboard" element={<DashboardPage />} />
        <Route path="kit" element={<KitPage />} />

        <Route path="setup">
          <Route index element={<SetupHomePage />} />
          <Route path="locations" element={<WarehousesPage />} />
          <Route path="locations/new" element={<WarehouseFormPage />} />
          <Route path="locations/:id" element={<WarehouseDetailPage />} />
          <Route path="locations/:id/edit" element={<WarehouseFormPage />} />
          <Route path="zones" element={<ZonesPage />} />
          <Route path="bins" element={<BinsPage />} />
          <Route path="bins/bulk-create" element={<BinBulkCreatePage />} />
          <Route path="bins/import" element={<BinImportPage />} />
          <Route path="bins/:id" element={<BinDetailPage />} />
          <Route path="bin-types" element={<BinTypesPage />} />
          <Route path="reasons" element={<ReasonsPage />} />
          <Route path="thresholds" element={<ThresholdsPage />} />
          <Route path="*" element={<Navigate to="/warehouse/setup" replace />} />
        </Route>

        <Route path="catalogue">
          <Route index element={<Navigate to="skus" replace />} />
          <Route path="skus" element={<SkusPage />} />
          <Route path="skus/:id" element={<SkuDetailPage />} />
          <Route path="*" element={<Navigate to="/warehouse/catalogue/skus" replace />} />
        </Route>

        {WAREHOUSE_SECTIONS.filter((s) => !BUILT.has(s.path)).map((section) => (
          <Route
            key={section.path}
            path={`${section.path}/*`}
            element={<PlaceholderPage section={section} />}
          />
        ))}
        <Route path="*" element={<Navigate to="dashboard" replace />} />
      </Route>
    </Routes>
  );
}
