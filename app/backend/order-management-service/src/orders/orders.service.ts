import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Brackets, DataSource, Repository } from 'typeorm';
import { CreateOrderDto } from './dto/create-order.dto';
import { ListOrdersQuery } from './dto/list-orders.query';
import { OrderLine } from './entities/order-line.entity';
import { Order } from './entities/order.entity';
import { OrderStatus, PaymentMode } from './entities/order.enums';
import { computeOrderTotals } from './order-totals';

/** Statuses from which an order can still be cancelled (before courier pickup). */
export const CANCELLABLE_STATUSES: readonly OrderStatus[] = [
  OrderStatus.New,
  OrderStatus.OnHold,
  OrderStatus.ReadyToShip,
  OrderStatus.CourierAssigned,
  OrderStatus.PickupScheduled,
];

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
      totals = computeOrderTotals(dto.lines, dto.shippingAmount, dto.discountAmount);
    } catch (error) {
      throw new BadRequestException((error as Error).message);
    }

    const order = this.orders.create({
      organisationId,
      orderNumber: dto.orderNumber ?? generateOrderNumber(),
      channel,
      channelOrderId: dto.channelOrderId ?? null,
      status: OrderStatus.New,
      paymentMode: dto.paymentMode,
      currency: 'INR',
      subtotalAmount: totals.subtotalAmount,
      shippingAmount: totals.shippingAmount,
      discountAmount: totals.discountAmount,
      taxAmount: totals.taxAmount,
      totalAmount: totals.totalAmount,
      codAmount: dto.paymentMode === PaymentMode.Cod ? totals.totalAmount : '0.00',
      customerName: dto.customerName,
      customerPhone: dto.customerPhone.replace(/^\+91/, ''),
      customerEmail: dto.customerEmail ?? null,
      shippingAddress: { ...dto.shippingAddress, country: dto.shippingAddress.country ?? 'IN' },
      billingAddress: dto.billingAddress
        ? { ...dto.billingAddress, country: dto.billingAddress.country ?? 'IN' }
        : null,
      pickupLocationId: dto.pickupLocationId ?? null,
      orderedAt: dto.orderedAt ? new Date(dto.orderedAt) : new Date(),
      channelPayload: dto.channelPayload ?? null,
      notes: dto.notes ?? null,
      lines: dto.lines.map((line, index) =>
        Object.assign(new OrderLine(), {
          lineNumber: index + 1,
          sku: line.sku,
          name: line.name,
          hsnCode: line.hsnCode ?? null,
          quantity: line.quantity,
          unitPrice: line.unitPrice.toFixed(2),
          taxRate: (line.taxRate ?? 0).toFixed(2),
          weightGrams: line.weightGrams ?? null,
          ...totals.lines[index],
        }),
      ),
    });

    try {
      const saved = await this.dataSource.transaction((manager) => manager.save(order));
      return { order: saved, duplicate: false };
    } catch (error) {
      if ((error as { code?: string }).code === UNIQUE_VIOLATION)
        throw new ConflictException(`Order ${order.orderNumber} already exists for ${channel}`);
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
    if (query.from) builder.andWhere('o.ordered_at >= :from', { from: query.from });
    if (query.to) builder.andWhere('o.ordered_at <= :to', { to: query.to });
    if (query.search) {
      const term = `%${query.search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      builder.andWhere(
        new Brackets((q) =>
          q
            .where('o.order_number ILIKE :term')
            .orWhere('o.channel_order_id ILIKE :term')
            .orWhere('o.customer_name ILIKE :term')
            .orWhere('o.customer_phone ILIKE :term'),
        ),
        { term },
      );
    }
    const [items, total] = await builder
      .orderBy('o.ordered_at', 'DESC')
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
          `COALESCE(SUM(o.total_amount) FILTER (WHERE o.status <> 'cancelled'), 0)::text`,
          'booked',
        )
        .addSelect(`COUNT(*) FILTER (WHERE o.status <> 'cancelled')::int`, 'active')
        .addSelect(
          `COALESCE(SUM(o.cod_amount) FILTER (WHERE o.status NOT IN ('delivered','rto','cancelled')), 0)::text`,
          'codPending',
        )
        .addSelect(
          `COUNT(*) FILTER (WHERE (o.ordered_at AT TIME ZONE 'Asia/Kolkata')::date = (now() AT TIME ZONE 'Asia/Kolkata')::date)::int`,
          'today',
        )
        .getRawOne<{ booked: string; active: number; codPending: string; today: number }>(),
      scoped()
        .select(`to_char((o.ordered_at AT TIME ZONE 'Asia/Kolkata')::date, 'YYYY-MM-DD')`, 'date')
        .addSelect('COUNT(*)::int', 'orders')
        .addSelect(
          `COALESCE(SUM(o.total_amount) FILTER (WHERE o.status <> 'cancelled'), 0)::text`,
          'value',
        )
        .andWhere(
          `o.ordered_at >= (date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') - interval '13 days') AT TIME ZONE 'Asia/Kolkata'`,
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
      value: Number(dailyByDate.get(date)?.value ?? 0).toFixed(2),
    }));
    return {
      totalOrders,
      byStatus,
      byPaymentMode,
      bookedValue: booked.toFixed(2),
      codPendingValue: Number(money?.codPending ?? 0).toFixed(2),
      averageOrderValue: (active ? booked / active : 0).toFixed(2),
      ordersToday: Number(money?.today ?? 0),
      daily,
    };
  }

  async findOne(organisationId: string, id: string): Promise<Order> {
    const order = await this.orders.findOne({
      where: { id, organisationId },
      relations: { lines: true },
      order: { lines: { lineNumber: 'ASC' } },
    });
    if (!order) throw new NotFoundException(`Order ${id} not found`);
    return order;
  }

  async cancel(organisationId: string, id: string, reason: string): Promise<Order> {
    const order = await this.findOne(organisationId, id);
    if (!CANCELLABLE_STATUSES.includes(order.status))
      throw new ConflictException(`Order in status ${order.status} cannot be cancelled`);
    order.status = OrderStatus.Cancelled;
    order.cancelledAt = new Date();
    order.cancellationReason = reason;
    await this.orders.update(
      { id, organisationId },
      { status: order.status, cancelledAt: order.cancelledAt, cancellationReason: reason },
    );
    return order;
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

function generateOrderNumber(): string {
  const random = Math.floor(Math.random() * 36 ** 4)
    .toString(36)
    .padStart(4, '0');
  return `ORD-${Date.now().toString(36)}-${random}`.toUpperCase();
}

export interface OrderStats {
  totalOrders: number;
  byStatus: Record<string, number>;
  byPaymentMode: Record<string, number>;
  /** Value of orders that are not cancelled. */
  bookedValue: string;
  /** COD amount on orders not yet delivered, returned or cancelled. */
  codPendingValue: string;
  averageOrderValue: string;
  ordersToday: number;
  /** Order counts for the last 14 days (oldest first), by IST calendar day. */
  daily: { date: string; orders: number; value: string }[];
}
