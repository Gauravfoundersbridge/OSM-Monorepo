import { NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EntityManager, Repository } from 'typeorm';
import { Order } from '../orders/entities/order.entity';
import { hashIdentity } from './customer-identity';
import { CustomersService, OrderForCustomer } from './customers.service';
import { CustomerIdentity } from './entities/customer-identity.entity';
import { Customer } from './entities/customer.entity';

const ORG = '0b5f7c1e-7a2d-4d3e-9a51-2f3b4c5d6e7f';
const PEPPER = 'test-pepper';
const PHONE_HASH = hashIdentity('phone', '9876543210', PEPPER);
const EMAIL_HASH = hashIdentity('email', 'asha@example.com', PEPPER);

function order(overrides: Partial<OrderForCustomer> = {}): OrderForCustomer {
  return {
    id: 'order-1',
    organisationId: ORG,
    customerName: 'Asha Verma',
    customerPhone: '+91 98765 43210',
    customerEmail: 'Asha@Example.com',
    orderDate: new Date('2026-12-01T10:00:00Z'),
    totalPaise: 49900,
    customerPartyId: null,
    ...overrides,
  };
}

/** A manager whose `query` answers by SQL prefix and records every call. */
function fakeManager(answers: {
  identities?: { customer_id: string; kind: string }[];
  insertedIdentities?: number[];
}) {
  const calls: { sql: string; params: unknown[] }[] = [];
  const inserted = [...(answers.insertedIdentities ?? [2])];
  const query = jest.fn(async (sql: string, params: unknown[]) => {
    const text = sql.replace(/\s+/g, ' ').trim();
    calls.push({ sql: text, params });
    if (text.startsWith('SELECT "customer_id"')) return answers.identities ?? [];
    if (text.startsWith('INSERT INTO "customers"')) return [{ id: 'new-customer' }];
    if (text.startsWith('INSERT INTO "customer_identities"'))
      return Array.from({ length: inserted.shift() ?? 0 }, (_, i) => ({ id: `ident-${i}` }));
    return [];
  });
  return { manager: { query } as unknown as EntityManager, calls };
}

function makeService(
  repos: {
    customers?: Partial<Repository<Customer>>;
    identities?: Partial<Repository<CustomerIdentity>>;
    orders?: Partial<Repository<Order>>;
  } = {},
) {
  const config = { getOrThrow: () => ({ customerHashPepper: PEPPER }) } as unknown as ConfigService;
  return new CustomersService(
    (repos.customers ?? {}) as Repository<Customer>,
    (repos.identities ?? {}) as Repository<CustomerIdentity>,
    (repos.orders ?? {}) as Repository<Order>,
    config,
  );
}

