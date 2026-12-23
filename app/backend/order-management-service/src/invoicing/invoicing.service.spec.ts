import { BadRequestException } from '@nestjs/common';
import { DEFAULT_ORDER_SETTINGS } from '../settings/order-settings.defaults';
import { invoicePdf, money, rupeesInWords } from './invoice-pdf';
import { Invoice, InvoiceLine, InvoiceSeries } from './invoice.entities';
import { InvoicingService } from './invoicing.service';

const ORG = '00000000-0000-4000-8000-000000000001';

interface FakeOrder {
  id: string;
  organisationId: string;
  orderNo: string;
  status: string;
  shipFromLocationId: string | null;
  shippingAddress: Record<string, string>;
  billingAddress: Record<string, string> | null;
  customerName: string;
  discountPaise: number;
  shippingChargedPaise: number;
  codChargePaise: number;
  giftwrapPaise: number;
  isB2b: boolean;
  channelRaw: Record<string, unknown> | null;
  exceptions: string[];
  invoiceNo?: string | null;
  lines: Record<string, unknown>[];
}

function order(over: Partial<FakeOrder> = {}): FakeOrder {
  return {
    id: 'o1',
    organisationId: ORG,
    orderNo: 'ORD-1',
    status: 'packed',
    shipFromLocationId: 'loc-mh',
    shippingAddress: {
      line1: '12 MG Road',
      city: 'Mumbai',
      state: 'Maharashtra',
      pincode: '400001',
    },
    billingAddress: null,
    customerName: 'Asha',
    discountPaise: 0,
    shippingChargedPaise: 0,
    codChargePaise: 0,
    giftwrapPaise: 0,
    isB2b: false,
    channelRaw: null,
    exceptions: [],
    lines: [
      {
        id: 'l1',
        lineNo: 1,
        sku: 'TEE',
        titleSnapshot: 'Tee',
        hsnCode: '6109',
        qtyOrdered: 2,
        qtyCancelled: 0,
        unitPricePaise: 50_000,
        discountPaise: 0,
        taxRate: '12.00',
        taxPaise: 12_000,
      },
    ],
    ...over,
  };
}

