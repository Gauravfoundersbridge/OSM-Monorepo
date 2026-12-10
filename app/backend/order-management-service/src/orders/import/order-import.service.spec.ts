import { BadRequestException, ConflictException } from '@nestjs/common';
import { OrdersService } from '../orders.service';
import { ORDER_CSV_TEMPLATE } from './order-csv';
import { OrderImportService } from './order-import.service';

const ORG = '0b5f7c1e-7a2d-4d3e-9a51-2f3b4c5d6e7f';

function setup() {
  const create = jest.fn(async (_org: string, dto: { orderNo?: string }) => ({
    order: { id: `id-${dto.orderNo}` },
    duplicate: false,
  }));
  const service = new OrderImportService({ create } as unknown as OrdersService);
  return { service, create };
}

describe('OrderImportService', () => {
  it('imports the template: rows grouped into orders by order number', async () => {
    const { service, create } = setup();
    const summary = await service.importCsv(ORG, ORDER_CSV_TEMPLATE);
    expect(summary).toMatchObject({ totalRows: 3, totalOrders: 2, created: 2, failed: 0 });
    expect(summary.results.map((r) => [r.orderNo, r.lines])).toEqual([
      ['WEB-1001', [2, 3]],
      ['WEB-1002', [4]],
    ]);
    const first = create.mock.calls[0][1] as unknown as Record<string, unknown>;
    expect(first).toMatchObject({
      channel: 'csv',
      channelOrderId: 'WEB-1001',
      paymentMode: 'cod',
      shippingChargedPaise: 6000,
      shippingAddress: { pincode: '411001', landmark: 'Near City Mall' },
    });
    expect(first.lines).toEqual([
      expect.objectContaining({
        sku: 'MUG-1',
        title: 'Ceramic mug',
        qty: 2,
        unitPricePaise: 25000,
        weightG: 350,
      }),
      expect.objectContaining({ sku: 'CAP-1', qty: 1, unitPricePaise: 19900, discountPaise: 2000 }),
    ]);
  });

  it('reports invalid rows per order without creating them', async () => {
    const { service, create } = setup();
    const csv = [
      'order_number,payment_mode,customer_name,customer_phone,address_line1,city,state,pincode,sku,item_name,quantity,unit_price',
      'A-1,cash,X,123,a,b,c,411001,S,N,1,10',
      ',cod,X,9876543210,a,b,c,411001,S,N,1,10',
      'A-2,cod,Y,9876543210,a,b,c,411001,S,N,two,10',
    ].join('\n');
    const summary = await service.importCsv(ORG, csv);
    expect(create).not.toHaveBeenCalled();
    expect(summary.failed).toBe(3);
    expect(summary.results[0].errors).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^payment_mode/),
        expect.stringMatching(/^customer_phone/),
      ]),
    );
    expect(summary.results[1]).toMatchObject({ lines: [3], errors: ['order_number is required'] });
    expect(summary.results[2].errors).toEqual(
      expect.arrayContaining([expect.stringMatching(/^item 1: quantity/)]),
    );
  });

  it('marks duplicates and turns service conflicts into failed results', async () => {
    const { service, create } = setup();
    create
      .mockResolvedValueOnce({ order: { id: 'x' }, duplicate: true })
      .mockRejectedValueOnce(new ConflictException('Order WEB-1002 already exists for csv'));
    const summary = await service.importCsv(ORG, ORDER_CSV_TEMPLATE);
    expect(summary).toMatchObject({ created: 0, duplicates: 1, failed: 1 });
    expect(summary.results[1].errors).toEqual(['Order WEB-1002 already exists for csv']);
  });

  it('rejects files with missing or unknown columns', async () => {
    const { service } = setup();
    await expect(service.importCsv(ORG, 'foo,bar\n1,2')).rejects.toThrow(
      /Missing columns: order_number.*Unknown columns: foo, bar/,
    );
    await expect(service.importCsv(ORG, 'order_number')).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });
});
