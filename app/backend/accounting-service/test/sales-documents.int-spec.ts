/**
 * Books B3d estimates, sales orders, delivery challans and recurring invoices against a real
 * PostgreSQL (docs/accounting/12-b3d-sales-documents.md). Same setup as invoices.int-spec.ts.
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
import { RecurringInvoicesService } from '../src/sales/recurring-invoices.service';
import { gstinCheckChar } from '../src/tax/gstin';

const url = process.env.BOOKS_IT_DATABASE_URL;
const suite = url ? describe : describe.skip;

const ORG_A = '0192f7a0-0000-7000-8000-0000000000a6';
const ORG_B = '0192f7a0-0000-7000-8000-0000000000b6';
const gstin = (body: string) => body + gstinCheckChar(body);
const OWN_MH = gstin('27AAACG1234K1Z');
const BUYER_DL = gstin('07AAPFU0939F1Z');

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

suite('Books estimates, sales orders, challans, recurring invoices (PostgreSQL)', () => {
  let app: INestApplication;
  let db: DataSource;
  let entityId: string;
  const id: Record<string, string> = {};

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
  const doc = (kind: string, body: object) =>
    api().post('/books/sales-documents', {
      entityId,
      kind,
      customerId: id.nykaa,
      documentDate: '2026-12-01',
      lines: [{ itemId: id.serum, quantity: 10 }],
      ...body,
    });
  const action = (docId: string, name: string, body: object = {}) =>
    api().post(`/books/sales-documents/${docId}/${name}`, body);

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
    await contact('retainer', {
      displayName: 'Retainer Client',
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
          salesPricePaise: 5_000_00,
          unit: 'pcs',
        })
        .expect(201)
    ).body.id;
  });

  afterAll(async () => app?.close());

  it('migration down and up again', async () => {
    const exists = async () =>
      (await db.query(`SELECT to_regclass('books.sales_documents') IS NOT NULL AS e`))[0]
        .e as boolean;
    for (let i = 0; i < BOOKS_MIGRATIONS.length && (await exists()); i++)
      await db.undoLastMigration();
    expect(await exists()).toBe(false);
    await db.runMigrations();
    expect(await exists()).toBe(true);
  });

  it('estimate: draft, sent, expired, accepted, converted to an invoice once', async () => {
    const draft = await doc('estimate', { expiryDate: '2026-12-05' }).expect(201);
    id.est1 = draft.body.id;
    expect(draft.body).toMatchObject({
      status: 'draft',
      documentNo: null,
      gstTreatment: 'b2b',
      placeOfSupply: '07',
      igstPaise: 9_000_00,
      totalPaise: 59_000_00,
      actions: ['edit', 'delete', 'issue'],
    });
    const sent = await action(id.est1, 'issue').expect(201);
    expect(sent.body).toMatchObject({ documentNo: 'EST/26-27/00001', status: 'sent' });
    // 2026-12-05 is in the past for the test clock (today is after it).
    expect(sent.body.displayStatus).toBe('expired');
    await action(id.est1, 'accept').expect(201);
    const invoice = await action(id.est1, 'convert-to-invoice', {
      invoiceDate: '2026-12-08',
    }).expect(201);
    expect(invoice.body).toMatchObject({
      status: 'draft',
      source: 'estimate',
      sourceDocumentId: id.est1,
      totalPaise: 59_000_00,
      referenceNo: 'EST/26-27/00001',
    });
    const after = await api().get(`/books/sales-documents/${id.est1}`).expect(200);
    expect(after.body).toMatchObject({
      status: 'converted',
      convertedInvoiceId: invoice.body.id,
      actions: [],
    });
    expect(after.body.invoices).toHaveLength(1);
    const again = await action(id.est1, 'convert-to-invoice').expect(422);
    expect(again.body.exceptionMessage).toContain('estimate.not_allowed');
  });

  it('estimate → sales order → invoiced in parts, with the overall discount shared', async () => {
    const est = await doc('estimate', { issue: true, overallDiscountPaise: 1_000_00 }).expect(201);
    const order = await action(est.body.id, 'convert-to-sales-order').expect(201);
    id.so = order.body.id;
    expect(order.body).toMatchObject({
      kind: 'sales_order',
      status: 'draft',
      sourceDocumentNo: 'EST/26-27/00002',
      overallDiscountPaise: 1_000_00,
      taxablePaise: 49_000_00,
    });
    const confirmed = await api()
      .patch(`/books/sales-documents/${id.so}`, {
        version: order.body.version,
        referenceNo: 'PO-4521',
        expectedDate: '2026-12-20',
      })
      .expect(200);
    expect(confirmed.body.referenceNo).toBe('PO-4521');
    const open = await action(id.so, 'issue').expect(201);
    expect(open.body).toMatchObject({ documentNo: 'SO/26-27/00001', displayStatus: 'confirmed' });
    const lineId = open.body.lines[0].id;

    const part = await action(id.so, 'convert-to-invoice', {
      invoiceDate: '2026-12-09',
      lines: [{ lineId, quantity: 6 }],
      post: true,
    }).expect(201);
    expect(part.body).toMatchObject({
      status: 'posted',
      source: 'sales_order',
      referenceNo: 'PO-4521',
      taxablePaise: 29_400_00, // 6/10 of 49,000 (discount shared by quantity)
    });
    expect(part.body.lines[0]).toMatchObject({ quantity: 6, sourceLineId: lineId });

    const progress = await api().get(`/books/sales-documents/${id.so}`).expect(200);
    expect(progress.body).toMatchObject({
      displayStatus: 'partially_invoiced',
      actions: ['convert_to_invoice', 'close'],
    });
    expect(progress.body.lines[0].invoicedQuantity).toBe(6);

    const tooMuch = await action(id.so, 'convert-to-invoice', {
      lines: [{ lineId, quantity: 5 }],
    }).expect(422);
    expect(tooMuch.body.errors).toEqual(['Line 1: only 4 left to invoice, not 5']);
    await api()
      .patch(`/books/sales-documents/${id.so}`, { version: progress.body.version, terms: 'x' })
      .expect(422);

    // The rest as a draft; editing it beyond the order is refused, within it is fine.
    const rest = await action(id.so, 'convert-to-invoice', { invoiceDate: '2026-12-10' }).expect(
      201,
    );
    expect(rest.body.lines[0]).toMatchObject({ quantity: 4 });
    const over = await api()
      .patch(`/books/invoices/${rest.body.id}`, {
        version: rest.body.version,
        lines: [{ ...rest.body.lines[0], id: undefined, quantity: 5 }].map(lineInput),
      })
      .expect(422);
    expect(over.body.errors).toEqual(['Line 1 of the order: 4 left to invoice, not 5']);
    const fixed = await api()
      .patch(`/books/invoices/${rest.body.id}`, {
        version: rest.body.version,
        lines: [lineInput({ ...rest.body.lines[0], quantity: 3 })],
      })
      .expect(200);
    expect(fixed.body.lines[0]).toMatchObject({ quantity: 3, sourceLineId: lineId });
    expect((await api().get(`/books/sales-documents/${id.so}`)).body.displayStatus).toBe(
      'partially_invoiced',
    );

    // Voiding the posted part frees its quantity again.
    await api().post(`/books/invoices/${part.body.id}/void`, { reason: 'Wrong rate' }).expect(201);
    const freed = await api().get(`/books/sales-documents/${id.so}`).expect(200);
    expect(freed.body.lines[0].invoicedQuantity).toBe(3);

    // A manual invoice cannot claim an order line.
    const bogus = await api()
      .post('/books/invoices', {
        entityId,
        customerId: id.nykaa,
        invoiceDate: '2026-12-10',
        lines: [{ itemId: id.serum, quantity: 1, sourceLineId: lineId }],
      })
      .expect(422);
    expect(bogus.body.errors).toEqual([
      'A line is linked to a document this invoice was not made from',
    ]);

    await action(id.so, 'close', { note: 'Customer took 3 only' }).expect(201);
    const closed = await api().get(`/books/sales-documents/${id.so}`).expect(200);
    expect(closed.body).toMatchObject({ displayStatus: 'closed', actions: ['reopen'] });
  });

  it('delivery challan: needs a type, issued, returned; another one invoiced in full', async () => {
    const noType = await doc('challan', {}).expect(422);
    expect(noType.body.errors).toEqual(['Choose the challan type']);
    const dc = await doc('challan', { challanType: 'supply_on_approval', issue: true }).expect(201);
    expect(dc.body).toMatchObject({
      documentNo: 'DC/26-27/00001',
      displayStatus: 'delivered',
      challanType: 'supply_on_approval',
    });
    const returned = await action(dc.body.id, 'mark-returned', { note: 'Not approved' }).expect(
      201,
    );
    expect(returned.body).toMatchObject({ status: 'returned', statusNote: 'Not approved' });

    const kept = await doc('challan', { challanType: 'supply_on_approval', issue: true }).expect(
      201,
    );
    const invoice = await action(kept.body.id, 'convert-to-invoice', {
      invoiceDate: '2026-12-10',
    }).expect(201);
    expect(invoice.body).toMatchObject({ source: 'challan', taxablePaise: 50_000_00 });
    const done = await api().get(`/books/sales-documents/${kept.body.id}`).expect(200);
    expect(done.body).toMatchObject({ displayStatus: 'invoiced', actions: [] });

    const list = await api()
      .get(`/books/sales-documents?entityId=${entityId}&kind=challan`)
      .expect(200);
    expect(list.body.counts).toMatchObject({ all: 2, returned: 1, invoiced: 1 });
    const tab = await api()
      .get(`/books/sales-documents?entityId=${entityId}&kind=challan&status=invoiced`)
      .expect(200);
    expect(tab.body.items.map((d: Json) => d.documentNo)).toEqual(['DC/26-27/00002']);
  });

  it('recurring invoice: catches up missed months, never twice, and stops cleanly', async () => {
    const created = await api()
      .post('/books/recurring-invoices', {
        entityId,
        name: 'Monthly retainer',
        customerId: id.retainer,
        frequency: 'monthly',
        startDate: '2026-10-01',
        endDate: '2027-01-31',
        action: 'post',
        lines: [
          {
            description: 'Retainer',
            quantity: 1,
            unitPricePaise: 25_000_00,
            taxCode: 'GST18',
            isService: true,
            hsnSac: '998311',
          },
        ],
      })
      .expect(201);
    id.rec = created.body.id;
    expect(created.body).toMatchObject({
      status: 'active',
      nextRunDate: '2026-10-01',
      totalPaise: 29_500_00,
    });

    const runner = app.get(RecurringInvoicesService);
    expect(await runner.runDueAll('2026-12-10')).toEqual({
      profiles: 1,
      posted: 3,
      drafts: 0,
      failed: 0,
    });
    expect(await runner.runDueAll('2026-12-10')).toEqual({
      profiles: 0,
      posted: 0,
      drafts: 0,
      failed: 0,
    });
    const view = await api().get(`/books/recurring-invoices/${id.rec}`).expect(200);
    expect(view.body).toMatchObject({
      runsCount: 3,
      lastRunDate: '2026-12-01',
      nextRunDate: '2027-01-01',
      lastError: null,
    });
    expect(view.body.invoices.map((i: Json) => [i.invoiceDate, i.status])).toEqual([
      ['2026-12-01', 'posted'],
      ['2026-11-01', 'posted'],
      ['2026-10-01', 'posted'],
    ]);
    const inv = await api().get(`/books/invoices/${view.body.invoices[0].id}`).expect(200);
    expect(inv.body).toMatchObject({ source: 'recurring', recurringProfileId: id.rec });

    // The last run ends the schedule.
    expect((await runner.runDueAll('2027-01-15')).posted).toBe(1);
    const ended = await api().get(`/books/recurring-invoices/${id.rec}`).expect(200);
    expect(ended.body).toMatchObject({ status: 'ended', nextRunDate: null });
    await api().delete(`/books/recurring-invoices/${id.rec}`).expect(422);
  });

  it('recurring invoice: a refused run waits; pause skips; stop ends', async () => {
    const created = await api()
      .post('/books/recurring-invoices', {
        entityId,
        name: 'Weekly samples',
        customerId: id.nykaa,
        frequency: 'weekly',
        startDate: '2026-12-01',
        lines: [{ itemId: id.serum, quantity: 1 }],
      })
      .expect(201);
    const rid = created.body.id;
    const contact = await api().get(`/books/contacts/${id.nykaa}`).expect(200);
    await api()
      .patch(`/books/contacts/${id.nykaa}`, { version: contact.body.version, isActive: false })
      .expect(200);
    const runner = app.get(RecurringInvoicesService);
    expect((await runner.runDueAll('2026-12-10')).failed).toBe(1);
    const failed = await api().get(`/books/recurring-invoices/${rid}`).expect(200);
    expect(failed.body).toMatchObject({ runsCount: 0, nextRunDate: '2026-12-01' });
    expect(failed.body.lastError).toContain('Nykaa Retail is inactive');

    const back = await api().get(`/books/contacts/${id.nykaa}`).expect(200);
    await api()
      .patch(`/books/contacts/${id.nykaa}`, { version: back.body.version, isActive: true })
      .expect(200);
    await api().post(`/books/recurring-invoices/${rid}/pause`).expect(201);
    const resumed = await api().post(`/books/recurring-invoices/${rid}/resume`).expect(201);
    expect(resumed.body.nextRunDate >= '2026-12-10').toBe(true);
    const stopped = await api().post(`/books/recurring-invoices/${rid}/stop`).expect(201);
    expect(stopped.body.status).toBe('ended');
    await api().delete(`/books/recurring-invoices/${rid}`).expect(204);
  });

  it('keeps each organisation’s documents apart', async () => {
    await api(ORG_B).get(`/books/sales-documents/${id.so}`).expect(404);
    await api(ORG_B).get(`/books/recurring-invoices/${id.rec}`).expect(404);
  });
});

/** A returned invoice line back to what PATCH accepts. */
function lineInput(l: Json): Json {
  return {
    itemId: l.itemId ?? undefined,
    description: l.description ?? undefined,
    hsnSac: l.hsnSac ?? undefined,
    isService: l.isService,
    quantity: l.quantity,
    unit: l.unit ?? undefined,
    unitPricePaise: l.unitPricePaise,
    discountPaise: l.discountPaise,
    taxCode: l.taxCode,
    accountId: l.accountId,
    sourceLineId: l.sourceLineId ?? undefined,
  };
}
