export type PlatformModule = {
  path: string;
  title: string;
  reference: string;
  service: string;
};

/** The five core modules. Each maps to one backend service. */
export const platformModules: PlatformModule[] = [
  {
    path: '/orders',
    title: 'Order Management',
    reference: 'Clickpost',
    service: 'order-management-service',
  },
  {
    path: '/warehouse',
    title: 'Warehouse Management',
    reference: 'Unicommerce',
    service: 'warehouse-management-service',
  },
  {
    path: '/accounting',
    title: 'Accounting',
    reference: 'Zoho Books',
    service: 'accounting-service',
  },
  {
    path: '/reconciliation',
    title: 'Reconciliation',
    reference: 'client reference pending',
    service: 'reconciliation-service',
  },
  {
    path: '/analytics',
    title: 'Analytics & Intelligence',
    reference: 'no market reference',
    service: 'analytics-service',
  },
];

export type ModuleStatus = 'live' | 'build' | 'planned';

/** How each module appears in the shell and on Home. `status` is build progress, not health. */
export const MODULE_UI: Record<
  string,
  { short: string; icon: string; status: ModuleStatus; blurb: string }
> = {
  '/orders': {
    short: 'Orders',
    icon: '🛒',
    status: 'build',
    blurb: 'Create and track orders, shipments, NDR and returns across channels.',
  },
  '/warehouse': {
    short: 'Warehouse',
    icon: '🏬',
    status: 'live',
    blurb: 'Products, inbound, bin-level inventory, adjustments, users and go-live uploads.',
  },
  '/accounting': {
    short: 'Accounting',
    icon: '📒',
    status: 'build',
    blurb: 'Chart of accounts, GST/TDS, customers, invoices, payments, purchases and banking.',
  },
  '/reconciliation': {
    short: 'Reconciliation',
    icon: '⚖',
    status: 'planned',
    blurb: 'Match marketplace settlements, courier remittances and bank credits.',
  },
  '/analytics': {
    short: 'Analytics',
    icon: '📈',
    status: 'planned',
    blurb: 'Cross-module reporting and intelligence.',
  },
};

export const STATUS_LABEL: Record<ModuleStatus, string> = {
  live: 'Live',
  build: 'In build',
  planned: 'Planned',
};
