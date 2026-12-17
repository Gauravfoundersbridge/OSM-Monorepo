/**
 * Books B8c against a real PostgreSQL (docs/accounting/28-b8c-audit.md): the auditor pack
 * (every report of the year as Excel in one ZIP, contents with checks, warnings) and
 * auditor access (read-only, the year under audit only). Spec 3 acceptance scenario 17
 * (an auditor sees only the audited year). Same company as b8a.int-spec.ts; auditor
 * headers work because AUTH_DISABLED is on, as in local development.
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
import { inflateRawSync } from 'zlib';
import { PACK_ITEMS } from '../src/audit/audit-rules';
import { gstinCheckChar } from '../src/tax/gstin';

const url = process.env.BOOKS_IT_DATABASE_URL;
const suite = url ? describe : describe.skip;

const ORG = '0192f7a0-0000-7000-8000-0000000000c8';
const gstin = (body: string) => body + gstinCheckChar(body);
const OWN_MH = gstin('27AAACG1234K1Z');
const ACME = gstin('27AAACA1234C1Z');
const PACK_MH = gstin('27AABCP1234K1Z');

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

suite('Books B8c: auditor pack and auditor access (PostgreSQL)', () => {
  let app: INestApplication;
  let db: DataSource;
  let entityId: string;
  const id: Record<string, string> = {};
  const account: Record<string, string> = {};

  const asAuditor = (path: string, user = 'ca@firm.in', method: 'get' | 'post' = 'get') => {
    const server = request(app.getHttpServer());
    return server[method](path)
      .set('x-organisation-id', ORG)
      .set('x-user-id', user)
      .set('x-user-role', 'auditor');
  };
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
    process.env.AUTH_DISABLED = 'true';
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

  afterAll(async () => {
    delete process.env.AUTH_DISABLED;
    await app?.close();
  });

  const FY = { from: '2025-04-01', to: '2026-03-31' };

  /** File names and contents of a ZIP made by Books. */
  const unzip = (buffer: Buffer) => {
    const out = new Map<string, Buffer>();
    let offset = 0;
    while (buffer.readUInt32LE(offset) === 0x04034b50) {
      const size = buffer.readUInt32LE(offset + 18);
      const nameLength = buffer.readUInt16LE(offset + 26);
      const name = buffer.subarray(offset + 30, offset + 30 + nameLength).toString('utf8');
      const start = offset + 30 + nameLength;
      out.set(name, inflateRawSync(buffer.subarray(start, start + size)));
      offset = start + size;
    }
    return out;
  };
  const binary = (r: request.Test) =>
    r.buffer(true).parse((res, done) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => done(null, Buffer.concat(chunks)));
    });

  it('migration down and up again', async () => {
    const exists = async () =>
      (await db.query(`SELECT to_regclass('books.auditor_packs') IS NOT NULL AS e`))[0]
        .e as boolean;
    expect(await exists()).toBe(true);
    // Later migrations are undone first, until B8c's own tables go.
    for (let i = 0; i < BOOKS_MIGRATIONS.length && (await exists()); i++)
      await db.undoLastMigration();
    expect(await exists()).toBe(false);
    await db.runMigrations();
    expect(await exists()).toBe(true);
  });

  it('builds the pack for a year: every report, contents with checks, warnings', async () => {
    const pack = await ok(
      call('post', '/books/audit/packs', { entityId, yearContaining: '2025-10-10' }),
    );
    expect(pack).toMatchObject({ yearFrom: '2025-04-01', yearTo: '2026-03-31' });
    expect(pack.fileName).toBe('Auditor pack - Glow Labs Private Limited - FY 2025-26.zip');
    expect(pack.contents).toHaveLength(PACK_ITEMS.length);
    expect((pack.contents as Json[]).filter((c) => c.error)).toEqual([]);
    expect((pack.contents as Json[]).flatMap((c) => c.checks).filter((c: Json) => !c.ok)).toEqual(
      [],
    );
    expect(pack.warnings).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^12 of the year's 12 months are not locked/),
        expect.stringMatching(/^HDFC Current is reconciled for no month yet/),
      ]),
    );
    expect(pack.content).toBeUndefined();
    const file = await binary(call('get', `/books/audit/packs/${pack.id}/file`));
    expect(file.status).toBe(200);
    expect(file.headers['content-type']).toBe('application/zip');
    const files = unzip(file.body as Buffer);
    expect([...files.keys()]).toEqual([
      '00 Contents.xlsx',
      ...PACK_ITEMS.map((i) => `${i.file}.xlsx`),
    ]);
    // Each is itself a ZIP (an Excel file); the trial balance carries last year's sale.
    const tb = unzip(files.get('01 Trial Balance.xlsx')!);
    expect(tb.get('xl/worksheets/sheet1.xml')!.toString()).toContain('<v>100000</v>');
    const list = await ok(call('get', `/books/audit/packs?entityId=${entityId}`), 200);
    expect(list).toHaveLength(1);
    id.pack = pack.id;
  });

  it('gives an auditor read-only access to the year under audit', async () => {
    // No engagement yet: nothing.
    expect(
      (await asAuditor(`/books/reports/run/profit_and_loss?entityId=${entityId}`)).status,
    ).toBe(403);
    await refused(
      call('post', '/books/audit/engagements', {
        entityId,
        auditorName: ' ',
        email: 'x',
        yearContaining: '2025-06-01',
      }),
      'audit.invalid',
    );
    const engagement = await ok(
      call('post', '/books/audit/engagements', {
        entityId,
        auditorName: 'R. Iyer',
        firm: 'Iyer & Co, Chartered Accountants',
        email: 'CA@Firm.in',
        yearContaining: '2025-06-01',
      }),
    );
    expect(engagement).toMatchObject({
      email: 'ca@firm.in',
      yearFrom: FY.from,
      yearTo: FY.to,
      status: 'active',
    });
    await refused(
      call('post', '/books/audit/engagements', {
        entityId,
        auditorName: 'R. Iyer',
        email: 'ca@firm.in',
        yearContaining: '2026-01-01',
      }),
      'audit.duplicate',
    );

    const me = await asAuditor('/books/audit/me');
    expect(me.body).toMatchObject({ auditor: true, engagements: [{ id: engagement.id }] });
    // Reports inside the year: yes.
    const pl = await asAuditor(
      `/books/reports/run/profit_and_loss?entityId=${entityId}&from=${FY.from}&to=${FY.to}`,
    );
    expect(pl.status).toBe(200);
    const bs = await asAuditor(
      `/books/reports/run/balance_sheet?entityId=${entityId}&from=${FY.to}&to=${FY.to}&format=schedule3`,
    );
    expect(bs.status).toBe(200);
    const csv = await asAuditor(
      `/books/reports/run/invoice_register/export?entityId=${entityId}&from=${FY.from}&to=${FY.to}&fileFormat=csv`,
    );
    expect(csv.status).toBe(200);
    // Outside it, comparisons with another year, today's balances: no.
    for (const path of [
      `/books/reports/run/profit_and_loss?entityId=${entityId}&preset=this_month`,
      `/books/reports/run/profit_and_loss?entityId=${entityId}&from=${FY.from}&to=${FY.to}&compare=previous_year`,
      `/books/reports/run/customer_balances?entityId=${entityId}`,
      `/books/reports/trial-balance?entityId=${entityId}&from=2026-04-01&to=2026-11-30`,
    ]) {
      const r = await asAuditor(path);
      expect({ path, status: r.status, body: JSON.stringify(r.body) }).toMatchObject({
        status: 403,
        body: expect.stringContaining('audit.window'),
      });
    }
    expect(
      (
        await asAuditor(
          `/books/reports/trial-balance?entityId=${entityId}&from=${FY.from}&to=${FY.to}`,
        )
      ).status,
    ).toBe(200);
    // Entries: last year's sale yes, this year's rent no.
    const [old] = await db.transaction(async (m) => {
      await m.query(`SELECT set_config('app.organisation_id', $1, true)`, [ORG]);
      return m.query(`SELECT id FROM books.journals WHERE journal_date = '2025-10-10'`);
    });
    const [rent] = await db.transaction(async (m) => {
      await m.query(`SELECT set_config('app.organisation_id', $1, true)`, [ORG]);
      return m.query(`SELECT id FROM books.journals WHERE journal_date = '2026-11-15'`);
    });
    expect((await asAuditor(`/books/journals/${old.id}`)).status).toBe(200);
    expect((await asAuditor(`/books/journals/${rent.id}`)).status).toBe(403);
    // Nothing else, and nothing can be changed.
    for (const path of [
      `/books/invoices?entityId=${entityId}`,
      `/books/audit/engagements?entityId=${entityId}`,
    ]) {
      const r = await asAuditor(path);
      expect({ path, status: r.status, body: JSON.stringify(r.body) }).toMatchObject({
        status: 403,
        body: expect.stringContaining('audit.read_only'),
      });
    }
    const write = await asAuditor('/books/audit/packs', 'ca@firm.in', 'post');
    expect(write.status).toBe(403);
    expect(JSON.stringify(write.body)).toContain('audit.read_only');
    // The year's pack: listed and downloadable; a pack of another year is not.
    const other = await ok(
      call('post', '/books/audit/packs', { entityId, yearContaining: '2026-10-10' }),
    );
    const listed = await asAuditor(`/books/audit/packs?entityId=${entityId}`);
    expect((listed.body as Json[]).map((p) => p.id)).toEqual([id.pack]);
    expect((await asAuditor(`/books/audit/packs/${id.pack}/file`)).status).toBe(200);
    expect((await asAuditor(`/books/audit/packs/${other.id}`)).status).toBe(403);
    // Another person, or after the engagement is closed: nothing.
    expect((await asAuditor(`/books/audit/me`, 'someone@else.in')).status).toBe(403);
    await ok(call('post', `/books/audit/engagements/${engagement.id}/close`), 200);
    expect(
      (
        await asAuditor(
          `/books/reports/run/profit_and_loss?entityId=${entityId}&from=${FY.from}&to=${FY.to}`,
        )
      ).status,
    ).toBe(403);
    // Everyone else is untouched by the auditor rules.
    expect((await call('get', `/books/invoices?entityId=${entityId}`)).status).toBe(200);
  });
});
