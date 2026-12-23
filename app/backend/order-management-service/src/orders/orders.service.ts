import { CustomersService } from '../customers/customers.service';
import {
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { availableActions, OrderContext, orderMachine, transition } from '@oms/oms-domain';
import {
  Brackets,
  DataSource,
  EntityManager,
  IsNull,
  Repository,
  SelectQueryBuilder,
} from 'typeorm';
import {
  clampLimit,
  containsPattern,
  countFacet,
  fetchCursorPage,
  ListResult,
  parseSort,
  ParsedSort,
  SortField,
} from '../common/list';
import {
  CANCEL_REASON_LABELS,
  CANCEL_REASONS,
  CancelOrderDto,
  CreateOrderDto,
  HOLD_REASON_LABELS,
  HOLD_REASONS,
} from './dto/create-order.dto';
import { ListOrdersQuery } from './dto/list-orders.query';
import {
  BulkTransitionDto,
  ORDER_TRANSITION_ACTIONS,
  OrderTransitionAction,
  TransitionOrderDto,
} from './dto/transition-order.dto';
import { OrderLine } from './entities/order-line.entity';
import { OrderStatusHistory } from './entities/order-status-history.entity';
import { Order } from './entities/order.entity';
import { OrderSource, OrderStatus } from './entities/order.enums';
import { OrderHold } from './holds/order-hold.entity';
import { computeOrderTotals } from './order-totals';
import { slaBreachReasonCatalogue } from '../sla/sla-breach-reasons';
import { SLA_AT_RISK_HOURS, SlaService } from '../sla/sla.service';
import { AllocationService } from '../allocation/allocation.service';
import { RefundsService } from '../refunds/refunds.service';
import { InjectQueue } from '@nestjs/bull';
import type { Queue } from 'bull';
import { Assessment, RiskService } from '../risk/risk.service';
import type { CallerClaims } from '../auth-scopes/claims';
import { applyScopes } from '../auth-scopes/scopes';
import { OrderSettingsService } from '../settings/order-settings.service';
import { PricingService } from '../pricing/pricing.service';
import { InvoicingService } from '../invoicing/invoicing.service';
import {
  ChangeActor,
  OrderTransitionResult,
  recordLineChanges,
  recordOrderCreated,
  transitionOrder,
} from './status/order-status';

const DEFAULT_ACTOR: ChangeActor = { source: 'user' };

/** List shape (§11); `page`/`pageSize` only in legacy offset mode. */
export type OrderPage = ListResult<Order> & { page?: number; pageSize?: number };

export interface CreateOrderResult {
  order: Order;
  /** true when an order with the same channel order id already existed and was returned. */
  duplicate: boolean;
}

const UNIQUE_VIOLATION = '23505';

const SOURCE_BY_CHANNEL: Record<string, OrderSource> = {
  csv: 'import',
  api: 'api',
  manual: 'manual',
};

@Injectable()
export class OrdersService {
  constructor(
    @InjectRepository(Order) private readonly orders: Repository<Order>,
    private readonly dataSource: DataSource,
    @InjectRepository(OrderHold) private readonly holds: Repository<OrderHold>,
    @InjectRepository(OrderStatusHistory)
    private readonly history: Repository<OrderStatusHistory>,
    private readonly customers: CustomersService,
    /** Phase 5: stamps process_by / ship_by / promise_date (absent in narrow unit tests). */
    @Optional() private readonly sla?: SlaService,
    /** Phase 5: releases stock on cancel, auto-allocates on confirm (absent in narrow unit tests). */
    @Optional() private readonly allocation?: AllocationService,
    /** Phase 7: prepaid cancellation refund (absent in narrow unit tests). */
    @Optional() private readonly refunds?: RefundsService,
    /** Phase 9: risk scoring, settings, expected values, invoicing, confirmation prompts. */
    @Optional() private readonly risk?: RiskService,
    @Optional() private readonly orderSettings?: OrderSettingsService,
    @Optional() private readonly pricing?: PricingService,
    @Optional() private readonly invoicing?: InvoicingService,
    @Optional() @InjectQueue('notifications') private readonly notifyQueue?: Queue,
  ) {}

  private readonly logger = new Logger(OrdersService.name);

  async create(
    organisationId: string,
    dto: CreateOrderDto,
    actor: ChangeActor = DEFAULT_ACTOR,
  ): Promise<CreateOrderResult> {
    const channel = dto.channel ?? 'manual';
    if (dto.channelOrderId) {
      const existing = await this.orders.findOne({
        where: { organisationId, channel, channelOrderId: dto.channelOrderId },
        relations: { lines: true },
      });
      if (existing) return { order: existing, duplicate: true };
    }

    let totals;
    try {
      totals = computeOrderTotals(dto.lines, dto);
    } catch (error) {
      throw new BadRequestException((error as Error).message);
    }

    const prepaid = dto.paymentMode === 'prepaid';
    const order = this.orders.create({
      organisationId,
      orderNo: dto.orderNo ?? generateOrderNo(),
      channel,
      channelOrderId: dto.channelOrderId ?? null,
      channelOrderNo: dto.channelOrderNo ?? null,
      source: dto.isB2b ? 'b2b' : (SOURCE_BY_CHANNEL[channel] ?? 'channel'),
      status: 'received',
      orderDate: dto.orderDate ? new Date(dto.orderDate) : new Date(),
      paymentMode: dto.paymentMode,
      paymentStatus: prepaid ? 'paid' : 'pending',
      currency: 'INR',
      subtotalPaise: totals.subtotalPaise,
      discountPaise: totals.discountPaise,
      shippingChargedPaise: totals.shippingChargedPaise,
      codChargePaise: totals.codChargePaise,
      giftwrapPaise: totals.giftwrapPaise,
      taxPaise: totals.taxPaise,
      totalPaise: totals.totalPaise,
      paidPaise: prepaid ? totals.totalPaise : 0,
      codToCollectPaise: dto.paymentMode === 'cod' ? totals.totalPaise : 0,
      customerName: dto.customerName,
      customerPhone: dto.customerPhone.replace(/^\+91/, ''),
      customerEmail: dto.customerEmail ?? null,
      shippingAddress: { ...dto.shippingAddress, country: dto.shippingAddress.country ?? 'IN' },
      billingAddress: dto.billingAddress
        ? { ...dto.billingAddress, country: dto.billingAddress.country ?? 'IN' }
        : null,
      shipFromLocationId: dto.shipFromLocationId ?? null,
      priority: dto.priority ?? false,
      isGift: dto.isGift ?? false,
      isB2b: dto.isB2b ?? false,
      poNumber: dto.poNumber ?? null,
      poDate: dto.poDate ?? null,
      paymentTermsDays: dto.paymentTermsDays ?? null,
      tags: dto.tags ?? [],
      exceptions: [],
      customerNote: dto.customerNote ?? null,
      notes: dto.notes ?? null,
      weightEstimateG: estimateWeight(dto),
      channelRaw: dto.channelRaw ?? null,
      lines: dto.lines.map((line, index) =>
        Object.assign(new OrderLine(), {
          lineNo: index + 1,
          sku: line.sku,
          channelSku: line.channelSku ?? null,
          titleSnapshot: line.title,
          hsnCode: line.hsnCode ?? null,
          status: 'open',
          qtyOrdered: line.qty,
          unitPricePaise: line.unitPricePaise,
          taxRate: (line.taxRate ?? 0).toFixed(2),
          weightG: line.weightG ?? null,
          ...totals.lines[index],
        }),
      ),
    });

    try {
      const saved = await this.dataSource.transaction(async (manager) => {
        const created = await manager.save(order);
        // §7.5: link the order to its customer party (by phone hash, then email hash).
        created.customerPartyId = await this.customers.upsertFromOrder(manager, created);
        await recordOrderCreated(manager, created, actor);
        // §7.5 blocklist: `all` holds every order, `cod` holds COD orders (design note 08).
        await this.holdIfBlocklisted(manager, created, actor);
        const stamp = await this.sla?.stampOrder(manager, created.id);
        if (stamp) Object.assign(created, stamp);
        // §10 risk scoring → auto-confirm / WhatsApp confirm / call desk / hold (Phase 9).
        const assessment = this.risk
          ? await this.risk.assess(manager, organisationId, created.id, 'created', actor)
          : null;
        if (assessment)
          await this.applyRiskOutcome(manager, organisationId, created.id, assessment, actor);
        return { created, assessment };
      });
      await this.afterRisk(organisationId, saved.created.id, saved.assessment, actor);
      await this.recomputeExpected(organisationId, saved.created.id);
      const fresh = await this.orders.findOne({
        where: { id: saved.created.id, organisationId },
        relations: { lines: true },
        order: { lines: { lineNo: 'ASC' } },
      });
      return { order: fresh ?? saved.created, duplicate: false };
    } catch (error) {
      if ((error as { code?: string }).code === UNIQUE_VIOLATION)
        throw new ConflictException(`Order ${order.orderNo} already exists for ${channel}`);
      throw error;
    }
  }

  /**
   * Orders list (§5.1, §11): filters, whitelisted sort, keyset cursor, total and status facets.
   * Status facets use the same filters without the status ones, so every tab shows its count.
   * Legacy `page`/`pageSize` offset paging still works when `page` is given without `cursor`.
   */
  async list(
    organisationId: string,
    query: ListOrdersQuery,
    claims: CallerClaims | null = null,
  ): Promise<OrderPage> {
    const sort = parseSort(query.sort, ORDER_SORTS, '-order_date');
    const filtered = (withStatus: boolean) =>
      applyScopes(
        applyOrderFilters(
          this.orders
            .createQueryBuilder('o')
            .where('o.organisation_id = :organisationId', { organisationId }),
          query,
          withStatus,
        ),
        'o',
        claims,
      );
    const legacy = !query.cursor && query.page !== undefined;

    const [statusFacet, total, page] = await Promise.all([
      countFacet(filtered(false), 'o.status'),
      filtered(true).getCount(),
      legacy
        ? this.legacyPage(filtered(true), sort, query.page ?? 1, query.pageSize ?? 20)
        : fetchCursorPage(filtered(true), sort, {
            cursor: query.cursor,
            limit: clampLimit(query.limit),
            idColumn: 'o.id',
          }),
    ]);
    const result: OrderPage = {
      items: await this.withLineCounts(page.items),
      nextCursor: page.nextCursor,
      total,
      facets: { status: statusFacet },
    };
    if (legacy) Object.assign(result, { page: query.page, pageSize: query.pageSize ?? 20 });
    return result;
  }

  /** Adds `lineCount` and `unitCount` (sum of ordered quantities) for the list's Items column. */
  private async withLineCounts(items: Order[]): Promise<Order[]> {
    if (!items.length) return items;
    const rows = await this.dataSource.query<{ order_id: string; lines: number; units: number }[]>(
      `SELECT order_id, COUNT(*)::int AS lines, COALESCE(SUM(qty_ordered), 0)::int AS units
       FROM order_lines WHERE order_id = ANY($1) GROUP BY order_id`,
      [items.map((order) => order.id)],
    );
    const byOrder = new Map(rows.map((row) => [row.order_id, row]));
    return items.map((order) =>
      Object.assign(order, {
        lineCount: byOrder.get(order.id)?.lines ?? 0,
        unitCount: byOrder.get(order.id)?.units ?? 0,
      }),
    );
  }

  private async legacyPage(
    builder: SelectQueryBuilder<Order>,
    sort: ParsedSort<Order>,
    page: number,
    pageSize: number,
  ): Promise<{ items: Order[]; nextCursor: null }> {
    const items = await builder
      .orderBy(sort.field.expression, sort.direction)
      .addOrderBy('o.id', sort.direction)
      .offset((page - 1) * pageSize)
      .limit(pageSize)
      .getMany();
    return { items, nextCursor: null };
  }

  async stats(organisationId: string): Promise<OrderStats> {
    const scoped = () =>
      this.orders
        .createQueryBuilder('o')
        .where('o.organisation_id = :organisationId', { organisationId });
    const [statusRows, paymentRows, money, dailyRows] = await Promise.all([
      scoped()
        .select('o.status', 'key')
        .addSelect('COUNT(*)::int', 'count')
        .groupBy('o.status')
        .getRawMany<{ key: string; count: number }>(),
      scoped()
        .select('o.payment_mode', 'key')
        .addSelect('COUNT(*)::int', 'count')
        .groupBy('o.payment_mode')
        .getRawMany<{ key: string; count: number }>(),
      scoped()
        .select(
          `COALESCE(SUM(o.total_paise) FILTER (WHERE o.status <> 'cancelled'), 0)::text`,
          'booked',
        )
        .addSelect(`COUNT(*) FILTER (WHERE o.status <> 'cancelled')::int`, 'active')
        .addSelect(
          `COALESCE(SUM(o.cod_to_collect_paise) FILTER (WHERE o.status IN ('received','pending_confirmation','confirmed','on_hold','allocated','packed','shipped')), 0)::text`,
          'codPending',
        )
        .addSelect(
          `COUNT(*) FILTER (WHERE (o.order_date AT TIME ZONE 'Asia/Kolkata')::date = (now() AT TIME ZONE 'Asia/Kolkata')::date)::int`,
          'today',
        )
        .getRawOne<{ booked: string; active: number; codPending: string; today: number }>(),
      scoped()
        .select(`to_char((o.order_date AT TIME ZONE 'Asia/Kolkata')::date, 'YYYY-MM-DD')`, 'date')
        .addSelect('COUNT(*)::int', 'orders')
        .addSelect(
          `COALESCE(SUM(o.total_paise) FILTER (WHERE o.status <> 'cancelled'), 0)::text`,
          'value',
        )
        .andWhere(
          `o.order_date >= (date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') - interval '13 days') AT TIME ZONE 'Asia/Kolkata'`,
        )
        .groupBy('1')
        .getRawMany<{ date: string; orders: number; value: string }>(),
    ]);
    const byStatus = Object.fromEntries(statusRows.map((r) => [r.key, Number(r.count)]));
    const byPaymentMode = Object.fromEntries(paymentRows.map((r) => [r.key, Number(r.count)]));
    const totalOrders = statusRows.reduce((sum, r) => sum + Number(r.count), 0);
    const booked = Number(money?.booked ?? 0);
    const active = Number(money?.active ?? 0);
    const dailyByDate = new Map(dailyRows.map((r) => [r.date, r]));
    const daily = lastDaysIst(14).map((date) => ({
      date,
      orders: Number(dailyByDate.get(date)?.orders ?? 0),
      valuePaise: Number(dailyByDate.get(date)?.value ?? 0),
    }));
    return {
      totalOrders,
      byStatus,
      byPaymentMode,
      bookedPaise: booked,
      codPendingPaise: Number(money?.codPending ?? 0),
      averageOrderPaise: active ? Math.round(booked / active) : 0,
      ordersToday: Number(money?.today ?? 0),
      daily,
    };
  }

  /** Full record (§5.2, §11): order, lines, the action bar and the open hold. */
  async findOne(organisationId: string, id: string): Promise<OrderDetail> {
    return this.describe(await this.loadOrder(organisationId, id));
  }

  /** Cancels through the order status machine (§4, §10): refused after shipping or while packed. */
  cancel(
    organisationId: string,
    id: string,
    dto: CancelOrderDto,
    actor: ChangeActor = DEFAULT_ACTOR,
  ): Promise<OrderDetail> {
    return this.transition(organisationId, id, 'cancel', dto, actor);
  }

  /**
   * `POST /v1/orders/:id/{confirm|hold|release|cancel|complete}` (§11). Status, history, outbox
   * event and hold row commit in one transaction; 409 with the machine's refusal.
   */
  async transition(
    organisationId: string,
    id: string,
    action: OrderTransitionAction,
    dto: TransitionOrderDto,
    actor: ChangeActor = DEFAULT_ACTOR,
  ): Promise<OrderDetail> {
    checkReason(action, dto.reasonCode);
    const order = await this.loadOrder(organisationId, id);
    if (dto.version !== undefined && dto.version !== order.version)
      throw new ConflictException('The order changed meanwhile; reload and try again.');
    await this.runTransition(order, action, dto, actor);
    if (action === 'confirm') await this.afterConfirm(organisationId, id, actor);
    return this.findOne(organisationId, id);
  }

  /**
   * `POST /v1/orders/bulk/:action` (§5.1 bulk actions). Each order runs in its own transaction, so
   * one refusal never undoes the others; the response reports every id.
   */
  async bulkTransition(
    organisationId: string,
    action: OrderTransitionAction,
    dto: BulkTransitionDto,
    actor: ChangeActor = DEFAULT_ACTOR,
  ): Promise<BulkTransitionResult> {
    checkReason(action, dto.reasonCode);
    const ids = [...new Set(dto.ids.map((value) => value.toLowerCase()))];
    const results: BulkItemResult[] = [];
    for (let start = 0; start < ids.length; start += BULK_CONCURRENCY) {
      const chunk = ids.slice(start, start + BULK_CONCURRENCY);
      results.push(
        ...(await Promise.all(
          chunk.map(async (id): Promise<BulkItemResult> => {
            try {
              const order = await this.loadOrder(organisationId, id);
              const { to } = await this.runTransition(order, action, dto, actor);
              if (action === 'confirm' && (await this.autoAllocate(organisationId, id, actor)))
                return { id, ok: true, status: (await this.loadOrder(organisationId, id)).status };
              return { id, ok: true, status: to };
            } catch (error) {
              return { id, ok: false, error: bulkErrorMessage(error) };
            }
          }),
        )),
      );
    }
    const succeeded = results.filter((r) => r.ok).length;
    return { results, succeeded, failed: results.length - succeeded };
  }

  /** `GET /v1/orders/reasons`: catalogues for the cancel and hold dialogs. */
  reasons(): OrderReasons {
    return {
      cancel: CANCEL_REASONS.map((code) => ({ code, label: CANCEL_REASON_LABELS[code] })),
      hold: HOLD_REASONS.map((code) => ({ code, label: HOLD_REASON_LABELS[code] })),
      slaBreach: slaBreachReasonCatalogue(),
    };
  }

  /** After a confirm commits: auto-allocate (§8.8) and, when set, invoice prepaid orders now (§6.6). */
  private async afterConfirm(organisationId: string, id: string, actor: ChangeActor) {
    await this.autoAllocate(organisationId, id, actor);
    if (!this.invoicing || !this.orderSettings) return;
    try {
      const settings = await this.orderSettings.get(organisationId);
      const order = await this.orders.findOne({ where: { id, organisationId } });
      if (settings.invoicing.invoiceAt === 'confirmation' && order?.paymentMode === 'prepaid')
        await this.invoicing.issueForOrder(null, organisationId, id, actor);
    } catch (error) {
      this.logger.warn(`Invoice at confirmation for ${id} not issued: ${(error as Error).message}`);
    }
  }

  /**
   * Applies the risk outcome inside the creating transaction (Build Spec 1 §10 bands). Only an
   * order still in Received moves; a blocklist hold placed just before wins.
   */
  private async applyRiskOutcome(
    manager: EntityManager,
    organisationId: string,
    id: string,
    a: Assessment,
    actor: ChangeActor,
  ): Promise<void> {
    const order = await manager.findOne(Order, { where: { id, organisationId } });
    if (!order || order.status !== 'received') return;
    const system: ChangeActor = { ...actor, source: 'system' };
    const why = `Risk ${a.result.score} (${a.result.band})${a.result.rulesFired.length ? `: ${a.result.rulesFired.map((h) => h.label).join(', ')}` : ''}`;
    switch (a.outcome) {
      case 'auto_confirm':
        await transitionOrder(manager, order, 'auto_confirm', {
          actor: system,
          note: `Auto-confirmed. ${why}`,
          context: { riskRequiresConfirmation: false, autoConfirmEnabled: true },
          changes: { confirmationStatus: 'confirmed' },
        });
        await this.sla?.stampOrder(manager, id);
        return;
      case 'customer_confirmation':
      case 'desk_call':
        await transitionOrder(manager, order, 'evaluate', {
          actor: system,
          note:
            a.outcome === 'desk_call'
              ? `High risk: verify by call. ${why}`
              : `Customer confirmation requested on WhatsApp. ${why}`,
          context: { riskRequiresConfirmation: true },
          changes: {
            confirmationStatus: a.outcome === 'desk_call' ? 'desk_call' : 'awaiting_customer',
            confirmationRequestedAt: new Date(),
          },
        });
        return;
      case 'hold_risk':
      case 'hold_cod_limit': {
        const reasonCode = a.outcome === 'hold_risk' ? 'risk_high' : 'cod_limit';
        const note =
          a.outcome === 'hold_risk'
            ? `High risk held for review. ${why}`
            : 'COD amount above the limit for this order or pincode class.';
        await transitionOrder(manager, order, 'hold', {
          actor: system,
          reasonCode,
          note,
          changes: { holdReasonCode: reasonCode },
        });
        await manager.insert(OrderHold, {
          organisationId,
          orderId: id,
          reasonCode,
          note,
          placedBy: null,
        });
        return;
      }
      default:
        return;
    }
  }

  /** After the create commits: allocate auto-confirmed orders, send the WhatsApp prompt. */
  private async afterRisk(
    organisationId: string,
    id: string,
    a: Assessment | null,
    actor: ChangeActor,
  ): Promise<void> {
    if (!a) return;
    if (a.outcome === 'auto_confirm') await this.afterConfirm(organisationId, id, actor);
    if (a.outcome === 'customer_confirmation')
      await this.sendConfirmationPrompt(organisationId, id);
  }

  private async recomputeExpected(organisationId: string, id: string): Promise<void> {
    try {
      await this.pricing?.recompute(organisationId, id);
    } catch (error) {
      this.logger.warn(`Expected values for ${id} not computed: ${(error as Error).message}`);
    }
  }

  /** WhatsApp Confirm / Cancel prompt (ClickPost COD verification), per notification settings. */
  private async sendConfirmationPrompt(organisationId: string, id: string): Promise<void> {
    const settings = await this.orderSettings?.get(organisationId);
    const channels = settings?.notifications.confirmation ?? {
      whatsapp: true,
      email: false,
      sms: false,
    };
    const channel = channels.whatsapp
      ? 'whatsapp'
      : channels.sms
        ? 'sms'
        : channels.email
          ? 'email'
          : null;
    if (!channel || !this.notifyQueue) return;
    const order = await this.orders.findOne({ where: { id, organisationId } });
    if (!order) return;
    const job = {
      kind: 'order_confirmation_prompt',
      organisationId,
      orderId: id,
      channel,
      template: 'order_confirm_v1',
      to: channel === 'email' ? order.customerEmail : order.customerPhone,
      variables: {
        name: order.customerName,
        orderNo: order.orderNo,
        amount: (order.totalPaise / 100).toFixed(2),
        paymentMode: order.paymentMode,
      },
      buttons: [
        { id: 'confirm', label: 'Confirm order', payload: `${id}:confirm` },
        { id: 'cancel', label: 'Cancel order', payload: `${id}:cancel` },
      ],
    };
    try {
      await Promise.race([
        this.notifyQueue.add(job, { attempts: 3, removeOnComplete: 1000 }),
        new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 2000)),
      ]);
    } catch (error) {
      this.logger.warn(`Confirmation prompt for ${order.orderNo} not queued: ${String(error)}`);
    }
  }

  /**
   * `POST /v1/orders/:id/confirmation-reply`: the customer's WhatsApp button, or the desk's call
   * result. Confirm runs the normal confirm (allocation follows); cancel uses `not_confirmed`.
   */
  async confirmationReply(
    organisationId: string,
    id: string,
    reply: 'confirm' | 'cancel',
    channel: 'whatsapp' | 'call' | 'sms' | 'email',
    actor: ChangeActor = DEFAULT_ACTOR,
  ): Promise<OrderDetail> {
    const order = await this.loadOrder(organisationId, id);
    if (order.status !== 'pending_confirmation')
      throw new ConflictException('This order is not waiting for confirmation.');
    const via =
      channel === 'call'
        ? 'on a call'
        : `on ${channel === 'whatsapp' ? 'WhatsApp' : channel.toUpperCase()}`;
    if (reply === 'confirm')
      return this.transition(
        organisationId,
        id,
        'confirm',
        { note: `Customer confirmed ${via}.` },
        actor,
      );
    const result = await this.transition(
      organisationId,
      id,
      'cancel',
      { reasonCode: 'not_confirmed', note: `Customer cancelled ${via}.` },
      actor,
    );
    await this.orders.update({ id, organisationId }, { confirmationStatus: 'cancelled' });
    return Object.assign(result, { confirmationStatus: 'cancelled' });
  }

  /** `POST /v1/orders/:id/risk/evaluate`: re-score now (stored; status unchanged). */
  async reEvaluateRisk(organisationId: string, id: string, actor: ChangeActor = DEFAULT_ACTOR) {
    if (!this.risk) throw new BadRequestException('Risk scoring is not available.');
    await this.loadOrder(organisationId, id);
    const a = await this.dataSource.transaction((manager) =>
      this.risk!.assess(manager, organisationId, id, 'manual', actor),
    );
    return a.evaluation;
  }

  /**
   * Confirmation timeouts (§8.8, §10), run by the 5-minute job: medium band with no reply →
   * `mediumTimeoutAction`; high band on the call desk → cancel after `highAutoCancelAfterHours`;
   * unconfirmed COD → cancel after `autoCancelUnconfirmedCodAfterHours`. Each order on its own.
   */
  async runConfirmationTimeouts(
    now = new Date(),
  ): Promise<{ confirmed: number; cancelled: number }> {
    const done = { confirmed: 0, cancelled: 0 };
    if (!this.orderSettings) return done;
    const orgs: { organisation_id: string }[] = await this.dataSource.query(
      `SELECT DISTINCT organisation_id FROM orders WHERE status IN ('received', 'pending_confirmation')`,
    );
    for (const { organisation_id: org } of orgs) {
      const settings = await this.orderSettings.get(org);
      const r = settings.confirmationAndRisk;
      const hoursAgo = (h: number) => new Date(now.getTime() - h * 3_600_000);
      const act = async (rows: { id: string }[], reply: 'confirm' | 'cancel', note: string) => {
        for (const row of rows) {
          try {
            if (reply === 'confirm')
              await this.transition(
                org,
                row.id,
                'confirm',
                { note },
                { source: 'system', by: null },
              );
            else
              await this.transition(
                org,
                row.id,
                'cancel',
                { reasonCode: 'not_confirmed', note },
                { source: 'system', by: null },
              );
            done[reply === 'confirm' ? 'confirmed' : 'cancelled'] += 1;
          } catch (error) {
            this.logger.warn(`Confirmation timeout on ${row.id}: ${(error as Error).message}`);
          }
        }
      };
      const medium = await this.dataSource.query(
        `SELECT id FROM orders WHERE organisation_id = $1 AND status = 'pending_confirmation'
           AND confirmation_status = 'awaiting_customer' AND confirmation_requested_at < $2 LIMIT 200`,
        [org, hoursAgo(r.mediumTimeoutHours)],
      );
      await act(
        medium,
        r.mediumTimeoutAction,
        `No reply within ${r.mediumTimeoutHours} h: ${r.mediumTimeoutAction === 'confirm' ? 'auto-confirmed' : 'cancelled'}.`,
      );
      if (r.highAutoCancelAfterHours !== null) {
        const high = await this.dataSource.query(
          `SELECT id FROM orders WHERE organisation_id = $1 AND status = 'pending_confirmation'
             AND confirmation_status = 'desk_call' AND confirmation_requested_at < $2 LIMIT 200`,
          [org, hoursAgo(r.highAutoCancelAfterHours)],
        );
        await act(
          high,
          'cancel',
          `Not verified within ${r.highAutoCancelAfterHours} h: cancelled.`,
        );
      }
      const codHours = settings.cancellation.autoCancelUnconfirmedCodAfterHours;
      if (codHours !== null) {
        const cod = await this.dataSource.query(
          `SELECT id FROM orders WHERE organisation_id = $1 AND payment_mode = 'cod'
             AND status IN ('received', 'pending_confirmation') AND created_at < $2 LIMIT 200`,
          [org, hoursAgo(codHours)],
        );
        await act(cod, 'cancel', `COD order not confirmed within ${codHours} h: cancelled.`);
      }
    }
    return done;
  }

  private async loadOrder(organisationId: string, id: string): Promise<Order> {
    const order = await this.orders.findOne({
      where: { id, organisationId },
      relations: { lines: true },
      order: { lines: { lineNo: 'ASC' } },
    });
    if (!order) throw new NotFoundException(`Order ${id} not found`);
    return order;
  }

  private async describe(order: Order): Promise<OrderDetail> {
    const [context, hold] = await Promise.all([
      this.contextFor(order),
      order.status === 'on_hold'
        ? this.holds.findOne({
            where: {
              organisationId: order.organisationId,
              orderId: order.id,
              releasedAt: IsNull(),
            },
            order: { placedAt: 'DESC' },
          })
        : Promise.resolve(null),
    ]);
    const actions = availableActions(orderMachine, order.status, context)
      .filter((a) => (ORDER_TRANSITION_ACTIONS as readonly string[]).includes(a.action))
      .map((a) => a as OrderActionView);
    return Object.assign(order, {
      actions,
      activeHold: hold
        ? { reasonCode: hold.reasonCode, note: hold.note, placedAt: hold.placedAt }
        : null,
    });
  }

  /**
   * §8.8 `autoAllocateOnConfirm`: allocation runs after the confirm commits, so a stock or courier
   * problem never undoes the confirm (the order then stays confirmed, or held with a reason).
   */
  private async autoAllocate(
    organisationId: string,
    id: string,
    actor: ChangeActor,
  ): Promise<boolean> {
    if (!this.allocation) return false;
    try {
      return !!(await this.allocation.autoAllocateIfEnabled(organisationId, id, {
        ...actor,
        source: 'system',
      }));
    } catch {
      return false;
    }
  }

  /** Guard facts the desk actions need (§4). Only `complete` needs a lookup. */
  private async contextFor(order: Order): Promise<OrderContext> {
    if (order.status !== 'delivered') return {};
    const delivered = await this.history.findOne({
      where: { organisationId: order.organisationId, orderId: order.id, toStatus: 'delivered' },
      order: { changedAt: 'DESC' },
    });
    return { returnWindowClosed: returnWindowClosed(delivered?.changedAt ?? null) };
  }

  private async holdIfBlocklisted(manager: EntityManager, order: Order, actor: ChangeActor) {
    if (!order.customerPartyId) return;
    const [customer] = await manager.query(
      `SELECT blocked, block_scope, block_reason FROM customers WHERE id = $1`,
      [order.customerPartyId],
    );
    if (!customer?.blocked) return;
    const cod = order.paymentMode === 'cod' || order.codToCollectPaise > 0;
    if (customer.block_scope !== 'all' && !cod) return;
    if (!transition(orderMachine, order.status, 'hold', {}, 'customer_blocklisted').ok) return;
    const note = `Customer is blocklisted (${customer.block_scope === 'all' ? 'all orders' : 'COD'})${customer.block_reason ? `: ${customer.block_reason}` : ''}`;
    await transitionOrder(manager, order, 'hold', {
      actor: { ...actor, source: 'system' },
      reasonCode: 'customer_blocklisted',
      note,
      changes: { holdReasonCode: 'customer_blocklisted' },
    });
    await manager.insert(OrderHold, {
      organisationId: order.organisationId,
      orderId: order.id,
      reasonCode: 'customer_blocklisted',
      note,
      placedBy: null,
    });
    // The create response shows the order as it now is.
    order.status = 'on_hold';
    order.holdReasonCode = 'customer_blocklisted';
  }

  /** §10: a prepaid order cancelled after payment gets a refund record for what was paid. */
  private async refundCancelled(organisationId: string, orderId: string, actor: ChangeActor) {
    if (!this.refunds) return;
    try {
      const order = await this.orders.findOneBy({ id: orderId, organisationId });
      if (!order || order.status !== 'cancelled' || order.paidPaise <= 0) return;
      const amount = await this.refunds.refundableFor(this.dataSource.manager, order);
      if (amount <= 0) return;
      await this.refunds.create(
        organisationId,
        {
          orderId,
          amountPaise: amount,
          reason: 'cancellation',
          note: 'Order cancelled after payment',
        },
        { source: actor.by ? 'user' : 'system', by: actor.by ?? null, requestId: actor.requestId },
      );
    } catch (error) {
      this.logger.warn(
        `Cancellation refund for ${orderId} not created: ${(error as Error).message}`,
      );
    }
  }

  private async runTransition(
    order: Order,
    action: OrderTransitionAction,
    dto: TransitionOrderDto,
    actor: ChangeActor,
  ): Promise<OrderTransitionResult> {
    const context = action === 'complete' ? await this.contextFor(order) : {};
    const { organisationId, id } = order;
    const reasonCode = dto.reasonCode;
    const note = dto.note ?? undefined;
    const result = await this.dataSource.transaction(async (manager) => {
      const closeOpenHold = () =>
        manager.update(
          OrderHold,
          { organisationId, orderId: id, releasedAt: IsNull() },
          { releasedAt: new Date(), releasedBy: actor.by ?? null },
        );
      switch (action) {
        case 'confirm': {
          const result = await transitionOrder(manager, order, action, {
            actor,
            reasonCode,
            note,
            changes: { confirmationStatus: 'confirmed' },
          });
          // §10 SLA: ship_by and the promise are known once the order is confirmed.
          await this.sla?.stampOrder(manager, id);
          return result;
        }
        case 'hold': {
          const result = await transitionOrder(manager, order, action, {
            actor,
            reasonCode,
            note,
            changes: { holdReasonCode: reasonCode },
          });
          await manager.insert(OrderHold, {
            organisationId,
            orderId: id,
            reasonCode,
            note: note ?? null,
            placedBy: actor.by ?? null,
          });
          return result;
        }
        case 'release': {
          const result = await transitionOrder(manager, order, action, {
            actor,
            reasonCode,
            note,
            changes: { holdReasonCode: null },
          });
          await closeOpenHold();
          return result;
        }
        case 'complete':
          return transitionOrder(manager, order, action, { actor, reasonCode, note, context });
        case 'cancel': {
          const wasOnHold = order.status === 'on_hold';
          // §10 / addendum A3: an allocated order gives its stock back before it is cancelled.
          if (order.status === 'allocated' && this.allocation)
            await this.allocation.releaseWithin(manager, order, actor);
          const result = await transitionOrder(manager, order, action, {
            actor,
            reasonCode,
            note,
            changes: {
              cancelledAt: new Date(),
              cancelReasonCode: reasonCode,
              cancelNote: note ?? null,
              cancelledBy: actor.by ?? null,
              ...(wasOnHold ? { holdReasonCode: null } : {}),
            },
          });
          // A cancelled order keeps no open hold.
          if (wasOnHold) await closeOpenHold();
          // Every line is cancelled with the order.
          await recordLineChanges(
            manager,
            order,
            order.lines.map((line) => ({ line, to: 'cancelled' as const })),
            'cancel',
            actor,
            reasonCode,
          );
          await manager
            .createQueryBuilder()
            .update(OrderLine)
            .set({ status: 'cancelled', qtyCancelled: () => 'qty_ordered' })
            .where('order_id = :id', { id })
            .execute();
          return result;
        }
      }
    });
    if (action === 'cancel') await this.refundCancelled(organisationId, id, actor);
    return result as OrderTransitionResult;
  }
}

