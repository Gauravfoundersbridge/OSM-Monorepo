import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { SqlRow } from '../common/sql-row';
import {
  REFUND_STATUSES,
  RefundAction,
  RefundReason,
  RefundSource,
  RefundStatus,
  approvalsRequired,
  availableActions,
  defaultRefundSource,
  refundMachine,
  transition,
} from '@oms/oms-domain';
import { DataSource, EntityManager } from 'typeorm';
import { Customer } from '../customers/entities/customer.entity';
import { CustomerCreditEntry } from '../customers/entities/customer-v2.entities';
import { Order } from '../orders/entities/order.entity';
import { addOutboxEvent } from '../outbox/outbox';
import { ReturnRecord } from '../returns/returns.entities';
import { lockReturn, transitionReturn } from '../returns/return-status';
import { OrderSettingsService } from '../settings/order-settings.service';
import { isMarketplaceChannel } from '../tracking/notifications/notification-policy';
import { PaymentGatewayRegistry } from './payment-gateway';
import {
  Refund,
  RefundApproval,
  RefundBankDetails,
  RefundEvent,
  RefundEventKind,
} from './refunds.entities';

export interface RefundActor {
  source: 'user' | 'system';
  by: string | null;
  requestId?: string | null;
}

export const SYSTEM_ACTOR: RefundActor = { source: 'system', by: null };
export const AGGREGATE_REFUND = 'refund';

/** Order statuses in which COD money has been collected. */
const COLLECTED = ['delivered', 'returned', 'completed'];
/** Return statuses at or after receipt: a return refund may run (§10). */
const RETURN_RECEIVED = [
  'received',
  'qc_passed',
  'qc_failed',
  'refund_pending',
  'refunded',
  'closed',
];
/** Refund statuses that count against what is still refundable. */
const COUNTED = ['pending_approval', 'approved', 'processing', 'completed', 'failed'];

export interface CreateRefundInput {
  orderId: string;
  returnId?: string | null;
  source?: RefundSource;
  amountPaise: number;
  reason: RefundReason;
  note?: string | null;
  bankDetails?: RefundBankDetails | null;
}

export interface RefundRow {
  id: string;
  refundNo: string;
  orderId: string;
  orderNo: string;
  returnId: string | null;
  returnNo: string | null;
  channel: string;
  customerName: string;
  source: RefundSource;
  amountPaise: number;
  reason: RefundReason;
  status: RefundStatus;
  approvalsRequired: number;
  approvalsGiven: number;
  requestedBy: string | null;
  gatewayRefundId: string | null;
  utr: string | null;
  failureReason: string | null;
  createdAt: Date;
  executedAt: Date | null;
  completedAt: Date | null;
  ageHours: number;
}

export interface RefundRecordView extends RefundRow {
  note: string | null;
  gateway: string | null;
  bankDetails: { accountName: string; accountNumberMasked: string; ifsc: string } | null;
  attempts: number;
  booksCreditNoteId: string | null;
  reconSettlementRef: string | null;
  customerId: string | null;
  version: number;
  approvals: { decision: string; by: string; note: string | null; at: Date }[];
  timeline: { kind: string; summary: string; at: Date; by: string | null }[];
  actions: {
    action: RefundAction | 'mark_completed';
    label: string;
    enabled: boolean;
    reason?: string;
  }[];
}

export interface RefundListQuery {
  tab?: string;
  source?: string;
  reason?: string;
  minPaise?: string | number;
  maxPaise?: string | number;
  from?: string;
  to?: string;
  q?: string;
  limit?: string | number;
  cursor?: string;
}

const maskAccount = (n: string) => (n.length <= 4 ? '••••' : `••••${n.slice(-4)}`);

/**
 * Refunds (Phase 7, Build Spec 1 §7.4, §10; design note 08): records with an approval trail by
 * amount, execution per source (gateway adapter, bank transfer for the Books payment run, store
 * credit ledger, marketplace recorded), and the return follow-up (refund_pending → refunded).
 */
@Injectable()
export class RefundsService {
  private readonly logger = new Logger(RefundsService.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly settings: OrderSettingsService,
    private readonly gateways: PaymentGatewayRegistry,
  ) {}

  // ---------------------------------------------------------------- create

