/**
 * SLA clock (Build Spec 1 §10 "SLA"): business hours, holidays and pickup cut-offs per location,
 * and the order's process-by / ship-by / promised delivery date. Pure and timezone-correct: wall
 * times are read in the location's IANA timezone through `Intl` (no date library).
 *
 * - `process_by` = order time + confirm SLA (business hours when the definition says so).
 * - `ship_by` = the pickup cut-off of the allocated location (and courier) the parcel must make:
 *   the latest cut-off within the ship SLA after confirmation, else the next cut-off after
 *   confirmation; without cut-offs, confirmation + ship SLA. Holidays have no cut-off.
 * - `promised_delivery_date` = ship_by's local date + courier TAT for the zone (+ buffer days).
 */

export const DAY_KEYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
export type DayKey = (typeof DAY_KEYS)[number];

/** `{ mon: ['09:00', '19:00'], …, sun: null }`; a missing or null day is closed. */
export type BusinessHours = Partial<Record<DayKey, [string, string] | null>>;

export interface LocationCalendar {
  /** IANA timezone, e.g. `Asia/Kolkata`. */
  timezone: string;
  /** `null` = open round the clock. */
  businessHours: BusinessHours | null;
  /** Local dates `YYYY-MM-DD` with no business hours and no pickups. */
  holidays: string[];
}

/** One pickup cut-off: local time `HH:mm` on ISO weekdays (1 = Mon … 7 = Sun). */
export interface Cutoff {
  cutoffTime: string;
  days: number[];
}

export const DEFAULT_TIMEZONE = 'Asia/Kolkata';

export const DEFAULT_BUSINESS_HOURS: BusinessHours = {
  mon: ['09:00', '19:00'],
  tue: ['09:00', '19:00'],
  wed: ['09:00', '19:00'],
  thu: ['09:00', '19:00'],
  fri: ['09:00', '19:00'],
  sat: ['09:00', '19:00'],
  sun: null,
};

export const DEFAULT_CALENDAR: LocationCalendar = {
  timezone: DEFAULT_TIMEZONE,
  businessHours: DEFAULT_BUSINESS_HOURS,
  holidays: [],
};

const HOUR_MS = 3_600_000;
const MINUTE_MS = 60_000;
/** Search horizon: a calendar with no open day in this many days is treated as closed. */
const MAX_DAYS = 400;

const TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$|^24:00$/;

export function isValidTime(value: string): boolean {
  return TIME_PATTERN.test(value);
}

export function isValidTimezone(timezone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone });
    return true;
  } catch {
    return false;
  }
}

/** `HH:mm` → minutes after midnight. */
export function parseTime(value: string): number {
  if (!isValidTime(value)) throw new Error(`Invalid time "${value}" (use HH:mm)`);
  const [h, m] = value.split(':').map(Number);
  return h * 60 + m;
}

const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(timezone: string): Intl.DateTimeFormat {
  let f = formatters.get(timezone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    formatters.set(timezone, f);
  }
  return f;
}

interface WallTime {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

function wallTime(instant: Date, timezone: string): WallTime {
  const parts: Record<string, number> = {};
  for (const p of formatter(timezone).formatToParts(instant))
    if (p.type !== 'literal') parts[p.type] = Number(p.value);
  return {
    year: parts.year,
    month: parts.month,
    day: parts.day,
    hour: parts.hour === 24 ? 0 : parts.hour,
    minute: parts.minute,
    second: parts.second,
  };
}

/** Offset of `timezone` from UTC at `instant`, in ms (IST = +19 800 000). */
function offsetMs(instant: number, timezone: string): number {
  const whole = Math.floor(instant / 1000) * 1000;
  const w = wallTime(new Date(whole), timezone);
  return Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second) - whole;
}

/** Local calendar date `YYYY-MM-DD` of an instant in `timezone`. */
export function localDate(instant: Date, timezone: string): string {
  const w = wallTime(instant, timezone);
  return `${w.year}-${String(w.month).padStart(2, '0')}-${String(w.day).padStart(2, '0')}`;
}

/** The instant of a local wall time (`date` + minutes after midnight) in `timezone`. */
export function zonedTime(date: string, minutes: number, timezone: string): Date {
  const [y, m, d] = date.split('-').map(Number);
  const guess = Date.UTC(y, m - 1, d, 0, minutes);
  const first = offsetMs(guess - offsetMs(guess, timezone), timezone);
  return new Date(guess - first);
}

