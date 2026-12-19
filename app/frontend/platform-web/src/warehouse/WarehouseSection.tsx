import { Navigate, Route, Routes } from 'react-router-dom';
import { WarehouseLayout } from './layout/WarehouseLayout';
import { SkuDetailPage } from './pages/catalogue/SkuDetailPage';
import { SkuFormPage } from './pages/catalogue/SkuFormPage';
import { SkuImportPage } from './pages/catalogue/SkuImportPage';
import { SkusPage } from './pages/catalogue/SkusPage';
import { DashboardPage } from './pages/DashboardPage';
import { ExpectationDetailPage } from './pages/inbound/ExpectationDetailPage';
import { ExpectationsPage } from './pages/inbound/ExpectationsPage';
import { GrnDetailPage } from './pages/inbound/GrnDetailPage';
import { GrnsPage } from './pages/inbound/GrnsPage';
import { PutawayPage } from './pages/inbound/PutawayPage';
import { QcQueuePage } from './pages/inbound/QcQueuePage';
import { AdjustmentDetailPage } from './pages/inventory/AdjustmentDetailPage';
import { AdjustmentNewPage } from './pages/inventory/AdjustmentNewPage';
import { AdjustmentsPage } from './pages/inventory/AdjustmentsPage';
import { BatchesPage } from './pages/inventory/BatchesPage';
import { HoldsPage } from './pages/inventory/HoldsPage';
import { LedgerPage } from './pages/inventory/LedgerPage';
import { MovesPage } from './pages/inventory/MovesPage';
import { LookupPage } from './pages/inventory/LookupPage';
import { OpeningStockPage } from './pages/inventory/OpeningStockPage';
import { ReplenishmentPage } from './pages/inventory/ReplenishmentPage';
import { ReservationsPage } from './pages/inventory/ReservationsPage';
import { StockByBinPage } from './pages/inventory/StockByBinPage';
import { StockBySkuPage } from './pages/inventory/StockBySkuPage';
import { KitPage } from './pages/KitPage';
import { DispatchLogPage } from './pages/outbound/DispatchLogPage';
import { ManifestDetailPage } from './pages/outbound/ManifestDetailPage';
import { ManifestsPage } from './pages/outbound/ManifestsPage';
import { PackedPage } from './pages/outbound/PackedPage';
import { PackQueuePage } from './pages/outbound/PackQueuePage';
import { PackStationPage } from './pages/outbound/PackStationPage';
import { PicklistDetailPage } from './pages/outbound/PicklistDetailPage';
import { PicklistsPage } from './pages/outbound/PicklistsPage';
import { ReadyPage } from './pages/outbound/ReadyPage';
import { WaveDetailPage } from './pages/outbound/WaveDetailPage';
import { WavePlanPage } from './pages/outbound/WavePlanPage';
import { WavesPage } from './pages/outbound/WavesPage';
import { PlaceholderPage } from './pages/PlaceholderPage';
import { CountHistoryPage } from './pages/counts/CountHistoryPage';
import { CountPlanDetailPage } from './pages/counts/CountPlanDetailPage';
import { CountPlansPage } from './pages/counts/CountPlansPage';
import { CountTaskDetailPage } from './pages/counts/CountTaskDetailPage';
import { CountTasksPage } from './pages/counts/CountTasksPage';
import { VariancesPage } from './pages/counts/VariancesPage';
import { KittingDetailPage } from './pages/kitting/KittingDetailPage';
import { KittingPage } from './pages/kitting/KittingPage';
import { ExpectedReturnsPage } from './pages/returns/ExpectedReturnsPage';
import { ReceiveReturnPage } from './pages/returns/ReceiveReturnPage';
import { DispositionsPage, GradedPage, GradingQueuePage } from './pages/returns/ReturnQueuesPages';
import { ReturnReceiptPage } from './pages/returns/ReturnReceiptPage';
import { InTransitPage } from './pages/transfers/InTransitPage';
import { ReceiveTransfersPage } from './pages/transfers/ReceiveTransfersPage';
import { TransferDetailPage } from './pages/transfers/TransferDetailPage';
import { TransferEditPage, TransferNewPage } from './pages/transfers/TransferNewPage';
import { TransfersPage } from './pages/transfers/TransfersPage';
import { BinBulkCreatePage } from './pages/setup/BinBulkCreatePage';
import { BinDetailPage } from './pages/setup/BinDetailPage';
import { BinImportPage } from './pages/setup/BinImportPage';
import { BinsPage } from './pages/setup/BinsPage';
import { BinTypesPage } from './pages/setup/BinTypesPage';
import { PutawayRulesPage } from './pages/setup/PutawayRulesPage';
import { StationsPage } from './pages/setup/StationsPage';
import { UsersPage } from './pages/setup/UsersPage';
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
const BUILT = new Set([
  'dashboard',
  'setup',
  'catalogue',
  'inventory',
  'inbound',
  'outbound',
  'returns',
  'counts',
  'transfers',
  'kitting',
]);