  async create(organisationId: string, input: CreateRefundInput, actor: RefundActor) {
    const id = await this.dataSource.transaction((manager) =>
      this.createInTransaction(manager, organisationId, input, actor),
    );
    await this.afterChange(organisationId, id, actor);
    return this.record(organisationId, id);
  }

  /**
   * Creates a refund inside the caller's transaction (returns, cancellations). Call
   * `afterChange` once the transaction commits so an auto-approved refund executes.
   */
  async createInTransaction(
    manager: EntityManager,
    organisationId: string,
    input: CreateRefundInput,
    actor: RefundActor,
  ): Promise<string> {
    if (!Number.isInteger(input.amountPaise) || input.amountPaise <= 0)
      throw new BadRequestException('amountPaise must be a whole number above 0.');
    const order = await manager
      .getRepository(Order)
      .createQueryBuilder('o')
      .setLock('pessimistic_write')
      .where('o.id = :id AND o.organisation_id = :organisationId', {
        id: input.orderId,
        organisationId,
      })
      .getOne();
    if (!order) throw new NotFoundException(`Order ${input.orderId} not found`);

    let ret: ReturnRecord | null = null;
    if (input.returnId) {
      ret = await manager.findOneBy(ReturnRecord, { id: input.returnId, organisationId });
      if (!ret || ret.orderId !== order.id)
        throw new UnprocessableEntityException('The return does not belong to this order.');
    }

    const refundable = await this.refundableFor(manager, order);
    if (input.amountPaise > refundable)
      throw new UnprocessableEntityException(
        `Only ₹${(refundable / 100).toFixed(2)} can still be refunded on order ${order.orderNo}.`,
      );

    const marketplace = isMarketplaceChannel(order.channel);
    const source =
      input.source ?? defaultRefundSource({ marketplace, paymentMode: order.paymentMode });
    if (marketplace && source !== 'marketplace')
      throw new UnprocessableEntityException(
        'Marketplace orders are refunded by the marketplace; record the refund with source "marketplace".',
      );
    if (source === 'store_credit' && !order.customerPartyId)
      throw new UnprocessableEntityException(
        'Store credit needs a customer on the order; this order has none.',
      );
    if (source === 'gateway' && order.paidPaise <= 0)
      throw new UnprocessableEntityException(
        'Nothing was paid online on this order; refund by bank transfer or store credit.',
      );

    const settings = (await this.settings.get(organisationId)).refunds;
    const needed = approvalsRequired(input.amountPaise, settings);
    const [{ no }] = await manager.query(`SELECT nextval('refund_no_seq')::text AS no`);
    const inserted = await manager.insert(Refund, {
      organisationId,
      refundNo: `RFD-${no}`,
      orderId: order.id,
      returnId: ret?.id ?? null,
      customerId: order.customerPartyId,
      source,
      amountPaise: input.amountPaise,
      reason: input.reason,
      note: input.note ?? null,
      requestedBy: actor.by,
      approvalsRequired: needed,
      status: needed === 0 ? 'approved' : 'pending_approval',
      gateway: source === 'gateway' ? 'sandbox' : null,
      bankDetails: input.bankDetails ?? null,
    });
    const refundId = inserted.identifiers[0].id as string;
    const refund = await manager.findOneByOrFail(Refund, { id: refundId });
    await this.event(
      manager,
      refund,
      'requested',
      `Refund of ${rupees(refund.amountPaise)} requested (${source})`,
      actor,
      {
        reason: input.reason,
        approvalsRequired: needed,
      },
    );
    await this.outbox(manager, refund, 'requested', actor);
    if (needed === 0) {
      await this.event(
        manager,
        refund,
        'approval',
        'Approved automatically (within the limit)',
        SYSTEM_ACTOR,
      );
      await this.outbox(manager, refund, 'approved', actor);
    }

    if (ret) {
      await manager.update(ReturnRecord, { id: ret.id }, { refundId });
      const locked = await lockReturn(manager, organisationId, ret.id);
      if (locked && ['received', 'qc_passed', 'qc_failed'].includes(locked.status))
        await transitionReturn(manager, locked, 'request_refund', {
          actor: { source: actor.source, by: actor.by, requestId: actor.requestId },
          summary: `Refund ${refund.refundNo} started`,
          changes: { refundId },
          data: { refundId, amountPaise: refund.amountPaise },
        });
    }
    return refundId;
  }

