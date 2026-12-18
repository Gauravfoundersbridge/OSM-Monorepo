import { InjectQueue } from '@nestjs/bull';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Queue } from 'bull';
import { randomUUID } from 'node:crypto';
import { DataSource, EntityManager, In, IsNull, Not, Repository } from 'typeorm';
import { QueryDeepPartialEntity } from 'typeorm/query-builder/QueryPartialEntity';
import { CourierAccount } from '../couriers/courier-account.entity';
import { PostalAddress } from '../orders/entities/order.enums';
import { Order } from '../orders/entities/order.entity';
import { ORDER_UPDATED } from '../orders/record/order-record.service';
import { AGGREGATE_ORDER } from '../orders/status/order-status';
import { addOutboxEvent } from '../outbox/outbox';
import { DEFAULT_NDR_SETTINGS, NdrSettings } from '../settings/order-settings.defaults';
import { OrderSettingsService } from '../settings/order-settings.service';
import { Shipment } from '../shipments/entities/shipment.entity';
import {
  AGGREGATE_SHIPMENT,
  ShipmentActor,
  transitionShipment,
} from '../shipments/shipment-status';
import { CourierAdapterRegistry } from '../shipping/adapters/courier-adapter.registry';
import { NdrActionInput, NdrActionResult } from '../shipping/adapters/courier-adapter';
import { isMarketplaceChannel, maskPhone } from '../tracking/notifications/notification-policy';
import { NDR_REASON_LABELS, NdrReason } from '../tracking/status-maps/ndr-reasons';
import {
  AGE_BUCKETS,
  ageBucket,
  AgeBucket,
  automationStep,
  availableNdrActions,
  deadlineAfter,
  isFinalNdr,
  NdrRowAction,
  nextDayIst,
  refusalFor,
} from './ndr-rules';
import {
  NDR_STATUSES,
  NdrAction,
  NdrCase,
  NdrCaseEvent,
  NdrContact,
  NdrCustomerResponse,
  NdrEventKind,
  NdrStatus,
} from './ndr.entities';

export const NDR_PROMPT_TEMPLATE = 'ndr_action_prompt_v1';
export const COURIER_DESK_TEMPLATE = 'courier_ndr_desk_v1';
const MOVING_FOR_RTO = ['picked_up', 'in_transit', 'out_for_delivery', 'ndr'];

export interface NdrActor {
  source: 'user' | 'system' | 'customer' | 'courier';
  by?: string | null;
  requestId?: string | null;
}

export interface NdrScanFacts {
  reasonCode: string | null;
  raw: string | null;
  at: Date;
  location: string | null;
}

export interface NdrCaseRow {
  id: string;
  shipmentId: string;
  orderId: string;
  orderNo: string;
  awb: string | null;
  courierAccountId: string;
  courierName: string;
  attemptNo: number;
  reasonCode: string;
  reasonLabel: string;
  courierReasonRaw: string | null;
  raisedAt: Date;
  lastAttemptAt: Date;
  ageHours: number;
  status: NdrStatus;
  contactStatus: string;
  customerResponse: string | null;
  action: string | null;
  actionSentAt: Date | null;
  actionChannel: string | null;
  courierAck: string | null;
  deadlineAt: Date | null;
  codAmountPaise: number;
  orderValuePaise: number;
  paymentMode: string;
  priority: boolean;
  fakeAttempt: boolean;
  assignedTo: string | null;
  locationId: string | null;
  locationName: string | null;
  destinationPincode: string | null;
  destinationCity: string | null;
  channel: string;
}

export interface NdrCaseRecord extends NdrCaseRow {
  customer: {
    name: string;
    phoneMasked: string | null;
    city: string;
    state: string;
    pincode: string;
  };
  shippingAddress: { line1Masked: string; city: string; state: string; pincode: string };
  responsePayload: Record<string, unknown> | null;
  actionPayload: Record<string, unknown> | null;
  courierReference: string | null;
  outcome: string | null;
  closedAt: Date | null;
  fakeAttemptNote: string | null;
  version: number;
  attempts: {
    attemptNo: number;
    at: Date;
    reasonCode: string;
    reasonLabel: string;
    courierRemark: string | null;
    location: string | null;
  }[];
  contacts: {
    id: string;
    channel: string;
    direction: string;
    template: string | null;
    status: string;
    outcome: string | null;
    body: Record<string, unknown>;
    createdAt: Date;
    createdBy: string | null;
  }[];
  events: {
    id: string;
    kind: string;
    summary: string;
    data: Record<string, unknown>;
    at: Date;
    by: string | null;
  }[];
  availableActions: NdrRowAction[];
}

export interface NdrListQuery {
  tab?: string;
  courierAccountId?: string;
  reason?: string;
  attempt?: string;
  ageBucket?: string;
  responseStatus?: string;
  locationId?: string;
  pincode?: string;
  assignedTo?: string;
  priority?: string | boolean;
  q?: string;
  sort?: string;
  cursor?: string;
  limit?: number;
}

export interface NdrAddressInput {
  name?: string;
  line1: string;
  line2?: string;
  landmark?: string;
  city?: string;
  state?: string;
  pincode: string;
  phone?: string;
}

export interface NdrResponseInput {
  button: 'deliver_tomorrow' | 'change_address' | 'cancel_order';
  date?: string;
  address?: NdrAddressInput;
  text?: string;
}

const CALL_OUTCOMES = [
  'answered_will_accept',
  'answered_reschedule',
  'answered_new_address',
  'answered_cancel',
  'no_answer',
  'switched_off',
  'wrong_number',
] as const;
export type NdrCallOutcome = (typeof CALL_OUTCOMES)[number];
export { CALL_OUTCOMES as NDR_CALL_OUTCOMES };

const reasonLabel = (code: string) =>
  NDR_REASON_LABELS[code as NdrReason] ?? code.replace(/_/g, ' ');
const hoursSince = (at: Date, now = new Date()) =>
  Math.max(0, Math.round(((now.getTime() - new Date(at).getTime()) / 3_600_000) * 10) / 10);
const by = (actor: NdrActor) => actor.by ?? (actor.source === 'user' ? null : actor.source);
const shipActor = (actor: NdrActor): ShipmentActor => ({
  source: actor.source === 'customer' ? 'system' : (actor.source as ShipmentActor['source']),
  by: actor.by ?? null,
  requestId: actor.requestId ?? null,
});
const isoDate = /^\d{4}-\d{2}-\d{2}$/;
const PAGE = 50;

/**
 * NDR management (Build Spec 1 §7.1; design note 07): cases opened from tracking, customer
 * prompt and replies, actions pushed to the courier (API or NDR-desk email) with acknowledgement,
 * the automation rules and the NDR analysis report.
 */
@Injectable()
export class NdrService {
  private readonly logger = new Logger(NdrService.name);

  constructor(
    private readonly dataSource: DataSource,
    @InjectRepository(NdrCase) private readonly cases: Repository<NdrCase>,
    @InjectRepository(NdrContact) private readonly contacts: Repository<NdrContact>,
    @InjectRepository(NdrCaseEvent) private readonly events: Repository<NdrCaseEvent>,
    @InjectRepository(CourierAccount) private readonly accounts: Repository<CourierAccount>,
    private readonly adapters: CourierAdapterRegistry,
    private readonly settings: OrderSettingsService,
    @InjectQueue('notifications') private readonly queue: Queue,
  ) {}

  // ================================================================ tracking hook

