import { Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, In, Repository } from 'typeorm';
import { AppConfig } from '../config/config';
import {
  ListResult,
  SortField,
  clampLimit,
  containsPattern,
  fetchCursorPage,
  parseSort,
} from '../common/list';
import { Order } from '../orders/entities/order.entity';
import { OrderStatus } from '../orders/entities/order.enums';
import {
  IdentityKind,
  hashIdentity,
  identityKeys,
  normaliseEmail,
  normalisePhone,
} from './customer-identity';
import { ListCustomersQuery } from './dto/list-customers.query';
import { CustomerIdentity } from './entities/customer-identity.entity';
import { Customer } from './entities/customer.entity';

/** Customer as the API returns it: phone and email masked only (Build Spec 1 §14). */
export interface CustomerView {
  id: string;
  displayName: string;
  phoneMasked: string | null;
  emailMasked: string | null;
  firstOrderAt: Date | null;
  lastOrderAt: Date | null;
  ordersCount: number;
  lifetimeValuePaise: number;
  rtoCount: number;
  tags: string[];
  createdAt: Date;
}

export interface CustomerDetail extends CustomerView {
  identities: { kind: IdentityKind; masked: string }[];
  /** City and state of the latest order's shipping address. */
  city: string | null;
  state: string | null;
  recentOrders: {
    id: string;
    orderNo: string;
    channel: string;
    orderDate: Date;
    status: OrderStatus;
    paymentMode: string;
    totalPaise: number;
  }[];
}

/** The order fields the customer link reads. */
export type OrderForCustomer = Pick<
  Order,
  | 'id'
  | 'organisationId'
  | 'customerName'
  | 'customerPhone'
  | 'customerEmail'
  | 'orderDate'
  | 'totalPaise'
> & { customerPartyId?: string | null };

const SORTS: Record<string, SortField<Customer>> = {
  last_order_at: {
    expression: "COALESCE(c.last_order_at, 'epoch'::timestamptz)",
    type: 'timestamptz',
    value: (row) => (row.lastOrderAt ?? new Date(0)).toISOString(),
  },
  orders_count: { expression: 'c.orders_count', type: 'integer', value: (row) => row.ordersCount },
  lifetime_value_paise: {
    expression: 'c.lifetime_value_paise',
    type: 'bigint',
    value: (row) => row.lifetimeValuePaise,
  },
  display_name: { expression: 'c.display_name', type: 'varchar', value: (row) => row.displayName },
};

const RECENT_ORDERS = 10;

/** Customer parties (P1-10, Build Spec 1 §7.5). Every query is scoped to the organisation. */
@Injectable()
export class CustomersService {
  private readonly pepper: string;

  constructor(
    @InjectRepository(Customer) private readonly customers: Repository<Customer>,
    @InjectRepository(CustomerIdentity) private readonly identities: Repository<CustomerIdentity>,
    @InjectRepository(Order) private readonly orders: Repository<Order>,
    config: ConfigService,
  ) {
    this.pepper = config.getOrThrow<AppConfig>('app').customerHashPepper;
  }

  /**
   * Links the order to a customer party inside the caller's transaction: finds the party by
   * phone hash, then email hash, else creates one; updates its counters; adds any identity it
   * did not have yet (an identity already owned by another party is left for merge, §7.5); sets
   * `orders.customer_party_id`. Returns the party id, or null when the order has neither a usable
   * phone nor email (e.g. marketplace-masked). Idempotent for an order already linked.
   */
  async upsertFromOrder(
    manager: EntityManager,
    order: OrderForCustomer,
    attempt = 1,
  ): Promise<string | null> {
    if (order.customerPartyId) return order.customerPartyId;
    const keys = identityKeys(order.customerPhone, order.customerEmail, this.pepper);
    if (keys.length === 0) return null;
    const org = order.organisationId;
    const orderDate = new Date(order.orderDate).toISOString();
    const total = order.totalPaise ?? 0;

    let customerId = await this.findPartyId(manager, org, keys);
    if (customerId) {
      await manager.query(
        `UPDATE "customers" SET
           "orders_count" = "orders_count" + 1,
           "lifetime_value_paise" = "lifetime_value_paise" + $3,
           "first_order_at" = LEAST(COALESCE("first_order_at", $4::timestamptz), $4::timestamptz),
           "last_order_at" = GREATEST(COALESCE("last_order_at", $4::timestamptz), $4::timestamptz),
           "version" = "version" + 1, "updated_at" = now()
         WHERE "id" = $1 AND "organisation_id" = $2`,
        [customerId, org, total, orderDate],
      );
      await this.insertIdentities(manager, org, customerId, keys);
    } else {
      const [created] = (await manager.query(
        `INSERT INTO "customers"
           ("organisation_id", "display_name", "first_order_at", "last_order_at", "orders_count", "lifetime_value_paise")
         VALUES ($1, $2, $3::timestamptz, $3::timestamptz, 1, $4) RETURNING "id"`,
        [org, order.customerName.trim().slice(0, 255) || 'Customer', orderDate, total],
      )) as { id: string }[];
      customerId = created.id;
      const inserted = await this.insertIdentities(manager, org, customerId, keys);
      if (inserted === 0 && attempt < 3) {
        // Another order created the same party at the same time; use that one instead.
        await manager.query(`DELETE FROM "customers" WHERE "id" = $1 AND "organisation_id" = $2`, [
          customerId,
          org,
        ]);
        return this.upsertFromOrder(manager, order, attempt + 1);
      }
    }
    await manager.query(
      `UPDATE "orders" SET "customer_party_id" = $1 WHERE "id" = $2 AND "organisation_id" = $3`,
      [customerId, order.id, org],
    );
    order.customerPartyId = customerId;
    return customerId;
  }

