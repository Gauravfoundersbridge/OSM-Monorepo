/** Case age, e.g. `5 h` or `3 d 4 h`. */
export function ageText(hours: number | null | undefined): string {
  if (hours == null || !Number.isFinite(hours)) return '—';
  if (hours < 1) return '<1 h';
  if (hours < 48) return `${Math.round(hours)} h`;
  return `${Math.floor(hours / 24)} d ${Math.round(hours % 24)} h`;
}

export function deadlineText(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return '—';
  const mins = Math.round((Date.parse(iso) - now) / 60000);
  if (!Number.isFinite(mins)) return '—';
  if (mins <= 0) return 'passed';
  return mins < 60 ? `${mins} min left` : `${Math.floor(mins / 60)} h ${mins % 60} min left`;
}
