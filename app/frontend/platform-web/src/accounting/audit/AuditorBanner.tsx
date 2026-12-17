import { useAsync } from '../../shared/useAsync';
import { formatDate } from '../../shared/format';
import { myAudit } from './auditApi';
import { setViewAsAuditor, viewAsAuditor } from './viewAs';

/** Shown while trying Books as an auditor (local development): who, which year, and a way back. */
export function AuditorBanner(): JSX.Element | null {
  const email = viewAsAuditor();
  const me = useAsync(() => (email ? myAudit() : Promise.resolve(null)), `audit-me|${email ?? ''}`);
  if (!email) return null;
  const years = (me.data?.engagements ?? [])
    .map((e) => `${formatDate(e.yearFrom)} to ${formatDate(e.yearTo)}`)
    .join(', ');
  return (
    <div className="notice warning auditor-banner">
      <span>
        Viewing as auditor <strong>{email}</strong>
        {years
          ? ` · read-only, ${years}. In reports choose Custom dates inside that year.`
          : ' · no active audit access.'}
      </span>
      <button
        type="button"
        className="link"
        onClick={() => {
          setViewAsAuditor(null);
          window.location.assign('/accounting/audit');
        }}
      >
        Stop viewing as auditor
      </button>
    </div>
  );
}
