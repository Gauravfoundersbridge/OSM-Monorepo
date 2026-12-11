import { Route, Routes } from 'react-router-dom';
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

/** Phase 2 courier screens with live pages; their config screens stay in SCREENS for titles. */
const LIVE_PATHS = [
  'customers',
  'couriers',
  'couriers/rate-cards',
  'couriers/serviceability',
  'shipments',
  'shipments/manifests',
  'shipments/pickups',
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
