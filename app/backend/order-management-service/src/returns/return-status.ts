import { ConflictException } from '@nestjs/common';
import { ReturnAction, ReturnStatus, returnMachine, transition } from '@oms/oms-domain';
import { EntityManager } from 'typeorm';
import { QueryDeepPartialEntity } from 'typeorm/query-builder/QueryPartialEntity';
import { addOutboxEvent } from '../outbox/outbox';
import { ReturnEvent, ReturnEventKind, ReturnRecord } from './returns.entities';

/**
 * Return status helper (design note 08). Every return status change goes through
 * `transitionReturn`: new status + timeline row + `oms.return.<event>` outbox event in the
 * caller's transaction. Used by returns, refunds and the reverse-shipment hook, so none of them
 * depends on another's service.
 */

export interface ReturnActor {
  source: 'user' | 'system' | 'customer' | 'courier' | 'wms';
  by?: string | null;
  requestId?: string | null;
}

export const AGGREGATE_RETURN = 'return';

/** §12 names: oms.return.requested, approved, … (statuses without their own event map to `updated`). */
const EVENT_FOR_STATUS: Partial<Record<ReturnStatus, string>> = {
  approved: 'approved',
  rejected: 'rejected',
  pickup_scheduled: 'pickup_scheduled',
  picked_up: 'picked_up',
  in_transit: 'in_transit',
  received: 'received',
  qc_passed: 'graded',
  qc_failed: 'graded',
  refund_pending: 'refund_pending',
  refunded: 'refunded',
  closed: 'closed',
};

export function returnEventType(to: ReturnStatus): string {
  return `oms.return.${EVENT_FOR_STATUS[to] ?? 'updated'}`;
}

export interface ReturnTransitionInput {
  actor: ReturnActor;
  reason?: string;
  summary?: string;
  changes?: QueryDeepPartialEntity<ReturnRecord>;
  data?: Record<string, unknown>;
}

export async function transitionReturn(
  manager: EntityManager,
  ret: ReturnRecord,
  action: ReturnAction,
  input: ReturnTransitionInput,
): Promise<{ from: ReturnStatus; to: ReturnStatus; version: number }> {
  const result = transition(returnMachine, ret.status, action, {}, input.reason);
  if (!result.ok) throw new ConflictException(result.reason);
  const version = ret.version + 1;
  const final = result.to === 'closed' || result.to === 'rejected';
  const updated = await manager.update(
    ReturnRecord,
    { id: ret.id, organisationId: ret.organisationId, version: ret.version },
    {
      ...input.changes,
      status: result.to,
      version,
      ...(final ? { closedAt: new Date() } : {}),
    },
  );
  if (!updated.affected)
    throw new ConflictException('The return changed meanwhile; reload and try again.');
  ret.status = result.to;
  ret.version = version;

  const label = returnMachine.transitions.find((t) => t.action === action)?.label ?? action;
  await addReturnEvent(manager, ret, 'status', input.summary ?? label, input.actor, {
    from: result.from,
    to: result.to,
    action,
    reason: input.reason ?? null,
    ...input.data,
  });
  await addOutboxEvent(manager, {
    organisationId: ret.organisationId,
    eventType: returnEventType(result.to),
    aggregateType: AGGREGATE_RETURN,
    aggregateId: ret.id,
    requestId: input.actor.requestId,
    payload: {
      returnId: ret.id,
      returnNo: ret.returnNo,
      orderId: ret.orderId,
      channel: ret.channel,
      source: ret.source,
      from: result.from,
      to: result.to,
      action,
      reason: input.reason ?? null,
      reverseAwb: ret.reverseAwb,
      refundProposalPaise: ret.refundProposalPaise,
      version,
    },
  });
  return { from: result.from, to: result.to, version };
}

export async function addReturnEvent(
  manager: EntityManager,
  ret: Pick<ReturnRecord, 'id' | 'organisationId'>,
  kind: ReturnEventKind,
  summary: string,
  actor: ReturnActor,
  data: Record<string, unknown> = {},
): Promise<void> {
  await manager.insert(ReturnEvent, {
    organisationId: ret.organisationId,
    returnId: ret.id,
    kind,
    summary,
    data: { source: actor.source, ...data },
    by: actor.by ?? null,
  });
}

/** Locks a return row for update inside a transaction. */
export async function lockReturn(
  manager: EntityManager,
  organisationId: string,
  id: string,
): Promise<ReturnRecord | null> {
  return manager
    .getRepository(ReturnRecord)
    .createQueryBuilder('r')
    .setLock('pessimistic_write')
    .where('r.id = :id AND r.organisation_id = :organisationId', { id, organisationId })
    .getOne();
}
