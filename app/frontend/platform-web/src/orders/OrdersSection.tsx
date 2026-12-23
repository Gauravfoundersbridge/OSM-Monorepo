import { Route, Routes } from 'react-router-dom';
import { AllocationSettingsPage } from '../allocation/AllocationSettingsPage';
import { CourierPerformancePage } from '../allocation/CourierPerformancePage';
import { RulesPage } from '../allocation/RulesPage';
import { StockStubPage } from '../allocation/StockStubPage';
import { ChannelsPage } from '../channels/ChannelsPage';
import { InventorySyncPage } from '../channels/InventorySyncPage';
import { ListingsPage } from '../channels/ListingsPage';
import { DeveloperSettingsPage } from '../developer/DeveloperSettingsPage';
import { ReportsIndexPage, ReportViewerPage } from '../reports/ReportsPages';
import { InvoiceRecordPage } from '../invoicing/InvoiceRecordPage';
import { InvoicesListPage } from '../invoicing/InvoicesListPage';
import {
  InvoicingSettingsPage,
  NotificationSettingsPage,
  PackagingSettingsPage,
  PricingSettingsPage,
} from '../ordersettings/BillingSettingsPages';
import {
  CancellationSettingsPage,
  ConfirmationRiskSettingsPage,
  HoldsSettingsPage,
} from '../ordersettings/RiskSettingsPages';
import { SlaBreachesPage } from '../sla/SlaBreachesPage';
import { SlaSettingsPage } from '../sla/SlaSettingsPage';
import { NdrCasePage } from '../ndr/NdrCasePage';
import { NdrSettingsPage } from '../ndr/NdrSettingsPage';
import { NdrWorkbenchPage } from '../ndr/NdrWorkbenchPage';
import { RefundRecordPage } from '../returns/RefundRecordPage';
import { RefundsListPage } from '../returns/RefundsListPage';
import { ReturnRecordPage } from '../returns/ReturnRecordPage';
import { ReturnsListPage } from '../returns/ReturnsListPage';
import {
  RefundsSettingsPage,
  ReturnsSettingsPage,
  RtoSettingsPage,
} from '../returns/ReturnsSettingsPages';
import { RtoPage } from '../returns/RtoPage';
import { CourierAccountsPage } from '../couriers/CourierAccountsPage';
import { PickupLocationsPage } from '../couriers/PickupLocationsPage';
import { RateCalculatorPage } from '../couriers/RateCalculator';
import { RateCardDetailPage } from '../couriers/RateCardDetailPage';
import { RateCardsPage } from '../couriers/RateCardsPage';
import { ServiceabilityPage } from '../couriers/ServiceabilityPage';
import { ModuleScreen } from '../oms/ModuleScreen';
import { SCREENS } from '../oms/screens';
import { ManifestDetailPage, ManifestsPage } from '../shipments/ManifestsPage';
import { PickupsPage } from '../shipments/PickupsPage';
import { ShipmentDetailPage } from '../shipments/ShipmentDetailPage';
import { ShipmentsListPage } from '../shipments/ShipmentsListPage';
import { HomeDashboard } from '../shipments/ShippingDashboard';
import {
  NotificationsPage,
  TrackingBoardPage,
  TrackingSettingsPage,
} from '../shipments/TrackingPages';
import { CreateOrderPage } from './CreateOrderPage';
import { CustomersPage } from './CustomersPage';
import { ExceptionsPage } from './ExceptionsPage';
import { ImportOrdersPage } from './ImportOrdersPage';
import { OrderDetailPage } from './OrderDetailPage';
import { OrdersListPage } from './OrdersListPage';

/** Screens with live pages (Phase 2 couriers onwards); their config screens stay in SCREENS for titles. */
const LIVE_PATHS = [
  'customers',
  'couriers',
  'couriers/rate-cards',
  'couriers/serviceability',
  'shipments',
  'shipments/manifests',
  'shipments/pickups',
  'ndr',
  'returns',
  'returns/rto',
  'refunds',
  'channels',
  'channels/listings',
  'channels/inventory',
  'reports',
];

