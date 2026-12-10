import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { DataSource, Repository } from 'typeorm';
import { OutboxEvent } from '../../outbox/outbox-event.entity';
import { OrderLine } from '../entities/order-line.entity';
import {
  OrderLineStatusHistory,
  OrderStatusHistory,
} from '../entities/order-status-history.entity';
import { Order } from '../entities/order.entity';
import { OrderStatus } from '../entities/order.enums';
import { OrderNote } from './order-note.entity';
import { ORDER_UPDATED, OrderRecordService } from './order-record.service';

const ORG = '0b5f7c1e-7a2d-4d3e-9a51-2f3b4c5d6e7f';
const ORDER_ID = '7d0c2f4e-1111-4a2b-8c3d-000000000001';
const ACTOR = { source: 'user' as const, by: null, requestId: 'req-1' };

function line(overrides: Partial<OrderLine> = {}): OrderLine {
  return {
    id: 'line-1',
    orderId: ORDER_ID,
    lineNo: 1,
    sku: 'MUG',
    titleSnapshot: 'Mug',
    channelSku: null,
    hsnCode: null,
    status: 'open',
    qtyOrdered: 2,
    qtyCancelled: 0,
    unitPricePaise: 25000,
    discountPaise: 0,
    taxRate: '18.00',
    taxPaise: 9000,
    lineTotalPaise: 59000,
    weightG: 400,
    ...overrides,
  } as OrderLine;
}

function order(status: OrderStatus = 'confirmed', overrides: Partial<Order> = {}): Order {
  return {
    id: ORDER_ID,
    organisationId: ORG,
    orderNo: 'ORD-1',
    status,
    version: 3,
    paymentMode: 'cod',
    subtotalPaise: 50000,
    discountPaise: 0,
    shippingChargedPaise: 5000,
    codChargePaise: 0,
    giftwrapPaise: 0,
    taxPaise: 9000,
    totalPaise: 64000,
    codToCollectPaise: 64000,
    priority: false,
    isGift: false,
    tags: ['vip'],
    exceptions: [],
    customerName: 'Asha Verma',
    customerEmail: null,
    customerNote: null,
    notes: null,
    shipFromLocationId: null,
    promiseDate: null,
    shipBy: null,
    billingAddress: null,
    shippingAddress: {
      line1: '12 MG Road',
      city: 'Pune',
      state: 'MH',
      pincode: '411001',
      country: 'IN',
    },
    lines: [line()],
    ...overrides,
  } as Order;
}

function setup(current: Order | null = order()) {
  const tx = {
    findOne: jest.fn(async () => current),
    update: jest.fn(async () => ({ affected: 1 })),
    insert: jest.fn(async () => ({})),
  };
  const rows = new Map<unknown, unknown[]>();
  const find = jest.fn(async (entity: unknown) => rows.get(entity) ?? []);
  const save = jest.fn(async (entity: object) => ({
    id: 'note-1',
    createdAt: new Date('2026-12-10T10:00:00Z'),
    ...entity,
  }));
  const dataSource = {
    transaction: jest.fn(async (work: (m: typeof tx) => unknown) => work(tx)),
    manager: { find, save },
  };
  const builder: Record<string, jest.Mock> = {};
  for (const method of ['where', 'andWhere', 'orderBy', 'addOrderBy', 'limit'])
    builder[method] = jest.fn(() => builder);
  builder.clone = jest.fn(() => ({ getCount: jest.fn(async () => 2) }));
  builder.getMany = jest.fn(async () => []);
  const repo = {
    // Reload after an edit returns whatever the test puts in `reloaded`.
    findOne: jest.fn(async () => current),
    createQueryBuilder: jest.fn(() => builder),
    query: jest.fn(async (): Promise<unknown[]> => []),
  };
  const service = new OrderRecordService(
    repo as unknown as Repository<Order>,
    dataSource as unknown as DataSource,
  );
  const inserted = (entity: unknown) =>
    (tx.insert.mock.calls as unknown as [unknown, unknown][])
      .filter(([target]) => target === entity)
      .flatMap(([, value]) => (Array.isArray(value) ? value : [value]));
  const event = () => inserted(OutboxEvent)[0] as OutboxEvent | undefined;
  const orderUpdate = () =>
    (tx.update.mock.calls as unknown as [unknown, unknown, Record<string, unknown>][]).find(
      ([target]) => target === Order,
    );
  return { service, tx, repo, find, save, rows, builder, inserted, event, orderUpdate };
}

