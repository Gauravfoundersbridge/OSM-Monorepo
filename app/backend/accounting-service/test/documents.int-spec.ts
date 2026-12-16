/**
 * Books B3e PDFs, statements, sending log, templates, payment reminders and CSV
 * import/export against a real PostgreSQL (docs/accounting/14-b3e-documents-messaging.md).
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

const ORG_A = '0192f7a0-0000-7000-8000-0000000000a7';
const ORG_B = '0192f7a0-0000-7000-8000-0000000000b7';
const gstin = (body: string) => body + gstinCheckChar(body);
const OWN_MH = gstin('27AAACG1234K1Z');
const BUYER_DL = gstin('07AAPFU0939F1Z');

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const pdfParser = (res: request.Response, done: (err: Error | null, body: Buffer) => void) => {
  const chunks: Buffer[] = [];
  res.on('data', (c: Buffer) => chunks.push(c));
  res.on('end', () => done(null, Buffer.concat(chunks)));
};

suite('Books PDFs, statements, sending, reminders, import/export (PostgreSQL)', () => {
  let app: INestApplication;
  let db: DataSource;
  let entityId: string;
  const id: Record<string, string> = {};
  const account: Record<string, string> = {};

  const api = (org = ORG_A) => ({
    get: (path: string) => request(app.getHttpServer()).get(path).set('x-organisation-id', org),
    file: (path: string) =>
      request(app.getHttpServer())
        .get(path)
        .set('x-organisation-id', org)
        .buffer(true)
        .parse(pdfParser),
    post: (path: string, body: object = {}) =>
      request(app.getHttpServer())
        .post(path)
        .set('x-organisation-id', org)
        .set('x-user-id', 'it')
        .send(body),
    put: (path: string, body: object) =>
      request(app.getHttpServer()).put(path).set('x-organisation-id', org).send(body),
    patch: (path: string, body: object) =>
      request(app.getHttpServer()).patch(path).set('x-organisation-id', org).send(body),
    delete: (path: string) =>
      request(app.getHttpServer()).delete(path).set('x-organisation-id', org),
  });
  const invoice = async (key: string, customer: string, date: string, qty: number) => {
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
    return res.body as Json;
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
    await contact('mailme', {
      displayName: 'Mail Me Stores',
      gstTreatment: 'consumer',
      email: 'accounts@mailme.example',
      phone: '+91 98765 43210',
      billingAddress: { line1: '4 MG Road', city: 'Pune', stateCode: '27', pincode: '411001' },
      paymentTermsDays: 15,
    });
    const accounts = await api().get(`/books/accounts?entityId=${entityId}`).expect(200);
    for (const a of accounts.body as Json[]) account[a.code] = a.id;
    id.serum = (
      await api()
        .post('/books/items', {
          entityId,
          itemType: 'goods',
          name: 'Face Serum',
          hsnSac: '33049910',
          taxCode: 'GST18',
          salesPricePaise: 5_000_00,
          unit: 'pcs',
        })
        .expect(201)
    ).body.id;
  });

  afterAll(async () => app?.close());

  it('migration down and up again', async () => {
    const exists = async () =>
      (await db.query(`SELECT to_regclass('books.outbound_messages') IS NOT NULL AS e`))[0]
        .e as boolean;
    for (let i = 0; i < BOOKS_MIGRATIONS.length && (await exists()); i++)
      await db.undoLastMigration();
    expect(await exists()).toBe(false);
    await db.runMigrations();
    expect(await exists()).toBe(true);
  });

  it('prints invoice, receipt and sales-document PDFs; other organisations get 404', async () => {
    const inv = await invoice('inv1', 'nykaa', '2026-11-01', 2);
    expect(inv.totalPaise).toBe(11_800_00);
    const pdf = await api().file(`/books/invoices/${id.inv1}/pdf`).expect(200);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect(pdf.headers['content-disposition']).toContain('INV-26-27-00001');
    expect((pdf.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');

    const pay = await api()
      .post('/books/payments-received', {
        entityId,
        customerId: id.nykaa,
        paymentDate: '2026-11-20',
        mode: 'bank_transfer',
        depositAccountId: account['1100'],
        amountPaise: 5_000_00,
        allocations: [{ invoiceId: id.inv1, amountPaise: 5_000_00 }],
      })
      .expect(201);
    id.pay1 = pay.body.id;
    const receipt = await api().file(`/books/payments-received/${id.pay1}/pdf`).expect(200);
    expect((receipt.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');

    const est = await api()
      .post('/books/sales-documents', {
        entityId,
        kind: 'estimate',
        customerId: id.nykaa,
        documentDate: '2026-12-01',
        lines: [{ itemId: id.serum, quantity: 1 }],
      })
      .expect(201);
    const estPdf = await api().file(`/books/sales-documents/${est.body.id}/pdf`).expect(200);
    expect((estPdf.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');

    await api(ORG_B).get(`/books/invoices/${id.inv1}/pdf`).expect(404);
    await api().get(`/books/bills/${id.inv1}/pdf`).expect(404);
  });

  it('customer statement: opening, running balance, closing, ageing; PDF and CSV', async () => {
    await invoice('inv2', 'nykaa', '2026-12-02', 1); // 5,900
    const q = `entityId=${entityId}&from=2026-11-15&to=2026-12-31`;
    const st = await api().get(`/books/statements/${id.nykaa}?${q}`).expect(200);
    expect(st.body).toMatchObject({
      openingPaise: 11_800_00, // INV 1 is before the period
      invoicedPaise: 5_900_00,
      receivedPaise: 5_000_00,
      closingPaise: 12_700_00,
    });
    expect(st.body.rows.map((r: Json) => [r.type, r.balancePaise])).toEqual([
      ['payment', 6_800_00],
      ['invoice', 12_700_00],
    ]);
    const pdf = await api().file(`/books/statements/${id.nykaa}/pdf?${q}`).expect(200);
    expect((pdf.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
    const csv = await api().get(`/books/statements/${id.nykaa}/csv?${q}`).expect(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.text).toContain('INV/26-27/00002');
    expect(csv.text).toContain('Closing balance,,,,,12700');
    await api().get(`/books/statements/${id.nykaa}?entityId=${entityId}&from=x&to=y`).expect(400);
  });

  it('send: draft, every problem listed, outbox log stays queued without a provider', async () => {
    const draft = await api()
      .get(
        `/books/messages/draft?entityId=${entityId}&channel=email&documentKind=invoice&documentId=${id.inv1}`,
      )
      .expect(200);
    expect(draft.body).toMatchObject({ to: [], documentNo: 'INV/26-27/00001' });
    expect(draft.body.subject).toContain('INV/26-27/00001');

    const none = await api()
      .post('/books/messages', {
        entityId,
        channel: 'email',
        documentKind: 'invoice',
        documentId: id.inv1,
      })
      .expect(422);
    expect(none.body.errors).toEqual(['Nykaa Retail has no email address: enter one']);
    const bad = await api()
      .post('/books/messages', {
        entityId,
        channel: 'whatsapp',
        documentKind: 'invoice',
        documentId: id.inv1,
        to: ['12ab'],
        cc: ['9876543210'],
      })
      .expect(422);
    expect(bad.body.errors).toHaveLength(2);

    const sent = await api()
      .post('/books/messages', {
        entityId,
        channel: 'email',
        documentKind: 'invoice',
        documentId: id.inv1,
        to: ['ap@nykaa.example'],
        cc: ['me@glow.example'],
      })
      .expect(201);
    expect(sent.body).toMatchObject({ status: 'queued', provider: 'none', attachPdf: true });
    const log = await api()
      .get(`/books/messages?entityId=${entityId}&documentId=${id.inv1}`)
      .expect(200);
    expect(log.body.total).toBe(1);
    expect((await api().get(`/books/invoices/${id.inv1}`)).body.sentAt).toBeNull();
    const other = await api(ORG_B).get(`/books/messages?entityId=${entityId}`).expect(200);
    expect(other.body.total).toBe(0);
  });

  it('templates: unknown fields refused, own wording used, reset to default', async () => {
    const bad = await api()
      .put('/books/message-templates/invoice', {
        entityId,
        subject: 'Bill {{invoiceNo}}',
        body: 'Hi {{nickname}}',
      })
      .expect(422);
    expect(JSON.stringify(bad.body)).toContain('nickname');
    await api()
      .put('/books/message-templates/invoice', {
        entityId,
        subject: 'Bill {{documentNo}} from {{companyName}}',
        body: 'Dear {{customerName}}, amount {{amount}}.',
      })
      .expect(200);
    const draft = await api()
      .get(
        `/books/messages/draft?entityId=${entityId}&channel=email&documentKind=invoice&documentId=${id.inv1}`,
      )
      .expect(200);
    expect(draft.body.subject).toBe('Bill INV/26-27/00001 from Glow Labs Private Limited');
    const reset = await api()
      .delete(`/books/message-templates/invoice?entityId=${entityId}`)
      .expect(200);
    expect(reset.body.isDefault).toBe(true);
    const all = await api().get(`/books/message-templates?entityId=${entityId}`).expect(200);
    expect(all.body).toHaveLength(8);
    expect(all.body[0].fields).toContain('documentNo');
    await api()
      .put('/books/message-templates/bogus', { entityId, subject: 'x', body: 'y' })
      .expect(422);
  });

  it('reminders: due ones once each, no-contact recorded, stop and resume', async () => {
    await invoice('mail1', 'mailme', '2026-11-10', 1); // due 2026-11-25
    const rule = await api().post('/books/reminder-rules', { entityId, daysOffset: 1 }).expect(201);
    await api().post('/books/reminder-rules', { entityId, daysOffset: 1 }).expect(409);
    expect(rule.body.name).toBe('1 day overdue');

    // INV 1 due 2026-12-01 (30 days), Mail Me due 2026-11-25: both +1 inside the catch-up window.
    const run = await api()
      .post('/books/reminders/run', { entityId, asOf: '2026-12-02' })
      .expect(201);
    expect(run.body).toEqual({ queued: 1, noContact: 1, failed: 0 });
    const again = await api()
      .post('/books/reminders/run', { entityId, asOf: '2026-12-02' })
      .expect(201);
    expect(again.body).toEqual({ queued: 0, noContact: 0, failed: 0 });
    const log = await api().get(`/books/invoices/${id.mail1}/reminders`).expect(200);
    expect(log.body).toMatchObject([{ outcome: 'queued' }]);

    await api().post(`/books/invoices/${id.mail1}/reminders/stop`, {}).expect(400);
    await api()
      .post(`/books/invoices/${id.mail1}/reminders/stop`, { reason: 'Customer disputes' })
      .expect(201);
    await api().post('/books/reminder-rules', { entityId, daysOffset: 7 }).expect(201);
    const stopped = await api()
      .post('/books/reminders/run', { entityId, asOf: '2026-12-02' })
      .expect(201);
    expect(stopped.body).toEqual({ queued: 0, noContact: 0, failed: 0 }); // +7 = 12-02 only for Mail Me
    await api().post(`/books/invoices/${id.mail1}/reminders/resume`).expect(201);
    const resumed = await api()
      .post('/books/reminders/run', { entityId, asOf: '2026-12-02' })
      .expect(201);
    expect(resumed.body).toEqual({ queued: 1, noContact: 0, failed: 0 });
  });

  it('exports CSV lists that open in Excel', async () => {
    const inv = await api()
      .get(`/books/exports/invoices?entityId=${entityId}&from=2026-11-01&to=2026-12-31`)
      .expect(200);
    expect(inv.text.charCodeAt(0)).toBe(0xfeff);
    expect(inv.text.split('\r\n')[0]).toContain('Invoice No,Date,Due Date');
    expect(inv.text).toContain('INV/26-27/00003');
    for (const kind of ['payments', 'credit_notes', 'customers', 'items'])
      await api().get(`/books/exports/${kind}?entityId=${entityId}`).expect(200);
    const customers = await api().get(`/books/exports/customers?entityId=${entityId}`);
    expect(customers.text).toContain('Mail Me Stores');
    await api().get(`/books/exports/journals?entityId=${entityId}`).expect(422);
  });

  it('imports customers and items: preview saves nothing, bad rows block unless skipped', async () => {
    const template = await api().get('/books/imports/customers/template').expect(200);
    expect(template.text).toContain('Display Name,Company Name,GST Treatment');
    const csv = [
      'Display Name,GST Treatment,GSTIN,Email,State Code,Credit Limit',
      `Purplle,registered,${BUYER_DL},ap@purplle.example,7,"1,00,000"`,
      'Walk-in,wholesale,,not-an-email,,abc',
      'Nykaa Retail,consumer,,,,',
    ].join('\n');
    const preview = await api()
      .post('/books/imports/customers', { entityId, csv, commit: false })
      .expect(200);
    expect(preview.body).toMatchObject({ total: 3, valid: 1, invalid: 2, created: 0 });
    expect(preview.body.rows[1].row).toBe(3);
    // Each problem once, named by its CSV column.
    expect(preview.body.rows[1].problems).toEqual([
      'GST treatment "wholesale" is not one of registered, composition, unregistered, consumer, overseas, sez, deemed_export',
      'Credit limit "abc" is not an amount in rupees',
      'Email must be an email',
    ]);
    expect(preview.body.rows[2].problems.join(' ')).toContain('Nykaa Retail');
    const blocked = await api()
      .post('/books/imports/customers', { entityId, csv, commit: true })
      .expect(422);
    expect(blocked.body.errors[0]).toContain('2 of 3 rows have problems');
    const list = async () =>
      (await api().get(`/books/contacts?entityId=${entityId}&pageSize=100`)).body.items as Json[];
    expect((await list()).some((c) => c.displayName === 'Purplle')).toBe(false);

    const done = await api()
      .post('/books/imports/customers', { entityId, csv, commit: true, skipInvalid: true })
      .expect(200);
    expect(done.body.created).toBe(1);
    const purplle = (await list()).find((c) => c.displayName === 'Purplle')!;
    expect(purplle).toMatchObject({ creditLimitPaise: 1_00_000_00, source: 'import' });
    expect(purplle.billingAddress.stateCode).toBe('07');

    const items = await api()
      .post('/books/imports/items', {
        entityId,
        commit: true,
        csv: 'Name,Type,HSN/SAC,Tax Code,Selling Price\nToner,Goods,33049910,18%,"₹ 349.50"',
      })
      .expect(200);
    expect(items.body).toMatchObject({ created: 1, invalid: 0 });
    // Nested fields (the address) are checked too, by their column name.
    const nested = await api()
      .post('/books/imports/customers', {
        entityId,
        commit: false,
        csv: 'Display Name,GST Treatment,Pincode\nLong Pin,consumer,1234567890123',
      })
      .expect(200);
    expect(nested.body.rows[0].problems).toEqual([
      'Pincode must be shorter than or equal to 12 characters',
    ]);
    const missing = await api()
      .post('/books/imports/items', { entityId, commit: false, csv: 'SKU\nA1' })
      .expect(200);
    expect(missing.body.fileProblems).toEqual(['Missing column "Name"', 'Missing column "Type"']);
  });
});
