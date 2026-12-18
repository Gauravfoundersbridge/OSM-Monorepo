import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { SqlRow } from '../common/sql-row';
import { DataSource, EntityManager } from 'typeorm';
import { addOutboxEvent } from '../outbox/outbox';
import { isMarketplaceChannel } from '../tracking/notifications/notification-policy';
import {
  CustomerCreditEntry,
  CustomerEvent,
  CustomerEventKind,
  CustomerMergeRequest,
} from './entities/customer-v2.entities';
import { Customer } from './entities/customer.entity';

export interface CustomerActor {
  source: 'user' | 'system';
  by: string;
  requestId?: string | null;
}

export interface CustomerPatch {
  displayName?: string;
  tags?: string[];
  notes?: string | null;
  whatsappConsent?: boolean | null;
  emailConsent?: boolean | null;
}

/**
 * Address quality 0–100 (§7.5 "addresses with quality score"). A plain heuristic until the
 * risk engine (P9) scores addresses: complete line, landmark, valid pincode in the master, city
 * and state present.
 */
export function addressQuality(
  address: {
    line1?: string;
    line2?: string;
    landmark?: string;
    city?: string;
    state?: string;
    pincode?: string;
  },
  pincodeKnown: boolean,
): number {
  let score = 0;
  const line1 = (address.line1 ?? '').trim();
  if (line1.length >= 10) score += 25;
  if (/\d/.test(line1)) score += 10; // a house / flat number
  if ((address.line2 ?? '').trim().length >= 3) score += 10;
  if ((address.landmark ?? '').trim().length >= 3) score += 10;
  if (/^[1-9]\d{5}$/.test(address.pincode ?? '')) score += 15;
  if (pincodeKnown) score += 15;
  if ((address.city ?? '').trim() && (address.state ?? '').trim()) score += 15;
  return Math.min(score, 100);
}

/**
 * Customers v2 writes (Phase 7, Build Spec 1 §7.5; design note 08): profile, consent, tags, notes,
 * blocklist, audited reveal, addresses, returns, store-credit ledger and maker-checker merge.
 */
@Injectable()
export class CustomerProfileService {
  constructor(private readonly dataSource: DataSource) {}

  async patch(
    organisationId: string,
    id: string,
    patch: CustomerPatch,
    expectedVersion: number | null,
    actor: CustomerActor,
  ) {
    await this.dataSource.transaction(async (manager) => {
      const c = await this.lock(manager, organisationId, id);
      if (expectedVersion !== null && c.version !== expectedVersion)
        throw new ConflictException(
          `The customer changed meanwhile (version ${c.version}); reload and try again.`,
        );
      const changes: Partial<Customer> = {};
      const events: [CustomerEventKind, string][] = [];
      if (patch.displayName !== undefined && patch.displayName.trim() !== c.displayName) {
        changes.displayName = patch.displayName.trim().slice(0, 255);
        events.push(['profile', `Name changed to ${changes.displayName}`]);
      }
      if (patch.tags !== undefined) {
        changes.tags = [...new Set(patch.tags.map((t) => t.trim()).filter(Boolean))];
        events.push(['tags', `Tags: ${changes.tags.join(', ') || 'none'}`]);
      }
      if (patch.notes !== undefined) {
        changes.notes = patch.notes;
        events.push(['note', 'Notes updated']);
      }
      if (patch.whatsappConsent !== undefined || patch.emailConsent !== undefined) {
        if (patch.whatsappConsent !== undefined) changes.whatsappConsent = patch.whatsappConsent;
        if (patch.emailConsent !== undefined) changes.emailConsent = patch.emailConsent;
        changes.consentUpdatedAt = new Date();
        events.push([
          'consent',
          `Consent: WhatsApp ${fmtConsent(patch.whatsappConsent ?? c.whatsappConsent)}, email ${fmtConsent(patch.emailConsent ?? c.emailConsent)}`,
        ]);
      }
      if (!events.length) return;
      await manager.update(
        Customer,
        { id },
        { ...changes, updatedBy: actor.by, version: c.version + 1 },
      );
      for (const [kind, summary] of events) await this.event(manager, c, kind, summary, actor);
      await this.outbox(manager, c, 'updated', actor, { fields: Object.keys(changes) });
    });
  }

