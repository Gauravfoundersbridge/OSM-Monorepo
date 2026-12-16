/** "98765 43210" → "98******10" (§14: phones are masked in lists). Already-masked values pass. */
export function maskPhone(phone: string | null | undefined): string {
  if (!phone) return '—';
  if (/[*•]/.test(phone)) return phone;
  const digits = phone.replace(/\D/g, '').slice(-10);
  return digits.length < 4 ? phone : `${digits.slice(0, 2)}******${digits.slice(-2)}`;
}

/** Time left until `deadline` as "5h left" / "2d left", or "3h late" when breached. */
export function slaText(
  deadline: string | null | undefined,
): { text: string; late: boolean } | null {
  if (!deadline) return null;
  const ms = new Date(deadline).getTime() - Date.now();
  const late = ms < 0;
  const hours = Math.abs(ms) / 3600_000;
  const span =
    hours >= 48
      ? `${Math.round(hours / 24)}d`
      : hours >= 1
        ? `${Math.round(hours)}h`
        : `${Math.max(1, Math.round(hours * 60))}m`;
  return { text: late ? `${span} late` : `${span} left`, late };
}

export const formatDateTime = (iso: string | null | undefined): string =>
  iso
    ? new Date(iso).toLocaleString('en-IN', {
        day: 'numeric',
        month: 'short',
        hour: 'numeric',
        minute: '2-digit',
      })
    : '—';

export const formatDate = (iso: string | null | undefined): string =>
  iso
    ? new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
    : '—';

/** "3 h ago" style relative time for "time in status" and "Updated". */
export function ago(iso: string | null | undefined): string {
  if (!iso) return '—';
  const minutes = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} h ago`;
  return `${Math.round(hours / 24)} d ago`;
}