  async list(organisationId: string, query: ListCustomersQuery): Promise<ListResult<CustomerView>> {
    const sort = parseSort(query.sort, SORTS, '-last_order_at');
    const builder = this.customers
      .createQueryBuilder('c')
      .where('c.organisation_id = :organisationId', { organisationId });
    const search = query.search?.trim();
    if (search) {
      const phone = normalisePhone(search);
      const email = normaliseEmail(search);
      const hash = phone
        ? hashIdentity('phone', phone, this.pepper)
        : email
          ? hashIdentity('email', email, this.pepper)
          : null;
      if (hash)
        builder.andWhere(
          `c.id IN (SELECT ci.customer_id FROM customer_identities ci
                     WHERE ci.organisation_id = :organisationId AND ci.value_hash = :hash)`,
          { hash },
        );
      else builder.andWhere('c.display_name ILIKE :name', { name: containsPattern(search) });
    }
    if (query.tag) builder.andWhere(':tag = ANY(c.tags)', { tag: query.tag });
    if (query.minOrders !== undefined)
      builder.andWhere('c.orders_count >= :minOrders', { minOrders: query.minOrders });
    if (query.hasRto !== undefined)
      builder.andWhere(query.hasRto ? 'c.rto_count > 0' : 'c.rto_count = 0');

    const total = await builder.clone().getCount();
    const page = await fetchCursorPage(builder, sort, {
      cursor: query.cursor,
      limit: clampLimit(query.limit),
      idColumn: 'c.id',
    });
    const identities = page.items.length
      ? await this.identities.find({
          where: { organisationId, customerId: In(page.items.map((c) => c.id)) },
          order: { createdAt: 'ASC' },
        })
      : [];
    return {
      items: page.items.map((c) => this.toView(c, identities)),
      nextCursor: page.nextCursor,
      total,
      facets: {},
    };
  }

  async get(organisationId: string, id: string): Promise<CustomerDetail> {
    const customer = await this.customers.findOne({ where: { id, organisationId } });
    if (!customer) throw new NotFoundException('Customer not found.');
    const identities = await this.identities.find({
      where: { organisationId, customerId: id },
      order: { createdAt: 'ASC' },
    });
    const orders = await this.orders.find({
      where: { organisationId, customerPartyId: id },
      order: { orderDate: 'DESC' },
      take: RECENT_ORDERS,
    });
    const latest = orders[0]?.shippingAddress;
    return {
      ...this.toView(customer, identities),
      identities: identities.map((i) => ({ kind: i.kind, masked: i.masked })),
      city: latest?.city ?? null,
      state: latest?.state ?? null,
      recentOrders: orders.map((o) => ({
        id: o.id,
        orderNo: o.orderNo,
        channel: o.channel,
        orderDate: o.orderDate,
        status: o.status,
        paymentMode: o.paymentMode,
        totalPaise: o.totalPaise,
      })),
    };
  }

  private async findPartyId(
    manager: EntityManager,
    org: string,
    keys: ReturnType<typeof identityKeys>,
  ): Promise<string | null> {
    const rows = (await manager.query(
      `SELECT "customer_id", "kind" FROM "customer_identities"
        WHERE "organisation_id" = $1 AND "value_hash" = ANY($2::char(64)[])`,
      [org, keys.map((k) => k.valueHash)],
    )) as { customer_id: string; kind: IdentityKind }[];
    // Phone is the stronger key (§7.5): prefer the party that owns the phone.
    for (const kind of ['phone', 'email'] as const) {
      const match = rows.find((r) => r.kind === kind);
      if (match) return match.customer_id;
    }
    return null;
  }

  /** Adds identities the party does not have; returns how many were new. */
  private async insertIdentities(
    manager: EntityManager,
    org: string,
    customerId: string,
    keys: ReturnType<typeof identityKeys>,
  ): Promise<number> {
    const params: unknown[] = [org, customerId];
    const values = keys.map((k) => {
      params.push(k.kind, k.valueHash, k.masked);
      const n = params.length;
      return `($1, $2, $${n - 2}, $${n - 1}, $${n})`;
    });
    const rows = (await manager.query(
      `INSERT INTO "customer_identities" ("organisation_id", "customer_id", "kind", "value_hash", "masked")
       VALUES ${values.join(', ')}
       ON CONFLICT ("organisation_id", "kind", "value_hash") DO NOTHING RETURNING "id"`,
      params,
    )) as { id: string }[];
    return rows.length;
  }

  private toView(customer: Customer, identities: CustomerIdentity[]): CustomerView {
    const own = identities.filter((i) => i.customerId === customer.id);
    return {
      id: customer.id,
      displayName: customer.displayName,
      phoneMasked: own.find((i) => i.kind === 'phone')?.masked ?? null,
      emailMasked: own.find((i) => i.kind === 'email')?.masked ?? null,
      firstOrderAt: customer.firstOrderAt,
      lastOrderAt: customer.lastOrderAt,
      ordersCount: customer.ordersCount,
      lifetimeValuePaise: customer.lifetimeValuePaise,
      rtoCount: customer.rtoCount,
      tags: customer.tags,
      createdAt: customer.createdAt,
    };
  }
}