  /**
   * Inside the tracking transaction, after the scans moved the shipment. Opens / re-opens a case on
   * a failed attempt and closes it on delivery, RTO, loss or cancellation. Returns the id of a case
   * that needs after-commit work (prompt, refused rule).
   */
  async onTracking(
    manager: EntityManager,
    shipment: Shipment,
    reached: string[],
    ndrScan: NdrScanFacts | null,
  ): Promise<string | null> {
    // Return pickups have no NDR desk flow (design note 08).
    if (shipment.direction === 'reverse') return null;
    const active = await manager
      .getRepository(NdrCase)
      .createQueryBuilder('c')
      .setLock('pessimistic_write')
      .where('c.shipment_id = :id AND c.closed_at IS NULL', { id: shipment.id })
      .getOne();

    const failed = reached.includes('ndr') || (!!ndrScan && shipment.status === 'ndr');
    if (failed && ndrScan) {
      if (!active) return (await this.openCase(manager, shipment, ndrScan)).id;
      if (ndrScan.at.getTime() > new Date(active.lastAttemptAt).getTime() + 60_000) {
        await this.addAttempt(manager, active, shipment, ndrScan);
        return active.id;
      }
      return null;
    }
    if (!active) return null;
    const final = shipment.status;
    if (final === 'delivered')
      await this.finish(
        manager,
        active,
        'delivered_after_ndr',
        'delivered',
        'Delivered after NDR.',
        {
          source: 'courier',
        },
      );
    else if (final.startsWith('rto_'))
      await this.finish(manager, active, 'converted_to_rto', 'rto', 'Shipment went to RTO.', {
        source: 'courier',
      });
    else if (['lost', 'damaged', 'cancelled'].includes(final))
      await this.finish(manager, active, 'closed', 'closed', `Shipment ${final}.`, {
        source: 'courier',
      });
    return null;
  }

  /** After the tracking commit: prompt the customer and apply the immediate rules. */
  async afterRaised(organisationId: string, caseId: string): Promise<void> {
    try {
      const settings = await this.ndrSettings(organisationId);
      const c = await this.cases.findOneBy({ id: caseId, organisationId });
      if (!c || isFinalNdr(c.status)) return;
      if (c.reasonCode === 'refused' && settings.rtoImmediatelyOnRefused) {
        await this.rto(
          organisationId,
          caseId,
          { reason: 'Customer refused (brand rule)' },
          { source: 'system' },
        );
        return;
      }
      const step = automationStep(
        {
          status: c.status,
          contactStatus: c.contactStatus,
          attemptNo: c.attemptNo,
          raisedAt: c.raisedAt,
          lastPromptAt: null,
          reasonCode: c.reasonCode,
          assignedTo: c.assignedTo,
        },
        settings,
        new Date(),
      );
      if (step?.kind === 'auto_rto') {
        await this.rto(organisationId, caseId, { reason: step.reason }, { source: 'system' });
        return;
      }
      if (settings.autoPrompt && c.status === 'open') {
        const order = await this.dataSource.getRepository(Order).findOneBy({ id: c.orderId });
        if (order && !isMarketplaceChannel(order.channel) && order.customerPhone)
          await this.contact(
            organisationId,
            caseId,
            { channel: settings.promptChannels[0] ?? 'whatsapp' },
            { source: 'system' },
          );
        else if (order)
          await this.assign(
            organisationId,
            caseId,
            'desk',
            { source: 'system' },
            'Marketplace order: customer is not messaged (§7.5); assigned to the desk.',
          );
      }
    } catch (error) {
      this.logger.warn(`NDR follow-up for case ${caseId} failed: ${(error as Error).message}`);
    }
  }

  private async openCase(manager: EntityManager, shipment: Shipment, scan: NdrScanFacts) {
    const order = await manager.findOneByOrFail(Order, { id: shipment.orderId });
    const settings = await this.ndrSettings(shipment.organisationId);
    const orderValue = Number(order.totalPaise ?? 0);
    const cod = Number(shipment.codAmountPaise ?? 0);
    const c = await manager.save(
      manager.create(NdrCase, {
        organisationId: shipment.organisationId,
        shipmentId: shipment.id,
        orderId: shipment.orderId,
        awb: shipment.awb,
        courierAccountId: shipment.courierAccountId,
        locationId: shipment.shipFromLocationId,
        destinationPincode: shipment.destinationPincode,
        attemptNo: Math.max(1, shipment.attempts || 1),
        courierReasonRaw: scan.raw,
        reasonCode: scan.reasonCode ?? 'other',
        raisedAt: scan.at,
        lastAttemptAt: scan.at,
        deadlineAt: deadlineAfter(scan.at),
        status: 'open',
        contactStatus: 'none',
        priority: cod > 0 || orderValue >= settings.priorityValuePaise,
        codAmountPaise: cod,
        orderValuePaise: orderValue,
      }),
    );
    await this.event(
      manager,
      c,
      'raised',
      `NDR raised: ${reasonLabel(c.reasonCode)} (attempt ${c.attemptNo}).`,
      {
        reasonCode: c.reasonCode,
        courierRemark: scan.raw,
        location: scan.location,
        attemptNo: c.attemptNo,
        at: scan.at.toISOString(),
      },
      { source: 'courier' },
    );
    await this.raisedEvent(manager, c, order.orderNo);
    return c;
  }

  private async addAttempt(
    manager: EntityManager,
    c: NdrCase,
    shipment: Shipment,
    scan: NdrScanFacts,
  ) {
    const attemptNo = Math.max(c.attemptNo + 1, shipment.attempts || 0);
    const reopen: Partial<NdrCase> = {
      attemptNo,
      lastAttemptAt: scan.at,
      deadlineAt: deadlineAfter(scan.at),
      reasonCode: scan.reasonCode ?? c.reasonCode,
      courierReasonRaw: scan.raw ?? c.courierReasonRaw,
      status: 'open',
      contactStatus: 'none',
      customerResponse: null,
      customerResponseAt: null,
      action: null,
      actionSentAt: null,
      actionChannel: null,
      courierAck: null,
      courierAckAt: null,
      version: c.version + 1,
    };
    await manager.update(NdrCase, { id: c.id }, reopen as QueryDeepPartialEntity<NdrCase>);
    Object.assign(c, reopen);
    await this.event(
      manager,
      c,
      'attempt',
      `Attempt ${attemptNo} failed: ${reasonLabel(c.reasonCode)}.`,
      {
        reasonCode: c.reasonCode,
        courierRemark: scan.raw,
        location: scan.location,
        attemptNo,
        at: scan.at.toISOString(),
      },
      { source: 'courier' },
    );
    const order = await manager.findOneByOrFail(Order, { id: c.orderId });
    await this.raisedEvent(manager, c, order.orderNo);
  }

  private async raisedEvent(manager: EntityManager, c: NdrCase, orderNo: string) {
    await addOutboxEvent(manager, {
      organisationId: c.organisationId,
      eventType: 'oms.shipment.ndr_raised',
      aggregateType: AGGREGATE_SHIPMENT,
      aggregateId: c.shipmentId,
      payload: {
        ndrCaseId: c.id,
        shipmentId: c.shipmentId,
        orderId: c.orderId,
        orderNo,
        awb: c.awb,
        attemptNo: c.attemptNo,
        reasonCode: c.reasonCode,
        courierReasonRaw: c.courierReasonRaw,
        raisedAt: new Date(c.lastAttemptAt).toISOString(),
      },
    });
  }

  private async finish(
    manager: EntityManager,
    c: NdrCase,
    status: NdrStatus,
    outcome: string,
    summary: string,
    actor: NdrActor,
  ) {
    await manager.update(
      NdrCase,
      { id: c.id },
      { status, outcome, closedAt: new Date(), version: c.version + 1 },
    );
    Object.assign(c, { status, outcome, closedAt: new Date(), version: c.version + 1 });
    await this.event(manager, c, 'closed', summary, { status, outcome }, actor);
  }

