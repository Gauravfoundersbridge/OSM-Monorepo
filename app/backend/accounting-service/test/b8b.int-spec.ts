/**
 * Books B8b against a real PostgreSQL (docs/accounting/27-b8b-reports.md): every report of
 * the catalogue runs on a small company and its checks tie; the numbers of the computed
 * ones (cash basis, P&L by channel, ratios, equity, bank book and reconciliation, trial
 * balance by period, GST liability) and of a sample of registers are checked by hand.
 * Same company as b8a.int-spec.ts, plus a vendor payment, an expense and website sales.
 */
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { BOOKS_ENTITIES, BooksModule } from '../src/books/books.module';
import { appConfig } from '../src/config/config';
import { BOOKS_MIGRATIONS } from '../src/database/migrations';
import { HttpExceptionFilter } from '../src/exceptions/http-exception.filter';
import { REPORT_CATALOGUE } from '../src/reports/report-catalogue';
import { gstinCheckChar } from '../src/tax/gstin';

const url = process.env.BOOKS_IT_DATABASE_URL;
const suite = url ? describe : describe.skip;

const ORG = '0192f7a0-0000-7000-8000-0000000000c8';
const gstin = (body: string) => body + gstinCheckChar(body);
const OWN_MH = gstin('27AAACG1234K1Z');
const ACME = gstin('27AAACA1234C1Z');
const PACK_MH = gstin('27AABCP1234K1Z');

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

