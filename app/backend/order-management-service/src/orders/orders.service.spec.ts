import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { DataSource, Repository } from 'typeorm';
import { CreateOrderDto } from './dto/create-order.dto';
import { Order } from './entities/order.entity';
import { OrderStatus, PaymentMode } from './entities/order.enums';
import { OrdersService } from './orders.service';

const ORG = '0b5f7c1e-7a2d-4d3e-9a51-2f3b4c5d6e7f';

function makeDto(overrides: Partial<CreateOrderDto> = {}): CreateOrderDto {
  return {
    paymentMode: PaymentMode.Cod,
    customerName: 'Asha Verma',
    customerPhone: '+919876543210',
    shippingAddress: { line1: '12 MG Road', city: 'Pune', state: 'MH', pincode: '411001' },
    lines: [{ sku: 'SKU-1', name: 'Mug', quantity: 2, unitPrice: 250, taxRate: 18 }],
    ...overrides,
  };
}

function setup() {
  const repo = {
    findOne: jest.fn(),
    create: jest.fn((value: Partial<Order>) => value as Order),
    update: jest.fn(),
  };
  const save = jest.fn(async (order: Order) => ({ ...order, id: 'new-id' }));
  const dataSource = {
    transaction: jest.fn(async (work: (m: { save: typeof save }) => unknown) => work({ save })),
  };
  const service = new OrdersService(
    repo as unknown as Repository<Order>,
    dataSource as unknown as DataSource,
  );
  return { service, repo, save };
}

describe('OrdersService', () => {
  describe('create', () => {
    it('saves a new COD order with computed totals and line numbers', async () => {
      const { service, save } = setup();
      const { order, duplicate } = await service.create(ORG, makeDto());
      expect(duplicate).toBe(false);
      expect(save).toHaveBeenCalledTimes(1);
      expect(order).toMatchObject({
        organisationId: ORG,
        channel: 'manual',
        status: OrderStatus.New,
        subtotalAmount: '500.00',
        taxAmount: '90.00',
        totalAmount: '590.00',
        codAmount: '590.00',
        customerPhone: '9876543210',
        shippingAddress: { country: 'IN' },
      });
      expect(order.orderNumber).toMatch(/^ORD-/);
      expect(order.lines[0]).toMatchObject({ lineNumber: 1, lineTotal: '590.00' });
    });

    it('sets cod amount to zero for prepaid orders', async () => {
      const { service } = setup();
      const { order } = await service.create(ORG, makeDto({ paymentMode: PaymentMode.Prepaid }));
      expect(order.codAmount).toBe('0.00');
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
      await expect(service.create(ORG, makeDto({ orderNumber: 'A-1' }))).rejects.toBeInstanceOf(
        ConflictException,
      );
    });

    it('rejects a discount above the order value', async () => {
      const { service } = setup();
      await expect(service.create(ORG, makeDto({ discountAmount: 10000 }))).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });
  });

  describe('cancel', () => {
    it('cancels an order that has not been picked up', async () => {
      const { service, repo } = setup();
      repo.findOne.mockResolvedValue({ id: 'o1', status: OrderStatus.ReadyToShip } as Order);
      const order = await service.cancel(ORG, 'o1', 'customer request');
      expect(order.status).toBe(OrderStatus.Cancelled);
      expect(repo.update).toHaveBeenCalledWith(
        { id: 'o1', organisationId: ORG },
        expect.objectContaining({
          status: OrderStatus.Cancelled,
          cancellationReason: 'customer request',
        }),
      );
    });

    it('refuses to cancel a shipped order', async () => {
      const { service, repo } = setup();
      repo.findOne.mockResolvedValue({ id: 'o1', status: OrderStatus.Shipped } as Order);
      await expect(service.cancel(ORG, 'o1', 'late')).rejects.toBeInstanceOf(ConflictException);
    });

    it('returns 404 for an order of another organisation', async () => {
      const { service, repo } = setup();
      repo.findOne.mockResolvedValue(null);
      await expect(service.cancel(ORG, 'o1', 'x')).rejects.toBeInstanceOf(NotFoundException);
    });
  });
});
