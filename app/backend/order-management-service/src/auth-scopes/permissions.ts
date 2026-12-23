/**
 * OMS permission codes (Build Spec 1 §14) and the built-in role templates (Phase 10, design note
 * 11). Codes marked "ext" are not in the spec's table; they cover read access and screens the
 * table does not name (invoices, settings read, API keys, webhooks, notes).
 */
export const OMS_PERMISSIONS = [
  'oms.orders.read',
  'oms.orders.create',
  'oms.orders.edit',
  'oms.orders.note', // ext: notes and tags (Support)
  'oms.orders.confirm',
  'oms.orders.hold',
  'oms.orders.release',
  'oms.orders.cancel',
  'oms.orders.allocate',
  'oms.orders.split',
  'oms.orders.priority',
  'oms.orders.override_allocation',
  'oms.orders.export',
  'oms.shipments.read', // ext
  'oms.shipments.create',
  'oms.shipments.cancel',
  'oms.shipments.change_courier',
  'oms.shipments.manual_outcome',
  'oms.manifests.manage',
  'oms.pickups.manage',
  'oms.ndr.read',
  'oms.ndr.act',
  'oms.ndr.assign',
  'oms.returns.read',
  'oms.returns.create',
  'oms.returns.approve',
  'oms.returns.reject',
  'oms.refunds.read', // ext
  'oms.refunds.create',
  'oms.refunds.approve',
  'oms.refunds.execute',
  'oms.customers.read',
  'oms.customers.edit',
  'oms.customers.reveal_pii',
  'oms.customers.block',
  'oms.customers.merge',
  'oms.invoices.read', // ext
  'oms.invoices.issue', // ext
  'oms.channels.manage',
  'oms.listings.manage',
  'oms.inventory_sync.manage',
  'oms.couriers.read', // ext: couriers, rate cards, serviceability, rules (read)
  'oms.couriers.manage',
  'oms.ratecards.manage',
  'oms.serviceability.manage',
  'oms.rules.manage',
  'oms.settings.read', // ext
  'oms.settings.manage',
  'oms.reports.read',
  'oms.api_keys.manage', // ext
  'oms.webhooks.manage', // ext
] as const;

export type OmsPermission = (typeof OMS_PERMISSIONS)[number];

const READS: OmsPermission[] = OMS_PERMISSIONS.filter((p) => p.endsWith('.read'));
const except = (...drop: OmsPermission[]) => OMS_PERMISSIONS.filter((p) => !drop.includes(p));

export interface RoleTemplate {
  role: string;
  label: string;
  permissions: string[];
}

export const DEFAULT_ROLE_TEMPLATES: RoleTemplate[] = [
  { role: 'owner', label: 'Owner', permissions: ['oms.*'] },
  {
    role: 'ops_manager',
    label: 'Operations manager',
    permissions: except('oms.settings.manage', 'oms.api_keys.manage', 'oms.webhooks.manage'),
  },
  {
    role: 'ops_executive',
    label: 'Operations executive',
    permissions: [
      ...READS,
      'oms.orders.create',
      'oms.orders.edit',
      'oms.orders.note',
      'oms.orders.confirm',
      'oms.orders.hold',
      'oms.orders.release',
      'oms.orders.allocate',
      'oms.orders.priority',
      'oms.shipments.create',
      'oms.shipments.cancel',
      'oms.manifests.manage',
      'oms.pickups.manage',
      'oms.ndr.act',
      'oms.returns.create',
      'oms.invoices.issue',
    ],
  },
  {
    role: 'support',
    label: 'Support',
    permissions: [
      'oms.orders.read',
      'oms.orders.note',
      'oms.shipments.read',
      'oms.ndr.read',
      'oms.returns.read',
      'oms.returns.create',
      'oms.refunds.read',
      'oms.customers.read',
      'oms.invoices.read',
    ],
  },
  {
    role: 'finance',
    label: 'Finance',
    permissions: [
      'oms.orders.read',
      'oms.orders.export',
      'oms.shipments.read',
      'oms.refunds.read',
      'oms.invoices.read',
      'oms.reports.read',
    ],
  },
  { role: 'viewer', label: 'Viewer', permissions: READS },
];

/** `oms.*`, `oms.orders.*` and exact codes. */
export function grants(held: readonly string[], required: string): boolean {
  for (const p of held) {
    if (p === required || p === '*') return true;
    if (p.endsWith('.*') && required.startsWith(p.slice(0, -1))) return true;
  }
  return false;
}
