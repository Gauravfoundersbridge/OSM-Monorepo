import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { DataSource, Repository } from 'typeorm';
import { CreateOrderDto } from './dto/create-order.dto';
import { Order } from './entities/order.entity';
import { OrdersService } from './orders.service';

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

function setup() {
  const repo = {
    findOne: jest.fn(),
    create: jest.fn((value: Partial<Order>) => value as Order),
    update: jest.fn(async () => ({ affected: 1 })),
  };
  const save = jest.fn(async (order: Order) => ({ ...order, id: 'new-id' }));
  const execute = jest.fn(async () => ({ affected: 1 }));
  const builder = { update: jest.fn(), set: jest.fn(), where: jest.fn(), execute };
  builder.update.mockReturnValue(builder);
  builder.set.mockReturnValue(builder);
  builder.where.mockReturnValue(builder);
  const dataSource = {
    transaction: jest.fn(async (work: (m: { save: typeof save }) => unknown) => work({ save })),
    createQueryBuilder: jest.fn(() => builder),
  };
  const service = new OrdersService(
    repo as unknown as Repository<Order>,
    dataSource as unknown as DataSource,
  );
  return { service, repo, save, builder };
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

  describe('cancel', () => {
    const order = (status: Order['status']) => ({ id: 'o1', status, version: 3 }) as Order;

    it('cancels a confirmed order with a reason code and cancels its lines', async () => {
      const { service, repo, builder } = setup();
      repo.findOne
        .mockResolvedValueOnce(order('confirmed'))
        .mockResolvedValueOnce({ ...order('cancelled'), version: 4 });
      const result = await service.cancel(ORG, 'o1', {
        reasonCode: 'customer_request',
        note: 'call',
      });
      expect(result.status).toBe('cancelled');
      expect(repo.update).toHaveBeenCalledWith(
        { id: 'o1', organisationId: ORG, version: 3 },
        expect.objectContaining({
          status: 'cancelled',
          cancelReasonCode: 'customer_request',
          cancelNote: 'call',
          version: 4,
        }),
      );
      expect(builder.set).toHaveBeenCalledWith(expect.objectContaining({ status: 'cancelled' }));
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
      const { service, repo } = setup();
      repo.findOne.mockResolvedValue(order('received'));
      repo.update.mockResolvedValueOnce({ affected: 0 });
      await expect(service.cancel(ORG, 'o1', { reasonCode: 'other' })).rejects.toThrow(
        /changed meanwhile/,
      );
    });

    it('returns 404 for an order of another organisation', async () => {
      const { service, repo } = setup();
      repo.findOne.mockResolvedValue(null);
      await expect(service.cancel(ORG, 'o1', { reasonCode: 'other' })).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });
});
