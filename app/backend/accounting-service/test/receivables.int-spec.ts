/**
 * Books B3c payments received, credit notes, refunds and write-offs against a real PostgreSQL
 * (docs/accounting/10-b3c-payments-credit-notes.md). Same setup as invoices.int-spec.ts.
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

const ORG_A = '0192f7a0-0000-7000-8000-0000000000a5';
const ORG_B = '0192f7a0-0000-7000-8000-0000000000b5';
const gstin = (body: string) => body + gstinCheckChar(body);
const OWN_MH = gstin('27AAACG1234K1Z');
const BUYER_DL = gstin('07AAPFU0939F1Z');

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

suite('Books payments received and credit notes (PostgreSQL)', () => {
  let app: INestApplication;
  let db: DataSource;
  let entityId: string;
  const id: Record<string, string> = {};
  const account: Record<string, string> = {};
  const total: Record<string, number> = {};

  const api = (org = ORG_A) => ({
    get: (path: string) => request(app.getHttpServer()).get(path).set('x-organisation-id', org),
    post: (path: string, body: object = {}) =>
      request(app.getHttpServer())
        .post(path)
        .set('x-organisation-id', org)
        .set('x-user-id', 'it')
        .send(body),
    patch: (path: string, body: object) =>
      request(app.getHttpServer()).patch(path).set('x-organisation-id', org).send(body),
    delete: (path: string) =>
      request(app.getHttpServer()).delete(path).set('x-organisation-id', org),
  });
  const pay = (body: object) =>
    api().post('/books/payments-received', {
      entityId,
      mode: 'bank_transfer',
      depositAccountId: account['1100'],
      ...body,
    });
  const creditNote = (body: object) => api().post('/books/credit-notes', { entityId, ...body });
  const invoiceBody = async (key: string) =>
    (await api().get(`/books/invoices/${id[key]}`).expect(200)).body as Json;
  const postInvoice = async (key: string, customer: string, date: string, qty: number) => {
    const res = await api()
      .post('/books/invoices', {
        entityId,
        customerId: id[customer],
        invoiceDate: date,
        post: true,
        lines: [{ itemId: id.serum, quantity: qty }],
      })
      .expect(201);
    id[key] = res.body.id;
    total[key] = res.body.totalPaise;
    return res.body as Json;
  };
  /** Reads under row-level security as organisation A. */
  const asOrg = (sql: string, params: unknown[] = []) =>
    db.transaction(async (m) => {
      await m.query(`SELECT set_config('app.organisation_id', $1, true)`, [ORG_A]);
      return m.query(sql, params) as Promise<Json[]>;
    });
  /** Every invoice's receivable open item equals its balance; every advance/credit its spare. */
  const ledgerMatchesDocuments = async () => {
    const items = async (kind: string, acc: string) =>
      new Map<string, number>(
        (
          await api()
            .get(
              `/books/ledger/open-items?entityId=${entityId}&account=${acc}&subLedgerKind=${kind}`,
            )
            .expect(200)
        ).body.items.map((i: Json) => [i.subLedgerId, i.netPaise]),
      );
    const inv = await items('invoice', 'accounts_receivable');
    const invoices = (await api().get(`/books/invoices?entityId=${entityId}&pageSize=500`)).body
      .items as Json[];
    for (const i of invoices.filter((x) => x.status === 'posted'))
      expect([i.invoiceNo, inv.get(i.id) ?? 0]).toEqual([i.invoiceNo, i.balancePaise]);
    const adv = await items('payment', 'customer_advances');
    const plist = await api().get(`/books/payments-received?entityId=${entityId}`);
    if (plist.status !== 200) throw new Error(JSON.stringify(plist.body));
    const payments = plist.body.items as Json[];
    for (const p of payments)
      expect([p.paymentNo, -(adv.get(p.id) ?? 0) || 0]).toEqual([p.paymentNo, p.unappliedPaise]);
    const cn = await items('credit_note', 'accounts_receivable');
    const notes = (await api().get(`/books/credit-notes?entityId=${entityId}`)).body
      .items as Json[];
    for (const n of notes.filter((x) => x.status !== 'draft'))
      expect([n.creditNoteNo, -(cn.get(n.id) ?? 0) || 0]).toEqual([n.creditNoteNo, n.balancePaise]);
  };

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
      await api()
        .post('/books/entities', {
          name: 'Glow Labs',
          legalName: 'Glow Labs Private Limited',
          pan: 'AAACG1234K',
          stateCode: '27',
          booksBeginDate: '2026-04-01',
        })
        .expect(201)
    ).body.id;
    const accounts = await api().get(`/books/accounts?entityId=${entityId}`).expect(200);
    for (const a of accounts.body as Json[]) account[a.code] = a.id;
    await api()
      .post('/books/gst/registrations', { entityId, gstin: OWN_MH, effectiveFrom: '2026-04-01' })
      .expect(201);
    const contact = async (key: string, body: object) =>
      (id[key] = (
        await api()
          .post('/books/contacts', { entityId, ...body })
          .expect(201)
      ).body.id);
    await contact('nykaa', {
      displayName: 'Nykaa Retail',
      gstTreatment: 'registered',
      gstin: BUYER_DL,
      paymentTermsDays: 30,
    });
    await contact('walkin', {
      displayName: 'Walk-in',
      gstTreatment: 'consumer',
      billingAddress: { stateCode: '27' },
    });
    id.serum = (
      await api()
        .post('/books/items', {
          entityId,
          itemType: 'goods',
          name: 'Face Serum',
          hsnSac: '33049910',
          taxCode: 'GST18',
          salesPricePaise: 50000,
          unit: 'pcs',
        })
        .expect(201)
    ).body.id;
  });

  afterAll(async () => app?.close());

  it('migration down and up again (before any credit-note journal exists)', async () => {
    const exists = async () =>
      (await db.query(`SELECT to_regclass('books.payments_received') IS NOT NULL AS e`))[0]
        .e as boolean;
    for (let i = 0; i < BOOKS_MIGRATIONS.length && (await exists()); i++)
      await db.undoLastMigration();
    expect(await exists()).toBe(false);
    const [{ values }] = await db.query(
      `SELECT array_to_string(enum_range(NULL::books.journal_source), ',') AS values`,
    );
    expect(values).not.toContain('credit_note');
    await db.runMigrations();
    expect(await exists()).toBe(true);
  });

  it('payment with TDS and bank charges settles the oldest invoice first', async () => {
    await postInvoice('inv1', 'nykaa', '2026-11-02', 10); // ₹5,900 each (₹5,000 + 18% IGST)
    await postInvoice('inv2', 'nykaa', '2026-11-10', 10);
    expect(total.inv1).toBe(5_900_00);

    const res = await pay({
      customerId: id.nykaa,
      paymentDate: '2026-11-20',
      referenceNo: 'UTR123',
      amountPaise: 8_000_00,
      bankChargesPaise: 50_00,
      tdsPaise: 100_00, // customer kept back TDS
    }).expect(201);
    id.pay1 = res.body.id;
    expect(res.body).toMatchObject({
      paymentNo: 'RCPT/26-27/00001',
      status: 'posted',
      appliedPaise: 8_100_00,
      unappliedPaise: 0,
      customerName: 'Nykaa Retail',
      depositAccountName: '1100 Bank accounts',
    });
    expect(res.body.applications.map((a: Json) => [a.invoiceNo, a.amountPaise])).toEqual([
      ['INV/26-27/00001', 5_900_00],
      ['INV/26-27/00002', 2_200_00],
    ]);
    const lines = await asOrg(
      `SELECT a.code, l.debit_paise::bigint AS dr, l.credit_paise::bigint AS cr
         FROM books.journal_lines l JOIN books.accounts a ON a.id = l.account_id
        WHERE l.journal_id = (SELECT journal_id FROM books.payments_received WHERE id = $1)
        ORDER BY l.line_no`,
      [id.pay1],
    );
    expect(lines.map((r: Json) => [r.code, Number(r.dr), Number(r.cr)])).toEqual([
      ['1100', 7_950_00, 0], // bank: amount − charges
      ['6600', 50_00, 0], // bank charges
      ['1282', 100_00, 0], // TDS receivable
      ['1200', 0, 5_900_00],
      ['1200', 0, 2_200_00],
    ]);
    expect((await invoiceBody('inv1')).displayStatus).toBe('paid');
    const inv2 = await invoiceBody('inv2');
    expect(inv2.balancePaise).toBe(3_700_00);
    // Due 10 Dec 2026: shown as overdue once that date has passed on the clock running the test.
    expect(inv2.displayStatus).toBe(
      new Date().toISOString().slice(0, 10) > inv2.dueDate ? 'overdue' : 'partially_paid',
    );
    expect(inv2.applications[0]).toMatchObject({ sourceNo: 'RCPT/26-27/00001', status: 'active' });

    await ledgerMatchesDocuments();
  });

  it('refuses bad payments with every problem listed', async () => {
    const res = await pay({
      customerId: id.nykaa,
      paymentDate: '2026-11-21',
      mode: 'cheque',
      depositAccountId: account['4000'],
      amountPaise: 100_00,
      bankChargesPaise: 200_00,
      allocations: [{ invoiceId: id.inv2, amountPaise: 9_999_00 }],
    }).expect(422);
    expect(res.body.errors).toEqual([
      'Bank charges are more than the amount',
      'Enter the cheque number',
      expect.stringMatching(/^Deposit to: 4000 .* is not a bank or cash account$/),
      'INV/26-27/00002: ₹9999.00 is more than its balance of ₹3700.00',
      'Applying ₹9999.00 is more than the ₹100.00 available',
    ]);
  });

  it('excess becomes an advance; apply it later, undo, refund, and void', async () => {
    const res = await pay({
      customerId: id.nykaa,
      paymentDate: '2026-11-25',
      mode: 'upi',
      amountPaise: 5_000_00,
      allocations: [{ invoiceId: id.inv2, amountPaise: 1_000_00 }],
    }).expect(201);
    id.pay2 = res.body.id;
    expect(res.body).toMatchObject({ appliedPaise: 1_000_00, unappliedPaise: 4_000_00 });

    const credits = await api()
      .get(`/books/receivables/credits?entityId=${entityId}&customerId=${id.nykaa}`)
      .expect(200);
    expect(credits.body.totalPaise).toBe(4_000_00);

    // A new invoice, then the advance applied to it.
    await postInvoice('inv3', 'nykaa', '2026-11-28', 4);
    const applied = await api()
      .post(`/books/payments-received/${id.pay2}/apply`, {
        date: '2026-11-28',
        allocations: [{ invoiceId: id.inv3, amountPaise: total.inv3 }],
      })
      .expect(201);
    expect(applied.body.unappliedPaise).toBe(4_000_00 - total.inv3);
    expect((await invoiceBody('inv3')).displayStatus).toBe('paid');
    await ledgerMatchesDocuments();

    // Undo the inline allocation (inside the payment's own journal) and the later one.
    const inline = applied.body.applications.find((a: Json) => a.invoiceId === id.inv2);
    const later = applied.body.applications.find((a: Json) => a.invoiceId === id.inv3);
    await api().post(`/books/receivables/applications/${inline.id}/undo`, {}).expect(201);
    await api().post(`/books/receivables/applications/${later.id}/undo`, {}).expect(201);
    await api().post(`/books/receivables/applications/${later.id}/undo`, {}).expect(422);
    expect((await invoiceBody('inv2')).balancePaise).toBe(3_700_00);
    expect((await invoiceBody('inv3')).balancePaise).toBe(total.inv3);
    await ledgerMatchesDocuments();

    // Refund part of the advance; void is refused while it stands.
    const refunded = await api()
      .post(`/books/payments-received/${id.pay2}/refund`, {
        date: '2026-11-30',
        amountPaise: 500_00,
        accountId: account['1100'],
        mode: 'bank_transfer',
        referenceNo: 'NEFT-RF1',
      })
      .expect(201);
    expect(refunded.body).toMatchObject({ refundedPaise: 500_00, unappliedPaise: 4_500_00 });
    await api()
      .post(`/books/payments-received/${id.pay2}/refund`, {
        date: '2026-11-30',
        amountPaise: 9_000_00,
        accountId: account['1100'],
        mode: 'bank_transfer',
      })
      .expect(422);
    const voidRefused = await api()
      .post(`/books/payments-received/${id.pay2}/void`, { reason: 'Bounced' })
      .expect(422);
    expect(voidRefused.body.exceptionMessage).toContain('payment.refunded');
    const refund = refunded.body.applications.find((a: Json) => a.targetKind === 'refund');
    await api().post(`/books/receivables/applications/${refund.id}/undo`, {}).expect(201);

    // Re-apply, then void: everything comes back.
    await api()
      .post(`/books/payments-received/${id.pay2}/apply`, {
        date: '2026-12-01',
        allocations: [{ invoiceId: id.inv2, amountPaise: 2_000_00 }],
      })
      .expect(201);
    expect((await invoiceBody('inv2')).balancePaise).toBe(1_700_00);
    const voided = await api()
      .post(`/books/payments-received/${id.pay2}/void`, { reason: 'Entered twice' })
      .expect(201);
    expect(voided.body).toMatchObject({ status: 'void', unappliedPaise: 0 });
    expect((await invoiceBody('inv2')).balancePaise).toBe(3_700_00);
    await ledgerMatchesDocuments();

    const list = await api().get(`/books/payments-received?entityId=${entityId}`).expect(200);
    expect(list.body.counts).toMatchObject({ all: 2, posted: 1, void: 1, unapplied: 0 });
  });

  it('a paid invoice cannot be voided; write-off goes to bad debts and can be undone', async () => {
    const refused = await api()
      .post(`/books/invoices/${id.inv2}/void`, { reason: 'Mistake' })
      .expect(422);
    expect(refused.body.exceptionMessage).toContain('invoice.has_payments');

    const written = await api()
      .post(`/books/invoices/${id.inv2}/write-off`, { date: '2026-12-05', reason: 'Disputed' })
      .expect(201);
    expect(written.body).toMatchObject({ balancePaise: 0, displayStatus: 'paid' });
    const wo = written.body.applications.find((a: Json) => a.sourceKind === 'write_off');
    expect(wo.amountPaise).toBe(3_700_00);
    const badDebts = await asOrg(
      `SELECT sum(debit_paise - credit_paise)::bigint AS net FROM books.journal_lines l
         JOIN books.accounts a ON a.id = l.account_id WHERE a.system_key = 'bad_debts'`,
    );
    expect(Number(badDebts[0].net)).toBe(3_700_00);
    await ledgerMatchesDocuments();
    await api().post(`/books/receivables/applications/${wo.id}/undo`, {}).expect(201);
    expect((await invoiceBody('inv2')).balancePaise).toBe(3_700_00);
  });

  it('credit note from an invoice: copies lines, reverses GST, credits the invoice', async () => {
    const draft = await creditNote({
      invoiceId: id.inv2,
      creditNoteDate: '2026-12-06',
      reason: 'sales_return',
    }).expect(201);
    id.cn1 = draft.body.id;
    expect(draft.body).toMatchObject({
      status: 'draft',
      customerName: 'Nykaa Retail',
      gstTreatment: 'b2b',
      placeOfSupply: '07',
      gstr1Table: '9B',
      originalInvoiceNo: 'INV/26-27/00002',
      totalPaise: total.inv2,
    });
    expect(draft.body.lines[0].accountId).toBe(account['4100']); // Sales returns
    // Only 4 of the 10 came back.
    const edited = await api()
      .patch(`/books/credit-notes/${id.cn1}`, {
        version: draft.body.version,
        lines: [{ itemId: id.serum, quantity: 4 }],
      })
      .expect(200);
    expect(edited.body).toMatchObject({
      taxablePaise: 2_000_00,
      igstPaise: 360_00,
      totalPaise: 2_360_00,
    });

    const posted = await api().post(`/books/credit-notes/${id.cn1}/post`).expect(201);
    expect(posted.body).toMatchObject({
      creditNoteNo: 'CN/26-27/00001',
      displayStatus: 'closed',
      appliedPaise: 2_360_00,
      balancePaise: 0,
    });
    expect((await invoiceBody('inv2')).balancePaise).toBe(3_700_00 - 2_360_00);
    const igst = await asOrg(
      `SELECT l.debit_paise, l.credit_paise FROM books.journal_lines l
         JOIN books.accounts a ON a.id = l.account_id
        WHERE l.journal_id = $1 AND a.system_key LIKE 'output_gst%'`,
      [posted.body.journalId],
    );
    expect(igst.map((r: Json) => [Number(r.debit_paise), Number(r.credit_paise)])).toEqual([
      [360_00, 0],
    ]);
    await ledgerMatchesDocuments();
  });

  it('cannot credit more than the invoice; general credit applied, refunded and voided', async () => {
    const over = await creditNote({
      invoiceId: id.inv2,
      creditNoteDate: '2026-12-06',
      reason: 'discount',
      post: true,
      lines: [
        { description: 'Rate difference', quantity: 1, unitPricePaise: 5_000_00, taxCode: 'GST18' },
      ],
    }).expect(422);
    expect(over.body.exceptionMessage).toContain('credit_note.over_invoice');

    // A walk-in customer gets a goodwill credit, uses part on a new invoice, gets the rest back.
    await postInvoice('inv4', 'walkin', '2026-12-01', 2);
    const cn = await creditNote({
      customerId: id.walkin,
      creditNoteDate: '2026-12-07',
      reason: 'discount',
      post: true,
      lines: [{ description: 'Goodwill', quantity: 1, unitPricePaise: 1_000_00, taxCode: 'GST18' }],
    }).expect(201);
    id.cn2 = cn.body.id;
    expect(cn.body).toMatchObject({
      creditNoteNo: 'CN/26-27/00002',
      displayStatus: 'open',
      cgstPaise: 90_00,
      sgstPaise: 90_00,
      balancePaise: 1_180_00,
    });
    expect(cn.body.lines[0].accountId).toBe(account['4000']); // discounts: sales account
    await api()
      .post(`/books/credit-notes/${id.cn2}/apply`, {
        date: '2026-12-07',
        allocations: [{ invoiceId: id.inv4, amountPaise: 1_000_00 }],
      })
      .expect(201);
    const refunded = await api()
      .post(`/books/credit-notes/${id.cn2}/refund`, {
        date: '2026-12-08',
        amountPaise: 180_00,
        accountId: account['1150'],
        mode: 'cash',
      })
      .expect(201);
    expect(refunded.body).toMatchObject({ displayStatus: 'closed', balancePaise: 0 });
    await ledgerMatchesDocuments();

    const refund = refunded.body.applications.find((a: Json) => a.targetKind === 'refund');
    await api().post(`/books/receivables/applications/${refund.id}/undo`, {}).expect(201);
    const voided = await api()
      .post(`/books/credit-notes/${id.cn2}/void`, { reason: 'Issued in error' })
      .expect(201);
    expect(voided.body.displayStatus).toBe('void');
    expect((await invoiceBody('inv4')).balancePaise).toBe(total.inv4);
    await ledgerMatchesDocuments();

    const list = await api().get(`/books/credit-notes?entityId=${entityId}`).expect(200);
    expect(list.body.counts).toMatchObject({ all: 2, closed: 1, void: 1 });
  });

  it('keeps each organisation’s payments and credit notes apart', async () => {
    await api(ORG_B).get(`/books/payments-received/${id.pay1}`).expect(404);
    await api(ORG_B).get(`/books/credit-notes/${id.cn1}`).expect(404);
  });
});
