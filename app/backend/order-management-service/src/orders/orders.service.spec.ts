import { CustomersService } from '../customers/customers.service';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { DataSource, Repository } from 'typeorm';
import { CreateOrderDto } from './dto/create-order.dto';
import { Order } from './entities/order.entity';
import { OrdersService } from './orders.service';
import { OrderLineStatusHistory, OrderStatusHistory } from './entities/order-status-history.entity';
import { OutboxEvent } from '../outbox/outbox-event.entity';
import { OrderHold } from './holds/order-hold.entity';
import { decodeCursor, encodeCursor } from '../common/list';
import { SlaService } from '../sla/sla.service';

const ORG = '0b5f7c1e-7a2d-4d3e-9a51-2f3b4c5d6e7f';

function makeDto(overrides: Partial<CreateOrderDto> = {}): CreateOrderDto {
  return {
    paymentMode: 'cod',
    customerName: 'Asha Verma',
    customerPhone: '+919876543210',
    shippingAddress: { line1: '12 MG Road', city: 'Pune', state: 'MH', pincode: '411001' },
    lines: [
      { sku: 'SKU-1', title: 'Mug', qty: 2, unitPricePaise: 25000, taxRate: 18, weightG: 400 },
    ],
    ...overrides,
  };
}

/** Chainable query-builder double; every call is recorded for assertions. */
function fakeBuilder() {
  const calls: [string, unknown[]][] = [];
  const result = { many: [] as unknown[], raw: [] as unknown[], count: 0 };
  const builder: Record<string, unknown> = { calls, result };
  for (const name of [
    'where',
    'andWhere',
    'orderBy',
    'addOrderBy',
    'limit',
    'offset',
    'select',
    'addSelect',
    'groupBy',
  ]) {
    builder[name] = (...args: unknown[]) => {
      calls.push([name, args]);
      return builder;
    };
  }
  // Read results after a tick so a test can fill them once the builders exist.
  const later = async <T>(read: () => T) => {
    await Promise.resolve();
    return read();
  };
  builder.getMany = () => later(() => result.many);
  builder.getRawMany = () => later(() => result.raw);
  builder.getCount = () => later(() => result.count);
  return builder as typeof builder & { calls: typeof calls; result: typeof result };
}

function setup(sla?: { stampOrder: jest.Mock }) {
  const builders: ReturnType<typeof fakeBuilder>[] = [];
  const repo = {
    findOne: jest.fn(),
    create: jest.fn((value: Partial<Order>) => value as Order),
    createQueryBuilder: jest.fn(() => {
      const b = fakeBuilder();
      builders.push(b);
      return b;
    }),
  };
  const holds = { findOne: jest.fn(async () => null as OrderHold | null) };
  const history = { findOne: jest.fn(async () => null as OrderStatusHistory | null) };
  const save = jest.fn(async (order: Order) => ({
    ...order,
    id: 'new-id',
    lines: (order.lines ?? []).map((line, i) => ({ ...line, id: `line-${i + 1}` })),
  }));
  const execute = jest.fn(async () => ({ affected: 1 }));
  const builder = { update: jest.fn(), set: jest.fn(), where: jest.fn(), execute };
  builder.update.mockReturnValue(builder);
  builder.set.mockReturnValue(builder);
  builder.where.mockReturnValue(builder);
  const update = jest.fn(async () => ({ affected: 1 }));
  const insert = jest.fn(async () => ({}));
  const manager = {
    save,
    update,
    insert,
    query: jest.fn(async () => []),
    createQueryBuilder: jest.fn(() => builder),
  };
  const dataSource = {
    transaction: jest.fn(async (work: (m: typeof manager) => unknown) => work(manager)),
    query: jest.fn(async () => []),
  };
  const service = new OrdersService(
    repo as unknown as Repository<Order>,
    dataSource as unknown as DataSource,
    holds as unknown as Repository<OrderHold>,
    history as unknown as Repository<OrderStatusHistory>,
    { upsertFromOrder: jest.fn(async () => 'party-1') } as unknown as CustomersService,
    sla as unknown as SlaService,
  );
  /** Rows inserted into `entity`, flattened. */
  const inserted = (entity: unknown) =>
    (insert.mock.calls as unknown as [unknown, unknown][])
      .filter(([target]) => target === entity)
      .flatMap(([, rows]) => (Array.isArray(rows) ? rows : [rows]));
  return {
    service,
    repo,
    holds,
    history,
    builders,
    dataSource,
    save,
    builder,
    update,
    insert,
    inserted,
  };
}

