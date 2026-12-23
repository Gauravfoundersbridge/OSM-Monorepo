import { useState } from 'react';
import { NavLink } from 'react-router-dom';
import { useApproveVarianceMutation, useRejectVarianceMutation } from '../../api/warehouseApi';
import { useToast } from '../../components';
import { resultError } from '../outbound/outbound-utils';
import { ActionError, ReasonDialog } from '../P9Kit';
import { COUNTS_TABS } from './counts-utils';

export function CountsNav(): JSX.Element {
  return (
    <nav className="wms-subnav" aria-label="Counts">
      {COUNTS_TABS.map((t) => (
        <NavLink key={t.to} to={`/warehouse/counts/${t.to}`}>
          {t.label}
        </NavLink>
      ))}
    </nav>
  );
}

/**
 * Approve (posts an `adjust_count` adjustment) or reject a pending variance. When the server
 * says this user cannot approve it (role limit, own count), the refusal is shown instead.
 */
export function VarianceActions({
  taskId,
  lineId,
  label,
  canApprove = true,
  refusal,
}: {
  taskId: string;
  lineId: string;
  label: string;
  canApprove?: boolean;
  refusal?: string | null;
}): JSX.Element {
  const toast = useToast();
  const [approve, approving] = useApproveVarianceMutation();
  const [reject, rejecting] = useRejectVarianceMutation();
  const [dialog, setDialog] = useState<'approve' | 'reject' | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  if (!canApprove)
    return <span className="wms-muted">{refusal ?? 'You cannot approve this variance.'}</span>;

  const confirm = async (note: string): Promise<void> => {
    const result =
      dialog === 'approve'
        ? await approve({ id: taskId, lineId, ...(note ? { note } : {}) })
        : await reject({ id: taskId, lineId, note });
    const err = resultError(result);
    setFailure(err);
    if (!err) {
      toast(
        dialog === 'approve' ? `${label}: variance approved and posted` : `${label}: rejected`,
        'success',
      );
      setDialog(null);
    }
  };

  return (
    <>
      <button type="button" className="wms-btn primary" onClick={() => setDialog('approve')}>
        Approve
      </button>{' '}
      <button type="button" className="wms-btn" onClick={() => setDialog('reject')}>
        Reject
      </button>
      {failure && !dialog && <ActionError message={failure} />}
      {dialog && (
        <ReasonDialog
          title={dialog === 'approve' ? `Approve variance: ${label}` : `Reject variance: ${label}`}
          message={
            dialog === 'approve'
              ? 'Approving posts a count adjustment for the difference.'
              : 'Rejecting leaves stock as it is.'
          }
          label="Note"
          optional={dialog === 'approve'}
          confirmLabel={dialog === 'approve' ? 'Approve and post' : 'Reject'}
          danger={dialog === 'reject'}
          busy={approving.isLoading || rejecting.isLoading}
          failure={failure}
          onConfirm={(note) => void confirm(note)}
          onClose={() => {
            setDialog(null);
            setFailure(null);
          }}
        />
      )}
    </>
  );
}

/** Says whether expected quantities are hidden (blind count) or shown. */
export function BlindNote({ hidden }: { hidden: boolean }): JSX.Element {
  return hidden ? (
    <p className="wms-muted" role="note">
      Blind count: expected quantities are hidden. Count everything in the bin.
    </p>
  ) : (
    <p className="wms-muted" role="note">
      Expected quantities are shown.
    </p>
  );
}