function setup(o: FakeOrder | FakeOrder[], gstin: string | null = '27AAPFU0939F1ZV') {
  const orders = new Map((Array.isArray(o) ? o : [o]).map((x) => [x.id, x]));
  const series: InvoiceSeries[] = [];
  const invoices: Invoice[] = [];
  const outbox: Record<string, unknown>[] = [];
  const lineUpdates: unknown[][] = [];
  const location = {
    id: 'loc-mh',
    organisationId: ORG,
    code: 'mumbai-wh',
    name: 'Mumbai WH',
    gstin,
    pincode: '400072',
    isDefault: true,
    address: { line1: 'Andheri East', city: 'Mumbai', state: 'Maharashtra' },
  };

  const manager: Record<string, unknown> = {
    query: jest.fn(async (sql: string, params: unknown[]) => {
      if (sql.startsWith('SELECT id FROM orders'))
        return orders.has(params[0] as string) ? [{ id: params[0] }] : [];
      if (sql.startsWith('UPDATE invoice_series')) {
        const s = series.find((x) => x.id === params[0]);
        if (s) s.nextNo += 1;
        return [];
      }
      if (sql.startsWith('INSERT INTO invoice_series')) {
        const [organisationId, locationId, g, stateCode, prefix, financialYear] =
          params as string[];
        if (!series.some((x) => x.gstin === g && x.financialYear === financialYear && x.isActive))
          series.push(
            Object.assign(new InvoiceSeries(), {
              id: `s${series.length + 1}`,
              organisationId,
              locationId,
              gstin: g,
              stateCode,
              prefix,
              financialYear,
              nextNo: 1,
              isActive: true,
              createdAt: new Date(),
            }),
          );
        return [];
      }
      if (sql.startsWith('UPDATE order_lines')) {
        lineUpdates.push(params);
        return [];
      }
      if (sql.includes('array_append')) {
        const ord = orders.get(params[0] as string);
        if (ord && !ord.exceptions.includes(params[1] as string))
          ord.exceptions.push(params[1] as string);
        return [];
      }
      if (sql.startsWith('UPDATE orders SET invoice_id')) {
        const ord = orders.get(params[0] as string);
        if (ord) ord.invoiceNo = params[2] as string;
        return [];
      }
      return [];
    }),
    findOne: jest.fn(async (entity: unknown, opts: { where: Record<string, unknown> }) => {
      if (entity === Invoice)
        return (
          invoices.find(
            (i) =>
              (opts.where.id === undefined || i.id === opts.where.id) &&
              (opts.where.orderId === undefined || i.orderId === opts.where.orderId) &&
              (opts.where.status === undefined || i.status === opts.where.status),
          ) ?? null
        );
      if (entity === InvoiceSeries) return series.find((s) => s.isActive) ?? null;
      return orders.get(opts.where.id as string) ?? null;
    }),
    findOneOrFail: jest.fn(async (_e: unknown, opts: { where: { id: string } }) =>
      orders.get(opts.where.id),
    ),
    find: jest.fn(async (_e: unknown, opts: { where: { invoiceId: string } }) => {
      const inv = invoices.find((i) => i.id === opts.where.invoiceId);
      return [...((inv as unknown as { savedLines?: InvoiceLine[] })?.savedLines ?? [])];
    }),
    getRepository: jest.fn((entity: unknown) => {
      if (entity === InvoiceSeries)
        return {
          createQueryBuilder: () => {
            const where: Record<string, unknown> = {};
            const qb = {
              setLock: () => qb,
              where: (_s: string, p: Record<string, unknown>) => (Object.assign(where, p), qb),
              andWhere: (_s: string, p?: Record<string, unknown>) => (
                Object.assign(where, p ?? {}),
                qb
              ),
              getOne: async () =>
                series.find(
                  (s) => s.gstin === where.gstin && s.financialYear === where.fy && s.isActive,
                ) ?? null,
            };
            return qb;
          },
        };
      return {
        findOne: async ({ where }: { where: { id?: string; isDefault?: boolean } }) =>
          where.id === location.id || where.isDefault ? location : null,
      };
    }),
    create: jest.fn((entity: new () => object, data: object) => Object.assign(new entity(), data)),
    save: jest.fn(async (inv: Invoice) => {
      inv.id = `inv${invoices.length + 1}`;
      Object.assign(inv, { savedLines: inv.lines });
      invoices.push(inv);
      return inv;
    }),
    insert: jest.fn(async (_e: unknown, row: Record<string, unknown>) => {
      outbox.push(row);
    }),
  };

  const dataSource = {
    transaction: async (fn: (m: unknown) => Promise<unknown>) => fn(manager),
    manager,
  };
  const settings = { get: async () => DEFAULT_ORDER_SETTINGS };
  const service = new InvoicingService(
    dataSource as never,
    {} as never,
    {} as never,
    {} as never,
    settings as never,
  );
  return { service, manager, series, invoices, outbox, orders, lineUpdates };
}

const actor = { source: 'user' as const, by: 'tester' };

