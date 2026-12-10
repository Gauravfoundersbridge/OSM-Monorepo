/**
 * Books B4 purchases against a real PostgreSQL (docs/accounting/16-b4-purchases.md):
 * purchase orders, goods received, bills with three-way match, GRNI and price variance,
 * TDS, reverse charge, landed cost, vendor credits, payments made, expenses, payment runs,
 * warehouse (WMS) receipts. After each step the ledger's open items must equal the documents.
 * Same setup as invoices.int-spec.ts.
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

const ORG_A = '0192f7a0-0000-7000-8000-0000000000a8';
const ORG_B = '0192f7a0-0000-7000-8000-0000000000b8';
const gstin = (body: string) => body + gstinCheckChar(body);
const OWN_MH = gstin('27AAACG1234K1Z');
const PACK_MH = gstin('27AABCP1234K1Z');
const CONSULT_KA = gstin('29AAACT2727Q1Z');

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

suite('Books purchases (PostgreSQL)', () => {
  let app: INestApplication;
  let db: DataSource;
  let entityId: string;
  const id: Record<string, string> = {};
  const account: Record<string, string> = {};

  const api = (org = ORG_A, user = 'it') => ({
    get: (path: string) => request(app.getHttpServer()).get(path).set('x-organisation-id', org),
    post: (path: string, body: object = {}) =>
      request(app.getHttpServer())
        .post(path)
        .set('x-organisation-id', org)
        .set('x-user-id', user)
        .send(body),
    patch: (path: string, body: object) =>
      request(app.getHttpServer()).patch(path).set('x-organisation-id', org).send(body),
    put: (path: string, body: object) =>
      request(app.getHttpServer()).put(path).set('x-organisation-id', org).send(body),
  });
  const ok = async (res: request.Test, status = 201) => {
    const r = await res;
    if (r.status !== status) throw new Error(`${r.status} ${JSON.stringify(r.body)}`);
    return r.body as Json;
  };
  /** Open items of an account by sub-ledger kind (id → net debit − credit). */
  const openItems = async (key: string, kind: string) =>
    new Map<string, number>(
      (
        await ok(
          api().get(
            `/books/ledger/open-items?entityId=${entityId}&account=${key}&subLedgerKind=${kind}`,
          ),
          200,
        )
      ).items.map((i: Json) => [i.subLedgerId, i.netPaise]),
    );
  /** Every posted bill's payable open item equals its balance (credit side: negative). */
  const ledgerMatchesBills = async () => {
    const items = await openItems('accounts_payable', 'bill');
    const bills = (await ok(api().get(`/books/bills?entityId=${entityId}&pageSize=500`), 200))
      .items as Json[];
    for (const b of bills.filter((x) => x.status === 'posted'))
      expect([b.billNo, -(items.get(b.id) ?? 0) || 0]).toEqual([b.billNo, b.balancePaise]);
  };
  /** GRNI per receipt = received value − value already billed (credit side). */
  const grniMatchesReceipts = async () => {
    const items = await openItems('grni', 'purchase_receive');
    const receives = (
      await ok(api().get(`/books/purchase-receives?entityId=${entityId}&pageSize=500`), 200)
    ).items as Json[];
    for (const r of receives.filter((x) => x.status === 'posted')) {
      const view = await ok(api().get(`/books/purchase-receives/${r.id}`), 200);
      const [{ billed }] = await asOrg(
        `SELECT COALESCE(sum(value_paise), 0)::bigint AS billed FROM books.bill_receive_matches WHERE receive_id = $1`,
        [r.id],
      );
      expect([view.receiveNo, -(items.get(r.id) ?? 0) || 0]).toEqual([
        view.receiveNo,
        view.valuePaise - Number(billed),
      ]);
    }
  };
  const asOrg = (sql: string, params: unknown[] = []) =>
    db.transaction(async (m) => {
      await m.query(`SELECT set_config('app.organisation_id', $1, true)`, [ORG_A]);
      return m.query(sql, params) as Promise<Json[]>;
    });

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
        api().post('/books/entities', {
          name: 'Glow Labs',
          legalName: 'Glow Labs Private Limited',
          pan: 'AAACG1234K',
          stateCode: '27',
          booksBeginDate: '2026-04-01',
        }),
      )
    ).id;
    await ok(
      api().post('/books/gst/registrations', {
        entityId,
        gstin: OWN_MH,
        effectiveFrom: '2026-04-01',
      }),
    );
    for (const a of (await ok(api().get(`/books/accounts?entityId=${entityId}`), 200)) as Json[]) {
      account[a.code] = a.id;
      if (a.systemKey) account[a.systemKey] = a.id;
    }
    const contact = async (key: string, body: object) =>
      (id[key] = (
        await ok(
          api().post('/books/contacts', { entityId, isCustomer: false, isVendor: true, ...body }),
        )
      ).id);
    await contact('pack', {
      displayName: 'Pack Co',
      gstTreatment: 'registered',
      gstin: PACK_MH,
      paymentTermsDays: 30,
      msmeType: 'micro',
      udyamNumber: 'UDYAM-MH-01-0001234',
      email: 'ap@pack.example',
      bankAccountName: 'Pack Co Pvt Ltd',
      bankAccountNumber: '50100012345678',
      bankIfsc: 'HDFC0001234',
    });
    await contact('consult', {
      displayName: 'Tax Consult',
      gstTreatment: 'registered',
      gstin: CONSULT_KA,
      paymentTermsDays: 15,
      tdsSection: '194J(b)',
    });
    await contact('saas', { displayName: 'Cloud SaaS Inc', gstTreatment: 'overseas' });
    await contact('freight', { displayName: 'Road Freight', gstTreatment: 'unregistered' });
    id.bottle = (
      await ok(
        api().post('/books/items', {
          entityId,
          itemType: 'goods',
          name: 'Serum Bottle',
          sku: 'BOT-30',
          hsnSac: '39233090',
          taxCode: 'GST18',
          isPurchasable: true,
          purchasePricePaise: 20_00,
          unit: 'pcs',
          externalRefs: { 'wms.skuId': 'WMS-SKU-77' },
        }),
      )
    ).id;
  });

  afterAll(async () => app?.close());

  it('migration down and up again', async () => {
    const exists = async () =>
      (await db.query(`SELECT to_regclass('books.bills') IS NOT NULL AS e`))[0].e as boolean;
    for (let i = 0; i < BOOKS_MIGRATIONS.length && (await exists()); i++)
      await db.undoLastMigration();
    expect(await exists()).toBe(false);
    await db.runMigrations();
    expect(await exists()).toBe(true);
  });

  it('PO → receive part → bill from PO: matched, GRNI cleared, MSME due date', async () => {
    const po = await ok(
      api().post('/books/purchase-orders', {
        entityId,
        vendorId: id.pack,
        poDate: '2026-11-01',
        issue: true,
        lines: [{ itemId: id.bottle, quantity: 1000 }],
      }),
    );
    id.po = po.id;
    expect(po).toMatchObject({
      poNo: 'PO/26-27/00001',
      displayStatus: 'issued',
      totalPaise: 23_600_00,
    });
    expect(po.lines[0]).toMatchObject({ cgstPaise: 1_800_00, sgstPaise: 1_800_00 });

    const rec = await ok(
      api().post(`/books/purchase-orders/${id.po}/receive`, {
        date: '2026-11-05',
        lines: [{ lineId: po.lines[0].id, quantity: 600 }],
      }),
    );
    id.rec1 = rec.id;
    expect(rec).toMatchObject({ receiveNo: 'PR/26-27/00001', valuePaise: 12_000_00 });
    expect((await ok(api().get(`/books/purchase-orders/${id.po}`), 200)).displayStatus).toBe(
      'partially_received',
    );

    const draft = await ok(
      api().post(`/books/purchase-orders/${id.po}/convert-to-bill`, {
        billNo: 'PK-91',
        date: '2026-11-06',
      }),
    );
    expect(draft).toMatchObject({
      status: 'draft',
      source: 'purchase_order',
      purchaseOrderId: id.po,
    });
    expect(draft.lines).toHaveLength(1);
    expect(draft.lines[0].quantity).toBe(600);
    const posted = await ok(api().post(`/books/bills/${draft.id}/post`, {}));
    id.bill1 = posted.id;
    expect(posted).toMatchObject({
      status: 'posted',
      matchStatus: 'matched',
      totalPaise: 14_160_00,
      itcPaise: 2_160_00,
      payablePaise: 14_160_00,
      balancePaise: 14_160_00,
      dueDate: '2026-12-06',
      msmeDueDate: '2026-12-06',
    });
    expect(posted.receiveMatches).toMatchObject([
      { receiveNo: 'PR/26-27/00001', quantity: 600, valuePaise: 12_000_00 },
    ]);
    expect(posted.lines[0].accountId).toBe(account.grni);
    await ledgerMatchesBills();
    await grniMatchesReceipts();
    expect((await openItems('grni', 'purchase_receive')).get(id.rec1) ?? 0).toBe(0);
  });

  it('three-way match: billing before receipt or at another price is refused unless accepted', async () => {
    const po = await ok(api().get(`/books/purchase-orders/${id.po}`), 200);
    const line = po.lines[0];
    const bill = (qty: number, price: number, billNo: string) =>
      api().post('/books/bills', {
        entityId,
        vendorId: id.pack,
        billNo,
        billDate: '2026-11-20',
        purchaseOrderId: id.po,
        post: true,
        lines: [
          { itemId: id.bottle, quantity: qty, unitPricePaise: price, purchaseOrderLineId: line.id },
        ],
      });
    const early = await bill(100, 20_00, 'PK-92').expect(422);
    expect(early.body.errors[0]).toContain('billing 700 in all, but only 600 received');
    // Nothing was saved: the draft rolled back with the refusal.
    expect((await ok(api().get(`/books/bills?entityId=${entityId}&search=PK-92`), 200)).total).toBe(
      0,
    );

    await ok(api().post(`/books/purchase-orders/${id.po}/receive`, { date: '2026-11-18' }));
    expect((await ok(api().get(`/books/purchase-orders/${id.po}`), 200)).displayStatus).toBe(
      'partially_billed',
    );
    const dear = await bill(400, 21_00, 'PK-92').expect(422);
    expect(dear.body.errors).toEqual([
      "Line 1 (Serum Bottle): price ₹21.00 differs from the order's ₹20.00",
      'Correct the bill, or post it accepting the differences (with a note)',
    ]);
    const accepted = await ok(
      api().post('/books/bills', {
        entityId,
        vendorId: id.pack,
        billNo: 'PK-92',
        billDate: '2026-11-20',
        purchaseOrderId: id.po,
        post: true,
        acceptVariance: true,
        varianceNote: 'Resin price rise agreed by phone',
        lines: [
          { itemId: id.bottle, quantity: 400, unitPricePaise: 21_00, purchaseOrderLineId: line.id },
        ],
      }),
    );
    id.bill2 = accepted.id;
    expect(accepted.matchStatus).toBe('variance_accepted');
    expect(accepted.matchNote).toContain('Resin price rise');
    const [ppv] = await asOrg(
      `SELECT sum(debit_paise - credit_paise)::bigint AS net FROM books.journal_lines
        WHERE journal_id = $1 AND account_id = $2`,
      [accepted.journalId, account.purchase_price_variance],
    );
    expect(Number(ppv.net)).toBe(400_00); // 400 × ₹1 above the order price
    expect((await ok(api().get(`/books/purchase-orders/${id.po}`), 200)).displayStatus).toBe(
      'billed',
    );
    await ledgerMatchesBills();
    await grniMatchesReceipts();

    const dup = await api()
      .post('/books/bills', {
        entityId,
        vendorId: id.pack,
        billNo: 'pk-92',
        billDate: '2026-11-21',
        lines: [{ description: 'Again', quantity: 1, unitPricePaise: 100_00, taxCode: 'GST18' }],
      })
      .expect(422);
    expect(dup.body.errors).toContain('Bill pk-92 from Pack Co is already recorded');
  });

  it('TDS on a professional bill (taxable value only); void reverses it', async () => {
    const bill = await ok(
      api().post('/books/bills', {
        entityId,
        vendorId: id.consult,
        billNo: 'TC/101',
        billDate: '2026-11-10',
        post: true,
        lines: [
          {
            description: 'GST advisory',
            isService: true,
            hsnSac: '998231',
            quantity: 1,
            unitPricePaise: 1_00_000_00,
            taxCode: 'GST18',
          },
        ],
      }),
    );
    id.tdsBill = bill.id;
    expect(bill).toMatchObject({
      igstPaise: 18_000_00,
      totalPaise: 1_18_000_00,
      tdsSection: '194J(b)',
      tdsRateBp: 1000,
      tdsPaise: 10_000_00,
      payablePaise: 1_08_000_00,
      balancePaise: 1_08_000_00,
    });
    const register = await ok(api().get(`/books/tds/deductions?entityId=${entityId}`), 200);
    expect(register.items[0]).toMatchObject({
      sourceKind: 'bill',
      reference: 'TC/101',
      tdsPaise: 10_000_00,
      journalId: bill.journalId,
    });
    await ledgerMatchesBills();

    const voided = await ok(api().post(`/books/bills/${bill.id}/void`, { reason: 'Wrong period' }));
    expect(voided.status).toBe('void');
    const after = await ok(api().get(`/books/tds/deductions?entityId=${entityId}`), 200);
    expect(after.items[0].status).toBe('reversed');
    // The same number may be used again once void.
    await ok(
      api().post('/books/bills', {
        entityId,
        vendorId: id.consult,
        billNo: 'TC/101',
        billDate: '2026-12-01',
        lines: [
          {
            description: 'GST advisory',
            isService: true,
            quantity: 1,
            unitPricePaise: 1_00_000_00,
            taxCode: 'GST18',
          },
        ],
      }),
    );
  });

  it('import of a service: IGST under reverse charge; the vendor is paid the value only', async () => {
    const bill = await ok(
      api().post('/books/bills', {
        entityId,
        vendorId: id.saas,
        billNo: 'INV-2026-881',
        billDate: '2026-11-15',
        post: true,
        lines: [
          {
            description: 'CRM subscription',
            isService: true,
            hsnSac: '998315',
            quantity: 1,
            unitPricePaise: 10_000_00,
            taxCode: 'GST18',
          },
        ],
      }),
    );
    expect(bill).toMatchObject({
      gstTreatment: 'export_with_payment',
      placeOfSupply: '96',
      reverseCharge: true,
      igstPaise: 1_800_00,
      totalPaise: 10_000_00,
      itcPaise: 1_800_00,
    });
    await ledgerMatchesBills();
  });

  it('landed cost: a freight bill is added to the cost of the goods received', async () => {
    const bill = await ok(
      api().post('/books/bills', {
        entityId,
        vendorId: id.freight,
        billNo: 'RF-55',
        billDate: '2026-11-20',
        post: true,
        lines: [
          {
            description: 'Freight on PR/26-27/00001',
            isService: true,
            quantity: 1,
            unitPricePaise: 600_00,
            taxCode: 'GST0',
            landedCostReceiveId: id.rec1,
          },
        ],
      }),
    );
    expect(bill.landedCost).toMatchObject([{ receiveNo: 'PR/26-27/00001', amountPaise: 600_00 }]);
    const [row] = await asOrg(
      `SELECT sum(debit_paise)::bigint AS dr FROM books.journal_lines WHERE journal_id = $1 AND account_id = $2`,
      [bill.journalId, account.inventory],
    );
    expect(Number(row.dr)).toBe(600_00);
    // A receipt with billed goods or landed cost cannot be voided.
    await api().post(`/books/purchase-receives/${id.rec1}/void`, { reason: 'Test' }).expect(422);
  });

  it('vendor credit for returned goods: set against the bill, input credit reversed', async () => {
    const credit = await ok(
      api().post('/books/vendor-credits', {
        entityId,
        billId: id.bill1,
        creditDate: '2026-11-25',
        reason: 'purchase_return',
        referenceNo: 'DN-1',
        lines: [{ itemId: id.bottle, quantity: 50, unitPricePaise: 20_00 }],
        post: true,
      }),
    );
    id.vc1 = credit.id;
    expect(credit).toMatchObject({
      creditNo: 'VC/26-27/00001',
      totalPaise: 1_180_00,
      appliedPaise: 1_180_00,
      balancePaise: 0,
    });
    expect(credit.lines[0].accountId).toBe(account.inventory);
    const bill = await ok(api().get(`/books/bills/${id.bill1}`), 200);
    expect(bill).toMatchObject({
      balancePaise: 14_160_00 - 1_180_00,
      displayStatus: 'overdue', // due 6 Dec
    });
    await ledgerMatchesBills();
  });

  it('payments made: oldest first, advance, apply, undo, vendor refund, void', async () => {
    const pay = await ok(
      api().post('/books/payments-made', {
        entityId,
        vendorId: id.pack,
        paymentDate: '2026-12-01',
        mode: 'bank_transfer',
        paidThroughAccountId: account['1100'],
        amountPaise: 25_000_00,
        bankChargesPaise: 15_00,
      }),
    );
    id.pay1 = pay.id;
    // PK-91 (12,980 left) is due first, then PK-92 (9,912); the rest is an advance.
    expect(pay).toMatchObject({
      paymentNo: 'PAY/26-27/00001',
      appliedPaise: 22_892_00,
      unappliedPaise: 2_108_00,
    });
    expect(pay.applications.map((a: Json) => [a.billNo, a.amountPaise])).toEqual([
      ['PK-91', 12_980_00],
      ['PK-92', 9_912_00],
    ]);
    const adv = await openItems('vendor_advances', 'payment_made');
    expect(adv.get(id.pay1)).toBe(2_108_00);
    await ledgerMatchesBills();

    // Undo one bill, re-apply from the advance, refund the rest from the vendor.
    const undone = await ok(
      api().post(`/books/payable-applications/${pay.applications[1].id}/undo`, {}),
    );
    expect(undone.status).toBe('undone');
    expect((await ok(api().get(`/books/bills/${id.bill2}`), 200)).balancePaise).toBe(9_912_00);
    const applied = await ok(
      api().post(`/books/payments-made/${id.pay1}/apply`, {
        date: '2026-12-02',
        allocations: [{ billId: id.bill2, amountPaise: 9_912_00 }],
      }),
    );
    expect(applied.unappliedPaise).toBe(2_108_00);
    const refunded = await ok(
      api().post(`/books/payments-made/${id.pay1}/refund`, {
        date: '2026-12-03',
        amountPaise: 2_108_00,
        accountId: account['1100'],
        mode: 'bank_transfer',
      }),
    );
    expect(refunded).toMatchObject({ unappliedPaise: 0, refundedPaise: 2_108_00 });
    await api().post(`/books/payments-made/${id.pay1}/void`, { reason: 'Test' }).expect(422);
    await ledgerMatchesBills();
  });

  it('expense paid by company card with GST; void reverses it', async () => {
    const exp = await ok(
      api().post('/books/expenses', {
        entityId,
        expenseDate: '2026-12-02',
        expenseAccountId: account.other_expenses,
        paidThroughAccountId: account.credit_cards,
        vendorId: id.pack,
        amountPaise: 1_000_00,
        taxCode: 'GST18',
        description: 'Sample boxes',
        isService: false,
        hsnSac: '48191010',
      }),
    );
    expect(exp).toMatchObject({
      cgstPaise: 90_00,
      sgstPaise: 90_00,
      totalPaise: 1_180_00,
      itcPaise: 180_00,
    });
    const [row] = await asOrg(
      `SELECT sum(credit_paise)::bigint AS cr FROM books.journal_lines WHERE journal_id = $1 AND account_id = $2`,
      [exp.journalId, account.credit_cards],
    );
    expect(Number(row.cr)).toBe(1_180_00);
    expect(
      (await ok(api().post(`/books/expenses/${exp.id}/void`, { reason: 'Duplicate' }))).status,
    ).toBe('void');
    await api()
      .post('/books/expenses', {
        entityId,
        expenseDate: '2026-12-02',
        expenseAccountId: account['1100'],
        paidThroughAccountId: account.other_expenses,
        amountPaise: 100,
      })
      .expect(422);
  });

  it('payment run: due bills, maker-checker, bank file, pay', async () => {
    const consult = await ok(
      api().post('/books/bills', {
        entityId,
        vendorId: id.consult,
        billNo: 'TC/102',
        billDate: '2026-11-20',
        post: true,
        lines: [
          {
            description: 'Audit support',
            isService: true,
            quantity: 1,
            unitPricePaise: 20_000_00,
            taxCode: 'GST18',
          },
        ],
      }),
    );
    const run = await ok(
      api(ORG_A, 'maker').post('/books/payment-runs', {
        entityId,
        paymentDate: '2026-12-10',
        paidThroughAccountId: account['1100'],
        dueBy: '2026-12-31',
      }),
    );
    expect(run.items.map((i: Json) => i.billNo).sort()).toEqual([
      'INV-2026-881',
      'RF-55',
      'TC/102',
    ]);
    expect(run.problems.sort()).toEqual([
      'Cloud SaaS Inc has no bank account and IFSC: add them on the vendor',
      'Road Freight has no bank account and IFSC: add them on the vendor',
      'Tax Consult has no bank account and IFSC: add them on the vendor',
    ]);
    await api(ORG_A, 'maker').post(`/books/payment-runs/${run.id}/approve`).expect(422);
    await ok(api(ORG_A, 'checker').post(`/books/payment-runs/${run.id}/approve`));
    const blocked = await api().get(`/books/payment-runs/${run.id}/bank-file`).expect(422);
    expect(blocked.body.errors).toHaveLength(3);
    for (const [key, ac] of [
      ['consult', '987654321012'],
      ['saas', '123456789'],
      ['freight', '555566667777'],
    ]) {
      const c = await ok(api().get(`/books/contacts/${id[key]}`), 200);
      await ok(
        api().patch(`/books/contacts/${id[key]}`, {
          version: c.version,
          bankAccountNumber: ac,
          bankIfsc: 'ICIC0000123',
        }),
        200,
      );
    }
    const file = await api().get(`/books/payment-runs/${run.id}/bank-file`).expect(200);
    expect(file.headers['content-disposition']).toContain('PRUN-26-27-00001-bank-file.csv');
    expect(file.text).toContain(
      `NEFT,Tax Consult,987654321012,ICIC0000123,${(consult.payablePaise / 100).toFixed(2)}`,
    );
    // A bill in an open run cannot go into another.
    const again = await api()
      .post('/books/payment-runs', {
        entityId,
        paymentDate: '2026-12-10',
        paidThroughAccountId: account['1100'],
        bills: [{ billId: consult.id }],
      })
      .expect(422);
    expect(again.body.errors[0]).toContain('already in payment run PRUN/26-27/00001');
    const paid = await ok(
      api().post(`/books/payment-runs/${run.id}/pay`, { referenceNo: 'BULK-7781' }),
    );
    expect(paid.status).toBe('paid');
    expect(paid.items.every((i: Json) => i.paymentNo)).toBe(true);
    for (const i of paid.items)
      expect((await ok(api().get(`/books/bills/${i.billId}`), 200)).balancePaise).toBe(0);
    await ledgerMatchesBills();
  });

  it('warehouse receipt: by SKU id, booked once however often it is sent', async () => {
    const body = {
      entityId,
      vendorId: id.pack,
      receiveDate: '2026-12-05',
      source: 'wms',
      externalId: 'GRN-000918',
      externalRefs: { 'wms.grnId': 'GRN-000918' },
      lines: [{ sku: 'WMS-SKU-77', quantity: 50, unitCostPaise: 20_00 }],
    };
    const first = await ok(api().post('/books/purchase-receives', body));
    expect(first).toMatchObject({ source: 'wms', valuePaise: 1_000_00 });
    expect(first.alreadyRecorded).toBeUndefined();
    const second = await ok(api().post('/books/purchase-receives', body), 200);
    expect(second).toMatchObject({ id: first.id, alreadyRecorded: true });
    const list = await ok(
      api().get(`/books/purchase-receives?entityId=${entityId}&search=GRN-000918`),
      200,
    );
    expect(list.total).toBe(1);
    await api()
      .post('/books/purchase-receives', {
        ...body,
        externalId: 'GRN-000919',
        lines: [{ sku: 'NOPE', quantity: 1 }],
      })
      .expect(422);
    // Billed directly against the received line (no PO).
    const bill = await ok(
      api().post('/books/bills', {
        entityId,
        vendorId: id.pack,
        billNo: 'PK-99',
        billDate: '2026-12-06',
        post: true,
        lines: [
          {
            itemId: id.bottle,
            quantity: 50,
            unitPricePaise: 20_00,
            receiveLineId: first.lines[0].id,
          },
        ],
      }),
    );
    expect(bill.receiveMatches).toMatchObject([{ quantity: 50, valuePaise: 1_000_00 }]);
    await grniMatchesReceipts();
    await ledgerMatchesBills();
  });

  it('settings and other organisations', async () => {
    const s = await ok(
      api().put('/books/purchase-settings', { entityId, priceToleranceBp: 200 }),
      200,
    );
    expect(s).toMatchObject({ priceToleranceBp: 200, requireReceipt: true });
    expect((await ok(api(ORG_B).get(`/books/bills?entityId=${entityId}`), 200)).total).toBe(0);
    await api(ORG_B).get(`/books/bills/${id.bill1}`).expect(404);
    await api(ORG_B).get(`/books/purchase-orders/${id.po}`).expect(404);
  });
});
