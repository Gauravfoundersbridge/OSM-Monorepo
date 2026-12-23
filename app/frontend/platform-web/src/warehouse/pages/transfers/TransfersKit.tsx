import { NavLink } from 'react-router-dom';
import type { Transfer } from '../../api/types';
import { StatusBadge } from '../../components';
import { P9Status } from '../P9Kit';

const TABS = [
  { to: '', label: 'STNs' },
  { to: '/new', label: 'New STN' },
  { to: '/in-transit', label: 'In transit' },
  { to: '/receive', label: 'Receive transfer' },
];

export function TransfersNav(): JSX.Element {
  return (
    <nav className="wms-subnav" aria-label="Transfers">
      {TABS.map((t) => (
        <NavLink key={t.to} to={`/warehouse/transfers${t.to}`} end>
          {t.label}
        </NavLink>
      ))}
    </nav>
  );
}

/** STN status plus the overdue flag (in transit beyond expected days + 3, task.md §7.8). */
export function TransferStatus({ transfer }: { transfer: Transfer }): JSX.Element {
  return (
    <>
      <P9Status status={transfer.status} />
      {transfer.overdue && (
        <>
          {' '}
          <StatusBadge status="overdue" tone="red" label="Overdue" />
        </>
      )}
    </>
  );
}