/** Return window until order settings exist (§8.8 Returns "return window per channel"). */
export const DEFAULT_RETURN_WINDOW_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

export function returnWindowClosed(
  deliveredAt: Date | null,
  now = new Date(),
  windowDays = DEFAULT_RETURN_WINDOW_DAYS,
): boolean {
  return deliveredAt !== null && now.getTime() - deliveredAt.getTime() > windowDays * DAY_MS;
}

/** hold and cancel need a code from their catalogue (§8.8); 400 before anything is read. */
function checkReason(action: OrderTransitionAction, reasonCode: string | undefined): void {
  if (action === 'hold' && !(HOLD_REASONS as readonly string[]).includes(reasonCode ?? ''))
    throw new BadRequestException(`Choose a hold reason: ${HOLD_REASONS.join(', ')}.`);
  if (action === 'cancel' && !(CANCEL_REASONS as readonly string[]).includes(reasonCode ?? ''))
    throw new BadRequestException(`Choose a cancellation reason: ${CANCEL_REASONS.join(', ')}.`);
}

/** Plain-language error for one bulk item; unexpected errors are not echoed to the user. */
function bulkErrorMessage(error: unknown): string {
  if (error instanceof NotFoundException) return 'Order not found.';
  if (error instanceof HttpException) return error.message;
  return 'Something went wrong with this order; try it again on its own.';
}

