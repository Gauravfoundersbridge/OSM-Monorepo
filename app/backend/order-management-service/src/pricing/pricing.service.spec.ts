import 'reflect-metadata';
import { DEFAULT_ORDER_SETTINGS } from '../settings/order-settings.defaults';
import { ShippingQuote } from '../shipping/shipping-rates.service';
import { BoxPreset, ChannelFeeRule } from '../box-presets/box-presets.entities';
import { OrderLine } from '../orders/entities/order-line.entity';
import { paymentMethodFor, pickBoxPreset, pickQuote, PricingService } from './pricing.service';

const ORG = '11111111-1111-4111-8111-111111111111';
const ORDER = '22222222-2222-4222-8222-222222222222';

const quote = (over: Partial<ShippingQuote>): ShippingQuote =>
  ({
    courierAccountId: 'acc-1',
    label: 'Delhivery Surface',
    provider: 'delhivery',
    mode: 'surface',
    zone: 'B',
    serviceable: true,
    preferred: false,
    chargeableWeightG: 500,
    volumetricWeightG: null,
    freightPaise: 5_000,
    fuelPaise: 0,
    codFeePaise: 0,
    gstPaise: 0,
    totalPaise: 5_000,
    rtoPaise: 5_000,
    reversePaise: 7_000,
    tatDays: 3,
    rateCardId: null,
    rateCardVersion: null,
    lines: [],
    ...over,
  }) as ShippingQuote;

const preset = (over: Partial<BoxPreset>): BoxPreset =>
  Object.assign(new BoxPreset(), {
    id: 'box-1',
    name: 'Small',
    lengthMm: 200,
    widthMm: 150,
    heightMm: 100,
    tareG: 50,
    costPaise: 1_500,
    isDefault: false,
    ...over,
  });

function setup(opts: {
  channel?: string;
  paymentMode?: 'cod' | 'prepaid';
  quotes?: ShippingQuote[];
  rates?: 'throw';
  presets?: BoxPreset[];
  feeRules?: Partial<ChannelFeeRule>[];
}) {
  const lines = [
    Object.assign(new OrderLine(), {
      id: 'l1',
      lineNo: 1,
      sku: 'TEE',
      status: 'open',
      qtyOrdered: 2,
      qtyCancelled: 0,
      unitPricePaise: 50_000,
      discountPaise: 0,
      taxPaise: 6_000,
      weightG: 300,
    }),
  ];
  const order = {
    id: ORDER,
    organisationId: ORG,
    channel: opts.channel ?? 'shopify',
    paymentMode: opts.paymentMode ?? 'prepaid',
    codToCollectPaise: 0,
    totalPaise: 106_000,
    shipFromLocationId: 'loc-1',
    shippingAddress: { pincode: '560001' },
    channelRaw: null,
    lines,
  };
  const updates: unknown[] = [];
  const queries: [string, unknown[]][] = [];
  const manager = {
    findOne: jest.fn().mockResolvedValue(order),
    find: jest.fn((entity: unknown) =>
      Promise.resolve(entity === BoxPreset ? (opts.presets ?? []) : (opts.feeRules ?? [])),
    ),
    query: jest.fn((sql: string, params: unknown[]) => {
      queries.push([sql, params]);
      if (sql.includes('FROM skus'))
        return Promise.resolve([
          { code: 'TEE', cost_paise: '20000', category: 'apparel', weight_g: 300 },
        ]);
      return Promise.resolve([]);
    }),
    update: jest.fn((_e: unknown, _w: unknown, v: unknown) => {
      updates.push(v);
      return Promise.resolve({ affected: 1 });
    }),
  };
  const dataSource = { manager, query: jest.fn().mockResolvedValue([]) };
  const settings = { get: jest.fn().mockResolvedValue(DEFAULT_ORDER_SETTINGS) };
  const rates = {
    rates: jest.fn(() =>
      opts.rates === 'throw'
        ? Promise.reject(new Error('no rate card'))
        : Promise.resolve({ quotes: opts.quotes ?? [quote({})] }),
    ),
  };
  const service = new PricingService(dataSource as never, settings as never, rates as never);
  return { service, updates, queries, rates };
}

