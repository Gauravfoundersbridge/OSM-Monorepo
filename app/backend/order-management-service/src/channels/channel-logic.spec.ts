import type { ChannelOrder } from './adapters/channel-adapter';
import { exTax, toCreateOrderDto } from './channel-order-mapper';
import { describeChange, diffChannelOrder, ExistingLine } from './order-diff';

const order = (over: Partial<ChannelOrder> = {}): ChannelOrder => ({
  externalId: 'X1',
  orderNo: '#1',
  orderDate: '2026-12-22T00:00:00Z',
  paymentMode: 'prepaid',
  fulfilment: 'self',
  cancelled: false,
  customer: { name: 'A B', phone: '9876543210' },
  shipping: { line1: 'Flat 1, Tower', city: 'Pune', state: 'Maharashtra', pincode: '411001' },
  lines: [
    {
      externalLineId: '1',
      channelSku: 'CH-1',
      title: 'One',
      qty: 1,
      unitPricePaise: 11200,
      discountPaise: 0,
      taxRate: 12,
      priceIncludesTax: true,
    },
    {
      externalLineId: '2',
      channelSku: 'CH-2',
      title: 'Two',
      qty: 2,
      unitPricePaise: 10500,
      discountPaise: 0,
      taxRate: null,
      priceIncludesTax: true,
    },
  ],
  shippingPaise: 0,
  codChargePaise: 0,
  discountPaise: 0,
  raw: {},
  ...over,
});

describe('toCreateOrderDto', () => {
  it('maps through listings, takes tax out with the line or SKU rate, flags unmapped', () => {
    const { dto, unmapped } = toCreateOrderDto(order(), {
      channel: 'shopify',
      connectionId: 'c1',
      listingMap: new Map([['CH-2', 'MASTER-2']]),
      skuTaxRates: new Map([['MASTER-2', 5]]),
    });
    expect(unmapped).toEqual(['CH-1']);
    expect(dto.lines[0]).toMatchObject({
      sku: 'CH-1',
      channelSku: 'CH-1',
      unitPricePaise: 10000,
      taxRate: 12,
    });
    expect(dto.lines[1]).toMatchObject({ sku: 'MASTER-2', unitPricePaise: 10000, taxRate: 5 });
    expect(dto).toMatchObject({ channel: 'shopify', channelOrderId: 'X1', paymentMode: 'prepaid' });
    expect((dto.channelRaw as Record<string, unknown>).connectionId).toBe('c1');
    expect(dto.tags).toContain('shopify');
  });

  it('drops cancelled lines; exclusive prices stay as given', () => {
    const { dto } = toCreateOrderDto(
      order({
        lines: [
          {
            externalLineId: '1',
            channelSku: 'A',
            title: 'A',
            qty: 1,
            unitPricePaise: 5000,
            discountPaise: 0,
            taxRate: 18,
            priceIncludesTax: false,
          },
          {
            externalLineId: '2',
            channelSku: 'B',
            title: 'B',
            qty: 0,
            unitPricePaise: 5000,
            discountPaise: 0,
            taxRate: 18,
            priceIncludesTax: false,
            cancelled: true,
          },
        ],
      }),
      { channel: 'amazon', connectionId: 'c', listingMap: new Map(), skuTaxRates: new Map() },
    );
    expect(dto.lines).toHaveLength(1);
    expect(dto.lines[0].unitPricePaise).toBe(5000);
  });

  it('exTax', () => {
    expect(exTax(11800, 18)).toBe(10000);
    expect(exTax(500, 0)).toBe(500);
  });
});

describe('diffChannelOrder', () => {
  const lines: ExistingLine[] = [
    {
      id: 'l1',
      sku: 'M1',
      channelSku: 'CH-1',
      title: 'One',
      qty: 2,
      unitPricePaise: 100,
      discountPaise: 0,
      taxRate: 12,
      status: 'open',
    },
    {
      id: 'l2',
      sku: 'M2',
      channelSku: 'CH-2',
      title: 'Two',
      qty: 1,
      unitPricePaise: 100,
      discountPaise: 0,
      taxRate: 12,
      status: 'open',
    },
  ];
  const address = { line1: 'Flat 1', city: 'Pune', state: 'Maharashtra', pincode: '411001' };

  it('no change', () => {
    const d = diffChannelOrder(
      { lines, address },
      {
        lines: [
          { channelSku: 'CH-1', qty: 2 },
          { channelSku: 'CH-2', qty: 1 },
        ],
        address: { ...address, city: 'pune ' },
        cancelled: false,
      },
    );
    expect(d.changes).toEqual([]);
  });

  it('quantity reduced, line cancelled, address changed', () => {
    const d = diffChannelOrder(
      { lines, address },
      {
        lines: [
          { channelSku: 'CH-1', qty: 1 },
          { channelSku: 'CH-2', qty: 1, cancelled: true },
        ],
        address: { ...address, line1: 'Flat 9' },
        cancelled: false,
      },
    );
    expect(d.changes.map((c) => c.kind)).toEqual([
      'qty_reduced',
      'line_cancelled',
      'address_changed',
    ]);
    expect(d.lines).toEqual([expect.objectContaining({ id: 'l1', newQty: 1 })]);
    expect(describeChange(d.changes[0])).toBe('Channel reduced M1 from 2 to 1');
  });

  it('added line and order cancelled', () => {
    const d = diffChannelOrder(
      { lines, address },
      {
        lines: [
          { channelSku: 'CH-1', qty: 2 },
          { channelSku: 'CH-2', qty: 1 },
          { channelSku: 'CH-3', qty: 1 },
        ],
        address,
        cancelled: true,
      },
    );
    expect(d.changes.map((c) => c.kind)).toEqual(['order_cancelled', 'line_added']);
  });

  it('ignores lines we already cancelled', () => {
    const d = diffChannelOrder(
      {
        lines: [...lines, { ...lines[0], id: 'l3', channelSku: 'CH-9', status: 'cancelled' }],
        address,
      },
      {
        lines: [
          { channelSku: 'CH-1', qty: 2 },
          { channelSku: 'CH-2', qty: 1 },
        ],
        address,
        cancelled: false,
      },
    );
    expect(d.changes).toEqual([]);
  });
});