describe('CustomersService.upsertFromOrder', () => {
  it('creates a party with hashed, masked identities and links the order', async () => {
    const { manager, calls } = fakeManager({});
    const o = order();
    const id = await makeService().upsertFromOrder(manager, o);

    expect(id).toBe('new-customer');
    expect(o.customerPartyId).toBe('new-customer');
    const insert = calls.find((c) => c.sql.startsWith('INSERT INTO "customer_identities"'))!;
    expect(insert.params).toEqual([
      ORG,
      'new-customer',
      'phone',
      PHONE_HASH,
      '98******10',
      'email',
      EMAIL_HASH,
      'a***@example.com',
    ]);
    // Raw phone/email never go to the customer tables.
    const customerWrites = calls.filter((c) => !c.sql.startsWith('UPDATE "orders"'));
    expect(JSON.stringify(customerWrites)).not.toMatch(/98765|asha@example/i);
    const link = calls.find((c) => c.sql.startsWith('UPDATE "orders"'))!;
    expect(link.sql).toContain('"organisation_id" = $3');
    expect(link.params).toEqual(['new-customer', 'order-1', ORG]);
  });

  it('links to the party owning the phone even when the email belongs to another', async () => {
    const { manager, calls } = fakeManager({
      identities: [
        { customer_id: 'email-party', kind: 'email' },
        { customer_id: 'phone-party', kind: 'phone' },
      ],
      insertedIdentities: [0],
    });
    const id = await makeService().upsertFromOrder(manager, order());

    expect(id).toBe('phone-party');
    const update = calls.find((c) => c.sql.startsWith('UPDATE "customers"'))!;
    expect(update.sql).toContain('"orders_count" = "orders_count" + 1');
    expect(update.params).toEqual(['phone-party', ORG, 49900, '2026-12-01T10:00:00.000Z']);
    expect(calls.some((c) => c.sql.startsWith('INSERT INTO "customers"'))).toBe(false);
  });

  it('falls back to the email hash when the phone is new', async () => {
    const { manager, calls } = fakeManager({
      identities: [{ customer_id: 'email-party', kind: 'email' }],
    });
    const id = await makeService().upsertFromOrder(manager, order({ customerPhone: '9123456789' }));
    expect(id).toBe('email-party');
    // The new phone is attached to the existing party.
    const insert = calls.find((c) => c.sql.startsWith('INSERT INTO "customer_identities"'))!;
    expect(insert.params.slice(0, 3)).toEqual([ORG, 'email-party', 'phone']);
    expect(insert.sql).toContain(
      'ON CONFLICT ("organisation_id", "kind", "value_hash") DO NOTHING',
    );
  });

  it('looks identities up only inside the order organisation', async () => {
    const { manager, calls } = fakeManager({});
    await makeService().upsertFromOrder(manager, order());
    const lookup = calls.find((c) => c.sql.startsWith('SELECT "customer_id"'))!;
    expect(lookup.sql).toContain('"organisation_id" = $1');
    expect(lookup.params).toEqual([ORG, [PHONE_HASH, EMAIL_HASH]]);
  });

  it('retries against the winner when a concurrent order created the same party', async () => {
    const answers = {
      identities: [] as { customer_id: string; kind: string }[],
      insertedIdentities: [0, 0],
    };
    const { manager, calls } = fakeManager(answers);
    const query = manager.query as jest.Mock;
    const original = query.getMockImplementation()!;
    query.mockImplementation(async (sql: string, params: unknown[]) => {
      if (sql.startsWith('DELETE FROM "customers"'))
        answers.identities = [{ customer_id: 'winner', kind: 'phone' }];
      return original(sql, params);
    });
    const id = await makeService().upsertFromOrder(manager, order());
    expect(id).toBe('winner');
    expect(calls.some((c) => c.sql.startsWith('DELETE FROM "customers"'))).toBe(true);
  });

  it('does nothing for an order already linked or without usable identities', async () => {
    const { manager, calls } = fakeManager({});
    const service = makeService();
    expect(await service.upsertFromOrder(manager, order({ customerPartyId: 'p-1' }))).toBe('p-1');
    expect(
      await service.upsertFromOrder(
        manager,
        order({ customerPhone: 'xxxxxx', customerEmail: null }),
      ),
    ).toBeNull();
    expect(calls).toHaveLength(0);
  });
});

describe('CustomersService.get', () => {
  it('scopes the lookup to the organisation and returns masked identities only', async () => {
    const findOne = jest.fn(async () => ({
      id: 'c-1',
      organisationId: ORG,
      displayName: 'Asha Verma',
      firstOrderAt: null,
      lastOrderAt: null,
      ordersCount: 2,
      lifetimeValuePaise: 99800,
      rtoCount: 0,
      tags: [],
      createdAt: new Date(),
    }));
    const identities = jest.fn(async () => [
      { customerId: 'c-1', kind: 'phone', masked: '98******10', valueHash: PHONE_HASH },
    ]);
    const orders = jest.fn(async () => [
      { id: 'o-1', orderNo: 'A1', shippingAddress: { city: 'Pune', state: 'Maharashtra' } },
    ]);
    const service = makeService({
      customers: { findOne } as never,
      identities: { find: identities } as never,
      orders: { find: orders } as never,
    });
    const detail = await service.get(ORG, 'c-1');

    expect(findOne).toHaveBeenCalledWith({ where: { id: 'c-1', organisationId: ORG } });
    expect(identities.mock.calls[0]).toEqual([
      expect.objectContaining({ where: { organisationId: ORG, customerId: 'c-1' } }),
    ]);
    expect(orders.mock.calls[0]).toEqual([
      expect.objectContaining({ where: { organisationId: ORG, customerPartyId: 'c-1' } }),
    ]);
    expect(detail).toMatchObject({ phoneMasked: '98******10', emailMasked: null, city: 'Pune' });
    expect(JSON.stringify(detail)).not.toContain(PHONE_HASH);
  });

  it('answers 404 for a customer of another organisation', async () => {
    const service = makeService({ customers: { findOne: jest.fn(async () => null) } as never });
    await expect(service.get(ORG, 'c-other')).rejects.toBeInstanceOf(NotFoundException);
  });
});
