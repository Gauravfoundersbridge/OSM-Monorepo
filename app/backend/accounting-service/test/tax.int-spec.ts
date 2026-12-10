/**
 * Books B2 tax engine against a real PostgreSQL (docs/accounting/04-b2-tax.md).
 * Same setup as books.int-spec.ts: needs BOOKS_IT_DATABASE_URL and a role without
 * superuser/BYPASSRLS; the books schema is dropped and migrated from zero.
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

const ORG_A = '0192f7a0-0000-7000-8000-0000000000a2';
const ORG_B = '0192f7a0-0000-7000-8000-0000000000b2';
const gstin = (body: string) => body + gstinCheckChar(body);
const OWN_MH = gstin('27AAACG1234K1Z');
const OWN_KA = gstin('29AAACG1234K1Z');
const BUYER_DL = gstin('07AAPFU0939F1Z');

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

suite('Books tax engine (PostgreSQL)', () => {
  let app: INestApplication;
  let db: DataSource;
  let entityId: string;
  let mhId: string;

  const api = (org = ORG_A) => ({
    get: (path: string) => request(app.getHttpServer()).get(path).set('x-organisation-id', org),
    post: (path: string, body: object = {}) =>
      request(app.getHttpServer())
        .post(path)
        .set('x-organisation-id', org)
        .set('x-user-id', 'it')
        .send(body),
    put: (path: string, body: object) =>
      request(app.getHttpServer()).put(path).set('x-organisation-id', org).send(body),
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

    const res = await api()
      .post('/books/entities', {
        name: 'Glow Labs',
        legalName: 'Glow Labs Private Limited',
        pan: 'AAACG1234K',
        stateCode: '27',
        booksBeginDate: '2026-04-01',
      })
      .expect(201);
    entityId = res.body.id;
  });

  afterAll(async () => app?.close());

  it('new companies get the standard GST rates', async () => {
    const res = await api().get(`/books/taxes?entityId=${entityId}`).expect(200);
    expect((res.body as Json[]).map((r) => r.code)).toEqual(
      expect.arrayContaining(['GST0', 'GST5', 'GST18', 'GST40', 'EXEMPT', 'NIL', 'NONGST']),
    );
  });

  it('adds GST registrations: GSTIN checked against the company PAN; first one is primary', async () => {
    const bad = await api()
      .post('/books/gst/registrations', { entityId, gstin: BUYER_DL, effectiveFrom: '2026-04-01' })
      .expect(422);
    expect(bad.body.exceptionMessage).toMatch(/gst.gstin_invalid/);
    await api()
      .post('/books/gst/registrations', {
        entityId,
        gstin: OWN_MH.slice(0, 14) + 'A',
        effectiveFrom: '2026-04-01',
      })
      .expect(422);

    const mh = await api()
      .post('/books/gst/registrations', {
        entityId,
        gstin: OWN_MH.toLowerCase(),
        effectiveFrom: '2026-04-01',
        einvoiceFrom: '2026-10-01',
        lutNumber: 'AD270426000123',
        lutValidFrom: '2026-04-01',
        lutValidTo: '2027-03-31',
      })
      .expect(201);
    mhId = mh.body.id;
    expect(mh.body).toMatchObject({
      gstin: OWN_MH,
      stateCode: '27',
      isPrimary: true,
      tradeName: 'Glow Labs',
    });
    const ka = await api()
      .post('/books/gst/registrations', { entityId, gstin: OWN_KA, effectiveFrom: '2026-06-01' })
      .expect(201);
    expect(ka.body.isPrimary).toBe(false);
    await api()
      .post('/books/gst/registrations', { entityId, gstin: OWN_KA, effectiveFrom: '2026-06-01' })
      .expect(409);

    await api().put(`/books/gst/registrations/${ka.body.id}`, { isPrimary: true }).expect(200);
    const list = await api().get(`/books/gst/registrations?entityId=${entityId}`).expect(200);
    expect((list.body as Json[]).map((r) => [r.stateCode, r.isPrimary])).toEqual([
      ['29', true],
      ['27', false],
    ]);
    await api().put(`/books/gst/registrations/${mhId}`, { isPrimary: true }).expect(200);
    await api().put(`/books/gst/registrations/${mhId}`, { lutValidTo: '2026-01-01' }).expect(422);
  });

  it('computes GST on a sale with the entity’s accounts', async () => {
    const res = await api()
      .post('/books/gst/compute', {
        entityId,
        date: '2026-12-09',
        direction: 'sale',
        treatment: 'b2b',
        counterpartyGstin: BUYER_DL,
        lines: [
          {
            description: 'Face serum',
            hsnSac: '3304',
            quantity: 10,
            unitPricePaise: 49900,
            taxCode: 'GST18',
          },
          {
            description: 'Shipping',
            hsnSac: '996812',
            isService: true,
            taxableValuePaise: 10000,
            taxCode: 'GST18',
          },
        ],
      })
      .expect(201);
    expect(res.body).toMatchObject({
      ok: true,
      supplyType: 'inter',
      placeOfSupply: '07',
      gstr1Table: '4A',
      einvoiceRequired: true,
      registration: { gstin: OWN_MH },
    });
    expect(res.body.totals).toMatchObject({
      taxablePaise: 509000,
      igstPaise: 91620,
      totalPaise: 600600,
    });
    expect(res.body.accounts).toEqual([
      expect.objectContaining({ systemKey: 'output_gst.igst', name: 'Output IGST' }),
      expect.objectContaining({ systemKey: 'round_off' }),
    ]);
  });

  it('a rate change applies from its date; older documents keep the old rate', async () => {
    const rates = await api().get(`/books/taxes?entityId=${entityId}`).expect(200);
    const gst12 = (rates.body as Json[]).find((r) => r.code === 'GST12') as Json;
    await api()
      .post(`/books/taxes/${gst12.id}/revise`, { effectiveFrom: '2026-12-01', rateBp: 500 })
      .expect(201);
    await api()
      .post(`/books/taxes/${gst12.id}/revise`, { effectiveFrom: '2027-01-01', rateBp: 500 })
      .expect(422);
    const compute = (date: string) =>
      api().post('/books/gst/compute', {
        entityId,
        date,
        direction: 'sale',
        treatment: 'b2c',
        lines: [{ taxableValuePaise: 100000, taxCode: 'GST12' }],
      });
    expect((await compute('2026-11-30')).body.totals.taxPaise).toBe(12000);
    expect((await compute('2026-12-01')).body.totals.taxPaise).toBe(5000);
    const history = await api().get(`/books/taxes?entityId=${entityId}&all=true`).expect(200);
    expect(
      (history.body as Json[]).filter((r) => r.code === 'GST12').map((r) => r.effectiveTo),
    ).toEqual([null, '2026-11-30']);
    await api()
      .post('/books/taxes', {
        entityId,
        code: 'EXEMPT2',
        name: 'x',
        kind: 'exempt',
        rateBp: 500,
        effectiveFrom: '2026-04-01',
      })
      .expect(422);
    await api()
      .post('/books/gst/compute', {
        entityId,
        date: '2026-12-09',
        direction: 'sale',
        treatment: 'b2c',
        lines: [{ taxableValuePaise: 1, taxCode: 'GST99' }],
      })
      .expect(422);
  });

  it('records TDS: below the limit counts, crossing it deducts on the earlier bills too', async () => {
    const bill = (amountPaise: number, date: string, extra: object = {}) =>
      api().post('/books/tds/deductions', {
        entityId,
        deducteeName: 'Ravi Logistics',
        pan: 'ABCPR1234K',
        deducteeKind: 'individual_huf',
        section: '194C',
        date,
        amountPaise,
        sourceKind: 'bill',
        ...extra,
      });
    expect((await bill(25_000_00, '2026-05-10').expect(201)).body).toMatchObject({
      tdsPaise: 0,
      reason: 'below_threshold',
      fy: '2026-27',
      quarter: 1,
    });
    expect((await bill(28_000_00, '2026-07-10').expect(201)).body.tdsPaise).toBe(0);
    const preview = await api()
      .post('/books/tds/compute', {
        entityId,
        deducteeName: 'Ravi Logistics',
        pan: 'ABCPR1234K',
        deducteeKind: 'individual_huf',
        section: '194C',
        date: '2026-09-01',
        amountPaise: 50_000_00,
      })
      .expect(201);
    expect(preview.body).toMatchObject({
      taxableBasePaise: 1_03_000_00,
      catchUpPaise: 53_000_00,
      tdsPaise: 1_030_00,
      dueDate: '2026-10-07',
    });
    expect((await bill(50_000_00, '2026-09-01').expect(201)).body.tdsPaise).toBe(1_030_00);
    expect((await bill(10_000_00, '2026-10-01').expect(201)).body.tdsPaise).toBe(100_00);
    await bill(10_000_00, '2026-10-02', { deducteeKind: 'company' }).expect(422); // PAN says individual

    const register = await api()
      .get(`/books/tds/deductions?entityId=${entityId}&fy=2026-27`)
      .expect(200);
    expect(register.body).toMatchObject({
      total: 4,
      totals: { basePaise: 1_13_000_00, tdsPaise: 1_130_00 },
    });
    const thresholds = await api()
      .get(`/books/tds/thresholds?entityId=${entityId}&fy=2026-27`)
      .expect(200);
    expect(thresholds.body).toEqual([
      expect.objectContaining({
        section: '194C',
        deducteeName: 'Ravi Logistics',
        deductions: 4,
        basePaise: 1_13_000_00,
        status: 'crossed',
        limitPaise: 1_00_000_00,
      }),
    ]);

    const last = register.body.items[0];
    await api()
      .post(`/books/tds/deductions/${last.id}/reverse`, { reason: 'Bill cancelled' })
      .expect(201);
    await api().post(`/books/tds/deductions/${last.id}/reverse`, { reason: 'again' }).expect(422);
  });

  it('applies a lower deduction certificate up to its limit', async () => {
    const cert = await api()
      .post('/books/tds/certificates', {
        entityId,
        deducteeName: 'Mehta & Co',
        pan: 'AABFM1234C',
        section: '194J(b)',
        certificateNo: 'LDC/2026/001',
        rateBp: 200,
        limitPaise: 1_00_000_00,
        validFrom: '2026-04-01',
        validTo: '2027-03-31',
      })
      .expect(201);
    const fee = (amountPaise: number) =>
      api()
        .post('/books/tds/deductions', {
          entityId,
          deducteeName: 'Mehta & Co',
          pan: 'AABFM1234C',
          deducteeKind: 'firm',
          section: '194J(b)',
          date: '2026-11-15',
          amountPaise,
        })
        .expect(201);
    expect((await fee(80_000_00)).body).toMatchObject({
      reason: 'lower_certificate',
      tdsPaise: 1_600_00,
      rateBp: 200,
    });
    expect((await fee(50_000_00)).body.tdsPaise).toBe(400_00 + 3_000_00); // 20k at 2%, 30k at 10%
    const certs = await api().get(`/books/tds/certificates?entityId=${entityId}`).expect(200);
    expect(certs.body[0]).toMatchObject({
      id: cert.body.id,
      usedPaise: 1_00_000_00,
      remainingPaise: 0,
    });
    await api()
      .put(`/books/tds/certificates/${cert.body.id}`, { limitPaise: 50_000_00 })
      .expect(422);
  });

  it('keeps TDS settings per company and refuses deductions when TDS is off', async () => {
    await api()
      .put('/books/tds/settings', { entityId, tan: 'MUMG12345B', tdsEnabled: false })
      .expect(200);
    expect(
      (await api().get(`/books/tds/settings?entityId=${entityId}`).expect(200)).body,
    ).toMatchObject({ tan: 'MUMG12345B', tdsEnabled: false });
    await api()
      .post('/books/tds/deductions', {
        entityId,
        deducteeName: 'X',
        deducteeKind: 'company',
        section: '194C',
        date: '2026-11-15',
        amountPaise: 100,
      })
      .expect(422);
    await api().put('/books/tds/settings', { entityId, tdsEnabled: true }).expect(200);
  });

  it('keeps each organisation’s tax data apart', async () => {
    await api(ORG_B).get(`/books/gst/registrations?entityId=${entityId}`).expect(404);
    await api(ORG_B).get(`/books/gst/registrations/${mhId}`).expect(404);
    const [{ count }] = await db.query(`SELECT count(*)::int AS count FROM books.tds_deductions`);
    expect(count).toBe(0); // no organisation context set: row-level security shows nothing
  });

  it('migration down and up again', async () => {
    // Undo later phases' migrations too, down to and including the tax engine's.
    const exists = async () =>
      (await db.query(`SELECT to_regclass('books.tax_rates') IS NOT NULL AS e`))[0].e as boolean;
    for (let i = 0; i < BOOKS_MIGRATIONS.length && (await exists()); i++)
      await db.undoLastMigration();
    expect(await exists()).toBe(false);
    await db.runMigrations();
    expect(await exists()).toBe(true);
  });
});
