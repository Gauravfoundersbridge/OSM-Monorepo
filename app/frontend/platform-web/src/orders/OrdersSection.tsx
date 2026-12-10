import { Route, Routes } from 'react-router-dom';
import { CourierAccountsPage } from '../couriers/CourierAccountsPage';
import { RateCalculatorPage } from '../couriers/RateCalculator';
import { RateCardDetailPage } from '../couriers/RateCardDetailPage';
import { RateCardsPage } from '../couriers/RateCardsPage';
import { ServiceabilityPage } from '../couriers/ServiceabilityPage';
import { ModuleScreen } from '../oms/ModuleScreen';
import { SCREENS } from '../oms/screens';
import { CreateOrderPage } from './CreateOrderPage';
import { CustomersPage } from './CustomersPage';
import { DashboardPage } from './DashboardPage';
import { ExceptionsPage } from './ExceptionsPage';
import { ImportOrdersPage } from './ImportOrdersPage';
import { OrderDetailPage } from './OrderDetailPage';
import { OrdersListPage } from './OrdersListPage';

/** Phase 2 courier screens with live pages; their config screens stay in SCREENS for titles. */
const LIVE_PATHS = ['customers', 'couriers', 'couriers/rate-cards', 'couriers/serviceability'];

/** Routes under /orders. Static module paths rank above the order-id route. */
export function OrdersSection(): JSX.Element {
  return (
    <Routes>
      <Route index element={<DashboardPage />} />
      <Route path="all" element={<OrdersListPage />} />
      <Route path="new" element={<CreateOrderPage />} />
      <Route path="import" element={<ImportOrdersPage />} />
      <Route path="exceptions" element={<ExceptionsPage />} />
      {/* Customers has its live screen (GET /v1/customers); the config screen stays for the layout. */}
      <Route path="customers" element={<CustomersPage />} />
      <Route path="couriers" element={<CourierAccountsPage />} />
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