  async block(
    organisationId: string,
    id: string,
    scope: 'cod' | 'all',
    reason: string,
    actor: CustomerActor,
  ) {
    if (!reason?.trim()) throw new BadRequestException('Give a reason for the blocklist.');
    await this.dataSource.transaction(async (manager) => {
      const c = await this.lock(manager, organisationId, id);
      await manager.update(
        Customer,
        { id },
        {
          blocked: true,
          blockScope: scope,
          blockReason: reason,
          blockedAt: new Date(),
          blockedBy: actor.by,
          version: c.version + 1,
        },
      );
      await this.event(
        manager,
        c,
        'block',
        `Blocklisted (${scope === 'all' ? 'all orders' : 'COD only'}): ${reason}`,
        actor,
        { scope },
      );
      await this.outbox(manager, c, 'blocked', actor, { scope, reason });
    });
  }

  async unblock(
    organisationId: string,
    id: string,
    reason: string | undefined,
    actor: CustomerActor,
  ) {
    await this.dataSource.transaction(async (manager) => {
      const c = await this.lock(manager, organisationId, id);
      if (!c.blocked) throw new ConflictException('The customer is not blocklisted.');
      await manager.update(
        Customer,
        { id },
        {
          blocked: false,
          blockScope: null,
          blockReason: null,
          blockedAt: null,
          blockedBy: null,
          version: c.version + 1,
        },
      );
      await this.event(
        manager,
        c,
        'unblock',
        `Removed from the blocklist${reason ? `: ${reason}` : ''}`,
        actor,
      );
      await this.outbox(manager, c, 'updated', actor, { fields: ['blocked'] });
    });
  }

  /**
   * Shows the full phone or email once, and records who looked and why (§14 PII audit). Identities
   * are stored hashed, so the value comes from the customer's latest own-channel order.
   * Marketplace customers have nothing to reveal (platform policy, §7.5).
   */
  async reveal(
    organisationId: string,
    id: string,
    field: 'phone' | 'email',
    reason: string,
    actor: CustomerActor,
  ) {
    if (!reason?.trim())
      throw new BadRequestException('Say why you need the full value; it is audited.');
    const c = await this.load(organisationId, id);
    const orders = await this.dataSource.query(
      `SELECT channel, customer_phone, customer_email FROM orders
        WHERE organisation_id = $1 AND customer_party_id = $2 ORDER BY order_date DESC LIMIT 20`,
      [organisationId, id],
    );
    const own = orders.find((o: SqlRow) => !isMarketplaceChannel(o.channel));
    if (!own)
      throw new ForbiddenException(
        'Marketplace customers arrive masked; there is nothing to reveal.',
      );
    const value = field === 'phone' ? own.customer_phone : own.customer_email;
    if (!value) throw new NotFoundException(`No ${field} on file.`);
    await this.event(this.dataSource.manager, c, 'reveal', `Revealed ${field}: ${reason}`, actor, {
      field,
      reason,
    });
    return { field, value };
  }

  async addresses(organisationId: string, id: string) {
    await this.load(organisationId, id);
    const rows = await this.dataSource.query(
      `SELECT DISTINCT ON (lower(o.shipping_address->>'line1'), o.shipping_address->>'pincode')
              o.shipping_address AS address, o.order_date, o.channel,
              (SELECT count(*)::int FROM orders o2 WHERE o2.customer_party_id = o.customer_party_id
                  AND o2.shipping_address->>'pincode' = o.shipping_address->>'pincode') AS orders,
              EXISTS (SELECT 1 FROM pincodes p WHERE p.pincode = o.shipping_address->>'pincode') AS known,
              (SELECT count(DISTINCT courier_account_id)::int FROM serviceability s
                WHERE s.organisation_id = o.organisation_id AND s.pincode = o.shipping_address->>'pincode') AS couriers,
              EXISTS (SELECT 1 FROM serviceability s WHERE s.organisation_id = o.organisation_id
                       AND s.pincode = o.shipping_address->>'pincode' AND s.cod) AS cod
         FROM orders o WHERE o.organisation_id = $1 AND o.customer_party_id = $2
        ORDER BY lower(o.shipping_address->>'line1'), o.shipping_address->>'pincode', o.order_date DESC`,
      [organisationId, id],
    );
    return rows
      .map((r: SqlRow) => ({
        line1Masked: maskLine(r.address?.line1 ?? ''),
        city: r.address?.city ?? '',
        state: r.address?.state ?? '',
        pincode: r.address?.pincode ?? '',
        lastUsedAt: r.order_date,
        orders: r.orders,
        marketplace: isMarketplaceChannel(r.channel),
        qualityScore: addressQuality(r.address ?? {}, r.known),
        serviceable: r.couriers > 0,
        serviceableCouriers: r.couriers,
        codAvailable: r.cod,
      }))
      .sort(
        (a: SqlRow, b: SqlRow) =>
          new Date(b.lastUsedAt).getTime() - new Date(a.lastUsedAt).getTime(),
      );
  }

