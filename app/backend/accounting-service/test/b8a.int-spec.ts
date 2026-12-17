/**
 * Books B8a against a real PostgreSQL (docs/accounting/25-b8a-reports.md): profit and
 * loss (standard and Schedule III, compare, month columns), balance sheet (retained and
 * current earnings, Schedule III), cash flow (opening balances are where the books start),
 * AR and AP ageing tied to the control accounts, exports, saved views and scheduled
 * reports through the sending log. Spec 3 acceptance scenario 15 (statements tie to the
 * trial balance; AR ageing equals the receivable control). Same setup as b7.int-spec.ts.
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
import { ReportLibraryService } from '../src/reports/report-library.service';
import { gstinCheckChar } from '../src/tax/gstin';

const url = process.env.BOOKS_IT_DATABASE_URL;
const suite = url ? describe : describe.skip;

const ORG = '0192f7a0-0000-7000-8000-0000000000c8';
const OTHER_ORG = '0192f7a0-0000-7000-8000-0000000000c9';
const gstin = (body: string) => body + gstinCheckChar(body);
const OWN_MH = gstin('27AAACG1234K1Z');
const ACME = gstin('27AAACA1234C1Z');
const PACK_MH = gstin('27AABCP1234K1Z');

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

suite('Books B8a: statements, ageing, exports, views and schedules (PostgreSQL)', () => {
  let app: INestApplication;
  let db: DataSource;
  let entityId: string;
  const id: Record<string, string> = {};
  const account: Record<string, string> = {};

  const call = (
    method: 'get' | 'post' | 'put' | 'delete',
    path: string,
    body?: object,
    org = ORG,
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
  });

  afterAll(async () => app?.close());

  it('migration down and up again', async () => {
    const exists = async () =>
      (await db.query(`SELECT to_regclass('books.report_schedules') IS NOT NULL AS e`))[0]
        .e as boolean;
    expect(await exists()).toBe(true);
    // Later migrations are undone first, until B8a's own tables go.
    for (let i = 0; i < BOOKS_MIGRATIONS.length && (await exists()); i++)
      await db.undoLastMigration();
    expect(await exists()).toBe(false);
    await db.runMigrations();
    expect(await exists()).toBe(true);
  });

  it('lists the catalogue with runnable reports and screens of earlier phases', async () => {
    const cat = await ok(call('get', '/books/reports/catalogue'), 200);
    const codes = (cat.reports as Json[]).filter((r) => r.runnable).map((r) => r.code);
    expect(codes).toEqual(
      expect.arrayContaining([
        'profit_and_loss',
        'balance_sheet',
        'cash_flow',
        'ar_ageing_summary',
        'ap_ageing_details',
      ]),
    );
    expect((cat.reports as Json[]).find((r) => r.code === 'gstr1')).toMatchObject({
      runnable: false,
      path: '/accounting/gst/gstr1',
    });
    await ok(call('get', `/books/reports/run/nope?entityId=${entityId}`), 404);
  });

  it('profit and loss: Zoho layout, ties to the trial balance, compares and splits by month', async () => {
    const nov = await report('profit_and_loss', { from: '2026-11-01', to: '2026-11-30' });
    expect(nov.subtitle).toBe('Nov 2026');
    expect(cell(nov, 'tot:income')).toBe(5000_00);
    expect(cell(nov, 'tot:cogs')).toBe(2000_00);
    expect(cell(nov, 'tot:opex')).toBe(32000_00);
    expect(cell(nov, 'net_profit')).toBe(-29000_00);
    expect(nov.checks).toEqual([
      expect.objectContaining({ label: 'Ties to the trial balance', ok: true }),
    ]);
    const rent = (nov.rows as Json[]).find((r) => r.label === 'Rent');
    expect(rent).toMatchObject({
      drill: { kind: 'ledger', accountId: account.rent },
      cells: { c0: 30000_00 },
    });

    const compared = await report('profit_and_loss', {
      from: '2026-11-01',
      to: '2026-11-30',
      compare: 'previous_period',
    });
    expect(compared.columns.map((c: Json) => c.label)).toEqual([
      'Account',
      'Nov 2026',
      'Oct 2026',
      '% change',
    ]);
    expect(cell(compared, 'net_profit', 'c1')).toBe(10000_00);
    expect(cell(compared, 'net_profit', 'change')).toBe(-390);

    const months = await report('profit_and_loss', {
      from: '2026-10-01',
      to: '2026-11-30',
      columns: 'month',
    });
    expect(months.columns.map((c: Json) => c.key)).toEqual(['label', 'c0', 'c1', 'total']);
    expect(cell(months, 'net_profit', 'total')).toBe(-19000_00);

    const s3 = await report('profit_and_loss', {
      from: '2026-11-01',
      to: '2026-11-30',
      format: 'schedule3',
    });
    expect(cell(s3, 'net_profit')).toBe(-29000_00);
    expect(cell(s3, 'line:PL.DepreciationAndAmortisation')).toBe(2000_00);

    await refused(
      call(
        'get',
        `/books/reports/run/profit_and_loss?entityId=${entityId}&preset=this_fy&columns=month&compare=previous_year`,
      ),
      'report.columns',
    );
  });

  it('balance sheet: balanced, with last year in retained earnings and this year as current earnings', async () => {
    const bs = await report('balance_sheet', {
      preset: 'custom',
      from: '2026-11-30',
      to: '2026-11-30',
    });
    expect(bs.subtitle).toBe('As of 30 Nov 2026');
    expect(bs.checks[0]).toMatchObject({ ok: true });
    expect(
      (bs.rows as Json[]).find((r) => r.key === `acct:${account.retained_earnings}`)?.cells.c0,
    ).toBe(100000_00);
    expect(cell(bs, 'current_year_earnings')).toBe(-19000_00);
    // Bank 5,00,000 + 1,00,000 + 5,000 − 60,000 − 30,000 = 5,15,000.
    expect(cell(bs, 'tot:bank')).toBe(515000_00);
    expect(cell(bs, 'total_assets')).toBe(cell(bs, 'total_liabilities_equities'));
    // A parent with nothing of its own shows no amount (its "Total for" row follows).
    expect((bs.rows as Json[]).find((r) => r.key === `acct:${account['1100']}`)?.cells).toEqual({});
    const monthBefore = await report('balance_sheet', {
      from: '2026-11-30',
      to: '2026-11-30',
      compare: 'previous_period',
    });
    expect(monthBefore.columns.map((c: Json) => c.label)).toEqual([
      'Account',
      'As of 30 Nov 2026',
      'As of 31 Oct 2026',
      '% change',
    ]);

    const s3 = await report('balance_sheet', {
      from: '2026-11-30',
      to: '2026-11-30',
      format: 'schedule3',
      compare: 'previous_year',
    });
    expect(s3.checks[0]).toMatchObject({ ok: true });
    expect(cell(s3, 'line:BS.EQ.ShareCapital')).toBe(500000_00);
    expect(cell(s3, 'line:BS.EQ.OtherEquity')).toBe(81000_00);
    expect(cell(s3, 'line:BS.EQ.ShareCapital', 'c1')).toBe(500000_00);
    expect(cell(s3, 'line:BS.EQ.OtherEquity', 'c1')).toBe(100000_00);
  });

  it('cash flow: explains the change in bank; opening balances are the starting point', async () => {
    const nov = await report('cash_flow', { from: '2026-11-01', to: '2026-11-30' });
    expect(nov.checks[0]).toMatchObject({ ok: true });
    expect(cell(nov, 'net_profit')).toBe(-29000_00);
    expect(cell(nov, 'line:depreciation')).toBe(2000_00);
    expect(cell(nov, 'tot:investing')).toBe(-60000_00);
    expect(cell(nov, 'opening_cash')).toBe(600000_00);
    expect(cell(nov, 'closing_cash')).toBe(515000_00);
    expect(cell(nov, 'net_change')).toBe(-85000_00);

    const firstYear = await report('cash_flow', { from: '2025-04-01', to: '2026-03-31' });
    expect(cell(firstYear, 'opening_cash')).toBe(500000_00);
    expect(cell(firstYear, 'tot:financing')).toBe(0);
    expect(cell(firstYear, 'net_change')).toBe(100000_00);
    expect(firstYear.checks[0]).toMatchObject({ ok: true });
  });

  it('AR and AP ageing equal their control accounts', async () => {
    const ar = await report('ar_ageing_summary', { from: '2026-12-17', to: '2026-12-17' });
    expect(ar.columns.map((c: Json) => c.key)).toEqual([
      'label',
      'current',
      'd0_30',
      'd31_60',
      'd61_90',
      'd91_180',
      'd180',
      'total',
    ]);
    const acme = (ar.rows as Json[]).find((r) => r.label === 'Acme Retail Pvt Ltd')!;
    // Oct invoice 11,800 less 5,000 paid, 43 days overdue; Nov invoice 5,900 not yet due.
    expect(acme.cells).toMatchObject({ current: 5900_00, d31_60: 6800_00, total: 12700_00 });
    expect(acme.drill).toEqual({
      kind: 'report',
      code: 'ar_ageing_details',
      params: { partyId: id.acme },
    });
    expect(ar.checks[0]).toMatchObject({
      ok: true,
      label: 'Equals the accounts receivable balance',
    });

    const details = await report('ar_ageing_details', {
      from: '2026-12-17',
      to: '2026-12-17',
      partyId: id.acme,
      basis: 'invoice_date',
    });
    const items = (details.rows as Json[]).filter((r) => r.style === 'detail');
    expect(items.map((r) => [r.cells.days, r.cells.amount])).toEqual([
      [73, 6800_00],
      [27, 5900_00],
    ]);
    expect(items[0].drill).toEqual({ kind: 'document', documentKind: 'invoice', id: id.inv1 });

    // As of 30 Nov the Nov payment counts, the Dec date does not exist yet: same open items.
    const earlier = await report('ar_ageing_summary', { from: '2026-10-31', to: '2026-10-31' });
    expect(cell(earlier, 'total', 'total')).toBe(11800_00);

    const ap = await report('ap_ageing_summary', { from: '2026-12-17', to: '2026-12-17' });
    expect((ap.rows as Json[]).find((r) => r.label === 'PackRight Bottles')?.cells).toMatchObject({
      d0_30: 2360_00,
      total: 2360_00,
    });
    expect(ap.checks[0]).toMatchObject({ ok: true });
  });

  it('exports CSV, Excel and PDF from the same report', async () => {
    const base = `/books/reports/run/profit_and_loss/export?entityId=${entityId}&from=2026-11-01&to=2026-11-30`;
    const csv = await call('get', `${base}&fileFormat=csv`).buffer(true);
    expect(csv.status).toBe(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.headers['content-disposition']).toContain(
      'Profit and Loss - Glow Labs Private Limited - Nov 2026.csv',
    );
    expect(csv.text).toContain('Net Profit/Loss,-29000');
    const binary = (r: request.Test) =>
      r.buffer(true).parse((res, done) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => done(null, Buffer.concat(chunks)));
      });
    const xlsx = await binary(call('get', `${base}&fileFormat=xlsx`));
    expect(xlsx.status).toBe(200);
    expect((xlsx.body as Buffer).subarray(0, 2).toString()).toBe('PK');
    const pdf = await binary(call('get', `${base}&fileFormat=pdf`));
    expect((pdf.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('saved views: named per report, unique, and private to the organisation', async () => {
    const view = await ok(
      call('post', '/books/reports/views', {
        entityId,
        reportCode: 'profit_and_loss',
        name: 'Monthly P&L',
        params: { preset: 'last_month', format: 'schedule3', evil: 'x' },
      }),
    );
    expect(view.params).toEqual({ preset: 'last_month', format: 'schedule3' });
    await refused(
      call('post', '/books/reports/views', {
        entityId,
        reportCode: 'profit_and_loss',
        name: 'monthly p&l',
        params: {},
      }),
      'report_view.duplicate',
    );
    expect(await ok(call('get', `/books/reports/views?entityId=${entityId}`), 200)).toHaveLength(1);
    expect(
      await ok(call('get', `/books/reports/views?entityId=${entityId}`, undefined, OTHER_ORG), 200),
    ).toEqual([]);
    await ok(
      call('get', `/books/reports/run/profit_and_loss?entityId=${entityId}`, undefined, OTHER_ORG),
      404,
    );
    await ok(call('delete', `/books/reports/views/${view.id}`), 204);
  });

  it('scheduled reports: moving periods only, sent through the sending log, then the next date', async () => {
    await refused(
      call('post', '/books/reports/schedules', {
        entityId,
        reportCode: 'profit_and_loss',
        name: 'Fixed',
        params: { from: '2026-11-01', to: '2026-11-30' },
        fileFormat: 'pdf',
        frequency: 'monthly',
        dayOfMonth: 1,
        recipients: ['founder@glowlabs.in'],
      }),
      'report_schedule.invalid',
    );
    const schedule = await ok(
      call('post', '/books/reports/schedules', {
        entityId,
        reportCode: 'profit_and_loss',
        name: 'P&L for the founder',
        params: { preset: 'last_month' },
        fileFormat: 'xlsx',
        frequency: 'monthly',
        dayOfMonth: 1,
        recipients: ['founder@glowlabs.in', 'ca@firm.in'],
      }),
    );
    expect(schedule).toMatchObject({ isActive: true, dayOfWeek: null });
    const run = await ok(call('post', `/books/reports/schedules/${schedule.id}/send-now`));
    expect(run).toMatchObject({ status: 'queued', fileFormat: 'xlsx' });
    expect(run.fileName).toMatch(/^Profit and Loss - Glow Labs Private Limited - .+\.xlsx$/);
    const log = await ok(call('get', `/books/messages?entityId=${entityId}`), 200);
    expect((log.items as Json[])[0]).toMatchObject({
      documentKind: 'report',
      documentId: run.id,
      to: ['founder@glowlabs.in', 'ca@firm.in'],
      status: 'queued',
    });
    const file = await call('get', `/books/reports/runs/${run.id}/file`).buffer(true);
    expect(file.status).toBe(200);
    expect(file.headers['content-type']).toContain('spreadsheetml');

    // The daily run on the due date sends it and moves to the next month.
    const library = app.get(ReportLibraryService);
    const summary = await library.runDueAll('2027-01-01');
    expect(summary).toEqual({ sent: 1, failed: 0 });
    const runs = await ok(call('get', `/books/reports/schedules/${schedule.id}/runs`), 200);
    expect(runs).toHaveLength(2);
    expect(runs[0].subtitle).toBe('Dec 2026');
    const [after] = (await ok(
      call('get', `/books/reports/schedules?entityId=${entityId}`),
      200,
    )) as unknown as Json[];
    expect(after).toMatchObject({ nextRunOn: '2027-02-01', lastStatus: 'queued' });
    expect(await library.runDueAll('2027-01-01')).toEqual({ sent: 0, failed: 0 });
  });
});