  /** Paid or collected on the order, less refunds that are not rejected. */
  async refundableFor(manager: EntityManager, order: Order): Promise<number> {
    const base = isMarketplaceChannel(order.channel)
      ? order.totalPaise
      : order.paidPaise + (COLLECTED.includes(order.status) ? order.codToCollectPaise : 0);
    const [{ refunded }] = await manager.query(
      `SELECT coalesce(sum(amount_paise), 0)::bigint AS refunded FROM refunds
        WHERE order_id = $1 AND status = ANY($2)`,
      [order.id, COUNTED],
    );
    return Math.max(base - Number(refunded), 0);
  }

  // ---------------------------------------------------------------- approvals

  async approve(organisationId: string, id: string, note: string | undefined, actor: RefundActor) {
    await this.dataSource.transaction(async (manager) => {
      const refund = await this.lock(manager, organisationId, id);
      if (refund.status !== 'pending_approval')
        throw new ConflictException(
          `Refund ${refund.refundNo} is ${refund.status}; nothing to approve.`,
        );
      const by = actor.by ?? 'desk';
      if (refund.requestedBy && refund.requestedBy === by && refund.approvalsRequired > 1)
        throw new ConflictException(
          'The person who requested a refund this large cannot approve it.',
        );
      const existing = await manager.findOneBy(RefundApproval, { refundId: refund.id, by });
      if (existing) throw new ConflictException(`${by} has already decided on this refund.`);
      await manager.insert(RefundApproval, {
        organisationId,
        refundId: refund.id,
        decision: 'approved',
        by,
        note: note ?? null,
      });
      const given = await manager.countBy(RefundApproval, {
        refundId: refund.id,
        decision: 'approved',
      });
      const complete = given >= refund.approvalsRequired;
      await this.event(
        manager,
        refund,
        'approval',
        complete
          ? `Approved by ${by}`
          : `Approved by ${by} (${given} of ${refund.approvalsRequired}; needs another approver)`,
        actor,
        { note: note ?? null, given, required: refund.approvalsRequired },
      );
      if (complete) {
        await this.move(manager, refund, 'approve', actor);
        await this.outbox(manager, refund, 'approved', actor);
      }
    });
    await this.afterChange(organisationId, id, actor);
    return this.record(organisationId, id);
  }

  async reject(organisationId: string, id: string, reason: string, actor: RefundActor) {
    if (!reason?.trim()) throw new BadRequestException('A reason is required to reject a refund.');
    await this.dataSource.transaction(async (manager) => {
      const refund = await this.lock(manager, organisationId, id);
      const by = actor.by ?? 'desk';
      await this.move(manager, refund, 'reject', actor, reason, { failureReason: reason });
      await manager
        .insert(RefundApproval, {
          organisationId,
          refundId: refund.id,
          decision: 'rejected',
          by,
          note: reason,
        })
        .catch(() => undefined);
      await this.event(manager, refund, 'rejected', `Rejected by ${by}: ${reason}`, actor);
      await this.outbox(manager, refund, 'rejected', actor, { reason });
    });
    return this.record(organisationId, id);
  }

  async bulkApprove(organisationId: string, ids: string[], actor: RefundActor) {
    if (!Array.isArray(ids) || ids.length === 0 || ids.length > 200)
      throw new BadRequestException('Send 1 to 200 refund ids.');
    const results: { id: string; ok: boolean; error?: string }[] = [];
    for (const id of ids) {
      try {
        const refund = await this.dataSource
          .getRepository(Refund)
          .findOneBy({ id, organisationId });
        if (!refund) throw new NotFoundException('Not found');
        if (refund.approvalsRequired > 1)
          throw new ConflictException('Needs two approvers; approve it from its record.');
        await this.approve(organisationId, id, undefined, actor);
        results.push({ id, ok: true });
      } catch (error) {
        results.push({ id, ok: false, error: (error as Error).message });
      }
    }
    return { results, approved: results.filter((r) => r.ok).length };
  }

  // ---------------------------------------------------------------- execution

