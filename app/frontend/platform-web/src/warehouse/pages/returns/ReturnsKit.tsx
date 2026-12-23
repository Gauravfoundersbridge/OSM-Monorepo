import { NavLink } from 'react-router-dom';
import type { ReturnDisposition, ReturnGrade } from '../../api/types';
import { StatusBadge, Tone } from '../../components';
import { DISPOSITION_LABELS, RETURNS_TABS, SOURCE_LABELS } from './returns-utils';

export function ReturnsNav(): JSX.Element {
  return (
    <nav className="wms-subnav" aria-label="Returns">
      {RETURNS_TABS.map((t) => (
        <NavLink key={t.to} to={`/warehouse/returns/${t.to}`}>
          {t.label}
        </NavLink>
      ))}
    </nav>
  );
}

const GRADE_TONES: Record<ReturnGrade, Tone> = {
  A: 'green',
  B: 'amber',
  C: 'red',
  D: 'orange',
  E: 'purple',
};

export function GradeBadge({ grade }: { grade: ReturnGrade | null }): JSX.Element {
  if (!grade) return <span className="wms-muted">Not graded</span>;
  return (
    <StatusBadge status={`grade-${grade}`} tone={GRADE_TONES[grade]} label={`Grade ${grade}`} />
  );
}

const DISPOSITION_TONES: Record<ReturnDisposition, Tone> = {
  restock: 'green',
  refurbish: 'amber',
  damaged: 'red',
  claim: 'orange',
  quarantine: 'purple',
};

export function DispositionBadge({
  disposition,
}: {
  disposition: ReturnDisposition | null;
}): JSX.Element {
  if (!disposition) return <span className="wms-muted">—</span>;
  return (
    <StatusBadge
      status={disposition}
      tone={DISPOSITION_TONES[disposition]}
      label={DISPOSITION_LABELS[disposition]}
    />
  );
}

export function SourceBadge({ kind }: { kind: string }): JSX.Element {
  const tone: Tone = kind === 'rto' ? 'teal' : kind === 'unexpected' ? 'red' : 'blue';
  return <StatusBadge status={kind} tone={tone} label={SOURCE_LABELS[kind] ?? kind} />;
}
