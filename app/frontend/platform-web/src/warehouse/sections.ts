/**
 * Warehouse sidebar sections (task.md P1-FE-02, §10). `phase` is when the section's screens
 * land; `spec` points at the D2C OS Spec 2 sections they implement.
 */
export interface WarehouseSection {
  path: string;
  label: string;
  icon: string;
  phase: string;
  spec: string;
  summary: string;
  screens: string[];
}

export const WAREHOUSE_SECTIONS: WarehouseSection[] = [
  {
    path: 'dashboard',
    label: 'Dashboard',
    icon: '▦',
    phase: 'P1',
    spec: '§13, §5',
    summary:
      'Inbound vs received, outbound by stage, open tasks, stock by state, utilisation, near-expiry.',
    screens: ['Warehouse dashboard'],
  },
  {
    path: 'inbound',
    label: 'Inbound',
    icon: '⇣',
    phase: 'P5',
    spec: '§6',
    summary:
      'Receive against PO/ASN/transfer/return or blind, count on a GRN, QC, then put away into bins.',
    screens: [
      'Expected receipts',
      'Receipts (GRNs)',
      'GRN record',
      'QC queue',
      'Put-away tasks',
      'Put-away rules (setup)',
    ],
  },
  {
    path: 'inventory',
    label: 'Inventory',
    icon: '▤',
    phase: 'P3–P4',
    spec: '§5.6–5.9',
    summary:
      'Bin-level stock by SKU, bin and batch; the append-only ledger; reservations, holds, adjustments, moves.',
    screens: [
      'Stock by SKU',
      'Stock by bin',
      'Stock by batch (expiry tabs)',
      'Stock ledger',
      'Reservations',
      'Holds & quarantine',
      'Adjustments',
      'Bin moves',
      'Replenishment',
    ],
  },
  {
    path: 'catalogue',
    label: 'Catalogue',
    icon: '▥',
    phase: 'P2',
    spec: '§6.3',
    summary: 'SKU read-model with barcodes, batch/expiry flags, weights and stock by location.',
    screens: ['SKU list', 'SKU detail'],
  },
  {
    path: 'counts',
    label: 'Counts',
    icon: '#',
    phase: 'P9',
    spec: '§7.7',
    summary: 'Shelf-wise cycle counts, blind counts, variance approval within limits.',
    screens: ['Count plans', 'Count tasks', 'Variances', 'Count history'],
  },
  {
    path: 'transfers',
    label: 'Transfers',
    icon: '⇄',
    phase: 'P9',
    spec: '§7.8',
    summary: 'Stock transfer notes between warehouses with challan, in-transit and receipt.',
    screens: ['STNs', 'STN record', 'In transit', 'Receive transfer'],
  },
  {
    path: 'outbound',
    label: 'Outbound',
    icon: '⇡',
    phase: 'P7–P8',
    spec: '§7.1–7.5',
    summary:
      'Ready to pick, waves, pick lists, packing with weight and photo evidence, manifests, dispatch.',
    screens: [
      'Ready to pick',
      'Waves',
      'Pick lists',
      'Pack queue',
      'Packed',
      'Manifests',
      'Dispatch log',
    ],
  },
  {
    path: 'returns',
    label: 'Returns',
    icon: '↺',
    phase: 'P9',
    spec: '§7.6',
    summary: 'Receive returns and RTOs, grade A–E with photos, and dispose.',
    screens: [
      'Expected returns',
      'Receive return / RTO',
      'Grading queue',
      'Graded',
      'Dispositions',
    ],
  },
  {
    path: 'kitting',
    label: 'Kitting',
    icon: '⧉',
    phase: 'P9',
    spec: '§7.9',
    summary: 'Build and break combo packs / bundles with component consumption.',
    screens: ['Kitting orders (build / break)'],
  },
  {
    path: 'setup',
    label: 'Setup',
    icon: '⚙',
    phase: 'P2',
    spec: '§5.1–5.5',
    summary:
      'Warehouses, zones, racks, shelves and bins with types and capacity; reason codes and thresholds.',
    screens: [
      'Warehouses & locations',
      'Zones',
      'Bins (tree, list, bulk create, import)',
      'Bin types',
      'Reason codes',
      'Thresholds',
      'Put-away rules',
      'Users & scopes',
      'SKU catalogue',
    ],
  },
  {
    path: 'reports',
    label: 'Reports',
    icon: '◔',
    phase: 'P10',
    spec: '§13, §15',
    summary:
      'Stock summary, ageing, expiry, bin utilisation, productivity, inbound TAT, accuracy, valuation.',
    screens: ['Report viewer (all §13 reports)'],
  },
];