const BULK_CONCURRENCY = 10;

const ORDER_SORTS: Record<string, SortField<Order>> = {
  order_date: {
    expression: 'o.order_date',
    type: 'timestamptz',
    value: (o) => new Date(o.orderDate).toISOString(),
  },
  total_paise: { expression: 'o.total_paise', type: 'bigint', value: (o) => o.totalPaise },
  // Orders without a ship-by time sort last when ascending.
  ship_by: {
    expression: `COALESCE(o.ship_by, 'infinity'::timestamptz)`,
    type: 'timestamptz',
    value: (o) => (o.shipBy ? new Date(o.shipBy).toISOString() : 'infinity'),
  },
  // Time left on the current SLA: process_by until confirmed, then ship_by; none sort last.
  sla: {
    expression: `COALESCE(CASE WHEN o.status IN ('received', 'pending_confirmation') THEN o.process_by WHEN o.status IN ('confirmed', 'on_hold', 'allocated', 'packed') THEN o.ship_by END, 'infinity'::timestamptz)`,
    type: 'timestamptz',
    value: (o) => {
      const due = slaDueAt(o);
      return due ? new Date(due).toISOString() : 'infinity';
    },
  },
};

/** The SLA time the order is working against now (list `sort=sla`), or null. */
export function slaDueAt(order: Pick<Order, 'status' | 'processBy' | 'shipBy'>): Date | null {
  if (order.status === 'received' || order.status === 'pending_confirmation')
    return order.processBy;
  if (['confirmed', 'on_hold', 'allocated', 'packed'].includes(order.status)) return order.shipBy;
  return null;
}