  /** Runs after a commit: executes a refund that is approved and allowed to run. */
  async afterChange(organisationId: string, id: string, actor: RefundActor): Promise<void> {
    const refund = await this.dataSource.getRepository(Refund).findOneBy({ id, organisationId });
    if (!refund || refund.status !== 'approved') return;
    const blocked = await this.executionBlock(refund);
    if (blocked) return;
    await this.execute(organisationId, id, actor).catch((error: Error) =>
      this.logger.warn(`Refund ${refund.refundNo} did not execute: ${error.message}`),
    );
  }

  /** §10: a return refund never runs before the return is received, unless refund on pickup applies. */
  private async executionBlock(refund: Refund): Promise<string | null> {
    if (!refund.returnId) return null;
    const ret = await this.dataSource
      .getRepository(ReturnRecord)
      .findOneBy({ id: refund.returnId });
    if (!ret || RETURN_RECEIVED.includes(ret.status)) return null;
    const settings = (await this.settings.get(refund.organisationId)).returns;
    if (settings.refundOnPickup && ['picked_up', 'in_transit'].includes(ret.status)) {
      const [trusted] = await this.dataSource.query(
        `SELECT 1 FROM customers WHERE id = $1 AND 'trusted' = ANY(tags)`,
        [refund.customerId],
      );
      if (trusted) return null;
    }
    return `Return ${ret.returnNo} has not been received yet.`;
  }

  async execute(organisationId: string, id: string, actor: RefundActor) {
    const pre = await this.load(organisationId, id);
    const blocked = await this.executionBlock(pre);
    if (blocked) throw new ConflictException(blocked);
    if (pre.source === 'bank_transfer' && !pre.bankDetails)
      throw new UnprocessableEntityException(
        'Add the customer’s bank details before executing a bank transfer refund.',
      );

    // Step 1: move to processing and count the attempt (committed before calling the gateway).
    const refund = await this.dataSource.transaction(async (manager) => {
      const r = await this.lock(manager, organisationId, id);
      const action: RefundAction = r.status === 'failed' ? 'retry' : 'execute';
      await this.move(manager, r, action, actor, undefined, {
        executedAt: new Date(),
        attempts: r.attempts + 1,
        failureReason: null,
      });
      await this.event(
        manager,
        r,
        action === 'retry' ? 'retry' : 'executed',
        `Sent for ${label(r.source)}`,
        actor,
      );
      return r;
    });

    // Step 2: per source.
    if (refund.source === 'gateway') {
      const order = await this.dataSource
        .getRepository(Order)
        .findOneByOrFail({ id: refund.orderId });
      const result = await this.gateways
        .get(refund.gateway)
        .initiateRefund({
          refundNo: refund.refundNo,
          gatewayPaymentId: order.gatewayPaymentId,
          amountPaise: refund.amountPaise,
          orderNo: order.orderNo,
        })
        .catch((error: Error) => ({ ok: false as const, error: error.message }));
      if (!result.ok) await this.fail(organisationId, id, result.error, actor);
      else {
        await this.dataSource
          .getRepository(Refund)
          .update({ id }, { gatewayRefundId: result.gatewayRefundId });
        if (result.status === 'completed')
          await this.complete(organisationId, id, { reference: result.gatewayRefundId }, actor);
      }
    } else if (refund.source === 'store_credit') {
      await this.complete(organisationId, id, {}, actor);
    }
    // bank_transfer: waits in the payment-run export until marked paid.
    // marketplace: recorded; completed when the platform reports it (P10) or by the desk.
    return this.record(organisationId, id);
  }

  async retry(organisationId: string, id: string, actor: RefundActor) {
    const refund = await this.load(organisationId, id);
    if (refund.status !== 'failed')
      throw new ConflictException(
        `Refund ${refund.refundNo} is ${refund.status}; only failed refunds are retried.`,
      );
    return this.execute(organisationId, id, actor);
  }

  async markCompleted(
    organisationId: string,
    id: string,
    body: { utr?: string; reference?: string },
    actor: RefundActor,
  ) {
    const refund = await this.load(organisationId, id);
    if (refund.source === 'gateway')
      throw new ConflictException('Gateway refunds complete when the gateway confirms them.');
    if (refund.source === 'bank_transfer' && !body.utr?.trim())
      throw new BadRequestException('Enter the bank UTR for this transfer.');
    await this.complete(organisationId, id, body, actor);
    return this.record(organisationId, id);
  }