  async orders(organisationId: string, id: string, limit = 50) {
    await this.load(organisationId, id);
    return this.dataSource
      .query(
        `SELECT o.id, o.order_no AS "orderNo", o.channel, o.order_date AS "orderDate", o.status,
              o.payment_mode AS "paymentMode", o.total_paise::bigint::text AS "totalPaise"
         FROM orders o WHERE o.organisation_id = $1 AND o.customer_party_id = $2
        ORDER BY o.order_date DESC LIMIT $3`,
        [organisationId, id, Math.min(Math.max(limit, 1), 200)],
      )
      .then((rows) => rows.map((r: SqlRow) => ({ ...r, totalPaise: Number(r.totalPaise) })));
  }

  async returns(organisationId: string, id: string) {
    await this.load(organisationId, id);
    return this.dataSource
      .query(
        `SELECT r.id, r.return_no AS "returnNo", o.order_no AS "orderNo", r.status, r.reason_code AS "reasonCode",
              r.created_at AS "requestedAt", r.refund_proposal_paise::bigint::text AS "refundProposalPaise"
         FROM returns r JOIN orders o ON o.id = r.order_id
        WHERE r.organisation_id = $1 AND o.customer_party_id = $2 ORDER BY r.created_at DESC LIMIT 100`,
        [organisationId, id],
      )
      .then((rows) =>
        rows.map((r: SqlRow) => ({ ...r, refundProposalPaise: Number(r.refundProposalPaise) })),
      );
  }

  async rto(organisationId: string, id: string) {
    await this.load(organisationId, id);
    return this.dataSource.query(
      `SELECT c.id, o.order_no AS "orderNo", c.awb, c.reason, c.initiated_at AS "initiatedAt",
              c.delivered_at AS "deliveredAt", c.received_at AS "receivedAt", c.disposition
         FROM rto_cases c JOIN orders o ON o.id = c.order_id
        WHERE c.organisation_id = $1 AND o.customer_party_id = $2 ORDER BY c.initiated_at DESC LIMIT 100`,
      [organisationId, id],
    );
  }

  async credit(organisationId: string, id: string) {
    const c = await this.load(organisationId, id);
    const entries = await this.dataSource.getRepository(CustomerCreditEntry).find({
      where: { organisationId, customerId: id },
      order: { at: 'DESC' },
      take: 200,
    });
    return { balancePaise: c.creditBalancePaise, entries };
  }

  async adjustCredit(
    organisationId: string,
    id: string,
    amountPaise: number,
    note: string,
    actor: CustomerActor,
  ) {
    if (!Number.isInteger(amountPaise) || amountPaise === 0)
      throw new BadRequestException('amountPaise must be a whole number, not 0.');
    if (!note?.trim()) throw new BadRequestException('Add a note for the adjustment.');
    await this.dataSource.transaction(async (manager) => {
      const c = await this.lock(manager, organisationId, id);
      if (c.creditBalancePaise + amountPaise < 0)
        throw new ConflictException(
          `The balance is ₹${(c.creditBalancePaise / 100).toFixed(2)}; it cannot go below 0.`,
        );
      await manager.insert(CustomerCreditEntry, {
        organisationId,
        customerId: id,
        amountPaise,
        kind: amountPaise > 0 ? 'adjustment' : 'used',
        note,
        by: actor.by,
      });
      await manager.update(
        Customer,
        { id },
        { creditBalancePaise: c.creditBalancePaise + amountPaise, version: c.version + 1 },
      );
      await this.event(
        manager,
        c,
        'credit',
        `Store credit ${amountPaise > 0 ? '+' : '−'}₹${(Math.abs(amountPaise) / 100).toFixed(2)}: ${note}`,
        actor,
      );
    });
    return this.credit(organisationId, id);
  }

  async timeline(organisationId: string, id: string) {
    await this.load(organisationId, id);
    const events = await this.dataSource.getRepository(CustomerEvent).find({
      where: { organisationId, customerId: id },
      order: { at: 'DESC' },
      take: 200,
    });
    return events.map((e) => ({ kind: e.kind, summary: e.summary, at: e.at, by: e.by }));
  }

