/** SLA API types (design note 06 "Phase 5 — Allocation and SLA", §API SLA). */
import type { AllocationSettings } from '../allocation/types';

export type SlaKind = 'confirm' | 'ship' | 'pickup' | 'deliver' | 'ndr_response';

export const SLA_KIND_LABELS: Record<SlaKind, string> = {
  confirm: 'Confirm',
  ship: 'Ship',
  pickup: 'Pickup',
  deliver: 'Deliver',
  ndr_response: 'NDR response',
};

export const SLA_KINDS = Object.keys(SLA_KIND_LABELS) as SlaKind[];

/** Reasons catalogue `sla_breach`. */
export const SLA_BREACH_REASONS: { code: string; label: string }[] = [
  { code: 'courier_delay', label: 'Courier delay' },
  { code: 'stock_issue', label: 'Stock issue' },
  { code: 'warehouse_capacity', label: 'Warehouse capacity' },
  { code: 'address_issue', label: 'Address issue' },
  { code: 'customer_request', label: 'Customer request' },
  { code: 'system_issue', label: 'System issue' },
  { code: 'other', label: 'Other' },
];

/** Most specific wins: channel + location > channel > location > default (settings). */
export interface SlaDefinition {
  id?: string;
  channel?: string | null;
  locationId?: string | null;
  kind: SlaKind;
  hours: number;
  businessHoursOnly: boolean;
}

export type Weekday = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun';
export const WEEKDAYS: Weekday[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

export interface LocationCalendar {
  timezone: string;
  /** `{ mon: ['09:00','19:00'], …, sun: null }` — null = closed. */
  businessHours: Record<Weekday, [string, string] | null>;
  holidays: string[];
  priority: number;
}

export interface LocationCutoff {
  /** null = any courier. */
  courierAccountId?: string | null;
  cutoffTime: string;
  /** 1 = Mon … 7 = Sun. */
  days: number[];
}

export interface SlaBreach {
  id: string;
  orderId: string;
  orderNo: string;
  shipmentId?: string | null;
  kind: SlaKind;
  dueAt: string;
  breachedAt: string;
  resolvedAt: string | null;
  reasonCode: string | null;
  note: string | null;
  resolvedBy: string | null;
  channel?: string | null;
  locationId?: string | null;
  locationName?: string | null;
  /** Minutes since the breach, when the API sends it. */
  ageMinutes?: number;
}

export interface SlaBreachQuery {
  kind?: SlaKind;
  status?: 'open' | 'resolved';
  locationId?: string;
  channel?: string;
  cursor?: string;
  limit?: number;
}

export interface SlaCutoffToday {
  locationId: string;
  locationName: string;
  courierAccountId: string | null;
  courierName: string | null;
  cutoffTime: string;
  pendingOrders: number;
}

/** Addendum A12: SLA performance per channel / location / courier. */
export interface SlaGroupRow {
  key: string;
  name: string;
  orders: number;
  breached: number;
  inSlaPct: number | null;
}

export interface SlaSummary {
  openBreaches: Partial<Record<SlaKind, number>>;
  /** Orders due within 2 h. */
  atRisk: number;
  cutoffsToday: SlaCutoffToday[];
  performance: {
    confirmedInSlaPct: number | null;
    shippedInSlaPct: number | null;
    deliveredInPromisePct: number | null;
  };
  byChannel?: SlaGroupRow[];
  byLocation?: SlaGroupRow[];
  byCourier?: SlaGroupRow[];
  byReason?: { reasonCode: string; count: number }[];
  /** Open orders by age: 0–4 h, 4–24 h, 1–3 d, 3 d+. */
  ageing?: { bucket: string; count: number }[];
}

export interface SlaSettings {
  confirmWithinHours: number;
  shipWithinHours: number;
  ndrResponseHours: number;
  [key: string]: unknown;
}

/** GET /v1/settings — only the persisted sections this phase edits are typed. */
export interface OrderSettingsResponse {
  organisationId?: string;
  version?: number;
  allocation: AllocationSettings;
  sla: SlaSettings;
  [section: string]: unknown;
}