  async updateBankDetails(organisationId: string, id: string, details: RefundBankDetails) {
    const refund = await this.load(organisationId, id);
    if (refund.source !== 'bank_transfer')
      throw new ConflictException('Bank details apply to bank transfer refunds only.');
    if (['completed', 'rejected'].includes(refund.status))
      throw new ConflictException(`Refund ${refund.refundNo} is ${refund.status}.`);
    await this.dataSource.getRepository(Refund).update({ id }, { bankDetails: details });
    return this.record(organisationId, id);
  }

  private async complete(
    organisationId: string,
    id: string,
    body: { utr?: string; reference?: string },
    actor: RefundActor,
  ) {
    await this.dataSource.transaction(async (manager) => {
      const refund = await this.lock(manager, organisationId, id);
      await this.move(manager, refund, 'complete', actor, undefined, {
        completedAt: new Date(),
        utr: body.utr?.trim() || refund.utr,
        gatewayRefundId:
          refund.source === 'marketplace' && body.reference
            ? body.reference
            : refund.gatewayRefundId,
      });
      if (refund.source === 'store_credit') await this.credit(manager, refund, actor);
      await this.event(
        manager,
        refund,
        'completed',
        refund.source === 'store_credit'
          ? `${rupees(refund.amountPaise)} added to the customer’s store credit`
          : `Refund completed${body.utr ? ` (UTR ${body.utr})` : body.reference ? ` (${body.reference})` : ''}`,
        actor,
      );
      await this.outbox(manager, refund, 'completed', actor, {
        utr: body.utr ?? null,
        gatewayRefundId: refund.gatewayRefundId,
      });
      await this.syncOrderPayment(manager, refund);
      if (refund.returnId) {
        const ret = await lockReturn(manager, organisationId, refund.returnId);
        if (ret?.status === 'refund_pending')
          await transitionReturn(manager, ret, 'refund', {
            actor: { source: actor.source, by: actor.by, requestId: actor.requestId },
            summary: `Refunded ${rupees(refund.amountPaise)} (${refund.refundNo})`,
            data: { refundId: refund.id },
          });
      }
    });
  }

  private async fail(organisationId: string, id: string, reason: string, actor: RefundActor) {
    await this.dataSource.transaction(async (manager) => {
      const refund = await this.lock(manager, organisationId, id);
      await this.move(manager, refund, 'fail', actor, reason, { failureReason: reason });
      await this.event(manager, refund, 'failed', `Failed: ${reason}`, actor);
      await this.outbox(manager, refund, 'failed', actor, { reason });
    });
  }

  private async credit(manager: EntityManager, refund: Refund, actor: RefundActor) {
    if (!refund.customerId) throw new UnprocessableEntityException('No customer for store credit.');
    await manager.insert(CustomerCreditEntry, {
      organisationId: refund.organisationId,
      customerId: refund.customerId,
      amountPaise: refund.amountPaise,
      kind: 'refund',
      refundId: refund.id,
      orderId: refund.orderId,
      note: `Refund ${refund.refundNo}`,
      by: actor.by,
    });
    await manager
      .createQueryBuilder()
      .update(Customer)
      .set({ creditBalancePaise: () => `credit_balance_paise + ${Number(refund.amountPaise)}` })
      .where('id = :id', { id: refund.customerId })
      .execute();
  }

  /** Marks the order refunded once completed refunds cover everything paid. */
  private async syncOrderPayment(manager: EntityManager, refund: Refund) {
    await manager.query(
      `UPDATE orders o SET payment_status = 'refunded', updated_at = now()
        WHERE o.id = $1 AND o.paid_paise > 0
          AND (SELECT coalesce(sum(amount_paise), 0) FROM refunds
                WHERE order_id = o.id AND status = 'completed') >= o.paid_paise`,
      [refund.orderId],
    );
  }

  // ---------------------------------------------------------------- read

