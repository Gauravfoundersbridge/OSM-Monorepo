/**
 * Books B3a contacts and items against a real PostgreSQL (docs/accounting/06-b3a-contacts-items.md).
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

const ORG_A = '0192f7a0-0000-7000-8000-0000000000a3';
const ORG_B = '0192f7a0-0000-7000-8000-0000000000b3';
const gstin = (body: string) => body + gstinCheckChar(body);
const BUYER_KA = gstin('29AAPFU0939F1Z');
const BUYER_DL = gstin('07AAPFU0939F1Z');

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

suite('Books contacts and items (PostgreSQL)', () => {
  let app: INestApplication;
  let db: DataSource;
  let entityId: string;
  const accountId: Record<string, string> = {};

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
    for (const a of accounts.body as Json[]) accountId[a.code] = a.id;
  });

  afterAll(async () => app?.close());

  describe('contacts', () => {
    let customerId: string;

    it('creates a registered customer: PAN and place of supply come from the GSTIN', async () => {
      const res = await api()
        .post('/books/contacts', {
          entityId,
          displayName: 'Nykaa Retail',
          companyName: 'Nykaa E-Retail Pvt Ltd',
          gstTreatment: 'registered',
          gstin: BUYER_KA.toLowerCase(),
          email: 'ap@nykaa.example',
          billingAddress: {
            line1: '1 MG Road',
            city: 'Bengaluru',
            stateCode: '29',
            pincode: '560001',
          },
          paymentTermsDays: 30,
          creditLimitPaise: 5_00_000_00,
          contactPersons: [{ name: 'Asha', email: 'asha@nykaa.example', isPrimary: true }],
          externalRefs: { 'oms.customerId': 'c_101' },
        })
        .expect(201);
      customerId = res.body.id;
      expect(res.body).toMatchObject({
        isCustomer: true,
        isVendor: false,
        gstin: BUYER_KA,
        pan: 'AAPFU0939F',
        placeOfSupply: '29',
        creditLimitPaise: 5_00_000_00,
        source: 'manual',
        version: 1,
      });
      await api()
        .post('/books/contacts', {
          entityId,
          displayName: 'nykaa retail',
          gstTreatment: 'consumer',
        })
        .expect(409);
    });

    it('lists every problem of a bad contact at once', async () => {
      const res = await api()
        .post('/books/contacts', {
          entityId,
          displayName: 'Bad Co',
          gstTreatment: 'registered',
          pan: 'AAACG1234',
          billingAddress: { stateCode: '99' },
        })
        .expect(422);
      expect(res.body.errors).toEqual([
        'GSTIN is needed for this GST treatment',
        'PAN must look like ABCDE1234F',
        'Billing address: 99 is not a GST state code',
      ]);
      expect(res.body.exceptionMessage).toMatch(/^contact.invalid: /);
    });

    it('vendors: deductee type from PAN, payable account must be a payable', async () => {
      const vendor = await api()
        .post('/books/contacts', {
          entityId,
          displayName: 'Ravi Logistics',
          isVendor: true,
          gstTreatment: 'unregistered',
          pan: 'ABCPR1234K',
          tdsSection: '194C',
          msmeType: 'micro',
          udyamNumber: 'UDYAM-MH-01-0001234',
          billingAddress: { stateCode: '27' },
        })
        .expect(201);
      expect(vendor.body).toMatchObject({
        isCustomer: false,
        isVendor: true,
        deducteeKind: 'individual_huf',
        placeOfSupply: '27',
      });
      const bad = await api()
        .patch(`/books/contacts/${vendor.body.id}`, {
          version: vendor.body.version,
          payableAccountId: accountId['1100'],
        })
        .expect(422);
      expect(bad.body.errors[0]).toMatch(/Payable account must be of type accounts_payable/);
    });

    it('filters by role, search and another module’s id', async () => {
      await api()
        .post('/books/contacts', {
          entityId,
          displayName: 'Walk-in Customer',
          gstTreatment: 'consumer',
        })
        .expect(201);
      const customers = await api().get(`/books/contacts?entityId=${entityId}&kind=customer`);
      expect((customers.body.items as Json[]).map((c) => c.displayName)).toEqual([
        'Nykaa Retail',
        'Walk-in Customer',
      ]);
      const vendors = await api().get(`/books/contacts?entityId=${entityId}&kind=vendor`);
      expect(vendors.body.total).toBe(1);
      const search = await api().get(`/books/contacts?entityId=${entityId}&search=AAPFU`);
      expect(search.body.items[0].id).toBe(customerId);
      const linked = await api().get(
        `/books/contacts?entityId=${entityId}&externalRef=oms.customerId:c_101`,
      );
      expect(linked.body.items.map((c: Json) => c.id)).toEqual([customerId]);
      const page = await api().get(`/books/contacts?entityId=${entityId}&pageSize=1&page=2`);
      expect(page.body).toMatchObject({ total: 3, page: 2, pageSize: 1 });
    });

    it('updates with the version; a GSTIN change moves the place of supply', async () => {
      const current = await api().get(`/books/contacts/${customerId}`).expect(200);
      const updated = await api()
        .patch(`/books/contacts/${customerId}`, { version: current.body.version, gstin: BUYER_DL })
        .expect(200);
      expect(updated.body).toMatchObject({ gstin: BUYER_DL, placeOfSupply: '07', version: 2 });
      await api().patch(`/books/contacts/${customerId}`, { version: 1, phone: '999' }).expect(409);
    });

    it('cannot delete a contact with transactions; can deactivate it', async () => {
      await api()
        .post('/books/journals', {
          entityId,
          journalDate: '2026-04-10',
          narration: 'Advance from Nykaa',
          post: true,
          lines: [
            { accountId: accountId['1100'], debitPaise: 1000, creditPaise: 0 },
            { accountId: accountId['3000'], debitPaise: 0, creditPaise: 1000, partyId: customerId },
          ],
        })
        .expect(201);
      const res = await api().delete(`/books/contacts/${customerId}`).expect(422);
      expect(res.body.exceptionMessage).toMatch(/contact.in_use/);
      const current = await api().get(`/books/contacts/${customerId}`);
      await api()
        .patch(`/books/contacts/${customerId}`, { version: current.body.version, isActive: false })
        .expect(200);
      const walkIn = await api().get(`/books/contacts?entityId=${entityId}&search=Walk-in`);
      await api().delete(`/books/contacts/${walkIn.body.items[0].id}`).expect(204);
    });
  });

  describe('items', () => {
    it('goods: default sales account and a known tax code', async () => {
      const res = await api()
        .post('/books/items', {
          entityId,
          itemType: 'goods',
          name: 'Vitamin C Face Serum 30ml',
          sku: 'GL-SER-30',
          unit: 'pcs',
          hsnSac: '33049910',
          taxCode: 'gst18',
          salesPricePaise: 49900,
          isPurchasable: true,
          purchasePricePaise: 18000,
          externalRefs: { 'wms.skuId': 'sku_9' },
        })
        .expect(201);
      expect(res.body).toMatchObject({
        taxCode: 'GST18',
        salesAccountId: accountId['4000'],
        purchaseAccountId: accountId['5000'],
        isSellable: true,
        isPurchasable: true,
      });
      await api()
        .post('/books/items', { entityId, itemType: 'goods', name: 'Other', sku: 'gl-ser-30' })
        .expect(409);
    });

    it('refuses wrong codes, unknown taxes and wrong accounts, all at once', async () => {
      const res = await api()
        .post('/books/items', {
          entityId,
          itemType: 'service',
          name: 'Shipping',
          hsnSac: '3304',
          taxCode: 'GST99',
          salesAccountId: accountId['6710'],
        })
        .expect(422);
      expect(res.body.errors).toEqual([
        'Services use a SAC code, which starts with 99',
        'Sales account must be an income account',
        'Tax GST99 is not an active tax of this company',
      ]);
    });

    it('services, filters, update with version and delete', async () => {
      const shipping = await api()
        .post('/books/items', {
          entityId,
          itemType: 'service',
          name: 'Shipping charges',
          hsnSac: '996812',
          taxCode: 'GST18',
        })
        .expect(201);
      expect(shipping.body.itemType).toBe('service');
      const services = await api().get(`/books/items?entityId=${entityId}&itemType=service`);
      expect(services.body.total).toBe(1);
      const forPurchases = await api().get(`/books/items?entityId=${entityId}&use=purchases`);
      expect(forPurchases.body.items.map((i: Json) => i.name)).toEqual([
        'Vitamin C Face Serum 30ml',
      ]);
      const bySku = await api().get(`/books/items?entityId=${entityId}&search=ser-30`);
      expect(bySku.body.total).toBe(1);
      const linked = await api().get(
        `/books/items?entityId=${entityId}&externalRef=wms.skuId:sku_9`,
      );
      expect(linked.body.total).toBe(1);

      const updated = await api()
        .patch(`/books/items/${shipping.body.id}`, {
          version: shipping.body.version,
          salesPricePaise: 5000,
          isActive: false,
        })
        .expect(200);
      expect(updated.body).toMatchObject({ salesPricePaise: 5000, isActive: false, version: 2 });
      await api()
        .patch(`/books/items/${shipping.body.id}`, { version: 1, salesPricePaise: 1 })
        .expect(409);
      await api().delete(`/books/items/${shipping.body.id}`).expect(204);
    });
  });

  it('keeps each organisation’s contacts and items apart', async () => {
    const other = await api(ORG_B).get(`/books/contacts?entityId=${entityId}`).expect(200);
    expect(other.body.total).toBe(0);
    const [{ count }] = await db.query(`SELECT count(*)::int AS count FROM books.contacts`);
    expect(count).toBe(0); // no organisation context: row-level security shows nothing
  });

  it('migration down and up again', async () => {
    // Undo later phases' migrations too, down to and including contacts and items.
    const exists = async () =>
      (await db.query(`SELECT to_regclass('books.items') IS NOT NULL AS e`))[0].e as boolean;
    for (let i = 0; i < BOOKS_MIGRATIONS.length && (await exists()); i++)
      await db.undoLastMigration();
    expect(await exists()).toBe(false);
    await db.runMigrations();
    expect(await exists()).toBe(true);
  });
});