/** Routes under /orders. Static module paths rank above the order-id route. */
export function OrdersSection(): JSX.Element {
  return (
    <Routes>
      <Route index element={<HomeDashboard />} />
      <Route path="shipments" element={<ShipmentsListPage />} />
      <Route path="shipments/manifests" element={<ManifestsPage />} />
      <Route path="shipments/manifests/:manifestId" element={<ManifestDetailPage />} />
      <Route path="shipments/pickups" element={<PickupsPage />} />
      <Route path="shipments/:id" element={<ShipmentDetailPage />} />
      <Route path="tracking" element={<TrackingBoardPage />} />
      <Route path="tracking/notifications" element={<NotificationsPage />} />
      <Route path="tracking/settings" element={<TrackingSettingsPage />} />
      <Route path="all" element={<OrdersListPage />} />
      <Route path="new" element={<CreateOrderPage />} />
      <Route path="import" element={<ImportOrdersPage />} />
      <Route path="exceptions" element={<ExceptionsPage />} />
      {/* Customers has its live screen (GET /v1/customers); the config screen stays for the layout. */}
      <Route path="customers" element={<CustomersPage />} />
      <Route path="couriers" element={<CourierAccountsPage />} />
      <Route path="couriers/pickup-locations" element={<PickupLocationsPage />} />
      <Route path="couriers/rate-cards" element={<RateCardsPage />} />
      <Route path="couriers/rate-cards/:cardId" element={<RateCardDetailPage />} />
      <Route path="couriers/rate-calculator" element={<RateCalculatorPage />} />
      <Route path="couriers/serviceability" element={<ServiceabilityPage />} />
      <Route path="couriers/rules" element={<RulesPage />} />
      <Route path="couriers/performance" element={<CourierPerformancePage />} />
      <Route path="settings/allocation" element={<AllocationSettingsPage />} />
      <Route path="settings/sla" element={<SlaSettingsPage />} />
      <Route path="settings/ndr" element={<NdrSettingsPage />} />
      <Route path="settings/returns" element={<ReturnsSettingsPage />} />
      <Route path="settings/refunds" element={<RefundsSettingsPage />} />
      <Route path="settings/rto" element={<RtoSettingsPage />} />
      {/* Phase 9: the remaining §8.8 groups, invoices list and record. */}
      <Route path="settings/confirmation" element={<ConfirmationRiskSettingsPage />} />
      <Route path="settings/holds" element={<HoldsSettingsPage />} />
      <Route path="settings/cancellation" element={<CancellationSettingsPage />} />
      <Route path="settings/invoicing" element={<InvoicingSettingsPage />} />
      <Route path="settings/packaging" element={<PackagingSettingsPage />} />
      <Route path="settings/pricing" element={<PricingSettingsPage />} />
      <Route path="settings/notifications" element={<NotificationSettingsPage />} />
      {/* Phase 10: channels, listings, inventory sync, reports, developer settings. */}
      <Route path="channels" element={<ChannelsPage />} />
      <Route path="channels/listings" element={<ListingsPage />} />
      <Route path="channels/inventory" element={<InventorySyncPage />} />
      <Route path="reports" element={<ReportsIndexPage />} />
      <Route path="reports/:code" element={<ReportViewerPage />} />
      <Route path="settings/developer" element={<DeveloperSettingsPage />} />
      <Route path="invoices" element={<InvoicesListPage />} />
      <Route path="invoices/:id" element={<InvoiceRecordPage />} />
      <Route path="ndr" element={<NdrWorkbenchPage />} />
      <Route path="ndr/:id" element={<NdrCasePage />} />
      {/* Phase 7: rto ranks above returns/:id so the tracker is not read as a return id. */}
      <Route path="returns" element={<ReturnsListPage />} />
      <Route path="returns/rto" element={<RtoPage />} />
      <Route path="returns/:id" element={<ReturnRecordPage />} />
      <Route path="refunds" element={<RefundsListPage />} />
      <Route path="refunds/:id" element={<RefundRecordPage />} />
      <Route path="sla" element={<SlaBreachesPage />} />
      <Route path="stock-stub" element={<StockStubPage />} />
      {SCREENS.filter((screen) => !LIVE_PATHS.includes(screen.path)).map((screen) => (
        <Route
          key={screen.path}
          path={screen.path}
          element={<ModuleScreen key={screen.path} screen={screen} />}
        />
      ))}
      <Route path=":id" element={<OrderDetailPage />} />
    </Routes>
  );
}