  async list(organisationId: string, query: RefundListQuery) {
    const tab = query.tab ?? 'pending_approval';
    if (tab !== 'all' && !(REFUND_STATUSES as readonly string[]).includes(tab))
      throw new BadRequestException(`tab must be one of all, ${REFUND_STATUSES.join(', ')}`);
    const limit = Math.min(Math.max(Number(query.limit) || 50, 1), 200);
    const where: string[] = ['r.organisation_id = $1'];
    const params: unknown[] = [organisationId];
    const add = (sql: string, value: unknown) => {
      params.push(value);
      where.push(sql.replace(/\?/g, `$${params.length}`));
    };
    if (query.source) add('r.source = ?', query.source);
    if (query.reason) add('r.reason = ?', query.reason);
    if (query.minPaise !== undefined && query.minPaise !== '')
      add('r.amount_paise >= ?', Number(query.minPaise));
    if (query.maxPaise !== undefined && query.maxPaise !== '')
      add('r.amount_paise <= ?', Number(query.maxPaise));
    if (query.from) add('r.created_at >= ?::date', query.from);
    if (query.to) add(`r.created_at < ?::date + interval '1 day'`, query.to);
    if (query.q?.trim())
      add(
        '(r.refund_no ILIKE ? OR o.order_no ILIKE ? OR rt.return_no ILIKE ?)',
        `%${query.q.trim()}%`,
      );
    const base = where.join(' AND ');
    const tabWhere = tab === 'all' ? 'TRUE' : `r.status = '${tab}'`;
    const offset = decodeOffset(query.cursor);
    const from = `FROM refunds r JOIN orders o ON o.id = r.order_id LEFT JOIN returns rt ON rt.id = r.return_id`;
    const [ids, totals, facets] = await Promise.all([
      this.dataSource.query<{ id: string }[]>(
        `SELECT r.id ${from} WHERE ${base} AND ${tabWhere}
          ORDER BY r.created_at DESC, r.id DESC LIMIT ${limit + 1} OFFSET ${offset}`,
        params,
      ),
      this.dataSource.query<{ n: number; amount: string }[]>(
        `SELECT count(*)::int AS n, coalesce(sum(r.amount_paise), 0)::bigint AS amount ${from} WHERE ${base} AND ${tabWhere}`,
        params,
      ),
      this.dataSource.query<{ status: string; n: number }[]>(
        `SELECT r.status, count(*)::int AS n ${from} WHERE ${base} GROUP BY r.status`,
        params,
      ),
    ]);
    const tabCounts: Record<string, number> = Object.fromEntries(
      REFUND_STATUSES.map((s) => [s, 0]),
    );
    for (const f of facets) tabCounts[f.status] = f.n;
    tabCounts.all = Object.values(tabCounts).reduce((a, b) => a + b, 0);
    return {
      items: await this.rows(
        organisationId,
        ids.slice(0, limit).map((r) => r.id),
      ),
      nextCursor: ids.length > limit ? encodeOffset(offset + limit) : null,
      total: totals[0]?.n ?? 0,
      totalAmountPaise: Number(totals[0]?.amount ?? 0),
      facets: { tab: tabCounts },
    };
  }

  async forOrder(organisationId: string, orderId: string): Promise<RefundRow[]> {
    const order = await this.dataSource
      .getRepository(Order)
      .findOneBy({ id: orderId, organisationId });
    if (!order) throw new NotFoundException(`Order ${orderId} not found`);
    const ids = await this.dataSource.query<{ id: string }[]>(
      `SELECT id FROM refunds WHERE organisation_id = $1 AND order_id = $2 ORDER BY created_at DESC`,
      [organisationId, orderId],
    );
    return this.rows(
      organisationId,
      ids.map((r) => r.id),
    );
  }