export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** ISO weekday of a local date: 1 = Monday … 7 = Sunday. */
export function isoWeekday(date: string): number {
  const [y, m, d] = date.split('-').map(Number);
  const day = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return day === 0 ? 7 : day;
}

function isHoliday(date: string, calendar: LocationCalendar): boolean {
  return calendar.holidays.includes(date);
}

/** Open window of a local date in minutes, or null when closed (holiday, closed weekday). */
function windowOf(date: string, calendar: LocationCalendar): [number, number] | null {
  if (isHoliday(date, calendar)) return null;
  if (!calendar.businessHours) return [0, 24 * 60];
  const hours = calendar.businessHours[DAY_KEYS[isoWeekday(date) - 1]];
  if (!hours) return null;
  const open = parseTime(hours[0]);
  const close = parseTime(hours[1]);
  return close > open ? [open, close] : null;
}

function hasAnyOpenDay(calendar: LocationCalendar): boolean {
  if (!calendar.businessHours) return true;
  return DAY_KEYS.some((key) => {
    const hours = calendar.businessHours?.[key];
    return !!hours && parseTime(hours[1]) > parseTime(hours[0]);
  });
}

/**
 * `start` + `hours` counted only inside business hours, skipping closed days and holidays.
 * Zero hours returns `start` when open, else the next opening. A calendar with no open day
 * falls back to wall-clock hours.
 */
export function addBusinessHours(start: Date, hours: number, calendar: LocationCalendar): Date {
  if (!hasAnyOpenDay(calendar)) return new Date(start.getTime() + hours * HOUR_MS);
  let remaining = Math.round(hours * 60) * MINUTE_MS;
  let cursor = start.getTime();
  let date = localDate(start, calendar.timezone);
  for (let i = 0; i < MAX_DAYS; i++, date = addDays(date, 1)) {
    const window = windowOf(date, calendar);
    if (!window) continue;
    const open = zonedTime(date, window[0], calendar.timezone).getTime();
    const close = zonedTime(date, window[1], calendar.timezone).getTime();
    const from = Math.max(cursor, open);
    if (from >= close) continue;
    if (remaining <= close - from) return new Date(from + remaining);
    remaining -= close - from;
    cursor = close;
  }
  return new Date(start.getTime() + hours * HOUR_MS);
}

/** Cut-off instants on one local date (none on holidays), earliest first. */
function cutoffsOn(date: string, cutoffs: Cutoff[], calendar: LocationCalendar): number[] {
  if (isHoliday(date, calendar)) return [];
  const weekday = isoWeekday(date);
  return cutoffs
    .filter((c) => c.days.includes(weekday))
    .map((c) => zonedTime(date, parseTime(c.cutoffTime), calendar.timezone).getTime())
    .sort((a, b) => a - b);
}

/** First pickup cut-off strictly after `after` (holidays skipped); null when none in range. */
export function nextCutoff(
  after: Date,
  cutoffs: Cutoff[],
  calendar: LocationCalendar,
): Date | null {
  if (!cutoffs.some((c) => c.days.length)) return null;
  let date = localDate(after, calendar.timezone);
  for (let i = 0; i < 60; i++, date = addDays(date, 1)) {
    const hit = cutoffsOn(date, cutoffs, calendar).find((t) => t > after.getTime());
    if (hit !== undefined) return new Date(hit);
  }
  return null;
}

/** Latest cut-off in (`after`, `notLaterThan`]; null when there is none. */
export function lastCutoffBefore(
  after: Date,
  notLaterThan: Date,
  cutoffs: Cutoff[],
  calendar: LocationCalendar,
): Date | null {
  if (notLaterThan.getTime() <= after.getTime()) return null;
  const first = localDate(after, calendar.timezone);
  let date = localDate(notLaterThan, calendar.timezone);
  for (let i = 0; i < MAX_DAYS && date >= first; i++, date = addDays(date, -1)) {
    const hits = cutoffsOn(date, cutoffs, calendar).filter(
      (t) => t > after.getTime() && t <= notLaterThan.getTime(),
    );
    if (hits.length) return new Date(hits[hits.length - 1]);
  }
  return null;
}