  // ================================================================ reads

  async list(organisationId: string, query: NdrListQuery) {
    const tab = query.tab ?? 'open';
    if (tab !== 'all' && !(NDR_STATUSES as readonly string[]).includes(tab))
      throw new BadRequestException(`tab must be one of ${['all', ...NDR_STATUSES].join(', ')}`);
    const limit = Math.min(Math.max(Number(query.limit) || PAGE, 1), 200);
    const where: string[] = ['c.organisation_id = $1'];
    const params: unknown[] = [organisationId];
    const add = (sql: string, value: unknown) => {
      params.push(value);
      where.push(sql.replace('?', `$${params.length}`));
    };
    if (query.courierAccountId) add('c.courier_account_id = ?', query.courierAccountId);
    if (query.reason) add('c.reason_code = ?', query.reason);
    if (query.attempt === '3+') where.push('c.attempt_no >= 3');
    else if (query.attempt) add('c.attempt_no = ?', Number(query.attempt));
    if (query.responseStatus) add('c.contact_status = ?', query.responseStatus);
    if (query.locationId) add('c.location_id = ?', query.locationId);
    if (query.pincode) add('c.destination_pincode = ?', query.pincode);
    if (query.assignedTo === 'unassigned') where.push('c.assigned_to IS NULL');
    else if (query.assignedTo) add('c.assigned_to = ?', query.assignedTo);
    if (query.priority === true || query.priority === 'true') where.push('c.priority');
    if (query.q?.trim())
      add(
        '(c.awb ILIKE ? OR o.order_no ILIKE $' + (params.length + 1) + ')',
        `%${query.q.trim()}%`,
      );
    if (query.q?.trim()) params.push(`%${query.q.trim()}%`);
    if (query.ageBucket && (AGE_BUCKETS as readonly string[]).includes(query.ageBucket)) {
      const [lo, hi] = {
        '0_24h': [0, 24],
        '24_48h': [24, 48],
        '48_72h': [48, 72],
        '72h_plus': [72, 1e6],
      }[query.ageBucket as AgeBucket];
      where.push(
        `c.raised_at <= now() - interval '${lo} hours' AND c.raised_at > now() - interval '${hi} hours'`,
      );
    }
    const base = where.join(' AND ');
    const tabWhere = tab === 'all' ? 'c.closed_at IS NULL' : `c.status = '${tab}'`;

    const sorts: Record<string, string> = {
      '-raisedAt': 'c.priority DESC, c.raised_at DESC, c.id DESC',
      raisedAt: 'c.raised_at ASC, c.id ASC',
      priority: 'c.priority DESC, c.raised_at ASC, c.id ASC',
      age: 'c.raised_at ASC, c.id ASC',
      deadline: 'c.deadline_at ASC NULLS LAST, c.id ASC',
    };
    const order = sorts[query.sort ?? '-raisedAt'] ?? sorts['-raisedAt'];
    const offset = query.cursor
      ? Math.max(0, Number(Buffer.from(query.cursor, 'base64url').toString()) || 0)
      : 0;

    const from = `FROM ndr_cases c JOIN orders o ON o.id = c.order_id`;
    const [rows, totals, facets] = await Promise.all([
      this.dataSource.query<{ id: string }[]>(
        `SELECT c.id ${from} WHERE ${base} AND ${tabWhere} ORDER BY ${order} LIMIT ${limit + 1} OFFSET ${offset}`,
        params,
      ),
      this.dataSource.query<{ n: number }[]>(
        `SELECT count(*)::int AS n ${from} WHERE ${base} AND ${tabWhere}`,
        params,
      ),
      this.dataSource.query<{ status: string; n: number }[]>(
        `SELECT c.status, count(*)::int AS n ${from} WHERE ${base} GROUP BY c.status`,
        params,
      ),
    ]);
    const page = rows.slice(0, limit).map((r) => r.id);
    const items = await this.rows(organisationId, page);
    const tabCounts: Record<string, number> = Object.fromEntries(NDR_STATUSES.map((s) => [s, 0]));
    for (const f of facets) tabCounts[f.status] = f.n;
    tabCounts.all = NDR_STATUSES.filter((s) => !isFinalNdr(s)).reduce(
      (sum, s) => sum + tabCounts[s],
      0,
    );
    return {
      items,
      nextCursor:
        rows.length > limit ? Buffer.from(String(offset + limit)).toString('base64url') : null,
      total: totals[0]?.n ?? 0,
      facets: { tab: tabCounts },
    };
  }

  async record(organisationId: string, id: string): Promise<NdrCaseRecord> {
    const [row] = await this.rows(organisationId, [id]);
    if (!row) throw new NotFoundException(`NDR ${id} not found`);
    const c = await this.cases.findOneByOrFail({ id, organisationId });
    const order = await this.dataSource
      .getRepository(Order)
      .findOneByOrFail({ id: c.orderId, organisationId });
    const [contacts, events] = await Promise.all([
      this.contacts.find({ where: { caseId: id, organisationId }, order: { createdAt: 'DESC' } }),
      this.events.find({ where: { caseId: id, organisationId }, order: { at: 'DESC' } }),
    ]);
    const addr = order.shippingAddress ?? ({} as PostalAddress);
    const attempts = events
      .filter((e) => e.kind === 'raised' || e.kind === 'attempt')
      .map((e) => ({
        attemptNo: Number(e.data.attemptNo ?? 1),
        at: new Date(String(e.data.at ?? e.at)),
        reasonCode: String(e.data.reasonCode ?? 'other'),
        reasonLabel: reasonLabel(String(e.data.reasonCode ?? 'other')),
        courierRemark: (e.data.courierRemark as string) ?? null,
        location: (e.data.location as string) ?? null,
      }))
      .sort((a, b) => a.attemptNo - b.attemptNo);
    return {
      ...row,
      customer: {
        name: order.customerName,
        phoneMasked: maskPhone(order.customerPhone),
        city: addr.city ?? '',
        state: addr.state ?? '',
        pincode: addr.pincode ?? '',
      },
      shippingAddress: {
        line1Masked: addr.line1 ? `${addr.line1.slice(0, 4)}…` : '',
        city: addr.city ?? '',
        state: addr.state ?? '',
        pincode: addr.pincode ?? '',
      },
      responsePayload: c.responsePayload,
      actionPayload: c.actionPayload,
      courierReference: c.courierReference,
      outcome: c.outcome,
      closedAt: c.closedAt,
      fakeAttemptNote: c.fakeAttemptNote,
      version: c.version,
      attempts,
      contacts: contacts.map((x) => ({
        id: x.id,
        channel: x.channel,
        direction: x.direction,
        template: x.template,
        status: x.status,
        outcome: x.outcome,
        body: x.body,
        createdAt: x.createdAt,
        createdBy: x.createdBy,
      })),
      events: events.map((e) => ({
        id: e.id,
        kind: e.kind,
        summary: e.summary,
        data: e.data,
        at: e.at,
        by: e.by,
      })),
      availableActions: availableNdrActions(c.status),
    };
  }

  async forShipment(organisationId: string, shipmentId: string): Promise<NdrCaseRecord[]> {
    const owned = await this.dataSource
      .getRepository(Shipment)
      .exist({ where: { id: shipmentId, organisationId } });
    if (!owned) throw new NotFoundException(`Shipment ${shipmentId} not found`);
    const ids = await this.cases.find({
      where: { organisationId, shipmentId },
      order: { raisedAt: 'DESC' },
      select: { id: true },
    });
    return Promise.all(ids.map((c) => this.record(organisationId, c.id)));
  }