/** §5.1 filters, every one bound as a parameter. `withStatus` false drops status/statusIn (facets). */
export function applyOrderFilters(
  builder: SelectQueryBuilder<Order>,
  query: ListOrdersQuery,
  withStatus: boolean,
): SelectQueryBuilder<Order> {
  if (withStatus && query.status) builder.andWhere('o.status = :status', { status: query.status });
  if (withStatus && query.statusIn?.length)
    builder.andWhere('o.status IN (:...statusIn)', { statusIn: query.statusIn });
  if (query.paymentMode)
    builder.andWhere('o.payment_mode = :paymentMode', { paymentMode: query.paymentMode });
  if (query.riskBand) builder.andWhere('o.risk_band = :riskBand', { riskBand: query.riskBand });
  if (query.confirmationStatus)
    builder.andWhere('o.confirmation_status = :confirmationStatus', {
      confirmationStatus: query.confirmationStatus,
    });
  if (query.channel) builder.andWhere('o.channel = :channel', { channel: query.channel });
  if (query.source) builder.andWhere('o.source = :source', { source: query.source });
  if (query.priority !== undefined)
    builder.andWhere('o.priority = :priority', { priority: query.priority });
  if (query.isB2b !== undefined) builder.andWhere('o.is_b2b = :isB2b', { isB2b: query.isB2b });
  if (query.slaBreached !== undefined)
    builder.andWhere('o.sla_breached = :slaBreached', { slaBreached: query.slaBreached });
  // Same rule as /sla/summary atRisk, so the dashboard number links to this list.
  if (query.slaAtRisk)
    builder.andWhere(
      `NOT o.sla_breached AND (
        (o.status IN ('received', 'pending_confirmation') AND o.process_by > now() AND o.process_by <= now() + interval '${SLA_AT_RISK_HOURS} hours')
        OR (o.status IN ('confirmed', 'allocated', 'packed') AND o.ship_by > now() AND o.ship_by <= now() + interval '${SLA_AT_RISK_HOURS} hours'))`,
    );
  if (query.tag) builder.andWhere(':tag = ANY(o.tags)', { tag: query.tag });
  if (query.from) builder.andWhere('o.order_date >= :from', { from: query.from });
  if (query.to) builder.andWhere('o.order_date <= :to', { to: query.to });
  if (query.minTotalPaise !== undefined)
    builder.andWhere('o.total_paise >= :minTotalPaise', { minTotalPaise: query.minTotalPaise });
  if (query.maxTotalPaise !== undefined)
    builder.andWhere('o.total_paise <= :maxTotalPaise', { maxTotalPaise: query.maxTotalPaise });
  if (query.pincode)
    builder.andWhere(`o.shipping_address->>'pincode' = :pincode`, { pincode: query.pincode });
  const search = query.search?.trim();
  if (search) {
    // ILIKE '%term%' is served by the GIN trigram indexes (migration 1765370000000).
    const term = containsPattern(search);
    const phone = containsPattern(search.replace(/^\+91/, ''));
    builder.andWhere(
      new Brackets((q) =>
        q
          .where('o.order_no ILIKE :term')
          .orWhere('o.channel_order_id ILIKE :term')
          .orWhere('o.customer_name ILIKE :term')
          .orWhere('o.customer_phone ILIKE :phone'),
      ),
      { term, phone },
    );
  }
  return builder;
}