export interface OrderSlaInput {
  orderDate: Date;
  /** When the order was confirmed; null while it is not. */
  confirmedAt: Date | null;
  confirmHours: number;
  /** Count the confirm SLA in business hours (default true). */
  confirmBusinessHoursOnly?: boolean;
  /** Ship SLA; without it ship_by is simply the next cut-off after confirmation. */
  shipHours?: number | null;
  shipBusinessHoursOnly?: boolean;
  calendar: LocationCalendar;
  /** Cut-offs that apply to the order's location and courier. */
  cutoffs: Cutoff[];
  /** Courier TAT for the zone; null = no promise. */
  tatDays: number | null;
  promiseBufferDays?: number;
}

export interface OrderSla {
  processBy: Date;
  shipBy: Date | null;
  /** Local date `YYYY-MM-DD` in the location's timezone. */
  promisedDeliveryDate: string | null;
}

function addHours(start: Date, hours: number, businessOnly: boolean, cal: LocationCalendar): Date {
  return businessOnly
    ? addBusinessHours(start, hours, cal)
    : new Date(start.getTime() + hours * HOUR_MS);
}

/** process_by, ship_by and the promised delivery date of one order (see file header). */
export function computeOrderSla(input: OrderSlaInput): OrderSla {
  const { calendar } = input;
  const processBy = addHours(
    input.orderDate,
    input.confirmHours,
    input.confirmBusinessHoursOnly ?? true,
    calendar,
  );
  if (!input.confirmedAt) return { processBy, shipBy: null, promisedDeliveryDate: null };

  const confirmedAt = input.confirmedAt;
  const deadline =
    input.shipHours != null
      ? addHours(confirmedAt, input.shipHours, input.shipBusinessHoursOnly ?? true, calendar)
      : null;
  let shipBy: Date | null = null;
  if (input.cutoffs.length) {
    shipBy =
      (deadline && lastCutoffBefore(confirmedAt, deadline, input.cutoffs, calendar)) ??
      nextCutoff(confirmedAt, input.cutoffs, calendar);
  }
  shipBy = shipBy ?? deadline ?? confirmedAt;

  const promisedDeliveryDate =
    input.tatDays === null
      ? null
      : addDays(
          localDate(shipBy, calendar.timezone),
          input.tatDays + (input.promiseBufferDays ?? 0),
        );
  return { processBy, shipBy, promisedDeliveryDate };
}

export const SLA_KINDS = ['confirm', 'ship', 'pickup', 'deliver', 'ndr_response'] as const;
export type SlaKind = (typeof SLA_KINDS)[number];

export interface SlaDefinitionLike {
  channel: string | null;
  locationId: string | null;
  kind: SlaKind;
  hours: number;
  businessHoursOnly: boolean;
}

/**
 * The definition that applies to an order: channel + location > channel > location > a
 * definition for every channel and location. Null means use the settings default.
 */
export function pickSlaDefinition<T extends SlaDefinitionLike>(
  definitions: T[],
  facts: { kind: SlaKind; channel: string | null; locationId: string | null },
): T | null {
  let best: T | null = null;
  let bestScore = -1;
  for (const d of definitions) {
    if (d.kind !== facts.kind) continue;
    if (d.channel !== null && d.channel !== facts.channel) continue;
    if (d.locationId !== null && d.locationId !== facts.locationId) continue;
    const score = (d.channel !== null ? 2 : 0) + (d.locationId !== null ? 1 : 0);
    if (score > bestScore) {
      best = d;
      bestScore = score;
    }
  }
  return best;
}

/**
 * Cut-offs that apply for a courier: that courier's own when it has any, else the ones for any
 * courier. Without a courier, the any-courier cut-offs (or all of them when none is generic).
 */
export function cutoffsForCourier<T extends Cutoff & { courierAccountId: string | null }>(
  cutoffs: T[],
  courierAccountId: string | null,
): T[] {
  const generic = cutoffs.filter((c) => c.courierAccountId === null);
  if (courierAccountId) {
    const own = cutoffs.filter((c) => c.courierAccountId === courierAccountId);
    return own.length ? own : generic;
  }
  return generic.length ? generic : cutoffs;
}
