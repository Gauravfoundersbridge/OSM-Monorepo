/**
 * Books B3b invoices against a real PostgreSQL (docs/accounting/08-b3b-invoices.md).
 * Same setup as books.int-spec.ts: BOOKS_IT_DATABASE_URL, a role without superuser/BYPASSRLS,
 * the books schema dropped and migrated from zero.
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

const ORG_A = '0192f7a0-0000-7000-8000-0000000000a4';
const ORG_B = '0192f7a0-0000-7000-8000-0000000000b4';
const gstin = (body: string) => body + gstinCheckChar(body);
const OWN_MH = gstin('27AAACG1234K1Z');
const BUYER_DL = gstin('07AAPFU0939F1Z');

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

suite('Books invoices (PostgreSQL)', () => {
  let app: INestApplication;
  let db: DataSource;
  let entityId: string;
  const id: Record<string, string> = {};
  const account: Record<string, string> = {};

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
  const invoice = (body: object) => api().post('/books/invoices', { entityId, ...body });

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
    const [{ rolbypassrls, rolsuper }] = await db.query(
      `SELECT rolbypassrls, rolsuper FROM pg_roles WHERE rolname = current_user`,
    );
    if (rolbypassrls || rolsuper)
      throw new Error('Run the integration tests as a role without superuser/BYPASSRLS');

    const entity = await api()
      .post('/books/entities', {
        name: 'Glow Labs',
        legalName: 'Glow Labs Private Limited',
        pan: 'AAACG1234K',
        stateCode: '27',
        booksBeginDate: '2026-04-01',
      })
      .expect(201);
    entityId = entity.body.id;
    const accounts = await api().get(`/books/accounts?entityId=${entityId}`).expect(200);
    for (const a of accounts.body as Json[]) account[a.code] = a.id;
    await api()
      .post('/books/gst/registrations', {
        entityId,
        gstin: OWN_MH,
        effectiveFrom: '2026-04-01',
        einvoiceFrom: '2026-10-01',
        lutNumber: 'AD270426000123',
        lutValidFrom: '2026-04-01',
        lutValidTo: '2027-03-31',
      })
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
      creditLimitPaise: 50_000_00,
    });
    await contact('walkin', {
      displayName: 'Walk-in',
      gstTreatment: 'consumer',
      billingAddress: { stateCode: '27' },
    });
    await contact('acme', { displayName: 'Acme Inc', gstTreatment: 'overseas' });
    const item = async (key: string, body: object) =>
      (id[key] = (
        await api()
          .post('/books/items', { entityId, ...body })
          .expect(201)
      ).body.id);
    await item('serum', {
      itemType: 'goods',
      name: 'Face Serum',
      hsnSac: '33049910',
      taxCode: 'GST18',
      salesPricePaise: 49900,
      unit: 'pcs',
    });
    await item('shipping', {
      itemType: 'service',
      name: 'Shipping',
      hsnSac: '996812',
      taxCode: 'GST18',
      salesPricePaise: 5000,
    });
    await item('notax', { itemType: 'goods', name: 'No tax set' });
  });

  afterAll(async () => app?.close());

  it('draft B2B to Delhi: item defaults, IGST, place of supply and due date from the customer', async () => {
    const res = await invoice({
      customerId: id.nykaa,
      invoiceDate: '2026-11-02',
      referenceNo: 'PO-77',
      lines: [
        { itemId: id.serum, quantity: 100, discountPaise: 4900 },
        { itemId: id.shipping, quantity: 1 },
      ],
    }).expect(201);
    id.draft = res.body.id;
    expect(res.body).toMatchObject({
      status: 'draft',
      displayStatus: 'draft',
      invoiceNo: null,
      gstTreatment: 'b2b',
      placeOfSupply: '07',
      supplyType: 'inter',
      gstr1Table: '4A',
      dueDate: '2026-12-02',
      subtotalPaise: 49_95_000,
      discountPaise: 4900,
      taxablePaise: 49_90_100,
      igstPaise: 8_98_218,
      totalPaise: 58_88_300, // 58,88,318 rounded to the rupee
      roundOffPaise: -18,
      einvoiceRequired: true,
      customerName: 'Nykaa Retail',
    });
    expect(
      res.body.lines.map((l: Json) => [l.description, l.hsnSac, l.unitPricePaise, l.amountPaise]),
    ).toEqual([
      ['Face Serum', '33049910', 49900, 58_82_418],
      ['Shipping', '996812', 5000, 5900],
    ]);
  });

  it('edits a draft: overall discount spread before tax; stale version refused', async () => {
    const current = await api().get(`/books/invoices/${id.draft}`).expect(200);
    const res = await api()
      .patch(`/books/invoices/${id.draft}`, {
        version: current.body.version,
        overallDiscountPaise: 1_00_000,
      })
      .expect(200);
    expect(res.body.overallDiscountPaise).toBe(1_00_000);
    expect(res.body.lines.reduce((t: number, l: Json) => t + l.overallDiscountPaise, 0)).toBe(
      1_00_000,
    );
    expect(res.body.taxablePaise).toBe(48_90_100);
    await api().patch(`/books/invoices/${id.draft}`, { version: 1, referenceNo: 'x' }).expect(409);
  });

  it('credit limit stops posting unless overridden; the number and journal come at posting', async () => {
    const refused = await api().post(`/books/invoices/${id.draft}/post`).expect(422);
    expect(refused.body.exceptionMessage).toMatch(/invoice.credit_limit/);
    const posted = await api()
      .post(`/books/invoices/${id.draft}/post`, { overrideCreditLimit: true })
      .expect(201);
    expect(posted.body).toMatchObject({
      status: 'posted',
      displayStatus: 'overdue', // due 2 Dec 2026, i.e. Net 30 from 2 Nov
      invoiceNo: 'INV/26-27/00001',
      balancePaise: posted.body.totalPaise,
    });
    const journal = await api().get(`/books/journals/${posted.body.journalId}`).expect(200);
    expect(journal.body).toMatchObject({
      status: 'posted',
      sourceKind: 'invoice',
      referenceNo: 'INV/26-27/00001',
    });
    const lines = journal.body.lines.map((l: Json) => [l.accountCode, l.debitPaise, l.creditPaise]);
    expect(lines[0]).toEqual(['1200', posted.body.totalPaise, 0]);
    expect(lines).toContainEqual(['4000', 0, posted.body.taxablePaise]);
    expect(lines).toContainEqual([expect.any(String), 0, posted.body.igstPaise]);
    const open = await api().get(
      `/books/ledger/open-items?entityId=${entityId}&account=accounts_receivable&subLedgerKind=invoice`,
    );
    expect(open.body.items).toEqual([
      expect.objectContaining({ subLedgerId: id.draft, netPaise: posted.body.totalPaise }),
    ]);
    await api()
      .patch(`/books/invoices/${id.draft}`, { version: posted.body.version, referenceNo: 'x' })
      .expect(422);
    await api().delete(`/books/invoices/${id.draft}`).expect(422);
  });

  it('save and post in one go: intra-state consumer sale with CGST + SGST', async () => {
    const res = await invoice({
      customerId: id.walkin,
      invoiceDate: '2026-11-05',
      post: true,
      lines: [{ itemId: id.serum, quantity: 3 }],
    }).expect(201);
    expect(res.body).toMatchObject({
      invoiceNo: 'INV/26-27/00002',
      supplyType: 'intra',
      gstr1Table: '7',
      cgstPaise: 13_473,
      sgstPaise: 13_473,
      totalPaise: 1_76_600,
      roundOffPaise: -46,
      dueDate: '2026-11-05',
      displayStatus: 'overdue',
    });
  });

  it('export under LUT: no tax, place of supply 96', async () => {
    const res = await invoice({
      customerId: id.acme,
      invoiceDate: '2026-11-10',
      lines: [{ itemId: id.serum, quantity: 10, unitPricePaise: 60000 }],
    }).expect(201);
    expect(res.body).toMatchObject({
      gstTreatment: 'export_under_lut',
      placeOfSupply: '96',
      gstr1Table: '6A',
      igstPaise: 0,
      totalPaise: 6_00_000,
    });
  });

  it('refuses lines without a GST rate, all problems listed', async () => {
    const res = await invoice({
      customerId: id.walkin,
      invoiceDate: '2026-11-05',
      lines: [{ itemId: id.notax, quantity: 1, unitPricePaise: 100, discountPaise: 500 }],
    }).expect(422);
    expect(res.body.errors).toEqual([
      'Line 1: choose a GST rate',
      'Line 1: discount is more than the line value',
    ]);
  });

  it('credit hold blocks posting', async () => {
    const draft = await invoice({
      customerId: id.walkin,
      invoiceDate: '2026-11-06',
      lines: [{ itemId: id.shipping, quantity: 1 }],
    }).expect(201);
    const c = await api().get(`/books/contacts/${id.walkin}`);
    await api()
      .patch(`/books/contacts/${id.walkin}`, { version: c.body.version, creditHold: true })
      .expect(200);
    const res = await api().post(`/books/invoices/${draft.body.id}/post`).expect(422);
    expect(res.body.exceptionMessage).toMatch(/invoice.credit_hold/);
    const c2 = await api().get(`/books/contacts/${id.walkin}`);
    await api()
      .patch(`/books/contacts/${id.walkin}`, { version: c2.body.version, creditHold: false })
      .expect(200);
    await api().delete(`/books/invoices/${draft.body.id}`).expect(204);
  });

  it('void reverses the journal; clone gives a new draft; mark sent', async () => {
    const posted = await invoice({
      customerId: id.walkin,
      invoiceDate: '2026-11-07',
      post: true,
      lines: [{ itemId: id.shipping, quantity: 2 }],
    }).expect(201);
    await api().post(`/books/invoices/${posted.body.id}/mark-sent`).expect(201);
    const voided = await api()
      .post(`/books/invoices/${posted.body.id}/void`, { reason: 'Wrong customer' })
      .expect(201);
    expect(voided.body).toMatchObject({
      status: 'void',
      displayStatus: 'void',
      balancePaise: 0,
      voidReason: 'Wrong customer',
    });
    expect(voided.body.sentAt).not.toBeNull();
    const journal = await api().get(`/books/journals/${posted.body.journalId}`);
    expect(journal.body.status).toBe('reversed');
    await api().post(`/books/invoices/${posted.body.id}/void`, { reason: 'again' }).expect(422);

    const clone = await api().post(`/books/invoices/${posted.body.id}/clone`).expect(201);
    expect(clone.body).toMatchObject({
      status: 'draft',
      invoiceNo: null,
      clonedFromId: posted.body.id,
      totalPaise: posted.body.totalPaise,
    });
    expect(clone.body.invoiceDate).toBe(
      new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10),
    );
  });

  it('a locked month refuses posting', async () => {
    const periods = await api().get(`/books/periods?entityId=${entityId}`);
    const april = (periods.body as Json[]).find((p) => p.periodStart === '2026-04-01') as Json;
    await api().post(`/books/periods/${april.id}/lock`, { reason: 'GST filed' }).expect(200);
    const res = await invoice({
      customerId: id.walkin,
      invoiceDate: '2026-04-15',
      post: true,
      lines: [{ itemId: id.shipping, quantity: 1 }],
    }).expect(422);
    expect(res.body.exceptionMessage).toMatch(/period/i);
  });

  it('lists by tab with counts and search', async () => {
    const all = await api().get(`/books/invoices?entityId=${entityId}`).expect(200);
    expect(all.body.counts).toMatchObject({ draft: 2, unpaid: 0, overdue: 2, void: 1, paid: 0 });
    expect(all.body.counts.all).toBe(5);
    const overdue = await api().get(`/books/invoices?entityId=${entityId}&status=overdue`);
    expect(overdue.body.items.map((i: Json) => i.invoiceNo).sort()).toEqual([
      'INV/26-27/00001',
      'INV/26-27/00002',
    ]);
    const search = await api().get(`/books/invoices?entityId=${entityId}&search=PO-77`);
    expect(search.body.items.map((i: Json) => i.invoiceNo)).toEqual(['INV/26-27/00001']);
    const byCustomer = await api().get(
      `/books/invoices?entityId=${entityId}&customerId=${id.acme}`,
    );
    expect(byCustomer.body.total).toBe(1);
  });

  it('keeps each organisation’s invoices apart', async () => {
    const other = await api(ORG_B).get(`/books/invoices?entityId=${entityId}`).expect(200);
    expect(other.body.total).toBe(0);
    await api(ORG_B).get(`/books/invoices/${id.draft}`).expect(404);
  });

  it('migration down and up again', async () => {
    const exists = async () =>
      (await db.query(`SELECT to_regclass('books.invoices') IS NOT NULL AS e`))[0].e as boolean;
    for (let i = 0; i < BOOKS_MIGRATIONS.length && (await exists()); i++)
      await db.undoLastMigration();
    expect(await exists()).toBe(false);
    await db.runMigrations();
    expect(await exists()).toBe(true);
  });
});
