/**
 * Made-up SLA data for the Phase 5 screens, used only when sample data is on and the order
 * service fails or has nothing yet. Screens using it show the "Sample data" banner.
 */
import { DEFAULT_BALANCED_WEIGHTS } from '../allocation/types';
import { SAMPLE_LOCATIONS } from '../orders/sampleOrders';
import { ListResponse } from '../orders/types';
import {
  LocationCalendar,
  LocationCutoff,
  OrderSettingsResponse,
  SlaBreach,
  SlaBreachQuery,
  SlaDefinition,
  SlaKind,
  SlaSummary,
} from './types';

const hoursAgo = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();

let settings: OrderSettingsResponse | null = null;
export function sampleSettings(): OrderSettingsResponse {
  settings ??= {
    version: 1,
    allocation: {
      autoAllocateOnConfirm: false,
      courierChosenAt: 'pack',
      onPartialStock: 'hold',
      splitAllowed: true,
      balancedWeights: { ...DEFAULT_BALANCED_WEIGHTS },
      fallbackOnLabelFailure: true,
    },
    sla: { confirmWithinHours: 24, shipWithinHours: 48, ndrResponseHours: 24 },
  };
  return structuredClone(settings) as OrderSettingsResponse;
}

export function sampleSaveSettings(
  section: 'allocation' | 'sla',
  changes: Record<string, unknown>,
): OrderSettingsResponse {
  const current = sampleSettings();
  settings = {
    ...current,
    version: (current.version ?? 1) + 1,
    [section]: { ...current[section], ...changes },
  } as OrderSettingsResponse;
  return sampleSettings();
}

let definitions: SlaDefinition[] | null = null;
export function sampleDefinitions(): SlaDefinition[] {
  definitions ??= [
    { kind: 'confirm', hours: 24, businessHoursOnly: false },
    { kind: 'ship', hours: 48, businessHoursOnly: true },
    { channel: 'amazon', kind: 'ship', hours: 24, businessHoursOnly: true },
    {
      channel: 'flipkart',
      locationId: 'sample-loc-1',
      kind: 'ship',
      hours: 24,
      businessHoursOnly: true,
    },
    { kind: 'pickup', hours: 4, businessHoursOnly: true },
    { kind: 'deliver', hours: 120, businessHoursOnly: false },
    { kind: 'ndr_response', hours: 24, businessHoursOnly: false },
  ];
  return definitions.map((d) => ({ ...d }));
}
export function sampleSaveDefinitions(rows: SlaDefinition[]): SlaDefinition[] {
  definitions = rows.map((d) => ({ ...d }));
  return sampleDefinitions();
}

const calendars = new Map<string, LocationCalendar>();
export function sampleCalendar(locationId: string): LocationCalendar {
  return (
    calendars.get(locationId) ?? {
      timezone: 'Asia/Kolkata',
      businessHours: {
        mon: ['09:00', '19:00'],
        tue: ['09:00', '19:00'],
        wed: ['09:00', '19:00'],
        thu: ['09:00', '19:00'],
        fri: ['09:00', '19:00'],
        sat: ['10:00', '16:00'],
        sun: null,
      },
      holidays: ['2026-12-25', '2027-01-26'],
      priority: 100 + SAMPLE_LOCATIONS.findIndex((l) => l.id === locationId) * 10,
    }
  );
}
export function sampleSaveCalendar(
  locationId: string,
  calendar: LocationCalendar,
): LocationCalendar {
  calendars.set(locationId, calendar);
  return calendar;
}

const cutoffs = new Map<string, LocationCutoff[]>();
export function sampleCutoffs(locationId: string): LocationCutoff[] {
  return (
    cutoffs.get(locationId) ?? [
      { courierAccountId: null, cutoffTime: '16:00', days: [1, 2, 3, 4, 5, 6] },
      { courierAccountId: 'sample-ca-2', cutoffTime: '14:30', days: [1, 2, 3, 4, 5] },
    ]
  );
}
export function sampleSaveCutoffs(locationId: string, rows: LocationCutoff[]): LocationCutoff[] {
  cutoffs.set(locationId, rows);
  return rows;
}

const KINDS: SlaKind[] = ['ship', 'confirm', 'ship', 'pickup', 'deliver', 'ndr_response', 'ship'];
let breaches: SlaBreach[] | null = null;
const breachStore = (): SlaBreach[] =>
  (breaches ??= Array.from({ length: 18 }, (_, i) => {
    const kind = KINDS[i % KINDS.length];
    const breachedH = 1 + i * 3;
    const resolved = i % 4 === 3;
    const loc = SAMPLE_LOCATIONS[i % SAMPLE_LOCATIONS.length];
    return {
      id: `sample-br-${i + 1}`,
      orderId: `sample-${i + 1}`,
      orderNo: `SO-${10400 + i}`,
      shipmentId: kind === 'pickup' || kind === 'deliver' ? `sample-sh-${i}` : null,
      kind,
      dueAt: hoursAgo(breachedH),
      breachedAt: hoursAgo(breachedH),
      resolvedAt: resolved ? hoursAgo(Math.max(0, breachedH - 2)) : null,
      reasonCode: resolved ? 'courier_delay' : null,
      note: null,
      resolvedBy: resolved ? 'Riya (Ops)' : null,
      channel: ['shopify', 'amazon', 'flipkart'][i % 3],
      locationId: loc.id,
      locationName: loc.name,
      ageMinutes: breachedH * 60,
    };
  }));