describe('OrdersService', () => {
  describe('create', () => {
    it('saves a new COD order as Received with totals in paise', async () => {
      const { service, save } = setup();
      const { order, duplicate } = await service.create(ORG, makeDto());
      expect(duplicate).toBe(false);
      expect(save).toHaveBeenCalledTimes(1);
      expect(order).toMatchObject({
        organisationId: ORG,
        channel: 'manual',
        source: 'manual',
        status: 'received',
        paymentStatus: 'pending',
        subtotalPaise: 50000,
        taxPaise: 9000,
        totalPaise: 59000,
        codToCollectPaise: 59000,
        paidPaise: 0,
        weightEstimateG: 800,
        customerPhone: '9876543210',
        shippingAddress: { country: 'IN' },
      });
      expect(order.orderNo).toMatch(/^ORD-/);
      expect(order.lines[0]).toMatchObject({
        lineNo: 1,
        status: 'open',
        qtyOrdered: 2,
        titleSnapshot: 'Mug',
        lineTotalPaise: 59000,
      });
    });

    it('marks prepaid orders paid with nothing to collect', async () => {
      const { service } = setup();
      const { order } = await service.create(ORG, makeDto({ paymentMode: 'prepaid' }));
      expect(order).toMatchObject({
        codToCollectPaise: 0,
        paidPaise: 59000,
        paymentStatus: 'paid',
      });
    });

    it('sets the source from the channel, and b2b for B2B orders', async () => {
      const { service } = setup();
      expect((await service.create(ORG, makeDto({ channel: 'csv' }))).order.source).toBe('import');
      expect((await service.create(ORG, makeDto({ isB2b: true }))).order.source).toBe('b2b');
    });

    it('returns the existing order when the channel order id repeats', async () => {
      const { service, repo, save } = setup();
      const existing = { id: 'existing' } as Order;
      repo.findOne.mockResolvedValue(existing);
      const result = await service.create(
        ORG,
        makeDto({ channel: 'api', channelOrderId: 'SHOP-1' }),
      );
      expect(result).toEqual({ order: existing, duplicate: true });
      expect(save).not.toHaveBeenCalled();
    });

    it('maps a unique violation on order number to 409', async () => {
      const { service, save } = setup();
      save.mockRejectedValue(Object.assign(new Error('dup'), { code: '23505' }));
      await expect(service.create(ORG, makeDto({ orderNo: 'A-1' }))).rejects.toBeInstanceOf(
        ConflictException,
      );
    });

    it('rejects a discount above the order value', async () => {
      const { service } = setup();
      await expect(
        service.create(ORG, makeDto({ discountPaise: 1_000_000 })),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('create history and events (P1-03)', () => {
    it('records the creation and queues oms.order.created in the same transaction', async () => {
      const { service, inserted } = setup();
      await service.create(ORG, makeDto(), { source: 'import', requestId: 'r1' });
      expect(inserted(OrderStatusHistory)).toEqual([
        expect.objectContaining({
          orderId: 'new-id',
          fromStatus: null,
          toStatus: 'received',
          action: 'create',
          source: 'import',
          requestId: 'r1',
        }),
      ]);
      expect(inserted(OrderLineStatusHistory)).toEqual([
        expect.objectContaining({ orderLineId: 'line-1', fromStatus: null, toStatus: 'open' }),
      ]);
      const [event] = inserted(OutboxEvent) as { eventType: string; payload: object }[];
      expect(event.eventType).toBe('oms.order.created');
      expect(event.payload).toMatchObject({ orderId: 'new-id', totals: { totalPaise: 59000 } });
      expect(JSON.stringify(event.payload)).not.toContain('9876543210');
    });
  });

  describe('cancel', () => {
    const order = (status: Order['status']) =>
      ({
        id: 'o1',
        organisationId: ORG,
        orderNo: 'ORD-1',
        status,
        version: 3,
        lines: [{ id: 'l1', status: 'open' }],
      }) as Order;

    it('cancels a confirmed order with a reason code and cancels its lines', async () => {
      const { service, repo, builder, update, inserted } = setup();
      repo.findOne
        .mockResolvedValueOnce(order('confirmed'))
        .mockResolvedValueOnce({ ...order('cancelled'), version: 4 });
      const result = await service.cancel(ORG, 'o1', {
        reasonCode: 'customer_request',
        note: 'call',
      });
      expect(result.status).toBe('cancelled');
      expect(update).toHaveBeenCalledWith(
        Order,
        { id: 'o1', organisationId: ORG, version: 3 },
        expect.objectContaining({
          status: 'cancelled',
          cancelReasonCode: 'customer_request',
          cancelNote: 'call',
          version: 4,
        }),
      );
      expect(builder.set).toHaveBeenCalledWith(expect.objectContaining({ status: 'cancelled' }));
      expect(inserted(OrderStatusHistory)).toEqual([
        expect.objectContaining({
          orderId: 'o1',
          fromStatus: 'confirmed',
          toStatus: 'cancelled',
          action: 'cancel',
          reasonCode: 'customer_request',
          note: 'call',
        }),
      ]);
      expect(inserted(OrderLineStatusHistory)).toEqual([
        expect.objectContaining({ orderLineId: 'l1', fromStatus: 'open', toStatus: 'cancelled' }),
      ]);
      expect(inserted(OutboxEvent)).toEqual([
        expect.objectContaining({
          eventType: 'oms.order.cancelled',
          aggregateId: 'o1',
          payload: expect.objectContaining({ from: 'confirmed', to: 'cancelled', version: 4 }),
        }),
      ]);
    });

    it('writes no history or event when the machine refuses', async () => {
      const { service, repo, update, insert } = setup();
      repo.findOne.mockResolvedValue(order('shipped'));
      await expect(service.cancel(ORG, 'o1', { reasonCode: 'other' })).rejects.toThrow();
      expect(update).not.toHaveBeenCalled();
      expect(insert).not.toHaveBeenCalled();
    });

    it('refuses to cancel a shipped order with the status machine reason', async () => {
      const { service, repo } = setup();
      repo.findOne.mockResolvedValue(order('shipped'));
      await expect(service.cancel(ORG, 'o1', { reasonCode: 'other' })).rejects.toThrow(
        'Cancel is not possible when the order is shipped.',
      );
    });

    it('refuses to cancel a packed order until the warehouse unpacks it', async () => {
      const { service, repo } = setup();
      repo.findOne.mockResolvedValue(order('packed'));
      await expect(service.cancel(ORG, 'o1', { reasonCode: 'other' })).rejects.toThrow(/unpack/);
    });

    it('reports a concurrent edit as a conflict', async () => {
      const { service, repo, update, insert } = setup();
      repo.findOne.mockResolvedValue(order('received'));
      update.mockResolvedValueOnce({ affected: 0 });
      await expect(service.cancel(ORG, 'o1', { reasonCode: 'other' })).rejects.toThrow(
        /changed meanwhile/,
      );
      expect(insert).not.toHaveBeenCalled();
    });

    it('returns 404 for an order of another organisation', async () => {
      const { service, repo } = setup();
      repo.findOne.mockResolvedValue(null);
      await expect(service.cancel(ORG, 'o1', { reasonCode: 'other' })).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });

  describe('list (P1-06)', () => {
    const tenantFirst = (b: { calls: [string, unknown[]][] }) =>
      expect(b.calls[0]).toEqual([
        'where',
        ['o.organisation_id = :organisationId', { organisationId: ORG }],
      ]);
    const conditions = (b: { calls: [string, unknown[]][] }) =>
      b.calls.filter(([n]) => n === 'andWhere').map(([, args]) => args[0]);

    it('returns items, cursor, total and status facets, every query scoped to the tenant', async () => {
      const { service, builders } = setup();
      const rows = [
        { id: 'o3', orderDate: new Date('2026-12-03T00:00:00Z'), totalPaise: 1 },
        { id: 'o2', orderDate: new Date('2026-12-02T00:00:00Z'), totalPaise: 1 },
        { id: 'o1', orderDate: new Date('2026-12-01T00:00:00Z'), totalPaise: 1 },
      ];
      const query = { status: 'confirmed' as const, channel: 'manual', limit: 2 };
      const listing = service.list(ORG, query);
      // facets, count, items builders are created synchronously.
      const [facets, count, items] = builders;
      facets.result.raw = [
        { key: 'received', count: 4 },
        { key: 'confirmed', count: 3 },
      ];
      count.result.count = 3;
      items.result.many = rows;
      const page = await listing;
      expect(builders).toHaveLength(3);
      builders.forEach(tenantFirst);
      expect(page.items.map((o) => o.id)).toEqual(['o3', 'o2']);
      expect(page.total).toBe(3);
      expect(page.facets).toEqual({ status: { received: 4, confirmed: 3 } });
      expect(decodeCursor(page.nextCursor ?? '')).toEqual({
        k: 'order_date',
        v: '2026-12-02T00:00:00.000Z',
        id: 'o2',
      });
      expect(page).not.toHaveProperty('page');
      // Facets ignore the status filter; count and items apply it.
      expect(conditions(facets)).not.toContain('o.status = :status');
      expect(conditions(facets)).toContain('o.channel = :channel');
      expect(conditions(count)).toContain('o.status = :status');
      expect(conditions(items)).toContain('o.status = :status');
      expect(items.calls).toContainEqual(['orderBy', ['o.order_date', 'DESC']]);
      expect(items.calls).toContainEqual(['limit', [3]]);
    });

    it('applies every filter as a bound parameter', async () => {
      const { service, builders } = setup();
      await service.list(ORG, {
        statusIn: ['received', 'on_hold'],
        paymentMode: 'cod',
        source: 'import',
        priority: true,
        isB2b: false,
        tag: 'vip',
        from: '2026-12-01',
        to: '2026-12-09',
        minTotalPaise: 100,
        maxTotalPaise: 900,
        pincode: '411001',
        search: '+919876',
      });
      const items = builders[2];
      const all = items.calls.filter(([n]) => n === 'andWhere');
      expect(all.map(([, a]) => a[0])).toEqual(
        expect.arrayContaining([
          'o.status IN (:...statusIn)',
          'o.payment_mode = :paymentMode',
          'o.source = :source',
          'o.priority = :priority',
          'o.is_b2b = :isB2b',
          ':tag = ANY(o.tags)',
          'o.order_date >= :from',
          'o.order_date <= :to',
          'o.total_paise >= :minTotalPaise',
          'o.total_paise <= :maxTotalPaise',
          `o.shipping_address->>'pincode' = :pincode`,
        ]),
      );
      const search = all.find(([, a]) => (a[1] as { term?: string })?.term);
      expect(search?.[1][1]).toEqual({ term: '%+919876%', phone: '%9876%' });
      expect(conditions(builders[0])).not.toContain('o.status IN (:...statusIn)');
    });

    it('continues from a cursor and sorts by an allowed key only', async () => {
      const { service, builders } = setup();
      const cursor = encodeCursor({ k: 'total_paise', v: 500, id: 'o9' });
      await service.list(ORG, { sort: 'total_paise', cursor });
      expect(builders[2].calls).toContainEqual(['orderBy', ['o.total_paise', 'ASC']]);
      expect(conditions(builders[2])).toContain(
        '(o.total_paise, o.id) > (CAST(:cursorValue AS bigint), CAST(:cursorId AS uuid))',
      );
      await expect(service.list(ORG, { sort: 'customer_phone' })).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });

    it('keeps legacy page/pageSize paging when no cursor is sent', async () => {
      const { service, builders } = setup();
      const page = await service.list(ORG, { page: 3, pageSize: 10 });
      expect(builders[2].calls).toContainEqual(['offset', [20]]);
      expect(builders[2].calls).toContainEqual(['limit', [10]]);
      expect(page).toMatchObject({ page: 3, pageSize: 10, nextCursor: null });
    });
  });

  describe('transitions (P1-07)', () => {
    const order = (status: Order['status'], extra: Partial<Order> = {}) =>
      ({
        id: 'o1',
        organisationId: ORG,
        orderNo: 'ORD-1',
        status,
        version: 3,
        lines: [{ id: 'l1', status: 'open' }],
        ...extra,
      }) as Order;
    const statusUpdate = (update: jest.Mock) =>
      (update.mock.calls as unknown as [unknown, unknown, Record<string, unknown>][]).find(
        ([entity]) => entity === Order,
      );

    it('confirms a received order and returns the record with its action bar', async () => {
      const { service, repo, update, inserted } = setup();
      repo.findOne
        .mockResolvedValueOnce(order('received'))
        .mockResolvedValueOnce(order('confirmed', { version: 4 }));
      const result = await service.transition(ORG, 'o1', 'confirm', {});
      expect(statusUpdate(update)).toEqual([
        Order,
        { id: 'o1', organisationId: ORG, version: 3 },
        expect.objectContaining({ status: 'confirmed', confirmationStatus: 'confirmed' }),
      ]);
      expect(inserted(OrderStatusHistory)).toEqual([
        expect.objectContaining({
          fromStatus: 'received',
          toStatus: 'confirmed',
          action: 'confirm',
        }),
      ]);
      expect(inserted(OutboxEvent)).toEqual([
        expect.objectContaining({ eventType: 'oms.order.confirmed' }),
      ]);
      expect(result.actions.map((a) => a.action)).toEqual(['hold', 'cancel']);
      expect(result.activeHold).toBeNull();
    });

    it('refuses to confirm a shipped order with the machine reason and writes nothing', async () => {
      const { service, repo, update, insert } = setup();
      repo.findOne.mockResolvedValue(order('shipped'));
      await expect(service.transition(ORG, 'o1', 'confirm', {})).rejects.toThrow(
        new ConflictException('Confirm is not possible when the order is shipped.'),
      );
      expect(update).not.toHaveBeenCalled();
      expect(insert).not.toHaveBeenCalled();
    });

    it('refuses with 409 when the version the user saw is stale', async () => {
      const { service, repo, dataSource } = setup();
      repo.findOne.mockResolvedValue(order('received'));
      await expect(service.transition(ORG, 'o1', 'confirm', { version: 2 })).rejects.toThrow(
        /changed meanwhile/,
      );
      expect(dataSource.transaction).not.toHaveBeenCalled();
    });

    it('holds with a catalogue reason: opens a hold row and sets hold_reason_code', async () => {
      const { service, repo, holds, update, inserted } = setup();
      const placedAt = new Date('2026-12-10T10:00:00Z');
      repo.findOne
        .mockResolvedValueOnce(order('confirmed'))
        .mockResolvedValueOnce(order('on_hold', { holdReasonCode: 'payment_pending' }));
      holds.findOne.mockResolvedValueOnce({
        reasonCode: 'payment_pending',
        note: 'awaiting UPI',
        placedAt,
      } as OrderHold);
      const result = await service.transition(ORG, 'o1', 'hold', {
        reasonCode: 'payment_pending',
        note: 'awaiting UPI',
      });
      expect(statusUpdate(update)?.[2]).toMatchObject({
        status: 'on_hold',
        holdReasonCode: 'payment_pending',
      });
      expect(inserted(OrderHold)).toEqual([
        {
          organisationId: ORG,
          orderId: 'o1',
          reasonCode: 'payment_pending',
          note: 'awaiting UPI',
          placedBy: null,
        },
      ]);
      expect(holds.findOne).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ organisationId: ORG, orderId: 'o1' }),
        }),
      );
      expect(result.activeHold).toEqual({
        reasonCode: 'payment_pending',
        note: 'awaiting UPI',
        placedAt,
      });
      expect(result.actions.map((a) => a.action)).toEqual(['release', 'cancel']);
    });

    it('rejects a hold without a catalogue reason with 400 before reading the order', async () => {
      const { service, repo } = setup();
      await expect(service.transition(ORG, 'o1', 'hold', {})).rejects.toBeInstanceOf(
        BadRequestException,
      );
      await expect(
        service.transition(ORG, 'o1', 'hold', { reasonCode: 'made_up' }),
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        service.transition(ORG, 'o1', 'cancel', { reasonCode: 'payment_pending' }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(repo.findOne).not.toHaveBeenCalled();
    });

    it('refuses to hold a packed order and opens no hold row', async () => {
      const { service, repo, inserted } = setup();
      repo.findOne.mockResolvedValue(order('packed'));
      await expect(
        service.transition(ORG, 'o1', 'hold', { reasonCode: 'stock_issue' }),
      ).rejects.toThrow('Hold is not possible when the order is packed.');
      expect(inserted(OrderHold)).toEqual([]);
    });

    it('releases a held order: closes the open hold row and clears hold_reason_code', async () => {
      const { service, repo, update } = setup();
      repo.findOne
        .mockResolvedValueOnce(order('on_hold', { holdReasonCode: 'payment_pending' }))
        .mockResolvedValueOnce(order('confirmed'));
      await service.transition(ORG, 'o1', 'release', {});
      expect(statusUpdate(update)?.[2]).toMatchObject({
        status: 'confirmed',
        holdReasonCode: null,
      });
      const holdUpdate = (update.mock.calls as unknown as unknown[][]).find(
        ([entity]) => entity === OrderHold,
      );
      expect(holdUpdate?.[1]).toMatchObject({ organisationId: ORG, orderId: 'o1' });
      expect(holdUpdate?.[2]).toMatchObject({ releasedAt: expect.any(Date), releasedBy: null });
    });

    it('refuses to release an order that is not on hold', async () => {
      const { service, repo, update } = setup();
      repo.findOne.mockResolvedValue(order('confirmed'));
      await expect(service.transition(ORG, 'o1', 'release', {})).rejects.toThrow(
        'Release is not possible when the order is confirmed.',
      );
      expect(update).not.toHaveBeenCalled();
    });

    it('cancelling a held order also closes its hold', async () => {
      const { service, repo, update } = setup();
      repo.findOne
        .mockResolvedValueOnce(order('on_hold'))
        .mockResolvedValueOnce(order('cancelled'));
      await service.transition(ORG, 'o1', 'cancel', { reasonCode: 'customer_request' });
      expect(statusUpdate(update)?.[2]).toMatchObject({
        status: 'cancelled',
        holdReasonCode: null,
      });
      expect((update.mock.calls as unknown as unknown[][]).some(([e]) => e === OrderHold)).toBe(
        true,
      );
    });

    it('completes a delivered order once the return window has passed', async () => {
      const { service, repo, history, update } = setup();
      history.findOne.mockResolvedValue({
        changedAt: new Date(Date.now() - 8 * 24 * 3600 * 1000),
      } as OrderStatusHistory);
      repo.findOne
        .mockResolvedValueOnce(order('delivered'))
        .mockResolvedValueOnce(order('completed'));
      const result = await service.transition(ORG, 'o1', 'complete', {});
      expect(statusUpdate(update)?.[2]).toMatchObject({ status: 'completed' });
      expect(history.findOne).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { organisationId: ORG, orderId: 'o1', toStatus: 'delivered' },
        }),
      );
      expect(result.actions).toEqual([]);
    });

    it('refuses to complete while the return window is open, and says so on the record', async () => {
      const { service, repo, history, update } = setup();
      history.findOne.mockResolvedValue({
        changedAt: new Date(Date.now() - 2 * 24 * 3600 * 1000),
      } as OrderStatusHistory);
      repo.findOne.mockResolvedValue(order('delivered'));
      await expect(service.transition(ORG, 'o1', 'complete', {})).rejects.toThrow(
        'The return window is still open.',
      );
      expect(update).not.toHaveBeenCalled();
      const detail = await service.findOne(ORG, 'o1');
      expect(detail.actions).toEqual([
        {
          action: 'complete',
          label: 'Complete',
          enabled: false,
          reason: 'The return window is still open.',
        },
      ]);
    });

    it('scopes the order lookup to the tenant', async () => {
      const { service, repo } = setup();
      repo.findOne.mockResolvedValue(null);
      await expect(service.transition(ORG, 'o1', 'confirm', {})).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(repo.findOne).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 'o1', organisationId: ORG } }),
      );
    });
  });

  describe('bulk transitions (P1-07)', () => {
    it('reports each id, one transaction per order, refusals do not stop the rest', async () => {
      const { service, repo, dataSource } = setup();
      const byId: Record<string, Order | null> = {
        a: {
          id: 'a',
          organisationId: ORG,
          status: 'received',
          version: 1,
          lines: [],
        } as unknown as Order,
        b: {
          id: 'b',
          organisationId: ORG,
          status: 'shipped',
          version: 1,
          lines: [],
        } as unknown as Order,
        c: null,
      };
      repo.findOne.mockImplementation(
        async ({ where }: { where: { id: string } }) => byId[where.id],
      );
      const result = await service.bulkTransition(ORG, 'confirm', { ids: ['a', 'b', 'c', 'a'] });
      expect(result).toEqual({
        results: [
          { id: 'a', ok: true, status: 'confirmed' },
          { id: 'b', ok: false, error: 'Confirm is not possible when the order is shipped.' },
          { id: 'c', ok: false, error: 'Order not found.' },
        ],
        succeeded: 1,
        failed: 2,
      });
      expect(dataSource.transaction).toHaveBeenCalledTimes(2);
    });

    it('hides unexpected errors behind a plain message', async () => {
      const { service, repo } = setup();
      repo.findOne.mockRejectedValue(new Error('connection reset by peer'));
      const result = await service.bulkTransition(ORG, 'confirm', { ids: ['a'] });
      expect(result.results[0].error).not.toContain('connection');
    });

    it('needs a catalogue reason for bulk hold', async () => {
      const { service } = setup();
      await expect(service.bulkTransition(ORG, 'hold', { ids: ['a'] })).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });
  });

  it('lists the cancel and hold reason catalogues', () => {
    const { service } = setup();
    const reasons = service.reasons();
    expect(reasons.hold.map((r) => r.code)).toEqual([
      'address_unverified',
      'payment_pending',
      'fraud_suspected',
      'customer_request',
      'stock_issue',
      'stock_short',
      'address_unserviceable',
      'customer_blocklisted',
      'risk_high',
      'cod_limit',
      'other',
    ]);
    expect(reasons.cancel).toContainEqual({
      code: 'not_confirmed',
      label: 'Customer did not confirm',
    });
    expect(reasons.cancel).toContainEqual({ code: 'other', label: 'Other' });
  });

  describe('SLA (Phase 5)', () => {
    const stamper = () => ({
      stampOrder: jest.fn(async () => ({
        processBy: new Date('2026-12-15T04:30:00Z'),
        shipBy: null,
        promiseDate: null,
      })),
    });

    it('stamps process_by inside the create transaction', async () => {
      const sla = stamper();
      const { service, repo } = setup(sla);
      repo.findOne.mockResolvedValue(null);
      const { order } = await service.create(ORG, makeDto());
      expect(sla.stampOrder).toHaveBeenCalledWith(expect.anything(), 'new-id');
      expect(order.processBy).toEqual(new Date('2026-12-15T04:30:00Z'));
    });

    it('stamps ship_by and the promise on confirm', async () => {
      const sla = stamper();
      const { service, repo } = setup(sla);
      const base = { id: 'o1', organisationId: ORG, orderNo: 'ORD-1', version: 3, lines: [] };
      repo.findOne
        .mockResolvedValueOnce({ ...base, status: 'received' } as unknown as Order)
        .mockResolvedValueOnce({ ...base, status: 'confirmed', version: 4 } as unknown as Order);
      await service.transition(ORG, 'o1', 'confirm', {});
      expect(sla.stampOrder).toHaveBeenCalledWith(expect.anything(), 'o1');
    });

    it('filters breached and at-risk orders', async () => {
      const { service, builders } = setup();
      await service.list(ORG, { slaBreached: true, slaAtRisk: true });
      const conditions = builders[2].calls
        .filter(([n]) => n === 'andWhere')
        .map(([, a]) => a as unknown[]);
      expect(conditions).toContainEqual(['o.sla_breached = :slaBreached', { slaBreached: true }]);
      const risk = conditions.find(([sql]) => String(sql).includes('NOT o.sla_breached'));
      expect(String(risk?.[0])).toContain("interval '2 hours'");
    });

    it('sorts by time left (soonest first, none last) with a matching cursor', async () => {
      const { service, builders } = setup();
      const listing = service.list(ORG, { sort: 'sla', limit: 1 });
      builders[2].result.many = [
        { id: 'o1', status: 'received', processBy: new Date('2026-12-14T05:00:00Z'), shipBy: null },
        { id: 'o2', status: 'shipped', processBy: null, shipBy: null },
      ];
      const page = await listing;
      const [orderBy] = builders[2].calls.filter(([n]) => n === 'orderBy');
      expect(String(orderBy[1][0])).toContain("'infinity'::timestamptz");
      expect(orderBy[1][1]).toBe('ASC');
      expect(decodeCursor(page.nextCursor ?? '')).toEqual({
        k: 'sla',
        v: '2026-12-14T05:00:00.000Z',
        id: 'o1',
      });
    });

    it('serves the sla_breach reasons with the order catalogues', () => {
      const { service } = setup();
      expect(service.reasons().slaBreach.map((r) => r.code)).toEqual([
        'courier_delay',
        'stock_issue',
        'warehouse_capacity',
        'address_issue',
        'customer_request',
        'system_issue',
        'other',
      ]);
    });
  });
});
