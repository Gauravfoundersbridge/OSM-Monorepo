import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { orderMachine, transition } from '@oms/oms-domain';
import { Brackets, DataSource, Repository } from 'typeorm';
import { CancelOrderDto, CreateOrderDto } from './dto/create-order.dto';
import { ListOrdersQuery } from './dto/list-orders.query';
import { OrderLine } from './entities/order-line.entity';
import { Order } from './entities/order.entity';
import { OrderSource } from './entities/order.enums';
import { computeOrderTotals } from './order-totals';

export interface OrderPage {
  items: Order[];
  total: number;
  page: number;
  pageSize: number;
}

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
  ) {}

  async create(organisationId: string, dto: CreateOrderDto): Promise<CreateOrderResult> {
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
      const saved = await this.dataSource.transaction((manager) => manager.save(order));
      return { order: saved, duplicate: false };
    } catch (error) {
      if ((error as { code?: string }).code === UNIQUE_VIOLATION)
        throw new ConflictException(`Order ${order.orderNo} already exists for ${channel}`);
      throw error;
    }
  }

  async list(organisationId: string, query: ListOrdersQuery): Promise<OrderPage> {
    const builder = this.orders
      .createQueryBuilder('o')
      .where('o.organisation_id = :organisationId', { organisationId });
    if (query.status) builder.andWhere('o.status = :status', { status: query.status });
    if (query.paymentMode)
      builder.andWhere('o.payment_mode = :paymentMode', { paymentMode: query.paymentMode });
    if (query.channel) builder.andWhere('o.channel = :channel', { channel: query.channel });
    if (query.from) builder.andWhere('o.order_date >= :from', { from: query.from });
    if (query.to) builder.andWhere('o.order_date <= :to', { to: query.to });
    if (query.search) {
      const term = `%${query.search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      builder.andWhere(
        new Brackets((q) =>
          q
            .where('o.order_no ILIKE :term')
            .orWhere('o.channel_order_id ILIKE :term')
            .orWhere('o.customer_name ILIKE :term')
            .orWhere('o.customer_phone ILIKE :term'),
        ),
        { term },
      );
    }
    const [items, total] = await builder
      .orderBy('o.order_date', 'DESC')
      .addOrderBy('o.id', 'DESC')
      .skip((query.page - 1) * query.pageSize)
      .take(query.pageSize)
      .getManyAndCount();
    return { items, total, page: query.page, pageSize: query.pageSize };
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

  async findOne(organisationId: string, id: string): Promise<Order> {
    const order = await this.orders.findOne({
      where: { id, organisationId },
      relations: { lines: true },
      order: { lines: { lineNo: 'ASC' } },
    });
    if (!order) throw new NotFoundException(`Order ${id} not found`);
    return order;
  }

  /** Cancels through the order status machine (§4, §10): refused after shipping or while packed. */
  async cancel(organisationId: string, id: string, dto: CancelOrderDto): Promise<Order> {
    const order = await this.findOne(organisationId, id);
    const result = transition(orderMachine, order.status, 'cancel', {}, dto.reasonCode);
    if (!result.ok) throw new ConflictException(result.reason);
    const cancelledAt = new Date();
    const updated = await this.orders.update(
      { id, organisationId, version: order.version },
      {
        status: result.to,
        cancelledAt,
        cancelReasonCode: dto.reasonCode,
        cancelNote: dto.note ?? null,
        version: order.version + 1,
      },
    );
    if (!updated.affected)
      throw new ConflictException('The order changed meanwhile; reload and try again.');
    // Every open line is cancelled with the order.
    await this.dataSource
      .createQueryBuilder()
      .update(OrderLine)
      .set({ status: 'cancelled', qtyCancelled: () => 'qty_ordered' })
      .where('order_id = :id', { id })
      .execute();
    return this.findOne(organisationId, id);
  }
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