describe('InvoicingService.issueForOrder', () => {
  it('numbers invoices gaplessly from one series per GSTIN and year', async () => {
    const { service, series } = setup([order(), order({ id: 'o2', orderNo: 'ORD-2' })]);
    const a = await service.issueForOrder(null, ORG, 'o1', actor);
    const b = await service.issueForOrder(null, ORG, 'o2', actor);
    expect(series).toHaveLength(1);
    expect(series[0].prefix).toBe('MU');
    expect(a.invoiceNo).toMatch(/^MU\/\d{2}-\d{2}\/00001$/);
    expect(b.invoiceNo).toMatch(/\/00002$/);
    expect(series[0].nextNo).toBe(3);
  });

  it('is idempotent: a second issue returns the live invoice without a new number', async () => {
    const { service, series, invoices } = setup(order());
    const a = await service.issueForOrder(null, ORG, 'o1', actor);
    const b = await service.issueForOrder(null, ORG, 'o1', actor);
    expect(b.id).toBe(a.id);
    expect(invoices).toHaveLength(1);
    expect(series[0].nextNo).toBe(2);
  });

  it('flags no_gstin and refuses when no GSTIN exists', async () => {
    const { service, orders } = setup(order(), null);
    await expect(service.issueForOrder(null, ORG, 'o1', actor)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(orders.get('o1')?.exceptions).toContain('no_gstin');
  });

  it('splits CGST + SGST intra-state and IGST inter-state', async () => {
    const intra = setup(order());
    const i = await intra.service.issueForOrder(null, ORG, 'o1', actor);
    expect(i).toMatchObject({
      supplyType: 'intra',
      cgstPaise: 6_000,
      sgstPaise: 6_000,
      igstPaise: 0,
    });
    expect(intra.lineUpdates[0]).toEqual(['l1', 6_000, 6_000, 0]);

    const inter = setup(
      order({
        shippingAddress: {
          line1: '1 Brigade Rd',
          city: 'Bengaluru',
          state: 'Karnataka',
          pincode: '560001',
        },
      }),
    );
    const j = await inter.service.issueForOrder(null, ORG, 'o1', actor);
    expect(j).toMatchObject({
      supplyType: 'inter',
      igstPaise: 12_000,
      cgstPaise: 0,
      placeOfSupplyCode: '29',
    });
    expect(j.totalPaise).toBe(112_000);
  });

  it('flags a tax mismatch above Rs 1 per line without touching the order amounts', async () => {
    const o = order();
    (o.lines[0] as { taxPaise: number }).taxPaise = 10_000; // channel says 100, we compute 120
    const { service, orders } = setup(o);
    const inv = await service.issueForOrder(null, ORG, 'o1', actor);
    expect(inv.taxMismatch).toBe(true);
    expect(orders.get('o1')?.exceptions).toContain('tax_mismatch');
    expect((o.lines[0] as { taxPaise: number }).taxPaise).toBe(10_000);
  });

  it('B2B with a buyer GSTIN, sets the order invoice no and publishes oms.invoice.issued', async () => {
    const { service, orders, outbox } = setup(
      order({
        isB2b: true,
        billingAddress: {
          line1: 'x',
          city: 'Pune',
          state: 'Maharashtra',
          pincode: '411001',
          gstin: '27AAACR5055K1Z7',
        },
      }),
    );
    const inv = await service.issueForOrder(null, ORG, 'o1', actor);
    expect(inv).toMatchObject({
      isB2b: true,
      buyerGstin: '27AAACR5055K1Z7',
      einvoiceStatus: 'not_applicable',
    });
    expect(orders.get('o1')?.invoiceNo).toBe(inv.invoiceNo);
    expect(outbox.map((e) => e.eventType)).toEqual(['oms.invoice.issued']);
  });

  it('partially cancelled lines are invoiced for the remaining quantity', async () => {
    const o = order();
    Object.assign(o.lines[0], { qtyCancelled: 1 });
    const { service } = setup(o);
    const saved = await service.issueForOrder(null, ORG, 'o1', actor);
    expect((saved as unknown as { lines: InvoiceLine[] }).lines[0]).toMatchObject({
      qty: 1,
      taxablePaise: 50_000,
    });
  });
});

describe('invoice PDF', () => {
  it('renders a non-empty PDF', () => {
    const buf = invoicePdf({
      entityName: 'Acme Retail Pvt Ltd',
      seller: { name: 'Mumbai WH', gstin: '27AAPFU0939F1ZV', city: 'Mumbai', state: 'Maharashtra' },
      buyer: { name: 'Asha', city: 'Bengaluru', state: 'Karnataka', pincode: '560001' },
      shipTo: { name: 'Asha', city: 'Bengaluru', state: 'Karnataka', pincode: '560001' },
      invoiceNo: 'MU/26-27/00001',
      invoiceDate: '2026-12-23',
      orderNo: 'ORD-1',
      placeOfSupplyState: 'Karnataka',
      placeOfSupplyCode: '29',
      supplyType: 'inter',
      isB2b: false,
      lines: Array.from({ length: 30 }, (_, i) => ({
        lineNo: i + 1,
        sku: `SKU${i}`,
        title: 'Cotton tee ₹',
        hsnCode: '6109',
        qty: 1,
        unitPricePaise: 49_900,
        discountPaise: 0,
        taxablePaise: 49_900,
        taxRate: 12,
        cgstPaise: 0,
        sgstPaise: 0,
        igstPaise: 5_988,
        totalPaise: 55_888,
      })),
      taxablePaise: 1_497_000,
      cgstPaise: 0,
      sgstPaise: 0,
      igstPaise: 179_640,
      roundOffPaise: 0,
      totalPaise: 1_676_640,
      terms: 'Returns within 7 days.',
      signatory: 'Authorised Signatory',
    });
    expect(buf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(buf.toString('latin1')).toContain('/Count 2');
  });

  it('money and words', () => {
    expect(money(1_23_45_678)).toBe('1,23,456.78');
    expect(money(-5)).toBe('-0.05');
    expect(rupeesInWords(1_12_000_00)).toBe('Rupees One Lakh Twelve Thousand Only');
    expect(rupeesInWords(12_34_56_789_00)).toBe(
      'Rupees Twelve Crore Thirty Four Lakh Fifty Six Thousand Seven Hundred Eighty Nine Only',
    );
    expect(rupeesInWords(0)).toBe('Rupees Zero Only');
  });
});