  private async rows(organisationId: string, ids: string[]): Promise<NdrCaseRow[]> {
    if (!ids.length) return [];
    const rows = await this.dataSource.query<Record<string, any>[]>( // eslint-disable-line @typescript-eslint/no-explicit-any
      `SELECT c.*, o.order_no, o.payment_mode, o.channel, ca.label AS courier_name, l.name AS location_name,
              s.destination_city
         FROM ndr_cases c
         JOIN orders o ON o.id = c.order_id
         JOIN shipments s ON s.id = c.shipment_id
         JOIN courier_accounts ca ON ca.id = c.courier_account_id
         LEFT JOIN locations l ON l.id = c.location_id
        WHERE c.organisation_id = $1 AND c.id = ANY($2)`,
      [organisationId, ids],
    );
    const byId = new Map(rows.map((r) => [r.id as string, r]));
    return ids
      .map((id) => byId.get(id))
      .filter((r): r is Record<string, any> => !!r) // eslint-disable-line @typescript-eslint/no-explicit-any
      .map((r) => ({
        id: r.id,
        shipmentId: r.shipment_id,
        orderId: r.order_id,
        orderNo: r.order_no,
        awb: r.awb,
        courierAccountId: r.courier_account_id,
        courierName: r.courier_name,
        attemptNo: r.attempt_no,
        reasonCode: r.reason_code,
        reasonLabel: reasonLabel(r.reason_code),
        courierReasonRaw: r.courier_reason_raw,
        raisedAt: r.raised_at,
        lastAttemptAt: r.last_attempt_at,
        ageHours: hoursSince(r.raised_at, r.closed_at ? new Date(r.closed_at) : new Date()),
        status: r.status,
        contactStatus: r.contact_status,
        customerResponse: r.customer_response,
        action: r.action,
        actionSentAt: r.action_sent_at,
        actionChannel: r.action_channel,
        courierAck: r.courier_ack,
        deadlineAt: r.deadline_at,
        codAmountPaise: Number(r.cod_amount_paise),
        orderValuePaise: Number(r.order_value_paise),
        paymentMode: r.payment_mode,
        priority: r.priority,
        fakeAttempt: r.fake_attempt,
        assignedTo: r.assigned_to,
        locationId: r.location_id,
        locationName: r.location_name,
        destinationPincode: r.destination_pincode,
        destinationCity: r.destination_city,
        channel: r.channel,
      }));
  }

  /** §15 NDR analysis + ClickPost RTO saved; window on `raised_at` (default last 30 days). */
  async summary(organisationId: string, query: { from?: string; to?: string }) {
    const to = query.to ? new Date(query.to) : new Date();
    const from = query.from ? new Date(query.from) : new Date(to.getTime() - 30 * 86_400_000);
    const p = [organisationId, from, to];
    const win = `organisation_id = $1 AND raised_at BETWEEN $2 AND $3`;
    const [tabs, ages, reasons, couriers, attempts, totals] = await Promise.all([
      this.dataSource.query<{ status: string; n: number }[]>(
        `SELECT status, count(*)::int AS n FROM ndr_cases WHERE organisation_id = $1
          AND (closed_at IS NULL OR raised_at BETWEEN $2 AND $3) GROUP BY status`,
        p,
      ),
      this.dataSource.query<{ h: number }[]>(
        `SELECT EXTRACT(EPOCH FROM (now() - raised_at)) / 3600 AS h FROM ndr_cases
          WHERE organisation_id = $1 AND closed_at IS NULL`,
        [organisationId],
      ),
      this.dataSource.query<{ reason_code: string; n: number }[]>(
        `SELECT reason_code, count(*)::int AS n FROM ndr_cases WHERE ${win} GROUP BY reason_code ORDER BY n DESC`,
        p,
      ),
      this.dataSource.query<
        {
          courier_account_id: string;
          name: string;
          cases: number;
          delivered: number;
          rto: number;
        }[]
      >(
        `SELECT c.courier_account_id, ca.label AS name, count(*)::int AS cases,
                count(*) FILTER (WHERE c.status = 'delivered_after_ndr')::int AS delivered,
                count(*) FILTER (WHERE c.status = 'converted_to_rto')::int AS rto
           FROM ndr_cases c JOIN courier_accounts ca ON ca.id = c.courier_account_id
          WHERE c.organisation_id = $1 AND c.raised_at BETWEEN $2 AND $3
          GROUP BY 1, 2 ORDER BY cases DESC`,
        p,
      ),
      this.dataSource.query<{ bucket: string; n: number }[]>(
        `SELECT CASE WHEN attempt_no >= 3 THEN '3+' ELSE attempt_no::text END AS bucket, count(*)::int AS n
           FROM ndr_cases WHERE ${win} GROUP BY 1`,
        p,
      ),
      this.dataSource.query<
        {
          cases: number;
          prompted: number;
          replied: number;
          delivered: number;
          finals: number;
          fake: number;
          avg_hours_to_action: number | null;
          rto_saved: string | null;
        }[]
      >(
        `SELECT count(*)::int AS cases,
                count(*) FILTER (WHERE contact_status <> 'none')::int AS prompted,
                count(*) FILTER (WHERE customer_response IS NOT NULL)::int AS replied,
                count(*) FILTER (WHERE status = 'delivered_after_ndr')::int AS delivered,
                count(*) FILTER (WHERE status IN ('delivered_after_ndr','converted_to_rto'))::int AS finals,
                count(*) FILTER (WHERE fake_attempt)::int AS fake,
                avg(EXTRACT(EPOCH FROM (action_sent_at - raised_at)) / 3600)
                  FILTER (WHERE action_sent_at IS NOT NULL)::float AS avg_hours_to_action,
                sum(order_value_paise) FILTER (WHERE status = 'delivered_after_ndr') AS rto_saved
           FROM ndr_cases WHERE ${win}`,
        p,
      ),
    ]);
    const byTab: Record<string, number> = Object.fromEntries(NDR_STATUSES.map((s) => [s, 0]));
    for (const t of tabs) byTab[t.status] = t.n;
    const byAge: Record<AgeBucket, number> = {
      '0_24h': 0,
      '24_48h': 0,
      '48_72h': 0,
      '72h_plus': 0,
    };
    for (const a of ages) byAge[ageBucket(Number(a.h))]++;
    const t = totals[0];
    const rate = (n: number, d: number) => (d > 0 ? Math.round((n / d) * 10000) / 10000 : null);
    const byAttempt: Record<string, number> = { '1': 0, '2': 0, '3+': 0 };
    for (const a of attempts) byAttempt[a.bucket] = a.n;
    return {
      from,
      to,
      open: ages.length,
      byTab,
      byAge,
      byReason: reasons.map((r) => ({
        reasonCode: r.reason_code,
        label: reasonLabel(r.reason_code),
        count: r.n,
      })),
      byCourier: couriers.map((c) => ({
        courierAccountId: c.courier_account_id,
        name: c.name,
        cases: c.cases,
        deliveredAfterNdr: c.delivered,
        rto: c.rto,
        conversionRate: rate(c.delivered, c.delivered + c.rto),
      })),
      byAttempt,
      responseRate: rate(t?.replied ?? 0, t?.prompted ?? 0),
      avgHoursToAction:
        t?.avg_hours_to_action === null || t?.avg_hours_to_action === undefined
          ? null
          : Math.round(t.avg_hours_to_action * 10) / 10,
      conversionRate: rate(t?.delivered ?? 0, t?.finals ?? 0),
      rtoSavedPaise: Number(t?.rto_saved ?? 0),
      fakeAttemptRate: rate(t?.fake ?? 0, t?.cases ?? 0),
    };
  }

