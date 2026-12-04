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