describe('PricingService.recompute', () => {
  it('website prepaid: no platform fee, UPI gateway free, shipping from the quote', async () => {
    const { service, updates, queries } = setup({});
    const r = await service.recompute(ORG, ORDER);
    expect(r.totals.platformFeePaise).toBe(0);
    expect(r.totals.gatewayFeePaise).toBe(0);
    expect(r.totals.shippingPaise).toBe(5_000);
    expect(r.totals.cogsPaise).toBe(40_000);
    expect(r.basis.courierName).toBe('Delhivery Surface');
    // return: 5% of (reverse 7,000 + handling 3,000)
    expect(r.totals.returnCostPaise).toBe(500);
    expect(r.totals.marginPaise).toBe(100_000 - 5_000 - 500 - 40_000);
    expect(updates[0]).toMatchObject({
      expectedMarginPaise: r.lines[0].marginPaise,
      expectedRuleVersion: 'ev-v1',
    });
    const orderUpdate = queries.find(([sql]) => sql.startsWith('UPDATE orders'));
    expect(orderUpdate?.[1][2]).toBe(r.totals.marginPaise);
  });

  it('marketplace: fee rule applies with GST', async () => {
    const { service } = setup({
      channel: 'amazon',
      feeRules: [
        {
          category: 'apparel',
          minPricePaise: 0,
          maxPricePaise: null,
          commissionPercent: 10,
          fixedFeePaise: 0,
        },
      ],
    });
    const r = await service.recompute(ORG, ORDER);
    // 10% of 1,00,000 = 10,000 + 18% GST
    expect(r.totals.platformFeePaise).toBe(11_800);
  });

  it('no serviceable quote → zero shipping and no courier, still saves', async () => {
    const { service, queries } = setup({ rates: 'throw' });
    const r = await service.recompute(ORG, ORDER);
    expect(r.totals.shippingPaise).toBe(0);
    expect(r.basis.courierName).toBeNull();
    expect(queries.some(([sql]) => sql.startsWith('UPDATE orders'))).toBe(true);
  });

  it('uses the default box preset for packaging and weight', async () => {
    const { service, rates } = setup({
      presets: [
        preset({ id: 'a', name: 'Big', costPaise: 9_000 }),
        preset({ id: 'b', name: 'Small', isDefault: true }),
      ],
    });
    const r = await service.recompute(ORG, ORDER);
    expect(r.basis.boxPresetName).toBe('Small');
    expect(r.totals.packagingPaise).toBe(1_500);
    expect(rates.rates).toHaveBeenCalledWith(
      ORG,
      expect.objectContaining({ weightG: 1000, lengthCm: 20, widthCm: 15, heightCm: 10 }),
    );
  });
});

describe('helpers', () => {
  it('pickBoxPreset: settings id, then is_default, then none', () => {
    const list = [preset({ id: 'a' }), preset({ id: 'b', isDefault: true })];
    expect(pickBoxPreset(list, 'a')?.id).toBe('a');
    expect(pickBoxPreset(list, 'missing')?.id).toBe('b');
    expect(pickBoxPreset([preset({ id: 'a' })], null)).toBeNull();
  });

  it('pickQuote: allocated courier first, else cheapest serviceable', () => {
    const qs = [
      quote({ courierAccountId: 'a', totalPaise: 9_000 }),
      quote({ courierAccountId: 'b', totalPaise: 4_000 }),
      quote({ courierAccountId: 'c', totalPaise: 1_000, serviceable: false }),
    ];
    expect(pickQuote(qs, 'a')?.courierAccountId).toBe('a');
    expect(pickQuote(qs, null)?.courierAccountId).toBe('b');
    expect(pickQuote(qs, 'c')?.courierAccountId).toBe('b');
    expect(pickQuote([], null)).toBeNull();
  });

  it('paymentMethodFor', () => {
    expect(paymentMethodFor({ paymentMode: 'cod', channelRaw: null })).toBe('cod');
    expect(
      paymentMethodFor({ paymentMode: 'prepaid', channelRaw: { paymentMethod: 'Card' } }),
    ).toBe('card');
    expect(
      paymentMethodFor({ paymentMode: 'prepaid', channelRaw: { paymentMethod: 'bitcoin' } }),
    ).toBe('upi');
  });
});