  // ================================================================ customer contact

  async contact(
    organisationId: string,
    id: string,
    input: {
      channel: 'whatsapp' | 'sms' | 'email' | 'call';
      template?: string;
      outcome?: string;
      note?: string;
      address?: NdrAddressInput;
      date?: string;
    },
    actor: NdrActor,
  ): Promise<NdrCaseRecord> {
    const c = await this.load(organisationId, id);
    this.guard(c, 'contact');
    const order = await this.dataSource
      .getRepository(Order)
      .findOneByOrFail({ id: c.orderId, organisationId });

    if (input.channel === 'call') {
      if (!input.outcome || !(CALL_OUTCOMES as readonly string[]).includes(input.outcome))
        throw new BadRequestException(`outcome must be one of ${CALL_OUTCOMES.join(', ')}`);
      await this.dataSource.transaction(async (manager) => {
        await manager.insert(NdrContact, {
          organisationId,
          caseId: id,
          channel: 'call',
          direction: 'out',
          status: 'logged',
          outcome: input.outcome!,
          body: { note: input.note ?? null } as never,
          createdBy: by(actor),
        });
        await this.bump(manager, c, { contactStatus: 'call_logged' });
        await this.event(
          manager,
          c,
          'contact',
          `Call: ${input.outcome!.replace(/_/g, ' ')}${input.note ? ` — ${input.note}` : ''}.`,
          { outcome: input.outcome },
          actor,
        );
      });
      const response = this.responseFromCall(input.outcome as NdrCallOutcome, input);
      if (response) await this.applyResponse(organisationId, id, response, actor, 'call');
      return this.record(organisationId, id);
    }

    if (isMarketplaceChannel(order.channel))
      throw new ConflictException(
        'Marketplace customers are not messaged (§7.5); call them or act from the desk.',
      );
    const to = input.channel === 'email' ? order.customerEmail : order.customerPhone;
    if (!to)
      throw new UnprocessableEntityException(
        `The order has no customer ${input.channel === 'email' ? 'email' : 'phone'}.`,
      );
    const contextId = randomUUID();
    const template = input.template ?? NDR_PROMPT_TEMPLATE;
    const tomorrow = nextDayIst(new Date());
    const body = {
      to: input.channel === 'email' ? to : maskPhone(to),
      variables: {
        customerName: order.customerName,
        orderNo: order.orderNo,
        awb: c.awb,
        reason: reasonLabel(c.reasonCode),
      },
      buttons: [
        {
          id: 'deliver_tomorrow',
          label: 'Deliver tomorrow',
          payload: `${contextId}:deliver_tomorrow:${tomorrow}`,
        },
        { id: 'change_address', label: 'Change address', payload: `${contextId}:change_address` },
        { id: 'cancel_order', label: 'Cancel order', payload: `${contextId}:cancel_order` },
      ],
    };
    const saved = await this.dataSource.transaction(async (manager) => {
      const row = await manager.save(
        manager.create(NdrContact, {
          organisationId,
          caseId: id,
          channel: input.channel as 'whatsapp' | 'sms' | 'email',
          direction: 'out',
          template,
          contextId,
          status: 'queued',
          body,
          createdBy: by(actor),
        }),
      );
      const next: Partial<NdrCase> = { contactStatus: 'message_sent' };
      if (c.status === 'open') next.status = 'awaiting_customer';
      await this.bump(manager, c, next);
      await this.event(
        manager,
        c,
        'contact',
        `${input.channel === 'whatsapp' ? 'WhatsApp' : input.channel.toUpperCase()} prompt sent (Deliver tomorrow / Change address / Cancel order).`,
        { contactId: row.id, template },
        actor,
      );
      return row;
    });
    const providerMessageId = await this.enqueue({
      kind: 'ndr_prompt',
      contactId: saved.id,
      organisationId,
      channel: input.channel,
      template,
      to,
      contextId,
      variables: body.variables,
      buttons: body.buttons,
    });
    await this.contacts.update({ id: saved.id }, { status: 'sent', providerMessageId });
    return this.record(organisationId, id);
  }

  private responseFromCall(
    outcome: NdrCallOutcome,
    input: { address?: NdrAddressInput; date?: string },
  ): NdrResponseInput | null {
    switch (outcome) {
      case 'answered_will_accept':
        return { button: 'deliver_tomorrow' };
      case 'answered_reschedule':
        return { button: 'deliver_tomorrow', date: input.date };
      case 'answered_new_address':
        if (!input.address)
          throw new BadRequestException('Give the new address for "answered_new_address".');
        return { button: 'change_address', address: input.address };
      case 'answered_cancel':
        return { button: 'cancel_order' };
      default:
        return null;
    }
  }

  /** Customer reply from the BSP (`platform.whatsapp.inbound` → notification-service → here). */
  async inbound(organisationId: string, dto: NdrResponseInput & { contextId: string }) {
    const prompt = await this.contacts.findOne({
      where: { contextId: dto.contextId, organisationId },
    });
    if (!prompt) throw new NotFoundException('Unknown or expired reply context.');
    await this.contacts.update({ id: prompt.id }, { status: 'replied' });
    await this.applyResponse(
      organisationId,
      prompt.caseId,
      dto,
      { source: 'customer' },
      prompt.channel,
    );
    const c = await this.cases.findOneByOrFail({ id: prompt.caseId });
    return { caseId: c.id, status: c.status };
  }

  /** Dev only: the reply a customer would send to the latest prompt. */
  async simulateReply(organisationId: string, id: string, dto: NdrResponseInput) {
    const prompt = await this.contacts.findOne({
      where: { caseId: id, organisationId, direction: 'out', contextId: Not(IsNull()) },
      order: { createdAt: 'DESC' },
    });
    if (prompt) return this.inbound(organisationId, { ...dto, contextId: prompt.contextId! });
    await this.load(organisationId, id);
    await this.applyResponse(organisationId, id, dto, { source: 'customer' }, 'whatsapp');
    return { caseId: id, status: (await this.load(organisationId, id)).status };
  }

  private async applyResponse(
    organisationId: string,
    id: string,
    dto: NdrResponseInput,
    actor: NdrActor,
    channel: string,
  ) {
    const response: NdrCustomerResponse =
      dto.button === 'cancel_order'
        ? 'cancel'
        : dto.button === 'change_address'
          ? 'new_address'
          : 'deliver_on_date';
    if (dto.date && !isoDate.test(dto.date))
      throw new BadRequestException('date must be YYYY-MM-DD');
    const date = dto.date ?? nextDayIst(new Date());
    const c = await this.load(organisationId, id);
    if (isFinalNdr(c.status) || c.status === 'action_sent' || c.status === 'reattempt_scheduled')
      throw new ConflictException(
        `The NDR is ${c.status.replace(/_/g, ' ')}; the reply was not applied.`,
      );
    const payload = {
      button: dto.button,
      date: response === 'deliver_on_date' ? date : null,
      address: dto.address ?? null,
      text: dto.text ?? null,
    };
    await this.dataSource.transaction(async (manager) => {
      if (actor.source === 'customer')
        await manager.insert(NdrContact, {
          organisationId,
          caseId: id,
          channel: channel as NdrContact['channel'],
          direction: 'in',
          status: 'replied',
          body: payload as never,
        });
      await this.bump(manager, c, {
        status: 'customer_responded',
        contactStatus: actor.source === 'customer' ? 'replied' : c.contactStatus,
        customerResponse: response,
        customerResponseAt: new Date(),
        responsePayload: payload,
      });
      const label =
        response === 'cancel'
          ? 'cancel the order'
          : response === 'new_address'
            ? 'deliver to a new address'
            : `deliver on ${date}`;
      await this.event(manager, c, 'response', `Customer asked to ${label}.`, payload, actor);
    });
    const settings = await this.ndrSettings(organisationId);
    if (!settings.autoActionOnReply && actor.source === 'customer') return;
    if (response === 'cancel')
      await this.rto(
        organisationId,
        id,
        { reason: 'Customer cancelled the order' },
        { ...actor, source: actor.source === 'customer' ? 'system' : actor.source },
      );
    else if (response === 'new_address') {
      if (dto.address)
        await this.updateAddress(organisationId, id, dto.address, {
          ...actor,
          source: actor.source === 'customer' ? 'system' : actor.source,
        });
    } else
      await this.reattempt(
        organisationId,
        id,
        { date },
        { ...actor, source: actor.source === 'customer' ? 'system' : actor.source },
      );
  }

