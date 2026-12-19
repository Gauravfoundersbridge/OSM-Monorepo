import type { CountPlanSchedule, CountPlanScope } from '../../api/types';

/** Sub-navigation shared by the count screens (task.md §10 Counts). */
export const COUNTS_TABS = [
  { to: 'plans', label: 'Count plans' },
  { to: 'tasks', label: 'Count tasks' },
  { to: 'variances', label: 'Variances' },
  { to: 'history', label: 'Count history' },
] as const;

export const WEEKDAYS = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
];

/** "Weekly on Monday", "Monthly on day 5", "Once", "Daily". */
export function scheduleText(s: CountPlanSchedule): string {
  if (s.frequency === 'weekly') return `Weekly on ${WEEKDAYS[s.dayOfWeek ?? 1]}`;
  if (s.frequency === 'monthly') return `Monthly on day ${s.dayOfMonth ?? 1}`;
  return s.frequency === 'daily' ? 'Daily' : 'Once';
}

/** Plain-English summary of a plan's bin scope. */
export function scopeText(scope: CountPlanScope, zoneCodes: Record<string, string> = {}): string {
  const parts: string[] = [];
  if (scope.zoneIds?.length)
    parts.push(`Zones ${scope.zoneIds.map((z) => zoneCodes[z] ?? z.slice(0, 8)).join(', ')}`);
  if (scope.binIds?.length) parts.push(`${scope.binIds.length} chosen bin(s)`);
  if (scope.skuIds?.length) parts.push(`${scope.skuIds.length} SKU(s)`);
  if (scope.abcClasses?.length) parts.push(`ABC class ${scope.abcClasses.join(', ')}`);
  if (scope.notCountedForDays) parts.push(`not counted for ${scope.notCountedForDays} days`);
  if (scope.onlyWithStock !== false) parts.push('bins with stock only');
  return parts.length ? parts.join(' · ') : 'Whole warehouse';
}

/** Variance "+3" / "−2" / "0"; null (hidden) → "—". */
export function signed(value: number | null | undefined): string {
  if (value === null || value === undefined) return '—';
  if (value > 0) return `+${value.toLocaleString('en-IN')}`;
  if (value < 0) return `−${Math.abs(value).toLocaleString('en-IN')}`;
  return '0';
}
