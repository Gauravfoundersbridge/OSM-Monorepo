import { Badge, BadgeTone } from '../../shared/ui';
import { Journal, PeriodStatus, RecurringStatus } from '../types';

export function JournalStatusBadge({
  journal,
}: {
  journal: Pick<Journal, 'status' | 'isLatePosting'>;
}): JSX.Element {
  const tone: BadgeTone =
    journal.status === 'posted' ? 'success' : journal.status === 'reversed' ? 'danger' : 'neutral';
  return (
    <>
      <Badge tone={tone}>
        {journal.status === 'posted'
          ? 'Posted'
          : journal.status === 'reversed'
            ? 'Reversed'
            : 'Draft'}
      </Badge>
      {journal.isLatePosting && (
        <>
          {' '}
          <Badge tone="warning">Late</Badge>
        </>
      )}
    </>
  );
}

const PERIOD: Record<PeriodStatus, [string, BadgeTone]> = {
  open: ['Open', 'success'],
  soft_closed: ['Soft-closed', 'warning'],
  locked: ['Locked', 'danger'],
};

export function PeriodBadge({ status }: { status: PeriodStatus }): JSX.Element {
  const [label, tone] = PERIOD[status];
  return <Badge tone={tone}>{label}</Badge>;
}

const RECURRING: Record<RecurringStatus, [string, BadgeTone]> = {
  active: ['Active', 'success'],
  paused: ['Paused', 'warning'],
  stopped: ['Stopped', 'neutral'],
  completed: ['Completed', 'info'],
};

export function RecurringBadge({ status }: { status: RecurringStatus }): JSX.Element {
  const [label, tone] = RECURRING[status];
  return <Badge tone={tone}>{label}</Badge>;
}