  // ================================================================ actions

  async reattempt(
    organisationId: string,
    id: string,
    dto: { date?: string; instructions?: string; slot?: string },
    actor: NdrActor,
  ): Promise<NdrCaseRecord> {
    if (dto.date && !isoDate.test(dto.date))
      throw new BadRequestException('date must be YYYY-MM-DD');
    const date = dto.date ?? nextDayIst(new Date());
    if (date < nextDayIst(new Date(Date.now() - 86_400_000)))
      throw new BadRequestException('The re-attempt date is in the past.');
    return this.sendAction(
      organisationId,
      id,
      'reattempt',
      { date, instructions: dto.instructions ?? null, slot: dto.slot ?? null },
      actor,
    );
  }

  async updateAddress(
    organisationId: string,
    id: string,
    address: NdrAddressInput,
    actor: NdrActor,
  ) {
    if (!/^[1-9]\d{5}$/.test(address.pincode ?? ''))
      throw new BadRequestException('pincode must be a 6-digit pincode.');
    if (!address.line1?.trim()) throw new BadRequestException('line1 is required.');
    const c = await this.load(organisationId, id);
    this.guard(c, 'update_address');
    // The order keeps the address the parcel now goes to (audited as an order edit).
    await this.dataSource.transaction(async (manager) => {
      const order = await manager.findOneByOrFail(Order, { id: c.orderId, organisationId });
      const before = order.shippingAddress ?? ({} as PostalAddress);
      const next: PostalAddress = {
        line1: address.line1.trim(),
        ...(address.line2?.trim() ? { line2: address.line2.trim() } : {}),
        ...(address.landmark?.trim() ? { landmark: address.landmark.trim() } : {}),
        city: address.city?.trim() || before.city || '',
        state: address.state?.trim() || before.state || '',
        pincode: address.pincode,
        country: before.country ?? 'IN',
      };
      const version = order.version + 1;
      await manager.update(
        Order,
        { id: order.id },
        { shippingAddress: next, version, updatedBy: actor.by ?? null },
      );
      await addOutboxEvent(manager, {
        organisationId,
        eventType: ORDER_UPDATED,
        aggregateType: AGGREGATE_ORDER,
        aggregateId: order.id,
        requestId: actor.requestId ?? null,
        payload: {
          orderId: order.id,
          orderNo: order.orderNo,
          kind: 'shipping_address',
          changedFields: ['shippingAddress'],
          changes: {
            pincode: { from: before.pincode ?? null, to: next.pincode },
            city: { from: before.city ?? null, to: next.city },
            state: { from: before.state ?? null, to: next.state },
          },
          via: 'ndr',
          ndrCaseId: c.id,
          by: actor.by ?? null,
          source: actor.source,
          version,
        },
      });
    });
    return this.sendAction(
      organisationId,
      id,
      'update_address',
      {
        address: { ...address, phone: address.phone ? maskPhone(address.phone) : null },
        rawAddress: address,
        date: nextDayIst(new Date()),
      },
      actor,
    );
  }

  async rto(organisationId: string, id: string, dto: { reason?: string }, actor: NdrActor) {
    return this.sendAction(organisationId, id, 'rto', { reason: dto.reason ?? null }, actor);
  }

  async markFake(organisationId: string, id: string, statement: string, actor: NdrActor) {
    if (!statement?.trim()) throw new BadRequestException("Record the customer's statement.");
    const c = await this.load(organisationId, id);
    this.guard(c, 'mark_fake');
    await this.dataSource.transaction(async (manager) => {
      await this.bump(manager, c, {
        fakeAttempt: true,
        fakeAttemptNote: statement.trim(),
        reasonCode: 'fake_attempt_suspected',
      });
      await this.event(
        manager,
        c,
        'fake_attempt',
        `Marked as fake attempt: "${statement.trim()}". Dispute sent to the courier.`,
        { statement: statement.trim() },
        actor,
      );
    });
    // Dispute to the courier's NDR desk (no courier has a dispute API), then ask for a re-attempt.
    await this.enqueue({
      kind: 'ndr_courier_desk',
      organisationId,
      template: COURIER_DESK_TEMPLATE,
      to: await this.deskEmail(organisationId, c.courierAccountId),
      subject: `Fake delivery attempt disputed: AWB ${c.awb}`,
      awbs: [c.awb],
      action: 'dispute',
      statement: statement.trim(),
    });
    return this.reattempt(
      organisationId,
      id,
      { instructions: 'Customer disputes the attempt; please deliver.' },
      actor,
    );
  }

  async courierAck(
    organisationId: string,
    id: string,
    dto: { accepted: boolean; reference?: string; note?: string },
    actor: NdrActor,
  ) {
    const c = await this.load(organisationId, id);
    this.guard(c, 'courier_ack');
    await this.dataSource.transaction(async (manager) => {
      const locked = await this.lock(manager, c.id);
      if (dto.accepted) await this.applyAccepted(manager, locked, dto.reference ?? null, actor);
      else {
        await this.bump(manager, locked, {
          status: 'open',
          courierAck: 'rejected',
          courierAckAt: new Date(),
          assignedTo: locked.assignedTo ?? 'desk',
        });
        await this.event(
          manager,
          locked,
          'courier_ack',
          `Courier rejected the ${locked.action?.replace(/_/g, ' ')}${dto.note ? `: ${dto.note}` : ''}.`,
          { accepted: false, note: dto.note ?? null },
          actor,
        );
      }
    });
    return this.record(organisationId, id);
  }

  async assign(
    organisationId: string,
    id: string,
    assignedTo: string | null,
    actor: NdrActor,
    why?: string,
  ) {
    const c = await this.load(organisationId, id);
    this.guard(c, 'assign');
    await this.dataSource.transaction(async (manager) => {
      await this.bump(manager, c, { assignedTo: assignedTo?.trim() || null });
      await this.event(
        manager,
        c,
        'assign',
        why ?? (assignedTo ? `Assigned to ${assignedTo}.` : 'Unassigned.'),
        { assignedTo },
        actor,
      );
    });
    return this.record(organisationId, id);
  }

  async note(organisationId: string, id: string, note: string, actor: NdrActor) {
    if (!note?.trim()) throw new BadRequestException('Write the note.');
    const c = await this.load(organisationId, id);
    await this.dataSource.transaction((manager) =>
      this.event(manager, c, 'note', note.trim().slice(0, 2000), {}, actor),
    );
    return this.record(organisationId, id);
  }

  async close(organisationId: string, id: string, note: string | undefined, actor: NdrActor) {
    const c = await this.load(organisationId, id);
    this.guard(c, 'close');
    await this.dataSource.transaction((manager) =>
      this.finish(
        manager,
        c,
        'closed',
        'closed',
        `Closed by the desk${note ? `: ${note}` : '.'}`,
        actor,
      ),
    );
    return this.record(organisationId, id);
  }