export function resetSampleSla(): void {
  breaches = null;
  settings = null;
  definitions = null;
  calendars.clear();
  cutoffs.clear();
}

export function sampleBreaches(q: SlaBreachQuery = {}): ListResponse<SlaBreach> {
  const rows = breachStore().filter(
    (b) =>
      (!q.kind || b.kind === q.kind) &&
      (!q.status || (q.status === 'open' ? !b.resolvedAt : !!b.resolvedAt)) &&
      (!q.locationId || b.locationId === q.locationId) &&
      (!q.channel || b.channel === q.channel),
  );
  return {
    items: rows.map((b) => ({ ...b })),
    nextCursor: null,
    total: rows.length,
    facets: {},
    sample: true,
  };
}

export function sampleResolveBreach(id: string, reasonCode: string, note?: string): SlaBreach {
  const breach = breachStore().find((b) => b.id === id);
  if (!breach) throw new Error('Breach not found');
  Object.assign(breach, {
    resolvedAt: new Date().toISOString(),
    reasonCode,
    note: note ?? null,
    resolvedBy: 'You',
  });
  return { ...breach };
}

export function sampleSummary(): SlaSummary {
  const open: Partial<Record<SlaKind, number>> = {};
  for (const b of breachStore()) if (!b.resolvedAt) open[b.kind] = (open[b.kind] ?? 0) + 1;
  return {
    openBreaches: open,
    atRisk: 7,
    cutoffsToday: [
      {
        locationId: 'sample-loc-1',
        locationName: 'Bhiwandi WH',
        courierAccountId: null,
        courierName: null,
        cutoffTime: '16:00',
        pendingOrders: 23,
      },
      {
        locationId: 'sample-loc-1',
        locationName: 'Bhiwandi WH',
        courierAccountId: 'sample-ca-2',
        courierName: 'Bluedart Air',
        cutoffTime: '14:30',
        pendingOrders: 6,
      },
      {
        locationId: 'sample-loc-2',
        locationName: 'Gurugram WH',
        courierAccountId: null,
        courierName: null,
        cutoffTime: '16:00',
        pendingOrders: 11,
      },
      {
        locationId: 'sample-loc-3',
        locationName: 'Bengaluru WH',
        courierAccountId: 'sample-ca-1',
        courierName: 'Delhivery B2C',
        cutoffTime: '17:00',
        pendingOrders: 4,
      },
    ],
    performance: { confirmedInSlaPct: 97.4, shippedInSlaPct: 91.2, deliveredInPromisePct: 86.8 },
    byChannel: [
      { key: 'shopify', name: 'Shopify', orders: 412, breached: 21, inSlaPct: 94.9 },
      { key: 'amazon', name: 'Amazon', orders: 288, breached: 31, inSlaPct: 89.2 },
      { key: 'flipkart', name: 'Flipkart', orders: 164, breached: 19, inSlaPct: 88.4 },
      { key: 'manual', name: 'Manual', orders: 37, breached: 1, inSlaPct: 97.3 },
    ],
    byLocation: SAMPLE_LOCATIONS.map((l, i) => ({
      key: l.id,
      name: l.name,
      orders: [520, 260, 121][i],
      breached: [26, 31, 15][i],
      inSlaPct: [95, 88.1, 87.6][i],
    })),
    byCourier: [
      { key: 'sample-ca-1', name: 'Delhivery B2C', orders: 402, breached: 22, inSlaPct: 94.5 },
      { key: 'sample-ca-2', name: 'Bluedart Air', orders: 118, breached: 3, inSlaPct: 97.5 },
      { key: 'sample-ca-3', name: 'Xpressbees Surface', orders: 230, breached: 29, inSlaPct: 87.4 },
      { key: 'sample-ca-4', name: 'Shiprocket', orders: 151, breached: 18, inSlaPct: 88.1 },
    ],
    byReason: [
      { reasonCode: 'courier_delay', count: 31 },
      { reasonCode: 'warehouse_capacity', count: 14 },
      { reasonCode: 'stock_issue', count: 9 },
      { reasonCode: 'address_issue', count: 6 },
      { reasonCode: 'other', count: 2 },
    ],
    ageing: [
      { bucket: '0–4 h', count: 64 },
      { bucket: '4–24 h', count: 41 },
      { bucket: '1–3 d', count: 12 },
      { bucket: '3 d+', count: 3 },
    ],
  };
}