  async record(organisationId: string, id: string): Promise<RefundRecordView> {
    const [row] = await this.rows(organisationId, [id]);
    if (!row) throw new NotFoundException(`Refund ${id} not found`);
    const refund = await this.load(organisationId, id);
    const [approvals, timeline] = await Promise.all([
      this.dataSource
        .getRepository(RefundApproval)
        .find({ where: { refundId: id }, order: { at: 'ASC' } }),
      this.dataSource
        .getRepository(RefundEvent)
        .find({ where: { refundId: id }, order: { at: 'ASC' } }),
    ]);
    const blocked = refund.status === 'approved' ? await this.executionBlock(refund) : null;
    const actions: RefundRecordView['actions'] = availableActions(refundMachine, refund.status, {})
      .filter((a) => a.action !== 'complete' && a.action !== 'fail')
      .map((a) =>
        a.action === 'execute' && blocked ? { ...a, enabled: false, reason: blocked } : a,
      );
    if (refund.status === 'processing' && refund.source !== 'gateway')
      actions.push({
        action: 'mark_completed',
        label: refund.source === 'bank_transfer' ? 'Mark paid' : 'Mark completed',
        enabled: true,
      });
    return {
      ...row,
      note: refund.note,
      gateway: refund.gateway,
      bankDetails: refund.bankDetails
        ? {
            accountName: refund.bankDetails.accountName,
            accountNumberMasked: maskAccount(refund.bankDetails.accountNumber),
            ifsc: refund.bankDetails.ifsc,
          }
        : null,
      attempts: refund.attempts,
      booksCreditNoteId: refund.booksCreditNoteId,
      reconSettlementRef: refund.reconSettlementRef,
      customerId: refund.customerId,
      version: refund.version,
      approvals: approvals.map((a) => ({ decision: a.decision, by: a.by, note: a.note, at: a.at })),
      timeline: timeline.map((e) => ({ kind: e.kind, summary: e.summary, at: e.at, by: e.by })),
      actions,
    };
  }

  private async rows(organisationId: string, ids: string[]): Promise<RefundRow[]> {
    if (!ids.length) return [];
    const raw = await this.dataSource.query(
      `SELECT r.*, o.order_no, o.channel, o.customer_name, rt.return_no,
              (SELECT count(*)::int FROM refund_approvals a WHERE a.refund_id = r.id AND a.decision = 'approved') AS approvals_given
         FROM refunds r JOIN orders o ON o.id = r.order_id LEFT JOIN returns rt ON rt.id = r.return_id
        WHERE r.organisation_id = $1 AND r.id = ANY($2)`,
      [organisationId, ids],
    );
    const byId = new Map<string, RefundRow>(
      raw.map((r: SqlRow) => [
        r.id,
        {
          id: r.id,
          refundNo: r.refund_no,
          orderId: r.order_id,
          orderNo: r.order_no,
          returnId: r.return_id,
          returnNo: r.return_no,
          channel: r.channel,
          customerName: r.customer_name,
          source: r.source,
          amountPaise: Number(r.amount_paise),
          reason: r.reason,
          status: r.status,
          approvalsRequired: r.approvals_required,
          approvalsGiven: r.approvals_given,
          requestedBy: r.requested_by,
          gatewayRefundId: r.gateway_refund_id,
          utr: r.utr,
          failureReason: r.failure_reason,
          createdAt: r.created_at,
          executedAt: r.executed_at,
          completedAt: r.completed_at,
          ageHours: Math.floor((Date.now() - new Date(r.created_at).getTime()) / 3_600_000),
        } satisfies RefundRow,
      ]),
    );
    return ids.map((id) => byId.get(id)).filter((r): r is RefundRow => !!r);
  }