  async bulk(
    organisationId: string,
    action: 'prompt' | 'reattempt' | 'rto' | 'assign',
    dto: {
      ids: string[];
      date?: string;
      instructions?: string;
      assignedTo?: string | null;
      reason?: string;
    },
    actor: NdrActor,
  ) {
    const results: { id: string; ok: boolean; status?: string; error?: string }[] = [];
    const settings = await this.ndrSettings(organisationId);
    for (const id of [...new Set(dto.ids.map((x) => x.toLowerCase()))]) {
      try {
        const r =
          action === 'prompt'
            ? await this.contact(
                organisationId,
                id,
                { channel: settings.promptChannels[0] ?? 'whatsapp' },
                actor,
              )
            : action === 'reattempt'
              ? await this.reattempt(
                  organisationId,
                  id,
                  { date: dto.date, instructions: dto.instructions },
                  actor,
                )
              : action === 'rto'
                ? await this.rto(organisationId, id, { reason: dto.reason }, actor)
                : await this.assign(organisationId, id, dto.assignedTo ?? null, actor);
        results.push({ id, ok: true, status: r.status });
      } catch (error) {
        results.push({ id, ok: false, error: (error as Error).message });
      }
    }
    const succeeded = results.filter((r) => r.ok).length;
    return { results, succeeded, failed: results.length - succeeded };
  }

  /**
   * Pushes an action to the courier: API where the adapter has one (sandbox acks at once),
   * otherwise the NDR-desk email with ack pending. RTO also moves the shipment at once.
   */
  private async sendAction(
    organisationId: string,
    id: string,
    action: NdrAction,
    payload: Record<string, unknown>,
    actor: NdrActor,
  ): Promise<NdrCaseRecord> {
    const c = await this.load(organisationId, id);
    this.guard(
      c,
      action === 'reattempt' ? 'reattempt' : action === 'rto' ? 'rto' : 'update_address',
    );
    const shipment = await this.dataSource
      .getRepository(Shipment)
      .findOneByOrFail({ id: c.shipmentId, organisationId });
    if (action !== 'rto' && shipment.status !== 'ndr')
      throw new ConflictException(
        `The shipment is ${shipment.status.replace(/_/g, ' ')}, not in NDR; a re-attempt cannot be sent.`,
      );
    if (action === 'rto' && !MOVING_FOR_RTO.includes(shipment.status))
      throw new ConflictException(
        `The shipment is ${shipment.status.replace(/_/g, ' ')}; it cannot go to RTO.`,
      );

    const account = await this.accounts.findOneByOrFail({ id: c.courierAccountId, organisationId });
    const rawAddress = payload.rawAddress as NdrAddressInput | undefined;
    const input: NdrActionInput = {
      awb: c.awb ?? '',
      action,
      date: (payload.date as string) ?? null,
      instructions: (payload.instructions as string) ?? null,
      address: rawAddress
        ? {
            name: rawAddress.name ?? null,
            line1: rawAddress.line1,
            line2: rawAddress.line2 ?? null,
            city: rawAddress.city ?? null,
            state: rawAddress.state ?? null,
            pincode: rawAddress.pincode,
            phone: rawAddress.phone ?? null,
          }
        : null,
    };
    let result: NdrActionResult = {
      supported: false,
      accepted: false,
      reference: null,
      message: null,
      raw: {},
    };
    let channel: 'api' | 'email' = 'email';
    try {
      const adapter = await this.adapters.forAccount(account);
      if (adapter.submitNdrAction && c.awb) result = await adapter.submitNdrAction(account, input);
    } catch (error) {
      result = {
        supported: true,
        accepted: false,
        reference: null,
        message: (error as Error).message,
        raw: {},
      };
    }
    if (result.supported) channel = 'api';
    else
      await this.enqueue({
        kind: 'ndr_courier_desk',
        organisationId,
        template: COURIER_DESK_TEMPLATE,
        to: await this.deskEmail(organisationId, account.id),
        subject: `NDR action: ${action.replace(/_/g, ' ')} for AWB ${c.awb}`,
        awbs: [c.awb],
        action,
        date: input.date,
        instructions: input.instructions,
        address: input.address
          ? { ...input.address, phone: input.address.phone ? maskPhone(input.address.phone) : null }
          : null,
      });

    const { rawAddress: _drop, ...storedPayload } = payload;
    void _drop;
    await this.dataSource.transaction(async (manager) => {
      const locked = await this.lock(manager, c.id);
      if (isFinalNdr(locked.status))
        throw new ConflictException(refusalFor(locked.status, 'rto') ?? 'Final NDR.');
      const sentAt = new Date();
      await this.bump(manager, locked, {
        action,
        actionPayload: storedPayload,
        actionSentAt: sentAt,
        actionChannel: channel,
        courierAck: channel === 'api' ? (result.accepted ? 'accepted' : 'rejected') : 'pending',
        courierAckAt: channel === 'api' ? sentAt : null,
        courierReference: result.reference,
        // The courier's next-attempt cut-off moves to the booked date (18:00 IST).
        ...(typeof payload.date === 'string' && action !== 'rto'
          ? { deadlineAt: new Date(`${payload.date}T18:00:00+05:30`) }
          : {}),
        status: 'action_sent',
      });
      const what =
        action === 'reattempt'
          ? `Re-attempt on ${String(payload.date)}${payload.instructions ? ` (${String(payload.instructions)})` : ''}`
          : action === 'rto'
            ? `RTO${payload.reason ? ` (${String(payload.reason)})` : ''}`
            : 'Address update + re-attempt';
      await this.event(
        manager,
        locked,
        'action',
        `${what} sent to ${account.label} by ${channel === 'api' ? 'API' : 'NDR-desk email'}${actor.source === 'system' ? ' (automatic)' : ''}.`,
        { action, channel, payload: storedPayload, reference: result.reference },
        actor,
      );
      const order = await manager.findOneByOrFail(Order, { id: locked.orderId });
      await addOutboxEvent(manager, {
        organisationId,
        eventType: 'oms.shipment.ndr_actioned',
        aggregateType: AGGREGATE_SHIPMENT,
        aggregateId: locked.shipmentId,
        requestId: actor.requestId ?? null,
        payload: {
          ndrCaseId: locked.id,
          shipmentId: locked.shipmentId,
          orderId: locked.orderId,
          orderNo: order.orderNo,
          awb: locked.awb,
          action,
          channel,
          date: payload.date ?? null,
          attemptNo: locked.attemptNo,
        },
      });

      if (action === 'rto') {
        const s = await manager
          .getRepository(Shipment)
          .createQueryBuilder('s')
          .setLock('pessimistic_write')
          .where('s.id = :id', { id: locked.shipmentId })
          .getOneOrFail();
        if (MOVING_FOR_RTO.includes(s.status))
          await transitionShipment(manager, s, 'initiate_rto', {
            actor: shipActor(actor),
            note: `NDR: ${String(payload.reason ?? 'converted to RTO')}`.slice(0, 500),
            reasonCode: 'ndr',
            changes: { rtoInitiatedAt: new Date() },
          });
        await this.finish(manager, locked, 'converted_to_rto', 'rto', 'Converted to RTO.', actor);
      } else if (channel === 'api' && result.accepted)
        await this.applyAccepted(manager, locked, result.reference, { source: 'courier' });
      else if (channel === 'api') {
        await this.bump(manager, locked, {
          status: 'open',
          assignedTo: locked.assignedTo ?? 'desk',
        });
        await this.event(
          manager,
          locked,
          'courier_ack',
          `Courier rejected the action${result.message ? `: ${result.message}` : ''}; back to the desk.`,
          { accepted: false, message: result.message },
          { source: 'courier' },
        );
      }
    });
    return this.record(organisationId, id);
  }