describe('OrderRecordService', () => {
  describe('tags', () => {
    it('adds only new tags (case-insensitive), bumps the version and emits oms.order.updated', async () => {
      const t = setup();
      await t.service.addTags(ORG, ORDER_ID, ['VIP', ' gift ', 'gift'], ACTOR);
      const [, where, changes] = t.orderUpdate()!;
      expect(where).toEqual({ id: ORDER_ID, organisationId: ORG, version: 3 });
      expect(changes).toMatchObject({ tags: ['vip', 'gift'], version: 4 });
      expect(t.event()).toMatchObject({
        organisationId: ORG,
        eventType: ORDER_UPDATED,
        aggregateId: ORDER_ID,
        payload: { kind: 'tags', changedFields: ['tags'], added: ['gift'], version: 4 },
      });
    });

    it('writes nothing when every tag is already there', async () => {
      const t = setup();
      const result = await t.service.addTags(ORG, ORDER_ID, ['vip'], ACTOR);
      expect(result).toEqual({ tags: ['vip'] });
      expect(t.tx.update).not.toHaveBeenCalled();
      expect(t.tx.insert).not.toHaveBeenCalled();
    });

    it('refuses more than 20 tags', async () => {
      const t = setup(order('confirmed', { tags: Array.from({ length: 20 }, (_, i) => `t${i}`) }));
      await expect(t.service.addTags(ORG, ORDER_ID, ['one-more'], ACTOR)).rejects.toThrow(
        BadRequestException,
      );
    });

    it('removes tags and allows tagging after shipping', async () => {
      const t = setup(order('delivered', { tags: ['vip', 'gift'] }));
      await t.service.removeTags(ORG, ORDER_ID, ['GIFT'], ACTOR);
      expect(t.orderUpdate()![2]).toMatchObject({ tags: ['vip'] });
      expect(t.event()!.payload).toMatchObject({ removed: ['gift'], added: [] });
    });
  });

  describe('optimistic version and tenant scoping', () => {
    it('returns 409 when the client edits an older version', async () => {
      const t = setup();
      await expect(
        t.service.updateHeader(ORG, ORDER_ID, { priority: true }, 2, ACTOR),
      ).rejects.toThrow(/changed by someone else.*version 2, it is now 3/);
      expect(t.tx.update).not.toHaveBeenCalled();
      expect(t.tx.insert).not.toHaveBeenCalled();
    });

    it('returns 409 when another edit commits between read and write', async () => {
      const t = setup();
      t.tx.update.mockResolvedValueOnce({ affected: 0 });
      await expect(
        t.service.updateHeader(ORG, ORDER_ID, { priority: true }, 3, ACTOR),
      ).rejects.toThrow(ConflictException);
      expect(t.inserted(OutboxEvent)).toHaveLength(0);
    });

    it('looks the order up within the caller organisation only', async () => {
      const t = setup(null);
      await expect(
        t.service.updateHeader(ORG, ORDER_ID, { priority: true }, 3, ACTOR),
      ).rejects.toThrow(NotFoundException);
      expect(t.tx.findOne).toHaveBeenCalledWith(Order, {
        where: { id: ORDER_ID, organisationId: ORG },
        relations: { lines: true },
      });
    });

    it('does not read notes or the timeline of another organisation', async () => {
      const t = setup(null);
      await expect(t.service.timeline(ORG, ORDER_ID)).rejects.toThrow(NotFoundException);
      await expect(t.service.listNotes(ORG, ORDER_ID)).rejects.toThrow(NotFoundException);
      expect(t.find).not.toHaveBeenCalled();
      expect(t.repo.findOne).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: ORDER_ID, organisationId: ORG } }),
      );
    });
  });

  describe('PATCH header', () => {
    it('writes only changed fields and keeps customer details out of the event', async () => {
      const t = setup();
      await t.service.updateHeader(
        ORG,
        ORDER_ID,
        { priority: true, isGift: false, customerName: 'Asha V', promiseDate: '2026-12-15' },
        3,
        ACTOR,
      );
      const changes = t.orderUpdate()![2];
      expect(changes).toMatchObject({
        priority: true,
        customerName: 'Asha V',
        promiseDate: '2026-12-15',
        version: 4,
      });
      expect(changes).not.toHaveProperty('isGift');
      const payload = t.event()!.payload;
      expect(payload.changedFields).toEqual(['priority', 'promiseDate', 'customerName']);
      expect(payload.changes).toEqual({
        priority: { from: false, to: true },
        promiseDate: { from: null, to: '2026-12-15' },
      });
      expect(JSON.stringify(payload)).not.toContain('Asha V');
    });

    it('refuses edits once the order has shipped', async () => {
      const t = setup(order('shipped'));
      await expect(
        t.service.updateHeader(ORG, ORDER_ID, { priority: true }, 3, ACTOR),
      ).rejects.toThrow('This order is Shipped; it can no longer be edited.');
      expect(t.tx.update).not.toHaveBeenCalled();
    });

    it('is a no-op (no version bump) when nothing differs', async () => {
      const t = setup();
      await t.service.updateHeader(ORG, ORDER_ID, { priority: false, tags: ['vip'] }, 3, ACTOR);
      expect(t.tx.update).not.toHaveBeenCalled();
    });
  });

  describe('PUT lines', () => {
    const twoLines = () =>
      order('confirmed', {
        lines: [
          line(),
          line({ id: 'line-2', lineNo: 2, sku: 'TEE', unitPricePaise: 10000, qtyOrdered: 1 }),
        ],
      });

    it('cancels removed lines, updates changed ones, adds new ones and recomputes totals', async () => {
      const t = setup(twoLines());
      await t.service.replaceLines(
        ORG,
        ORDER_ID,
        {
          lines: [
            {
              id: 'line-1',
              sku: 'MUG',
              title: 'Mug',
              qty: 3,
              unitPricePaise: 25000,
              taxRate: 18,
              weightG: 400,
            },
            { sku: 'CAP', title: 'Cap', qty: 1, unitPricePaise: 30000, weightG: 100 },
          ],
        },
        3,
        ACTOR,
      );
      const lineUpdates = (
        t.tx.update.mock.calls as unknown as [unknown, { id: string }, Record<string, unknown>][]
      ).filter(([target]) => target === OrderLine);
      expect(lineUpdates).toEqual([
        [
          OrderLine,
          { id: 'line-1', orderId: ORDER_ID },
          expect.objectContaining({ qtyOrdered: 3, taxPaise: 13500 }),
        ],
        [OrderLine, { id: 'line-2', orderId: ORDER_ID }, { qtyCancelled: 1, status: 'cancelled' }],
      ]);
      expect(t.inserted(OrderLine)).toEqual([
        expect.objectContaining({ sku: 'CAP', lineNo: 3, status: 'open', orderId: ORDER_ID }),
      ]);
      const history = t.inserted(OrderLineStatusHistory);
      expect(history).toEqual([
        expect.objectContaining({
          orderLineId: 'line-2',
          fromStatus: 'open',
          toStatus: 'cancelled',
          action: 'edit_lines',
        }),
        expect.objectContaining({ fromStatus: null, toStatus: 'open', action: 'edit_lines' }),
      ]);
      // 3 × 250 + 300 = 1050 rupees; tax 18% on mugs = 135; shipping 50 → 1235.
      expect(t.orderUpdate()![2]).toMatchObject({
        subtotalPaise: 105000,
        taxPaise: 13500,
        totalPaise: 123500,
        codToCollectPaise: 123500,
        weightEstimateG: 1300,
        version: 4,
      });
      const payload = t.event()!.payload as { lineDiffs: Record<string, unknown[]> };
      expect(payload.lineDiffs.removed).toEqual([expect.objectContaining({ sku: 'TEE' })]);
      expect(payload.lineDiffs.added).toEqual([expect.objectContaining({ sku: 'CAP', qty: 1 })]);
      expect(payload.lineDiffs.changed).toEqual([
        expect.objectContaining({ sku: 'MUG', fields: { qtyOrdered: { from: 2, to: 3 } } }),
      ]);
    });

    it('refuses item edits once allocated, pointing at deallocation', async () => {
      const t = setup(order('allocated'));
      await expect(
        t.service.replaceLines(
          ORG,
          ORDER_ID,
          { lines: [{ sku: 'X', title: 'X', qty: 1, unitPricePaise: 100 }] },
          3,
          ACTOR,
        ),
      ).rejects.toThrow(
        'Items cannot be changed once the order is Allocated; deallocate it first.',
      );
    });

    it('rejects a line id that is not on the order', async () => {
      const t = setup();
      await expect(
        t.service.replaceLines(
          ORG,
          ORDER_ID,
          {
            lines: [
              {
                id: '00000000-0000-4000-8000-000000000000',
                sku: 'X',
                title: 'X',
                qty: 1,
                unitPricePaise: 1,
              },
            ],
          },
          3,
          ACTOR,
        ),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('PUT shipping-address', () => {
    const base = { line1: '5 Park St', city: 'Mumbai', state: 'MH', pincode: '400001' };

    it('flags invalid_address when the pincode is not 6 digits', async () => {
      const t = setup();
      await t.service.updateShippingAddress(ORG, ORDER_ID, { ...base, pincode: '4000' }, 3, ACTOR);
      expect(t.orderUpdate()![2]).toMatchObject({
        exceptions: ['invalid_address'],
        shippingAddress: expect.objectContaining({ pincode: '4000', country: 'IN' }),
      });
      expect(t.event()!.payload).toMatchObject({
        kind: 'shipping_address',
        invalidAddress: ['pincode'],
      });
      expect(JSON.stringify(t.event()!.payload)).not.toContain('5 Park St');
    });

    it('flags a missing city or state and clears the flag once fixed', async () => {
      const t = setup();
      await t.service.updateShippingAddress(ORG, ORDER_ID, { ...base, state: ' ' }, 3, ACTOR);
      expect(t.orderUpdate()![2]).toMatchObject({ exceptions: ['invalid_address'] });

      const fixed = setup(order('packed', { exceptions: ['unmapped_sku', 'invalid_address'] }));
      await fixed.service.updateShippingAddress(ORG, ORDER_ID, base, 3, ACTOR);
      expect(fixed.orderUpdate()![2]).toMatchObject({ exceptions: ['unmapped_sku'] });
    });

    it('refuses address changes after shipping', async () => {
      const t = setup(order('delivered'));
      await expect(t.service.updateShippingAddress(ORG, ORDER_ID, base, 3, ACTOR)).rejects.toThrow(
        ConflictException,
      );
    });
  });

  describe('notes', () => {
    it('saves a note under the caller organisation', async () => {
      const t = setup();
      const note = await t.service.addNote(
        ORG,
        ORDER_ID,
        { body: 'Call before delivery', pinned: true },
        ACTOR,
      );
      expect(t.save).toHaveBeenCalledWith(
        expect.objectContaining({
          organisationId: ORG,
          orderId: ORDER_ID,
          pinned: true,
          mentions: [],
        }),
      );
      expect(note).toMatchObject({ id: 'note-1', body: 'Call before delivery', pinned: true });
    });

    it('lists pinned notes first, tenant-scoped', async () => {
      const t = setup();
      await t.service.listNotes(ORG, ORDER_ID);
      expect(t.find).toHaveBeenCalledWith(OrderNote, {
        where: { organisationId: ORG, orderId: ORDER_ID },
        order: { pinned: 'DESC', createdAt: 'DESC' },
      });
    });
  });

  describe('timeline', () => {
    it('merges status, line, note and edit entries newest first without doubling status events', async () => {
      const t = setup();
      const at = (minute: number) =>
        new Date(`2026-12-10T10:${String(minute).padStart(2, '0')}:00Z`);
      t.rows.set(OrderStatusHistory, [
        {
          toStatus: 'received',
          fromStatus: null,
          changedAt: at(0),
          source: 'user',
          changedBy: null,
        },
        {
          toStatus: 'cancelled',
          fromStatus: 'confirmed',
          reasonCode: 'customer_request',
          note: 'Asked by phone',
          changedAt: at(30),
          source: 'user',
          changedBy: null,
        },
      ]);
      t.rows.set(OrderLineStatusHistory, [
        {
          orderLineId: 'line-1',
          fromStatus: 'open',
          toStatus: 'cancelled',
          changedAt: at(30),
          source: 'user',
          changedBy: null,
        },
      ]);
      t.rows.set(OrderNote, [
        { body: 'Customer wants evening slot', pinned: false, createdAt: at(10), createdBy: null },
      ]);
      t.rows.set(OutboxEvent, [
        { eventType: 'oms.order.created', payload: {}, occurredAt: at(0) },
        {
          eventType: 'oms.order.cancelled',
          payload: { action: 'cancel', from: 'confirmed', to: 'cancelled' },
          occurredAt: at(30),
        },
        {
          eventType: ORDER_UPDATED,
          payload: {
            kind: 'header',
            changedFields: ['priority'],
            changes: { priority: { from: false, to: true } },
            source: 'user',
          },
          occurredAt: at(20),
        },
      ]);
      t.rows.set(OrderLine, [{ id: 'line-1', lineNo: 1, sku: 'MUG' }]);

      const { items } = await t.service.timeline(ORG, ORDER_ID);
      expect(items.map((item) => [item.kind, item.title])).toEqual([
        ['status', 'Confirmed → Cancelled'],
        ['line_status', 'Line 1 (MUG): Open → Cancelled'],
        ['edit', 'Order edited'],
        ['note', 'Note added'],
        ['status', 'Order created · Received'],
      ]);
      expect(items[0].detail).toBe('Customer request · Asked by phone');
      expect(items[2].detail).toBe('Priority: No → Yes');

      for (const entity of [OrderStatusHistory, OrderLineStatusHistory, OrderNote])
        expect(t.find).toHaveBeenCalledWith(
          entity,
          expect.objectContaining({ where: { organisationId: ORG, orderId: ORDER_ID } }),
        );
      expect(t.find).toHaveBeenCalledWith(
        OutboxEvent,
        expect.objectContaining({
          where: { organisationId: ORG, aggregateType: 'order', aggregateId: ORDER_ID },
        }),
      );
    });
  });

  describe('exceptions list', () => {
    it('lists only orders with open flags in the organisation, with per-flag facets', async () => {
      const t = setup();
      t.builder.getMany.mockResolvedValue([order()]);
      t.repo.query.mockResolvedValue([
        { code: 'invalid_address', count: '2' },
        { code: 'unmapped_sku', count: '1' },
      ]);
      const result = await t.service.listExceptions(ORG, { exception: 'invalid_address' });
      expect(t.builder.where).toHaveBeenCalledWith('o.organisation_id = :organisationId', {
        organisationId: ORG,
      });
      expect(t.builder.andWhere).toHaveBeenCalledWith('cardinality(o.exceptions) > 0');
      expect(t.builder.andWhere).toHaveBeenCalledWith(':exception = ANY(o.exceptions)', {
        exception: 'invalid_address',
      });
      expect(t.repo.query).toHaveBeenCalledWith(expect.stringContaining('organisation_id = $1'), [
        ORG,
      ]);
      expect(result).toMatchObject({
        total: 2,
        nextCursor: null,
        facets: { exception: { invalid_address: 2, unmapped_sku: 1 } },
      });
      expect(result.items).toHaveLength(1);
    });
  });
});