  /** CSV for the Books payment run: bank transfers waiting to be paid (§7.4). */
  async bankTransferExport(organisationId: string): Promise<string> {
    const rows = await this.dataSource.query(
      `SELECT r.refund_no, o.order_no, r.amount_paise, r.bank_details, o.customer_name, r.created_at
         FROM refunds r JOIN orders o ON o.id = r.order_id
        WHERE r.organisation_id = $1 AND r.source = 'bank_transfer' AND r.status = 'processing'
        ORDER BY r.created_at`,
      [organisationId],
    );
    const esc = (v: unknown) => {
      const s = String(v ?? '');
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const lines = [
      'refund_no,order_no,amount_inr,account_name,account_number,ifsc,upi_id,customer_name,requested_at',
      ...rows.map((r: SqlRow) =>
        [
          r.refund_no,
          r.order_no,
          (Number(r.amount_paise) / 100).toFixed(2),
          r.bank_details?.accountName,
          r.bank_details?.accountNumber,
          r.bank_details?.ifsc,
          r.bank_details?.upiId,
          r.customer_name,
          new Date(r.created_at).toISOString(),
        ]
          .map(esc)
          .join(','),
      ),
    ];
    return lines.join('\n') + '\n';
  }

  async summary(organisationId: string) {
    const rows = await this.dataSource.query(
      `SELECT status, count(*)::int AS n, coalesce(sum(amount_paise), 0)::bigint AS amount
         FROM refunds WHERE organisation_id = $1 GROUP BY status`,
      [organisationId],
    );
    return Object.fromEntries(
      REFUND_STATUSES.map((s) => {
        const r = rows.find((x: { status: string }) => x.status === s);
        return [s, { count: r?.n ?? 0, amountPaise: Number(r?.amount ?? 0) }];
      }),
    );
  }

  /** `books.credit_note.posted` consumer (roadmap step 3 wiring). */
  async linkCreditNote(organisationId: string, id: string, creditNoteId: string) {
    await this.load(organisationId, id);
    await this.dataSource
      .getRepository(Refund)
      .update({ id, organisationId }, { booksCreditNoteId: creditNoteId });
  }

  // ---------------------------------------------------------------- helpers

  private async move(
    manager: EntityManager,
    refund: Refund,
    action: RefundAction,
    actor: RefundActor,
    reason?: string,
    changes: Partial<Refund> = {},
  ) {
    const result = transition(refundMachine, refund.status, action, {}, reason);
    if (!result.ok) throw new ConflictException(result.reason);
    const version = refund.version + 1;
    const updated = await manager.update(
      Refund,
      { id: refund.id, version: refund.version },
      { ...changes, status: result.to, version },
    );
    if (!updated.affected)
      throw new ConflictException('The refund changed meanwhile; reload and try again.');
    Object.assign(refund, changes, { status: result.to, version });
    void actor;
  }

  private async event(
    manager: EntityManager,
    refund: Refund,
    kind: RefundEventKind,
    summary: string,
    actor: RefundActor,
    data: Record<string, unknown> = {},
  ) {
    await manager.insert(RefundEvent, {
      organisationId: refund.organisationId,
      refundId: refund.id,
      kind,
      summary,
      data: { source: actor.source, ...data },
      by: actor.by,
    });
  }

  private async outbox(
    manager: EntityManager,
    refund: Refund,
    event: 'requested' | 'approved' | 'rejected' | 'completed' | 'failed',
    actor: RefundActor,
    extra: Record<string, unknown> = {},
  ) {
    await addOutboxEvent(manager, {
      organisationId: refund.organisationId,
      eventType: `oms.refund.${event}`,
      aggregateType: AGGREGATE_REFUND,
      aggregateId: refund.id,
      requestId: actor.requestId ?? null,
      payload: {
        refundId: refund.id,
        refundNo: refund.refundNo,
        orderId: refund.orderId,
        returnId: refund.returnId,
        source: refund.source,
        amountPaise: refund.amountPaise,
        reason: refund.reason,
        status: refund.status,
        gatewayRefundId: refund.gatewayRefundId,
        ...extra,
      },
    });
  }

  private async load(organisationId: string, id: string): Promise<Refund> {
    const refund = await this.dataSource.getRepository(Refund).findOneBy({ id, organisationId });
    if (!refund) throw new NotFoundException(`Refund ${id} not found`);
    return refund;
  }

  private async lock(manager: EntityManager, organisationId: string, id: string): Promise<Refund> {
    const refund = await manager
      .getRepository(Refund)
      .createQueryBuilder('r')
      .setLock('pessimistic_write')
      .where('r.id = :id AND r.organisation_id = :organisationId', { id, organisationId })
      .getOne();
    if (!refund) throw new NotFoundException(`Refund ${id} not found`);
    return refund;
  }
}

const rupees = (paise: number) =>
  `₹${(paise / 100).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`;
const label = (source: RefundSource) =>
  ({
    gateway: 'gateway refund',
    bank_transfer: 'bank transfer (payment run)',
    store_credit: 'store credit',
    marketplace: 'marketplace refund',
  })[source];
const encodeOffset = (n: number) => Buffer.from(String(n)).toString('base64url');
const decodeOffset = (cursor?: string) =>
  cursor ? Math.max(0, Number(Buffer.from(cursor, 'base64url').toString()) || 0) : 0;
