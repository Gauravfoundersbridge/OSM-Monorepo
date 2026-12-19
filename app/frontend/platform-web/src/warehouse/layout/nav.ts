import {
  ChartIcon,
  ClipboardIcon,
  DiamondIcon,
  GridIcon,
  InboundIcon,
  KitIcon,
  LayersIcon,
  OutboundIcon,
  ReturnIcon,
  SettingsIcon,
  SwapIcon,
  TagIcon,
} from '../../shell/icons';
import { WAREHOUSE_SECTIONS } from '../sections';

export type NavIcon = (p: { size?: number }) => JSX.Element;
export interface NavLeaf {
  to: string;
  label: string;
}
export interface NavGroup {
  key: string;
  label: string;
  icon: NavIcon;
  /** A single page (no sub-pages). */
  to?: string;
  items?: NavLeaf[];
  /** Planned phase for sections without screens yet (shown as a badge). */
  phase?: string;
}

const W = '/warehouse';

/**
 * Warehouse sidebar in the client design: the sections from `sections.ts`, built ones expanded
 * into their screens (the same routes as `WarehouseSection.tsx`), planned ones with their phase.
 */
const BUILT: Record<string, Omit<NavGroup, 'key' | 'label' | 'phase'>> = {
  dashboard: { icon: GridIcon, to: `${W}/dashboard` },
  inbound: {
    icon: InboundIcon,
    items: [
      { to: `${W}/inbound/expected`, label: 'Expected receipts' },
      { to: `${W}/inbound/grns`, label: 'Receipts (GRNs)' },
      { to: `${W}/inbound/qc`, label: 'QC queue' },
      { to: `${W}/inbound/putaway`, label: 'Put-away' },
    ],
  },
  inventory: {
    icon: LayersIcon,
    items: [
      { to: `${W}/inventory/stock`, label: 'Stock by SKU' },
      { to: `${W}/inventory/bins`, label: 'Stock by bin' },
      { to: `${W}/inventory/batches`, label: 'Batches & expiry' },
      { to: `${W}/inventory/ledger`, label: 'Stock ledger' },
      { to: `${W}/inventory/reservations`, label: 'Reservations' },
      { to: `${W}/inventory/holds`, label: 'Holds & quarantine' },
      { to: `${W}/inventory/adjustments`, label: 'Adjustments' },
      { to: `${W}/inventory/moves`, label: 'Bin moves' },
      { to: `${W}/inventory/replenishment`, label: 'Replenishment' },
      { to: `${W}/inventory/opening-stock`, label: 'Opening stock' },
      { to: `${W}/inventory/lookup`, label: 'Lookup' },
    ],
  },
  // P7 picking, P8 packing, manifests and dispatch.
  outbound: {
    icon: OutboundIcon,
    items: [
      { to: `${W}/outbound/ready`, label: 'Ready to pick' },
      { to: `${W}/outbound/waves`, label: 'Waves' },
      { to: `${W}/outbound/picklists`, label: 'Pick lists' },
      { to: `${W}/outbound/pack`, label: 'Pack queue' },
      { to: `${W}/outbound/packed`, label: 'Packed' },
      { to: `${W}/outbound/manifests`, label: 'Manifests' },
      { to: `${W}/outbound/dispatch-log`, label: 'Dispatch log' },
    ],
  },
  // P9: returns, counts, transfers, kitting.
  counts: {
    icon: ClipboardIcon,
    items: [
      { to: `${W}/counts/plans`, label: 'Count plans' },
      { to: `${W}/counts/tasks`, label: 'Count tasks' },
      { to: `${W}/counts/variances`, label: 'Variances' },
      { to: `${W}/counts/history`, label: 'Count history' },
    ],
  },
  transfers: {
    icon: SwapIcon,
    items: [
      { to: `${W}/transfers`, label: 'STNs' },
      { to: `${W}/transfers/in-transit`, label: 'In transit' },
      { to: `${W}/transfers/receive`, label: 'Receive transfer' },
    ],
  },
  returns: {
    icon: ReturnIcon,
    items: [
      { to: `${W}/returns/expected`, label: 'Expected returns' },
      { to: `${W}/returns/receive`, label: 'Receive return / RTO' },
      { to: `${W}/returns/grading`, label: 'Grading queue' },
      { to: `${W}/returns/graded`, label: 'Graded' },
      { to: `${W}/returns/dispositions`, label: 'Dispositions' },
    ],
  },
  kitting: { icon: KitIcon, to: `${W}/kitting` },
  // One page (Products); Add and Import are actions on it, as in Nisha's sidebar.
  catalogue: { icon: TagIcon, to: `${W}/catalogue` },
  setup: {
    icon: SettingsIcon,
    items: [
      { to: `${W}/setup`, label: 'Overview' },
      { to: `${W}/setup/locations`, label: 'Warehouses' },
      { to: `${W}/setup/zones`, label: 'Zones' },
      { to: `${W}/setup/bins`, label: 'Bins' },
      { to: `${W}/setup/bin-types`, label: 'Bin types' },
      { to: `${W}/setup/reasons`, label: 'Reason codes & QC' },
      { to: `${W}/setup/thresholds`, label: 'Thresholds' },
      { to: `${W}/setup/putaway-rules`, label: 'Put-away rules' },
      { to: `${W}/setup/users`, label: 'Users & roles' },
      { to: `${W}/setup/stations`, label: 'Devices & hardware' },
    ],
  },
};
const PLANNED_ICONS: Record<string, NavIcon> = {
  reports: ChartIcon,
};

export const WAREHOUSE_NAV: NavGroup[] = WAREHOUSE_SECTIONS.map((s) => {
  const built = BUILT[s.path];
  return built
    ? { key: s.path, label: s.label, ...built }
    : {
        key: s.path,
        label: s.label,
        icon: PLANNED_ICONS[s.path] ?? DiamondIcon,
        to: `${W}/${s.path}`,
        phase: s.phase,
      };
});

const TARGETS = WAREHOUSE_NAV.flatMap((g) => (g.to ? [g.to] : (g.items ?? []).map((i) => i.to)));

/** The one nav target for a path: the longest matching route wins (a GRN record → "Receipts"). */
export function activeTarget(pathname: string): string | undefined {
  const path = pathname.replace(/\/$/, '');
  return TARGETS.filter((t) => path === t || path.startsWith(`${t}/`)).sort(
    (a, b) => b.length - a.length,
  )[0];
}

export function groupOf(target: string | undefined): NavGroup | undefined {
  if (!target) return undefined;
  return WAREHOUSE_NAV.find((g) => g.to === target || (g.items ?? []).some((i) => i.to === target));
}

/** Breadcrumb trail for the top bar: section, then page. */
export function warehouseCrumbs(pathname: string): string[] {
  const target = activeTarget(pathname);
  const group = groupOf(target);
  if (!group) return [];
  const leaf = group.items?.find((i) => i.to === target);
  return leaf && leaf.label !== group.label ? [group.label, leaf.label] : [group.label];
}