  // ---------------------------------------------------------------- merge (maker-checker)

  async requestMerge(
    organisationId: string,
    survivorId: string,
    mergedId: string,
    reason: string | undefined,
    actor: CustomerActor,
  ) {
    if (survivorId === mergedId) throw new BadRequestException('Pick two different customers.');
    const [survivor, merged] = await Promise.all([
      this.load(organisationId, survivorId),
      this.load(organisationId, mergedId),
    ]);
    if (survivor.mergedIntoId || merged.mergedIntoId)
      throw new ConflictException('One of these customers was already merged.');
    const pending = await this.dataSource.getRepository(CustomerMergeRequest).findOne({
      where: [
        { organisationId, survivorId, mergedId, status: 'pending' },
        { organisationId, survivorId: mergedId, mergedId: survivorId, status: 'pending' },
      ],
    });
    if (pending)
      throw new ConflictException('A merge request for these two customers is already waiting.');
    const saved = await this.dataSource.getRepository(CustomerMergeRequest).save({
      organisationId,
      survivorId,
      mergedId,
      reason: reason ?? null,
      status: 'pending',
      requestedBy: actor.by,
    });
    await this.event(
      this.dataSource.manager,
      survivor,
      'merge',
      `Merge requested: ${merged.displayName} into this customer`,
      actor,
      { requestId: saved.id },
    );
    return saved;
  }

  async mergeRequests(organisationId: string, status = 'pending') {
    return this.dataSource
      .query(
        `SELECT m.*, s.display_name AS survivor_name, d.display_name AS merged_name,
              s.orders_count AS survivor_orders, d.orders_count AS merged_orders
         FROM customer_merge_requests m
         JOIN customers s ON s.id = m.survivor_id JOIN customers d ON d.id = m.merged_id
        WHERE m.organisation_id = $1 AND ($2 = 'all' OR m.status = $2)
        ORDER BY m.created_at DESC LIMIT 200`,
        [organisationId, status],
      )
      .then((rows) =>
        rows.map((r: SqlRow) => ({
          id: r.id,
          survivorId: r.survivor_id,
          survivorName: r.survivor_name,
          survivorOrders: r.survivor_orders,
          mergedId: r.merged_id,
          mergedName: r.merged_name,
          mergedOrders: r.merged_orders,
          reason: r.reason,
          status: r.status,
          requestedBy: r.requested_by,
          decidedBy: r.decided_by,
          decidedAt: r.decided_at,
          createdAt: r.created_at,
        })),
      );
  }