suite('Books B8b: the report catalogue (PostgreSQL)', () => {
  let app: INestApplication;
  let db: DataSource;
  let entityId: string;
  const id: Record<string, string> = {};
  const account: Record<string, string> = {};

  const call = (
    method: 'get' | 'post' | 'put' | 'delete',
    path: string,
    body?: object,
    org: string = ORG,
  ) => {
    const server = request(app.getHttpServer());
    const r = server[method](path).set('x-organisation-id', org).set('x-user-id', 'it');
    return body ? r.send(body) : r;
  };
  const ok = async (res: request.Test, status = 201) => {
    const r = await res;
    if (r.status !== status) throw new Error(`${r.status} ${JSON.stringify(r.body)}`);
    return r.body as Json;
  };
  const refused = async (res: request.Test, code: string) => {
    const r = await res;
    expect(r.status).toBe(422);
    expect(JSON.stringify(r.body)).toContain(code);
  };
  const report = (code: string, params: Record<string, string>) =>
    ok(
      call('get', `/books/reports/run/${code}?${new URLSearchParams({ entityId, ...params })}`),
      200,
    );
  const cell = (r: Json, key: string, column = 'c0') =>
    (r.rows as Json[]).find((x) => x.key === key)?.cells[column];
  const journal = (date: string, lines: Array<[string, number, number]>) =>
    ok(
      call('post', '/books/journals', {
        entityId,
        journalDate: date,
        narration: 'B8a IT',
        post: true,
        lines: lines.map(([key, debitPaise, creditPaise]) => ({
          accountId: account[key],
          debitPaise,
          creditPaise,
        })),
      }),
    );

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, load: [appConfig], ignoreEnvFile: true }),
        TypeOrmModule.forRoot({
          type: 'postgres',
          url,
          entities: BOOKS_ENTITIES,
          migrations: BOOKS_MIGRATIONS,
          migrationsTableName: 'books_typeorm_migrations',
          synchronize: false,
        }),
        BooksModule,
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalFilters(new HttpExceptionFilter('accounting-service'));
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
    db = app.get(DataSource);
    await db.query(`DROP SCHEMA IF EXISTS books CASCADE`);
    await db.query(`DROP TABLE IF EXISTS books_typeorm_migrations`);
    await db.runMigrations();

    entityId = (
      await ok(
        call('post', '/books/entities', {
          name: 'Glow Labs',
          legalName: 'Glow Labs Private Limited',
          pan: 'AAACG1234K',
          stateCode: '27',
          booksBeginDate: '2025-04-01',
        }),
      )
    ).id;
    await ok(call('post', '/books/fiscal-years', { entityId, containing: '2026-06-01' }));
    await ok(
      call('post', '/books/gst/registrations', {
        entityId,
        gstin: OWN_MH,
        effectiveFrom: '2025-04-01',
        address: { line1: 'Plot 4, MIDC Bhosari', city: 'Pune', pincode: '411026' },
      }),
    );
    for (const a of (await ok(
      call('get', `/books/accounts?entityId=${entityId}`),
      200,
    )) as Json[]) {
      account[a.code] = a.id;
      if (a.systemKey) account[a.systemKey] = a.id;
    }
    id.bank = (
      await ok(
        call('post', '/books/bank-accounts', {
          entityId,
          name: 'HDFC Current',
          type: 'current',
          statementParser: 'hdfc',
        }),
      )
    ).accountId;
    account.bank_hdfc = id.bank;
    id.acme = (
      await ok(
        call('post', '/books/contacts', {
          entityId,
          displayName: 'Acme Retail Pvt Ltd',
          isCustomer: true,
          gstTreatment: 'registered',
          gstin: ACME,
        }),
      )
    ).id;
    id.pack = (
      await ok(
        call('post', '/books/contacts', {
          entityId,
          displayName: 'PackRight Bottles',
          isVendor: true,
          isCustomer: false,
          gstTreatment: 'registered',
          gstin: PACK_MH,
        }),
      )
    ).id;
    id.serum = (
      await ok(
        call('post', '/books/items', {
          entityId,
          itemType: 'goods',
          name: 'Face Serum',
          sku: 'SERUM-30',
          hsnSac: '33049910',
          taxCode: 'GST18',
          salesPricePaise: 500_00,
          unit: 'pcs',
        }),
      )
    ).id;

    // Opening balances on the first day: bank ₹5,00,000 against share capital.
    const opening = await ok(
      call('post', '/books/opening-balances', {
        entityId,
        lines: [
          { accountId: id.bank, debitPaise: 500000_00, creditPaise: 0 },
          { accountId: account.share_capital, debitPaise: 0, creditPaise: 500000_00 },
        ],
      }),
    );
    await ok(call('post', `/books/opening-balances/${opening.id}/post`), 200);
    // Last fiscal year: ₹1,00,000 of B2B sales banked (profit of an earlier year).
    await journal('2025-10-10', [
      ['bank_hdfc', 100000_00, 0],
      ['sales_revenue.b2b', 0, 100000_00],
    ]);
    // This year: two invoices to Acme (Oct ₹10,000, Nov ₹5,000 + 18% GST), part paid.
    const invoice = async (date: string, due: string, qty: number) =>
      (
        await ok(
          call('post', '/books/invoices', {
            entityId,
            customerId: id.acme,
            invoiceDate: date,
            dueDate: due,
            post: true,
            lines: [{ itemId: id.serum, quantity: qty, unitPricePaise: 500_00 }],
          }),
        )
      ).id as string;
    id.inv1 = await invoice('2026-10-05', '2026-11-04', 20);
    id.inv2 = await invoice('2026-11-20', '2026-12-20', 10);
    await ok(
      call('post', '/books/payments-received', {
        entityId,
        customerId: id.acme,
        paymentDate: '2026-11-25',
        mode: 'bank_transfer',
        depositAccountId: id.bank,
        amountPaise: 5000_00,
        allocations: [{ invoiceId: id.inv1, amountPaise: 5000_00 }],
      }),
    );
    // A bill for packaging (₹2,000 + GST), rent, a computer and its depreciation.
    id.bill = (
      await ok(
        call('post', '/books/bills', {
          entityId,
          vendorId: id.pack,
          billNo: 'PR-881',
          billDate: '2026-11-10',
          dueDate: '2026-11-25',
          post: true,
          lines: [
            {
              description: 'Bottles and boxes',
              hsnSac: '70109000',
              quantity: 1,
              unitPricePaise: 2000_00,
              taxCode: 'GST18',
              accountId: account.packaging,
            },
          ],
        }),
      )
    ).id;
    await journal('2026-11-05', [
      ['fixed_assets.computers', 60000_00, 0],
      ['bank_hdfc', 0, 60000_00],
    ]);
    await journal('2026-11-15', [
      ['rent', 30000_00, 0],
      ['bank_hdfc', 0, 30000_00],
    ]);
    await journal('2026-11-28', [
      ['depreciation', 2000_00, 0],
      ['accumulated_depreciation', 0, 2000_00],
    ]);
    // Half the packaging bill paid; website sales banked by hand; an expense by card.
    await ok(
      call('post', '/books/payments-made', {
        entityId,
        vendorId: id.pack,
        paymentDate: '2026-11-30',
        mode: 'bank_transfer',
        paidThroughAccountId: id.bank,
        amountPaise: 1180_00,
      }),
    );
    await journal('2026-11-18', [
      ['bank_hdfc', 8000_00, 0],
      ['sales_revenue.website', 0, 8000_00],
    ]);
    await ok(
      call('post', '/books/expenses', {
        entityId,
        expenseDate: '2026-11-12',
        expenseAccountId: account.other_expenses,
        paidThroughAccountId: account.credit_cards,
        amountPaise: 1000_00,
        taxCode: 'GST18',
        description: 'Sample boxes',
        isService: false,
        hsnSac: '48191010',
      }),
    );
  });

  afterAll(async () => app?.close());

  const NOV = { from: '2026-11-01', to: '2026-11-30' };

  it('every report of the catalogue runs and its checks tie', async () => {
    const runnable = REPORT_CATALOGUE.filter((r) => r.runnable);
    expect(runnable.length).toBeGreaterThan(60);
    for (const r of runnable) {
      const params: Record<string, string> =
        r.options?.dates === 'as_of'
          ? { from: '2026-11-30', to: '2026-11-30' }
          : r.options?.dates === 'today'
            ? {}
            : NOV;
      const res = await call(
        'get',
        `/books/reports/run/${r.code}?${new URLSearchParams({ entityId, ...params })}`,
      );
      if (res.status !== 200)
        throw new Error(`${r.code}: ${res.status} ${JSON.stringify(res.body)}`);
      expect({ code: r.code, failed: (res.body.checks as Json[]).filter((c) => !c.ok) }).toEqual({
        code: r.code,
        failed: [],
      });
      const csv = await call(
        'get',
        `/books/reports/run/${r.code}/export?${new URLSearchParams({ entityId, ...params, fileFormat: 'csv' })}`,
      );
      expect({ code: r.code, status: csv.status }).toEqual({ code: r.code, status: 200 });
    }
  });

  it('cash basis: income when paid, in proportion; bills when paid; journals on their date', async () => {
    const cash = await report('profit_and_loss', { ...NOV, accounting: 'cash' });
    expect(cash.basis).toBe('cash');
    // Oct invoice ₹11,800 (₹10,000 sales) paid ₹5,000 in Nov: 10,000 × 5,000 / 11,800.
    expect(cell(cash, 'tot:income')).toBe(4237_29 + 8000_00);
    // Packaging bill ₹2,360, half paid: half its ₹2,000 cost.
    expect(cell(cash, 'tot:cogs')).toBe(1000_00);
    const accrual = await report('profit_and_loss', NOV);
    expect(cell(accrual, 'tot:income')).toBe(13000_00);
    await refused(
      call(
        'get',
        `/books/reports/run/profit_and_loss?entityId=${entityId}&accounting=cash&gstRegistrationId=${id.acme}`,
      ),
      'report.cash_filter',
    );
  });

  it('P&L by channel, ratios and movement of equity', async () => {
    const byChannel = await report('pl_by_channel', NOV);
    expect(byChannel.columns.map((c: Json) => c.label)).toEqual([
      'Account',
      'Website',
      'Not by channel',
      'Total',
    ]);
    expect(cell(byChannel, 'tot:income', 'c0')).toBe(8000_00);
    expect(cell(byChannel, 'tot:income', 'total')).toBe(13000_00);

    const ratios = await report('business_ratios', NOV);
    const gm = (ratios.rows as Json[]).find((r) => r.key === 'gross_margin');
    // Income 13,000, COGS 2,000: 84.6%.
    expect(gm?.cells.value).toBe('84.6%');

    const equity = await report('movement_of_equity', { from: '2026-04-01', to: '2026-11-30' });
    const retained = (equity.rows as Json[]).find(
      (r) => r.key === `acct:${account.retained_earnings}`,
    );
    // Last year's ₹1,00,000 profit opening; this year: Oct +10,000, Nov 13,000 − 35,000.
    expect(retained?.cells).toMatchObject({
      opening: 100000_00,
      profit: -12000_00,
      closing: 88000_00,
    });
    const bs = await report('balance_sheet', { from: '2026-11-30', to: '2026-11-30' });
    expect(cell(equity, 'total', 'closing')).toBe(cell(bs, 'tot:equities'));
  });

  it('bank book runs the balance; the reconciliation explains books against bank', async () => {
    const book = await report('bank_book', { ...NOV, accountId: id.bank });
    const close = (book.rows as Json[]).find((r) => r.key === `close:${id.bank}`);
    // 6,00,000 − 60,000 − 30,000 + 5,000 + 8,000 − 1,180.
    expect(close?.cells.balance).toBe(521820_00);
    const brs = await report('bank_reconciliation_statement', {
      from: '2026-11-30',
      to: '2026-11-30',
    });
    expect(
      cell(
        brs,
        `books:${(await ok(call('get', `/books/bank-accounts?entityId=${entityId}`), 200))[0].id}`,
        'amount',
      ),
    ).toBe(521820_00);
    // Nothing is matched to a statement yet: every entry since the opening is outstanding.
    const rows = brs.rows as Json[];
    expect(rows.filter((r) => r.style === 'detail').length).toBeGreaterThan(3);
  });

  it('trial balance by period, GST liability and a sample of registers', async () => {
    const tb = await report('trial_balance_by_period', { from: '2026-10-01', to: '2026-11-30' });
    expect(tb.checks[0]).toMatchObject({ ok: true });
    expect(tb.columns.map((c: Json) => c.label)).toEqual([
      'Account',
      'Oct 2026',
      'Nov 2026',
      'Total',
    ]);

    const gst = await report('gst_liability', { from: '2026-10-01', to: '2026-11-30' });
    // Nov: output 900 (₹5,000 at 18%); credit 360 (the bill; the expense has no vendor, so no GST).
    expect((gst.rows as Json[]).find((r) => r.label === 'Nov 2026')?.cells).toMatchObject({
      output: 900_00,
      itc: 360_00,
      net: 540_00,
      status: 'Not prepared',
    });

    const byCustomer = await report('sales_by_customer', { from: '2026-10-01', to: '2026-11-30' });
    expect((byCustomer.rows as Json[])[0]).toMatchObject({
      label: 'Acme Retail Pvt Ltd',
      cells: { count: 2, sales: 15000_00, net: 15000_00, total: 17700_00 },
      drill: { kind: 'report', code: 'invoice_register', params: { partyId: id.acme } },
    });
    const summary = await report('customer_balance_summary', NOV);
    expect(summary.checks[0]).toMatchObject({ ok: true });
    expect(cell(summary, 'total', 'closing')).toBe(12700_00);
    const vendors = await report('vendor_balances', {});
    expect(cell(vendors, 'total', 'balance')).toBe(1180_00);
    const hsn = await report('hsn_summary_sales', { from: '2026-10-01', to: '2026-11-30' });
    expect((hsn.rows as Json[])[0]).toMatchObject({
      label: '33049910',
      cells: { qty: 30, taxable: 15000_00 },
    });
    const register = await report('invoice_register', { from: '2026-10-01', to: '2026-11-30' });
    expect((register.rows as Json[])[0].cells.pos).toBe('27 · Maharashtra');
    const audit = await report('audit_trail', { from: '2000-01-01', to: '2099-12-31' });
    expect(
      (audit.rows as Json[]).some((r) => r.label === 'Entry posted' && r.cells.who === 'it'),
    ).toBe(true);
  });
});