/** Routes under /warehouse (task.md P1-FE-02, P2-FE-01..06, P4-FE-01..05, P5-FE-01, P7-FE-01, P8-FE-01, P9-FE-01). */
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
          <Route path="putaway-rules" element={<PutawayRulesPage />} />
          <Route path="users" element={<UsersPage />} />
          <Route path="stations" element={<StationsPage />} />
          <Route path="*" element={<Navigate to="/warehouse/setup" replace />} />
        </Route>

        <Route path="catalogue">
          <Route index element={<Navigate to="skus" replace />} />
          <Route path="skus" element={<SkusPage />} />
          <Route path="skus/new" element={<SkuFormPage />} />
          <Route path="skus/import" element={<SkuImportPage />} />
          <Route path="skus/:id" element={<SkuDetailPage />} />
          <Route path="skus/:id/edit" element={<SkuFormPage />} />
          <Route path="*" element={<Navigate to="/warehouse/catalogue/skus" replace />} />
        </Route>

        <Route path="inbound">
          <Route index element={<Navigate to="expected" replace />} />
          <Route path="expected" element={<ExpectationsPage />} />
          <Route path="expected/:id" element={<ExpectationDetailPage />} />
          <Route path="grns" element={<GrnsPage />} />
          <Route path="grns/:id" element={<GrnDetailPage />} />
          <Route path="qc" element={<QcQueuePage />} />
          <Route path="putaway" element={<PutawayPage />} />
          <Route path="*" element={<Navigate to="/warehouse/inbound/expected" replace />} />
        </Route>

        <Route path="inventory">
          <Route index element={<Navigate to="stock" replace />} />
          <Route path="stock" element={<StockBySkuPage />} />
          <Route path="bins" element={<StockByBinPage />} />
          <Route path="batches" element={<BatchesPage />} />
          <Route path="ledger" element={<LedgerPage />} />
          <Route path="reservations" element={<ReservationsPage />} />
          <Route path="holds" element={<HoldsPage />} />
          <Route path="adjustments" element={<AdjustmentsPage />} />
          <Route path="adjustments/new" element={<AdjustmentNewPage />} />
          <Route path="adjustments/:id" element={<AdjustmentDetailPage />} />
          <Route path="adjustments/:id/edit" element={<AdjustmentNewPage />} />
          <Route path="moves" element={<MovesPage />} />
          <Route path="replenishment" element={<ReplenishmentPage />} />
          <Route path="opening-stock" element={<OpeningStockPage />} />
          <Route path="lookup" element={<LookupPage />} />
          <Route path="*" element={<Navigate to="/warehouse/inventory/stock" replace />} />
        </Route>

        <Route path="outbound">
          <Route index element={<Navigate to="ready" replace />} />
          <Route path="ready" element={<ReadyPage />} />
          <Route path="waves" element={<WavesPage />} />
          <Route path="waves/new" element={<WavePlanPage />} />
          <Route path="waves/:id" element={<WaveDetailPage />} />
          <Route path="picklists" element={<PicklistsPage />} />
          <Route path="picklists/:id" element={<PicklistDetailPage />} />
          <Route path="pack" element={<PackQueuePage />} />
          <Route path="pack/:orderId" element={<PackStationPage />} />
          <Route path="packed" element={<PackedPage />} />
          <Route path="manifests" element={<ManifestsPage />} />
          <Route path="manifests/:id" element={<ManifestDetailPage />} />
          <Route path="dispatch-log" element={<DispatchLogPage />} />
          <Route path="*" element={<Navigate to="/warehouse/outbound/ready" replace />} />
        </Route>

        <Route path="returns">
          <Route index element={<Navigate to="expected" replace />} />
          <Route path="expected" element={<ExpectedReturnsPage />} />
          <Route path="receive" element={<ReceiveReturnPage />} />
          <Route path="receipts/:id" element={<ReturnReceiptPage />} />
          <Route path="grading" element={<GradingQueuePage />} />
          <Route path="graded" element={<GradedPage />} />
          <Route path="dispositions" element={<DispositionsPage />} />
          <Route path="*" element={<Navigate to="/warehouse/returns/expected" replace />} />
        </Route>

        <Route path="counts">
          <Route index element={<Navigate to="tasks" replace />} />
          <Route path="plans" element={<CountPlansPage />} />
          <Route path="plans/:id" element={<CountPlanDetailPage />} />
          <Route path="tasks" element={<CountTasksPage />} />
          <Route path="tasks/:id" element={<CountTaskDetailPage />} />
          <Route path="variances" element={<VariancesPage />} />
          <Route path="history" element={<CountHistoryPage />} />
          <Route path="*" element={<Navigate to="/warehouse/counts/tasks" replace />} />
        </Route>

        <Route path="transfers">
          <Route index element={<TransfersPage />} />
          <Route path="new" element={<TransferNewPage />} />
          <Route path=":id/edit" element={<TransferEditPage />} />
          <Route path="in-transit" element={<InTransitPage />} />
          <Route path="receive" element={<ReceiveTransfersPage />} />
          <Route path=":id" element={<TransferDetailPage />} />
        </Route>

        <Route path="kitting">
          <Route index element={<KittingPage />} />
          <Route path=":id" element={<KittingDetailPage />} />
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