/** Action-bar entry (§5.2): enabled by the status machine, with the reason when disabled. */
export interface OrderActionView {
  action: OrderTransitionAction;
  label: string;
  enabled: boolean;
  reason?: string;
}

export interface ActiveHoldView {
  reasonCode: string;
  note: string | null;
  placedAt: Date;
}

export type OrderDetail = Order & { actions: OrderActionView[]; activeHold: ActiveHoldView | null };

export interface BulkItemResult {
  id: string;
  ok: boolean;
  status?: OrderStatus;
  error?: string;
}

export interface BulkTransitionResult {
  results: BulkItemResult[];
  succeeded: number;
  failed: number;
}

export interface OrderReasons {
  cancel: { code: string; label: string }[];
  hold: { code: string; label: string }[];
  /** Catalogue `sla_breach` (Phase 5): reasons the desk gives when resolving a breach. */
  slaBreach: { code: string; label: string }[];
}

/** YYYY-MM-DD for the last `count` days in India time, oldest first. */
function lastDaysIst(count: number, now = new Date()): string[] {
  const istToday = new Date(now.getTime() + 330 * 60_000);
  return Array.from({ length: count }, (_, i) => {
    const day = new Date(istToday);
    day.setUTCDate(istToday.getUTCDate() - (count - 1 - i));
    return day.toISOString().slice(0, 10);
  });
}

/** Sum of line weights, when every line has one (§10 declared weight before packing). */
function estimateWeight(dto: CreateOrderDto): number | null {
  if (!dto.lines.every((line) => line.weightG)) return null;
  return dto.lines.reduce((sum, line) => sum + (line.weightG ?? 0) * line.qty, 0);
}

function generateOrderNo(): string {
  const random = Math.floor(Math.random() * 36 ** 4)
    .toString(36)
    .padStart(4, '0');
  return `ORD-${Date.now().toString(36)}-${random}`.toUpperCase();
}

export interface OrderStats {
  totalOrders: number;
  byStatus: Record<string, number>;
  byPaymentMode: Record<string, number>;
  /** Value of orders that are not cancelled, in paise. */
  bookedPaise: number;
  /** COD still to collect on open orders (not delivered, RTO, returned, completed or cancelled). */
  codPendingPaise: number;
  averageOrderPaise: number;
  ordersToday: number;
  /** Order counts for the last 14 days (oldest first), by IST calendar day. */
  daily: { date: string; orders: number; valuePaise: number }[];
}
