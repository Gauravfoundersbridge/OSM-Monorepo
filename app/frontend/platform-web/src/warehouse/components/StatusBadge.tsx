import { humanise, STATUS_TONES, Tone } from './kit-utils';

export function StatusBadge({
  status,
  label,
  tone,
}: {
  status: string;
  label?: string;
  tone?: Tone;
}): JSX.Element {
  return (
    <span className={`wms-badge tone-${tone ?? STATUS_TONES[status] ?? 'grey'}`}>
      {label ?? humanise(status)}
    </span>
  );
}

/** Expiry chip: red expired, orange ≤ 30 days, yellow ≤ 90 days, otherwise neutral. */
export function ExpiryBadge({
  expiresOn,
  today = new Date(),
}: {
  expiresOn: string;
  today?: Date;
}): JSX.Element {
  const days = Math.floor((new Date(expiresOn).getTime() - today.getTime()) / 86_400_000);
  if (days < 0) return <StatusBadge status="expired" tone="red" label={`Expired ${-days}d ago`} />;
  if (days <= 30) return <StatusBadge status="expiry" tone="orange" label={`${days}d left`} />;
  if (days <= 90) return <StatusBadge status="expiry" tone="amber" label={`${days}d left`} />;
  return <StatusBadge status="expiry" tone="grey" label={`${days}d left`} />;
}