  /** Courier accepted a re-attempt / address update → shipment back in transit, case scheduled. */
  private async applyAccepted(
    manager: EntityManager,
    c: NdrCase,
    reference: string | null,
    actor: NdrActor,
  ) {
    if (c.action === 'rto') return;
    const s = await manager
      .getRepository(Shipment)
      .createQueryBuilder('s')
      .setLock('pessimistic_write')
      .where('s.id = :id', { id: c.shipmentId })
      .getOneOrFail();
    if (s.status === 'ndr')
      await transitionShipment(manager, s, 'reattempt', {
        actor: shipActor(actor),
        note: `NDR re-attempt${c.actionPayload?.date ? ` on ${String(c.actionPayload.date)}` : ''}`,
        reasonCode: 'ndr',
      });
    await this.bump(manager, c, {
      status: 'reattempt_scheduled',
      courierAck: 'accepted',
      courierAckAt: new Date(),
      courierReference: reference ?? c.courierReference,
    });
    await this.event(
      manager,
      c,
      'courier_ack',
      `Courier accepted the ${c.action?.replace(/_/g, ' ')}${reference ? ` (ref ${reference})` : ''}.`,
      { accepted: true, reference },
      actor,
    );
  }

  // ================================================================ automation job

  /** Every 5 minutes (NDR_JOB): no-reply → desk; M attempts / K days → RTO (§7.1 automation). */
  async runAutomation(organisationId: string | null = null, now = new Date()) {
    const open = await this.cases.find({
      where: {
        closedAt: IsNull(),
        status: In(['open', 'awaiting_customer', 'customer_responded']),
        ...(organisationId ? { organisationId } : {}),
      },
      take: 2000,
    });
    const settingsByOrg = new Map<string, NdrSettings>();
    let rto = 0;
    let assigned = 0;
    for (const c of open) {
      if (!settingsByOrg.has(c.organisationId))
        settingsByOrg.set(c.organisationId, await this.ndrSettings(c.organisationId));
      const settings = settingsByOrg.get(c.organisationId)!;
      const lastPrompt =
        c.status === 'awaiting_customer'
          ? await this.contacts.findOne({
              where: { caseId: c.id, direction: 'out' },
              order: { createdAt: 'DESC' },
            })
          : null;
      const step = automationStep(
        {
          status: c.status,
          contactStatus: c.contactStatus,
          attemptNo: c.attemptNo,
          raisedAt: c.raisedAt,
          lastPromptAt: lastPrompt?.createdAt ?? null,
          reasonCode: c.reasonCode,
          assignedTo: c.assignedTo,
        },
        settings,
        now,
      );
      try {
        if (step?.kind === 'auto_rto') {
          await this.rto(c.organisationId, c.id, { reason: step.reason }, { source: 'system' });
          rto++;
        } else if (step?.kind === 'assign_desk' && c.contactStatus !== 'no_reply') {
          await this.dataSource.transaction(async (manager) => {
            await this.bump(manager, c, {
              status: 'open',
              contactStatus: 'no_reply',
              assignedTo: c.assignedTo ?? 'desk',
            });
            await this.event(manager, c, 'automation', step.reason, {}, { source: 'system' });
          });
          assigned++;
        }
      } catch (error) {
        this.logger.warn(`NDR automation on ${c.id}: ${(error as Error).message}`);
      }
    }
    return { checked: open.length, autoRto: rto, assignedToDesk: assigned };
  }

  // ================================================================ demo backfill

  /** Dev: opens cases for shipments already in NDR (demo data from before Phase 6). */
  async backfill(organisationId: string) {
    const rows = await this.dataSource.query<{ id: string }[]>(
      `SELECT s.id FROM shipments s WHERE s.organisation_id = $1 AND s.status = 'ndr'
          AND NOT EXISTS (SELECT 1 FROM ndr_cases c WHERE c.shipment_id = s.id AND c.closed_at IS NULL)`,
      [organisationId],
    );
    const opened: string[] = [];
    for (const r of rows) {
      const caseId = await this.dataSource.transaction(async (manager) => {
        const s = await manager.findOneByOrFail(Shipment, { id: r.id });
        const [ev] = await manager.query<
          {
            ndr_reason: string | null;
            courier_status_text: string | null;
            event_at: Date;
            location: string | null;
          }[]
        >(
          `SELECT ndr_reason, courier_status_text, event_at, location FROM shipment_tracking_events
            WHERE shipment_id = $1 AND (mapped_status = 'ndr' OR ndr_reason IS NOT NULL) ORDER BY event_at DESC LIMIT 1`,
          [r.id],
        );
        return this.onTracking(manager, s, ['ndr'], {
          reasonCode: ev?.ndr_reason ?? 'other',
          raw: ev?.courier_status_text ?? null,
          at: ev ? new Date(ev.event_at) : new Date(s.statusChangedAt ?? Date.now()),
          location: ev?.location ?? null,
        });
      });
      if (caseId) opened.push(caseId);
    }
    for (const id of opened) await this.afterRaised(organisationId, id);
    return { opened: opened.length };
  }

  // ================================================================ helpers

  private guard(c: NdrCase, action: NdrRowAction) {
    const refusal = refusalFor(c.status, action);
    if (refusal) throw new ConflictException(refusal);
  }

  private async load(organisationId: string, id: string): Promise<NdrCase> {
    const c = await this.cases.findOneBy({ id, organisationId });
    if (!c) throw new NotFoundException(`NDR ${id} not found`);
    return c;
  }

  private async lock(manager: EntityManager, id: string): Promise<NdrCase> {
    return manager
      .getRepository(NdrCase)
      .createQueryBuilder('c')
      .setLock('pessimistic_write')
      .where('c.id = :id', { id })
      .getOneOrFail();
  }

  private async bump(manager: EntityManager, c: NdrCase, changes: Partial<NdrCase>) {
    const next = { ...changes, version: c.version + 1 };
    await manager.update(NdrCase, { id: c.id }, next as QueryDeepPartialEntity<NdrCase>);
    Object.assign(c, next);
  }

  private async event(
    manager: EntityManager,
    c: NdrCase,
    kind: NdrEventKind,
    summary: string,
    data: Record<string, unknown>,
    actor: NdrActor,
  ) {
    await manager.insert(NdrCaseEvent, {
      organisationId: c.organisationId,
      caseId: c.id,
      kind,
      summary,
      data: data as never,
      by: by(actor),
    });
  }

  private async ndrSettings(organisationId: string): Promise<NdrSettings> {
    try {
      return { ...DEFAULT_NDR_SETTINGS, ...((await this.settings.get(organisationId)).ndr ?? {}) };
    } catch {
      return DEFAULT_NDR_SETTINGS;
    }
  }

  private async deskEmail(
    organisationId: string,
    courierAccountId: string,
  ): Promise<string | null> {
    const account = await this.accounts.findOneBy({ id: courierAccountId, organisationId });
    const settings = await this.ndrSettings(organisationId);
    return (account && settings.courierNdrEmails[account.provider]) || null;
  }

  /** Shared `notifications` queue; dev transport id when Redis is down (as shipment notifications). */
  private async enqueue(job: Record<string, unknown>): Promise<string> {
    try {
      const queued = await Promise.race([
        this.queue.add(job, { attempts: 3, removeOnComplete: 1000 }),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), 2000)),
      ]);
      return `queue:${String(queued.id)}`;
    } catch (error) {
      this.logger.warn(`Notification queue unavailable, dev transport used: ${String(error)}`);
      return `dev:${randomUUID()}`;
    }
  }
}
