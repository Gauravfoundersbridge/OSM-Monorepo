/**
 * Books B8d against a real PostgreSQL (docs/accounting/29-b8d-acceptance-performance.md):
 * journal lines partitioned by month and the daily totals the reports read (Spec 3 §10,
 * §17, ADR-B007, ADR-B022), and the Spec 3 §17 acceptance scenarios not covered by an
 * earlier suite — 5 (goods received by the warehouse, three-way match with a price
 * tolerance, TDS 194C, challan, 26Q), 6 (courier freight accrued at pickup, replaced by the
 * courier's invoice, the disputed part receivable) and the tenant part of 17 (every Books
 * read shows another organisation nothing). Where every scenario is tested: the doc's table.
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
import { gstinCheckChar } from '../src/tax/gstin';

const url = process.env.BOOKS_IT_DATABASE_URL;
const suite = url ? describe : describe.skip;

const ORG = '0192f7a0-0000-7000-8000-0000000000d8';
const ORG_B = '0192f7a0-0000-7000-8000-0000000000d9';
const gstin = (body: string) => body + gstinCheckChar(body);
const OWN_MH = gstin('27AAACG1234K1Z');
const ACME = gstin('27AAACA1234C1Z');
const PACK_MH = gstin('27AABCP1234K1Z');
const DLV_MH = gstin('27AADCD5678L1Z');

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

suite('Books B8d: partitions, daily totals and acceptance scenarios (PostgreSQL)', () => {
  let app: INestApplication;
  let db: DataSource;
  let entityId: string;
  const id: Record<string, string> = {};
  const account: Record<string, string> = {};

  const call = (
    method: 'get' | 'post' | 'put' | 'patch' | 'delete',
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
  const asOrg = async (sql: string, params: unknown[] = []) =>
    db.transaction(async (m) => {
      await m.query(`SELECT set_config('app.organisation_id', $1, true)`, [ORG]);
      return m.query(sql, params) as Promise<Json[]>;
    });
  const journal = (date: string, lines: Array<[string, number, number]>, post = true) =>
    ok(
      call('post', '/books/journals', {
        entityId,
        journalDate: date,
        narration: 'B8d IT',
        post,
        lines: lines.map(([key, debitPaise, creditPaise]) => ({
          accountId: account[key],
          debitPaise,
          creditPaise,
        })),
      }),
    );
  /** Debit-positive balance of an account from the posted lines, over dates. */
  const net = async (key: string, from = '1900-01-01', to = '2999-12-31') =>
    Number(
      (
        await asOrg(
          `SELECT COALESCE(sum(l.debit_base_paise - l.credit_base_paise), 0)::bigint AS n
             FROM books.journal_lines l JOIN books.journals j ON j.id = l.journal_id AND j.status <> 'draft'
            WHERE l.account_id = $1 AND l.journal_date BETWEEN $2 AND $3`,
          [account[key], from, to],
        )
      )[0].n,
    );
  const totalsDiffer = () => asOrg(`SELECT * FROM books.day_totals_differences($1)`, [entityId]);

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
          booksBeginDate: '2026-04-01',
        }),
      )
    ).id;
    await ok(
      call('post', '/books/gst/registrations', {
        entityId,
        gstin: OWN_MH,
        effectiveFrom: '2026-04-01',
        address: { line1: 'Plot 4, MIDC Bhosari', city: 'Pune', pincode: '411026' },
      }),
    );
    await ok(
      call('put', '/books/tds/settings', { entityId, tan: 'PNEG12345F', tdsEnabled: true }),
      200,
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
    const contact = async (key: string, body: object) =>
      (id[key] = (await ok(call('post', '/books/contacts', { entityId, ...body }))).id);
    await contact('acme', {
      displayName: 'Zenith Mart Pvt Ltd',
      isCustomer: true,
      gstTreatment: 'registered',
      gstin: ACME,
    });
    await contact('pack', {
      displayName: 'PackRight Bottles',
      isVendor: true,
      isCustomer: false,
      gstTreatment: 'registered',
      gstin: PACK_MH,
      pan: 'AABCP1234K',
      tdsSection: '194C',
    });
    await contact('delhivery', {
      displayName: 'Delhivery Limited',
      isVendor: true,
      isCustomer: false,
      gstTreatment: 'registered',
      gstin: DLV_MH,
    });
    id.bottle = (
      await ok(
        call('post', '/books/items', {
          entityId,
          itemType: 'goods',
          name: 'Amber Serum Bottle',
          sku: 'BOT-30',
          hsnSac: '70109000',
          taxCode: 'GST18',
          isPurchasable: true,
          purchasePricePaise: 20_00,
          unit: 'pcs',
          externalRefs: { 'wms.skuId': 'WMS-SKU-77' },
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
    const opening = await ok(
      call('post', '/books/opening-balances', {
        entityId,
        lines: [
          { accountId: id.bank, debitPaise: 10_00_000_00, creditPaise: 0 },
          { accountId: account.share_capital, debitPaise: 0, creditPaise: 10_00_000_00 },
        ],
      }),
    );
    await ok(call('post', `/books/opening-balances/${opening.id}/post`), 200);
  });

  afterAll(async () => app?.close());

  it('migration down and up again', async () => {
    const state = async () =>
      (
        await db.query(
          `SELECT to_regclass('books.account_day_totals') IS NOT NULL AS totals,
                  (SELECT relkind FROM pg_class WHERE oid = 'books.journal_lines'::regclass) AS kind`,
        )
      )[0] as { totals: boolean; kind: string };
    expect(await state()).toEqual({ totals: true, kind: 'p' });
    const before = await totalsDiffer();
    await db.undoLastMigration();
    expect(await state()).toEqual({ totals: false, kind: 'r' });
    await db.runMigrations();
    expect(await state()).toEqual({ totals: true, kind: 'p' });
    // The totals are rebuilt from the posted lines on the way up.
    expect(before).toEqual([]);
    expect(await totalsDiffer()).toEqual([]);
    expect(await net('bank_hdfc')).toBe(10_00_000_00);
  });

  it('daily totals: drafts never count, postings and reversals do; reports agree with the lines', async () => {
    await journal('2026-04-10', [
      ['rent', 30_000_00, 0],
      ['bank_hdfc', 0, 30_000_00],
    ]);
    await journal('2026-04-30', [
      ['bank_hdfc', 50_000_00, 0],
      ['sales_revenue.b2b', 0, 50_000_00],
    ]);
    const wrong = await journal('2026-05-15', [
      ['rent', 12_000_00, 0],
      ['bank_hdfc', 0, 12_000_00],
    ]);
    await ok(call('post', `/books/journals/${wrong.id}/reverse`, { reason: 'Wrong month' }));
    await journal('2026-06-01', [
      ['bank_hdfc', 70_000_00, 0],
      ['sales_revenue.b2b', 0, 70_000_00],
    ]);
    await journal('2026-07-20', [
      ['rent', 30_000_00, 0],
      ['bank_hdfc', 0, 30_000_00],
    ]);
    const draft = await journal(
      '2026-06-15',
      [
        ['rent', 99_000_00, 0],
        ['bank_hdfc', 0, 99_000_00],
      ],
      false,
    );
    expect(await totalsDiffer()).toEqual([]);
    const [{ months }] = await asOrg(
      `SELECT count(DISTINCT date_trunc('month', day))::int AS months FROM books.account_day_totals WHERE entity_id = $1`,
      [entityId],
    );
    expect(months).toBe(4); // April (opening and journals), May, June, July; the draft adds none

    // Trial balance over whole months, part months and one day: same as the lines.
    for (const [from, to] of [
      ['2026-04-01', '2027-03-31'],
      ['2026-04-11', '2026-07-19'],
      ['2026-05-01', '2026-05-31'],
      ['2026-06-01', '2026-06-01'],
      ['2026-04-30', '2026-06-01'],
    ]) {
      const tb = await ok(
        call('get', `/books/reports/trial-balance?entityId=${entityId}&from=${from}&to=${to}`),
        200,
      );
      expect(tb.balanced).toBe(true);
      for (const key of ['bank_hdfc', 'rent', 'sales_revenue.b2b']) {
        const row = (tb.rows as Json[]).find((r) => r.accountId === account[key]);
        const moved = (row?.debitPaise ?? 0) - (row?.creditPaise ?? 0);
        expect({ from, to, key, moved }).toEqual({
          from,
          to,
          key,
          moved: await net(key, from, to),
        });
      }
    }
    const pl = await ok(
      call(
        'get',
        `/books/reports/run/profit_and_loss?entityId=${entityId}&preset=custom&from=2026-04-11&to=2026-07-19`,
      ),
      200,
    );
    const profit = (pl.rows as Json[]).find((r) => r.key === 'net_profit');
    // ₹50,000 + ₹70,000 sales; rent ₹12,000 booked and reversed in May; April 10 and July 20 outside.
    expect(profit?.cells.c0).toBe(1_20_000_00);

    // Posting the draft adds it once; nothing else moves.
    await ok(call('post', `/books/journals/${draft.id}/post`), 200);
    expect(await totalsDiffer()).toEqual([]);
    expect(await net('rent', '2026-06-01', '2026-06-30')).toBe(99_000_00);
  });

  it('partitions: one per month, made on first use; a draft moved to another month takes its lines', async () => {
    const parts = async () =>
      (
        await db.query(
          `SELECT c.relname FROM pg_inherits i JOIN pg_class c ON c.oid = i.inhrelid
            WHERE i.inhparent = 'books.journal_lines'::regclass ORDER BY 1`,
        )
      ).map((r: Json) => r.relname as string);
    expect(await parts()).toContain('journal_lines_y2026m04');
    // A year far ahead has no partition until its first journal.
    await ok(call('post', '/books/fiscal-years', { entityId, containing: '2031-06-01' }));
    expect(await parts()).not.toContain('journal_lines_y2031m06');
    const far = await journal(
      '2031-06-10',
      [
        ['rent', 1_000_00, 0],
        ['bank_hdfc', 0, 1_000_00],
      ],
      false,
    );
    expect(await parts()).toContain('journal_lines_y2031m06');
    // Moved to July before posting: its lines follow it.
    await ok(
      call('put', `/books/journals/${far.id}`, {
        entityId,
        journalDate: '2031-07-03',
        narration: 'Moved',
        version: far.version,
        lines: [
          { accountId: account.rent, debitPaise: 1_000_00, creditPaise: 0 },
          { accountId: account.bank_hdfc, debitPaise: 0, creditPaise: 1_000_00 },
        ],
      }),
      200,
    );
    await ok(call('post', `/books/journals/${far.id}/post`), 200);
    const [where] = await asOrg(
      `SELECT count(*) FILTER (WHERE tableoid = 'books.journal_lines_y2031m07'::regclass)::int AS july,
              count(*)::int AS all
         FROM books.journal_lines WHERE journal_id = $1`,
      [far.id],
    );
    expect(where).toEqual({ july: 2, all: 2 });
    expect(await totalsDiffer()).toEqual([]);
    // Partitions are read only through journal_lines (no rows directly, even for the owner).
    expect(
      (await db.query(`SELECT count(*)::int AS n FROM books.journal_lines_y2026m04`))[0].n,
    ).toBe(0);
    // Posted lines stay immutable, partitioned or not.
    await expect(
      asOrg(`UPDATE books.journal_lines SET description = 'x' WHERE journal_id = $1`, [far.id]),
    ).rejects.toThrow(/journal_immutable/);
    // A bank clearing must name a real line.
    await expect(
      asOrg(
        `INSERT INTO books.bank_clearings (organisation_id, entity_id, journal_line_id, bank_transaction_id)
         VALUES ($1, $2, gen_random_uuid(), gen_random_uuid())`,
        [ORG, entityId],
      ),
    ).rejects.toThrow(/journal_line_missing|foreign key/);
  });

  it('scenario 5: warehouse GRN, three-way match with a 2% tolerance, TDS 194C, challan, 26Q', async () => {
    await ok(call('put', '/books/purchase-settings', { entityId, priceToleranceBp: 200 }), 200);
    const po = await ok(
      call('post', '/books/purchase-orders', {
        entityId,
        vendorId: id.pack,
        poDate: '2026-11-02',
        issue: true,
        lines: [{ itemId: id.bottle, quantity: 10_000 }],
      }),
    );
    // The warehouse posts its GRN (by SKU id, against the PO); sent twice, booked once.
    const grn = {
      entityId,
      purchaseOrderId: po.id,
      receiveDate: '2026-11-05',
      source: 'wms',
      externalId: 'GRN-5001',
      lines: [{ purchaseOrderLineId: po.lines[0].id, sku: 'WMS-SKU-77', quantity: 10_000 }],
    };
    const received = await ok(call('post', '/books/purchase-receives', grn));
    expect(received.valuePaise).toBe(2_00_000_00);
    expect((await ok(call('post', '/books/purchase-receives', grn), 200)).alreadyRecorded).toBe(
      true,
    );
    expect(await net('grni')).toBe(-2_00_000_00);

    const bill = (billNo: string, price: number, extra: object = {}) =>
      call('post', '/books/bills', {
        entityId,
        vendorId: id.pack,
        billNo,
        billDate: '2026-11-10',
        purchaseOrderId: po.id,
        post: true,
        lines: [
          {
            itemId: id.bottle,
            quantity: 5_000,
            unitPricePaise: price,
            purchaseOrderLineId: po.lines[0].id,
          },
        ],
        ...extra,
      });
    // 2% above the order price: within tolerance, posted, the difference to PPV.
    const within = await ok(bill('PR-5001', 20_40));
    expect(within).toMatchObject({
      matchStatus: expect.stringMatching(/matched|variance/),
      tdsSection: '194C',
      tdsPaise: 2_040_00,
    });
    // 5% above: held until someone accepts the difference with a note.
    const outside = await bill('PR-5002', 21_00);
    expect(outside.status).toBe(422);
    expect(JSON.stringify(outside.body)).toContain("differs from the order's ₹20.00");
    const accepted = await ok(
      bill('PR-5002', 21_00, { acceptVariance: true, varianceNote: 'Resin price rise agreed' }),
    );
    expect(accepted).toMatchObject({ matchStatus: 'variance_accepted', tdsPaise: 2_100_00 });
    expect(await net('purchase_price_variance')).toBe(2_000_00 + 5_000_00);
    expect(await net('grni')).toBe(0); // every unit received is billed

    // TDS register, challan, 26Q.
    const payable = (await ok(
      call('get', `/books/tds/payable?entityId=${entityId}&fy=2026-27&unallocated=true`),
      200,
    )) as Json[];
    expect(payable.map((p) => [p.section, p.tdsPaise])).toEqual([
      ['194C', 2_040_00],
      ['194C', 2_100_00],
    ]);
    const challan = await ok(
      call('post', '/books/tds/challans', {
        entityId,
        section: '194C',
        taxPaise: 4_140_00,
        challanDate: '2026-12-05',
        bsrCode: '0510308',
        challanSerial: '50001',
        paidFromAccountId: id.bank,
        deductionIds: payable.map((p) => p.id),
      }),
    );
    expect(challan).toMatchObject({ quarter: 3, totalPaise: 4_140_00 });
    expect(await net('tds_payable')).toBe(0);
    const q3 = await ok(
      call('get', `/books/tds/form26q?entityId=${entityId}&fy=2026-27&quarter=3`),
      200,
    );
    expect(q3).toMatchObject({
      deductions: 2,
      challans: 1,
      tdsPaise: 4_140_00,
      depositedPaise: 4_140_00,
      problems: [],
    });
    expect(q3.files[1].content).toContain('AABCP1234K,PackRight Bottles,94C');
    expect(await totalsDiffer()).toEqual([]);
  });

  it('scenario 6: freight accrued at pickup, replaced by the courier invoice, the dispute receivable', async () => {
    await ok(call('post', '/books/automation/defaults/install', { entityId }));
    const event = (type: string, occurredAt: string, data: object) =>
      ok(
        call('post', '/books/posting/events', {
          id: crypto.randomUUID(),
          type,
          entity_id: entityId,
          occurred_at: occurredAt,
          data,
        }),
      );
    for (const awb of ['DLV-6001', 'DLV-6002'])
      expect(
        await event('oms.shipment.picked_up', '2026-11-03T18:30:00+05:30', {
          shipment_id: `shp-${awb}`,
          awb,
          order_id: `ORD-${awb}`,
          courier: 'delhivery',
          picked_up_at: '2026-11-03T18:30:00+05:30',
          expected_freight_paise: 65_00,
        }),
      ).toMatchObject({ outcome: 'posted' });
    expect(await net('freight_accrual')).toBe(-130_00);
    expect(await net('freight_expense_expected')).toBe(130_00);

    // Recon matches Delhivery's invoice: ₹134 billed, ₹124 accepted, ₹10 disputed.
    const invoice = await event('recon.courier_invoice.matched', '2026-11-30T09:00:00+05:30', {
      courier_invoice_id: 'ci-6001',
      invoice_no: 'DLV/INV/6001',
      invoice_date: '2026-11-30',
      courier: 'delhivery',
      vendor_id: id.delhivery,
      shipments: [
        { awb: 'DLV-6001', accrued_paise: 65_00 },
        { awb: 'DLV-6002', accrued_paise: 65_00 },
      ],
      accrued_total_paise: 130_00,
      accepted_paise: 124_00,
      disputed_paise: 10_00,
      gst: { cgst_paise: 12_06, sgst_paise: 12_06, igst_paise: 0 },
      total_paise: 158_12,
    });
    expect(invoice).toMatchObject({ outcome: 'posted' });
    // The accrual is gone, AWB by AWB; the actual cost and the dispute are booked.
    expect(await net('freight_accrual')).toBe(0);
    expect(await net('freight_expense_expected')).toBe(0);
    expect(await net('freight_expense')).toBe(124_00);
    expect(await net('freight_dispute_receivable')).toBe(10_00);
    const open = await asOrg(
      `SELECT sub_ledger_id, sum(debit_base_paise - credit_base_paise)::bigint AS n
         FROM books.journal_lines WHERE account_id = $1 AND sub_ledger_kind = 'awb'
        GROUP BY sub_ledger_id HAVING sum(debit_base_paise - credit_base_paise) <> 0`,
      [account.freight_accrual],
    );
    expect(open).toEqual([]);
    const [ap] = await asOrg(
      `SELECT party_id, credit_base_paise::bigint AS c FROM books.journal_lines
        WHERE account_id = $1 AND sub_ledger_id = 'DLV/INV/6001'`,
      [account.accounts_payable],
    );
    expect(ap).toEqual({ party_id: id.delhivery, c: '15812' });
    expect(await totalsDiffer()).toEqual([]);
  });

  it('scenario 17 (tenants): every Books read shows another organisation nothing', async () => {
    // Org A has a customer invoice too, so sales documents are covered.
    id.invoice = (
      await ok(
        call('post', '/books/invoices', {
          entityId,
          customerId: id.acme,
          invoiceDate: '2026-11-20',
          dueDate: '2026-12-20',
          post: true,
          lines: [{ itemId: id.serum, quantity: 4, unitPricePaise: 500_00 }],
        }),
      )
    ).id;
    // Words that only org A's data contains.
    const secrets = [
      'Glow Labs',
      'Zenith Mart',
      'PackRight',
      'Delhivery',
      'Amber Serum Bottle',
      'Face Serum',
      OWN_MH,
      ACME,
      PACK_MH,
      'PR-5001',
      'DLV/INV/6001',
      'GRN-5001',
      'AABCP1234K',
    ];
    const ids: Record<string, string> = {
      entities: entityId,
      contacts: id.acme,
      items: id.serum,
      invoices: id.invoice,
      accounts: account.rent,
      'bank-accounts': id.bank,
    };
    const router = app.getHttpAdapter().getInstance()._router as {
      stack: Array<{ route?: { path: string; methods: Record<string, boolean> } }>;
    };
    const gets = router.stack
      .filter((l) => l.route?.methods.get && l.route.path.startsWith('/books'))
      .map((l) => l.route!.path);
    expect(gets.length).toBeGreaterThan(100);
    const query =
      `entityId=${entityId}&from=2026-04-01&to=2027-03-31&fy=2026-27&quarter=3&period=2026-11` +
      `&asOf=2026-12-31&month=2026-11&yearContaining=2026-06-01&accountId=${account.rent}`;
    const leaks: string[] = [];
    const errors: string[] = [];
    for (const path of gets) {
      const resource = path.split('/')[2];
      const filled = path.replace(/:(\w+)/g, (_, name: string) =>
        name === 'code'
          ? 'profit_and_loss'
          : name === 'key'
            ? 'shipment-picked-up'
            : (ids[resource] ?? entityId),
      );
      const r = await call('get', `${filled}?${query}`, undefined, ORG_B);
      if (r.status >= 500) errors.push(`${path} → ${r.status}`);
      const text = `${JSON.stringify(r.body)} ${r.text ?? ''}`;
      for (const secret of secrets)
        if (text.includes(secret)) leaks.push(`${path} shows ${secret}`);
    }
    expect(leaks).toEqual([]);
    expect(errors).toEqual([]);
    // Actions on org A's documents from org B find nothing.
    for (const [path, body] of [
      [`/books/invoices/${id.invoice}/void`, { reason: 'Leak test' }],
      [`/books/journals/${id.invoice}/reverse`, { reason: 'Leak test' }],
    ] as const) {
      const r = await call('post', path, body, ORG_B);
      expect({ path, status: r.status }).toEqual({ path, status: 404 });
    }
    const edit = await call(
      'patch',
      `/books/contacts/${id.acme}`,
      { version: 1, notes: 'x' },
      ORG_B,
    );
    expect(edit.status).toBe(404);
  });
});