  async decideMerge(
    organisationId: string,
    requestId: string,
    approve: boolean,
    actor: CustomerActor,
  ) {
    await this.dataSource.transaction(async (manager) => {
      const req = await manager
        .getRepository(CustomerMergeRequest)
        .createQueryBuilder('m')
        .setLock('pessimistic_write')
        .where('m.id = :requestId AND m.organisation_id = :organisationId', {
          requestId,
          organisationId,
        })
        .getOne();
      if (!req) throw new NotFoundException('Merge request not found.');
      if (req.status !== 'pending')
        throw new ConflictException(`This request is already ${req.status}.`);
      if (req.requestedBy === actor.by)
        throw new ConflictException(
          'Someone other than the requester must approve or reject a merge (maker-checker).',
        );
      await manager.update(
        CustomerMergeRequest,
        { id: req.id },
        { status: approve ? 'approved' : 'rejected', decidedBy: actor.by, decidedAt: new Date() },
      );
      const survivor = await this.lock(manager, organisationId, req.survivorId);
      const merged = await this.lock(manager, organisationId, req.mergedId);
      if (!approve) {
        await this.event(
          manager,
          survivor,
          'merge',
          `Merge with ${merged.displayName} rejected by ${actor.by}`,
          actor,
        );
        return;
      }
      if (survivor.mergedIntoId || merged.mergedIntoId)
        throw new ConflictException('One of these customers was already merged.');
      await manager.query(
        `UPDATE customer_identities SET customer_id = $1 WHERE customer_id = $2`,
        [survivor.id, merged.id],
      );
      await manager.query(`UPDATE orders SET customer_party_id = $1 WHERE customer_party_id = $2`, [
        survivor.id,
        merged.id,
      ]);
      await manager.query(`UPDATE refunds SET customer_id = $1 WHERE customer_id = $2`, [
        survivor.id,
        merged.id,
      ]);
      await manager.query(
        `UPDATE customer_credit_entries SET customer_id = $1 WHERE customer_id = $2`,
        [survivor.id, merged.id],
      );
      const min = (a: Date | null, b: Date | null) => (!a ? b : !b ? a : a < b ? a : b);
      const max = (a: Date | null, b: Date | null) => (!a ? b : !b ? a : a > b ? a : b);
      await manager.update(
        Customer,
        { id: survivor.id },
        {
          ordersCount: survivor.ordersCount + merged.ordersCount,
          lifetimeValuePaise: survivor.lifetimeValuePaise + merged.lifetimeValuePaise,
          rtoCount: survivor.rtoCount + merged.rtoCount,
          returnsCount: survivor.returnsCount + merged.returnsCount,
          creditBalancePaise: survivor.creditBalancePaise + merged.creditBalancePaise,
          firstOrderAt: min(survivor.firstOrderAt, merged.firstOrderAt),
          lastOrderAt: max(survivor.lastOrderAt, merged.lastOrderAt),
          tags: [...new Set([...survivor.tags, ...merged.tags])],
          ...(merged.blocked && !survivor.blocked
            ? {
                blocked: true,
                blockScope: merged.blockScope,
                blockReason: merged.blockReason,
                blockedAt: merged.blockedAt,
                blockedBy: merged.blockedBy,
              }
            : {}),
          version: survivor.version + 1,
        },
      );
      await manager.update(
        Customer,
        { id: merged.id },
        {
          mergedIntoId: survivor.id,
          ordersCount: 0,
          lifetimeValuePaise: 0,
          rtoCount: 0,
          returnsCount: 0,
          creditBalancePaise: 0,
          version: merged.version + 1,
        },
      );
      await this.event(
        manager,
        survivor,
        'merge',
        `${merged.displayName} merged into this customer (approved by ${actor.by})`,
        actor,
        { mergedId: merged.id },
      );
      await this.event(manager, merged, 'merge', `Merged into ${survivor.displayName}`, actor, {
        survivorId: survivor.id,
      });
      await this.outbox(manager, survivor, 'merged', actor, { mergedId: merged.id });
    });
    return (await this.mergeRequests(organisationId, 'all')).find(
      (r: SqlRow) => r.id === requestId,
    );
  }

  // ---------------------------------------------------------------- helpers

  private async event(
    manager: EntityManager,
    c: Pick<Customer, 'id' | 'organisationId'>,
    kind: CustomerEventKind,
    summary: string,
    actor: CustomerActor,
    data: Record<string, unknown> = {},
  ) {
    await manager.insert(CustomerEvent, {
      organisationId: c.organisationId,
      customerId: c.id,
      kind,
      summary,
      data: data as never,
      by: actor.by,
    });
  }

  private async outbox(
    manager: EntityManager,
    c: Pick<Customer, 'id' | 'organisationId'>,
    event: 'updated' | 'blocked' | 'merged',
    actor: CustomerActor,
    payload: Record<string, unknown>,
  ) {
    await addOutboxEvent(manager, {
      organisationId: c.organisationId,
      eventType: `oms.customer.${event}`,
      aggregateType: 'customer',
      aggregateId: c.id,
      requestId: actor.requestId ?? null,
      payload: { customerId: c.id, ...payload },
    });
  }

  private async load(organisationId: string, id: string): Promise<Customer> {
    const c = await this.dataSource.getRepository(Customer).findOneBy({ id, organisationId });
    if (!c) throw new NotFoundException('Customer not found.');
    return c;
  }

  private async lock(
    manager: EntityManager,
    organisationId: string,
    id: string,
  ): Promise<Customer> {
    const c = await manager
      .getRepository(Customer)
      .createQueryBuilder('c')
      .setLock('pessimistic_write')
      .where('c.id = :id AND c.organisation_id = :organisationId', { id, organisationId })
      .getOne();
    if (!c) throw new NotFoundException('Customer not found.');
    return c;
  }
}

const fmtConsent = (v: boolean | null | undefined) =>
  v === true ? 'yes' : v === false ? 'no' : 'not asked';
const maskLine = (line: string) =>
  line.length <= 6 ? '••••' : `${line.slice(0, 4)}${'•'.repeat(6)}`;
