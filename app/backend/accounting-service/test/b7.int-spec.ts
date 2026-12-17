/**
 * Books B7 against a real PostgreSQL (docs/accounting/23-b7-automation-close.md):
 * Spec 3 §9 default rules fed with the sample events (OMS orders become invoices and
 * credit notes, settlements clear the controls order by order, a warehouse GRN books a
 * Goods Received note), control tie-outs, foreign currency (invoice and bill in USD,
 * realised gain and loss, month-end revaluation), opening balances (CSV, bill-wise,
 * correction), TallyPrime import and export, and the month-end close checklist.
 * Spec 3 acceptance scenarios 1, 2, 7, 12, 13 and 16. Same setup as gst.int-spec.ts.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { DEFAULT_RULES } from '../src/automation/default-rules';
import { SAMPLES } from '../src/automation/event-contracts';
import { BOOKS_ENTITIES, BooksModule } from '../src/books/books.module';
import { appConfig } from '../src/config/config';
import { BOOKS_MIGRATIONS } from '../src/database/migrations';
import { HttpExceptionFilter } from '../src/exceptions/http-exception.filter';
import { gstinCheckChar } from '../src/tax/gstin';
import { childText, findAll, parseXml } from '../src/tally/xml';

const url = process.env.BOOKS_IT_DATABASE_URL;
const suite = url ? describe : describe.skip;

const ORG = '0192f7a0-0000-7000-8000-0000000000c7';
const gstin = (body: string) => body + gstinCheckChar(body);
const OWN_MH = gstin('27AAACG1234K1Z');
const TALLY_CO = gstin('27AABCT7777K1Z');
const ACME = gstin('27AAACA1234C1Z');
const PACK_MH = gstin('27AABCP1234K1Z');

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

suite('Books B7: automatic postings, FX, opening balances, Tally, close (PostgreSQL)', () => {
  let app: INestApplication;
  let db: DataSource;
  let entityId: string;
  const id: Record<string, string> = {};
  const account: Record<string, string> = {};

  const call = (
    method: 'get' | 'post' | 'put' | 'patch' | 'delete',
    path: string,
    body?: object,
  ) => {
    const server = request(app.getHttpServer());
    const r = server[method](path).set('x-organisation-id', ORG).set('x-user-id', 'it');
    return body ? r.send(body) : r;
  };
  const api = {
    get: (p: string) => call('get', p),
    post: (p: string, b: object = {}) => call('post', p, b),
    put: (p: string, b: object = {}) => call('put', p, b),
    patch: (p: string, b: object = {}) => call('patch', p, b),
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
    return r.body as Json;
  };
  const asOrg = async (sql: string, params: unknown[] = []) =>
    db.transaction(async (m) => {
      await m.query(`SELECT set_config('app.organisation_id', $1, true)`, [ORG]);
      return m.query(sql, params);
    });
  const send = (key: string) =>
    ok(api.post(`/books/automation/defaults/${key}/send-sample`, { entityId }));
  const event = (type: string, data: object, occurredAt = '2026-11-20T10:00:00+05:30') =>
    ok(
      api.post('/books/posting/events', {
        id: crypto.randomUUID(),
        type,
        entity_id: entityId,
        occurred_at: occurredAt,
        data,
      }),
    );
  const journalLines = async (journalId: string) =>
    ((await ok(api.get(`/books/journals/${journalId}`), 200)).lines as Json[]).map((l) => [
      l.accountCode,
      l.debitPaise,
      l.creditPaise,
    ]);
  const ties = (asOf: string, entity = entityId) =>
    ok(api.get(`/books/close/tie-outs?entityId=${entity}&asOf=${asOf}`), 200);
  const row = (report: Json, systemKey: string) =>
    (report.rows as Json[]).find((r) => r.systemKey === systemKey);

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
        api.post('/books/entities', {
          name: 'Glow Labs',
          legalName: 'Glow Labs Private Limited',
          pan: 'AAACG1234K',
          stateCode: '27',
          booksBeginDate: '2026-04-01',
        }),
      )
    ).id;
    await ok(
      api.post('/books/gst/registrations', {
        entityId,
        gstin: OWN_MH,
        effectiveFrom: '2026-04-01',
        lutNumber: 'AD270326001234X',
        lutValidFrom: '2026-04-01',
        lutValidTo: '2027-03-31',
        address: { line1: 'Plot 4, MIDC Bhosari', city: 'Pune', pincode: '411026' },
      }),
    );
    for (const a of (await ok(api.get(`/books/accounts?entityId=${entityId}`), 200)) as Json[]) {
      account[a.code] = a.id;
      if (a.systemKey) account[a.systemKey] = a.id;
    }
    id.bank = (
      await ok(
        api.post('/books/bank-accounts', {
          entityId,
          name: 'HDFC Current',
          type: 'current',
          statementParser: 'hdfc',
        }),
      )
    ).accountId;
    const contact = async (key: string, body: object) =>
      (id[key] = (await ok(api.post('/books/contacts', { entityId, ...body }))).id);
    await contact('acme', {
      displayName: 'Acme Retail Pvt Ltd',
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
    });
    await contact('usbuyer', {
      displayName: 'Sunrise Beauty LLC',
      isCustomer: true,
      gstTreatment: 'overseas',
      currency: 'USD',
    });
    await contact('usvendor', {
      displayName: 'Cloud Tools Inc',
      isVendor: true,
      isCustomer: false,
      gstTreatment: 'overseas',
      currency: 'USD',
    });
    id.serum = (
      await ok(
        api.post('/books/items', {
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
    id.bottle = (
      await ok(
        api.post('/books/items', {
          entityId,
          itemType: 'goods',
          name: 'Amber bottle',
          sku: 'BTL-1',
          hsnSac: '70109000',
          taxCode: 'GST18',
          purchasePricePaise: 15_00,
          unit: 'pcs',
        }),
      )
    ).id;
  });

  afterAll(async () => app?.close());

  it('migration down and up again', async () => {
    const exists = async () =>
      (await db.query(`SELECT to_regclass('books.close_checklists') IS NOT NULL AS e`))[0]
        .e as boolean;
    expect(await exists()).toBe(true);
    // Later migrations are undone first, until B7's own tables go.
    for (let i = 0; i < BOOKS_MIGRATIONS.length && (await exists()); i++)
      await db.undoLastMigration();
    expect(await exists()).toBe(false);
    await db.runMigrations();
    expect(await exists()).toBe(true);
  });

  it('§9 defaults: installed once, every rule listed, accountant settings', async () => {
    const before = await ok(api.get(`/books/automation/defaults?entityId=${entityId}`), 200);
    expect(before).toMatchObject({
      installed: 0,
      missing: DEFAULT_RULES.length,
      canSendSamples: true,
    });
    expect(before.builtIn.map((b: Json) => b.eventType)).toContain('wms.grn.posted');
    const installed = await ok(api.post('/books/automation/defaults/install', { entityId }));
    expect(installed.installed).toHaveLength(DEFAULT_RULES.length);
    expect(
      (await ok(api.post('/books/automation/defaults/install', { entityId }))).installed,
    ).toEqual([]);
    const after = await ok(api.get(`/books/automation/defaults?entityId=${entityId}`), 200);
    expect(after).toMatchObject({ installed: DEFAULT_RULES.length, missing: 0 });
    expect(after.settings).toEqual({ revenueRecognition: 'dispatch', recoveryPosting: 'income' });
    const sample = await ok(
      api.get(`/books/automation/defaults/order-invoiced:prepaid/sample?entityId=${entityId}`),
      200,
    );
    expect(sample).toMatchObject({ entity_id: entityId, data: { seller_gstin: OWN_MH } });
  });

  it('scenario 2: website and marketplace orders become invoices on their control accounts', async () => {
    const prepaid = await send('order-invoiced:prepaid');
    expect(prepaid).toMatchObject({ outcome: 'posted' });
    expect(await journalLines(prepaid.journalId)).toEqual([
      ['1231', 112100, 0],
      ['4010', 0, 90000],
      ['4200', 0, 5000],
      ['2201', 0, 8550],
      ['2202', 0, 8550],
    ]);
    await send('order-invoiced:cod');
    await send('order-invoiced:marketplace');
    const invoices = await asOrg(
      `SELECT i.invoice_no, i.source, i.collected_via, i.balance_paise, i.total_paise, i.gstr1_table, i.supply_type,
              c.display_name FROM books.invoices i JOIN books.contacts c ON c.id = i.customer_id
        WHERE i.source = 'oms' ORDER BY i.invoice_no`,
    );
    expect(invoices).toEqual([
      expect.objectContaining({
        invoice_no: 'AMZ-IN-88213',
        collected_via: 'marketplace',
        balance_paise: '0',
        total_paise: '176800',
        gstr1_table: '7',
        supply_type: 'inter',
        display_name: 'Amazon customers',
      }),
      expect.objectContaining({
        invoice_no: 'WEB/26-27/0001',
        collected_via: 'prepaid',
        gstr1_table: '7',
        supply_type: 'intra',
        display_name: 'Website customers',
      }),
      expect.objectContaining({
        invoice_no: 'WEB/26-27/0002',
        collected_via: 'cod',
        display_name: 'Website customers',
      }),
    ]);
    // GSTR-1 reports them (B2CS) with the rest of the month.
    const reg = (await asOrg(`SELECT id FROM books.gst_registrations LIMIT 1`))[0].id;
    const gstr1 = await ok(
      api.post('/books/gst/returns/gstr1', { gstRegistrationId: reg, period: '2026-11' }),
    );
    expect(JSON.stringify(gstr1.summary)).toContain('b2cs');
    expect(gstr1.documentIds).toHaveLength(3);
  });

  it('scenario 7: settlements clear the controls order by order; tie-outs show it', async () => {
    let report = await ties('2026-11-04');
    expect(row(report, 'gateway_receivable.razorpay')).toMatchObject({
      balancePaise: 112100,
      openItems: 1,
      status: 'tied',
    });
    expect(row(report, 'marketplace_receivable.amazon')).toMatchObject({
      balancePaise: 176800,
      openItems: 1,
    });
    await send('settlement:gateway');
    await send('settlement:marketplace');
    await send('cod-remittance');
    report = await ties('2026-11-30');
    expect(row(report, 'gateway_receivable.razorpay')).toBeUndefined();
    expect(row(report, 'marketplace_receivable.amazon')).toBeUndefined();
    expect(row(report, 'cod_receivable.delhivery')).toBeUndefined();
    // TCS and TDS from Amazon are tied by balance (26AS and the GST portal), not item by item.
    expect(row(report, 'tcs_receivable_gst')).toMatchObject({
      balancePaise: 1498,
      status: 'balance_only',
    });
  });

  it('returns become credit notes; refunds move what is owed; deliveries and memo recoveries post nothing', async () => {
    await send('shipment-picked-up');
    const ret = await send('return-received:prepaid');
    expect(ret.outcome).toBe('posted');
    const notes = await asOrg(
      `SELECT credit_note_no, reason, total_paise, applied_paise, balance_paise, original_invoice_no, gstr1_table
         FROM books.credit_notes WHERE external_id IS NOT NULL`,
    );
    expect(notes).toEqual([
      {
        credit_note_no: 'CN/26-27/00001',
        reason: 'sales_return',
        total_paise: '112100',
        applied_paise: '112100',
        balance_paise: '0',
        original_invoice_no: 'WEB/26-27/0001',
        gstr1_table: '7',
      },
    ]);
    let report = await ties('2026-11-30');
    expect(row(report, 'customer_advances')).toMatchObject({
      balancePaise: -112100,
      openItems: 1,
      status: 'tied',
    });
    await send('refund-executed:gateway');
    report = await ties('2026-11-30');
    expect(row(report, 'customer_advances')).toBeUndefined();
    expect(row(report, 'gateway_receivable.razorpay')).toMatchObject({
      balancePaise: -112100,
      status: 'tied',
    });
    expect(row(report, 'freight_accrual')).toMatchObject({
      balancePaise: -6500,
      openItems: 1,
    });
    expect(await send('shipment-delivered:at-dispatch')).toMatchObject({
      outcome: 'skipped',
      journalId: null,
    });
    expect(await send('recovery:memo')).toMatchObject({ outcome: 'skipped' });
    // A second credit note above the invoice is refused: the event becomes an exception.
    const again = await send('return-received:prepaid');
    expect(again).toMatchObject({ outcome: 'exception', reason: 'invalid_payload' });
    const ex = await ok(api.get(`/books/posting/exceptions?entityId=${entityId}&status=open`), 200);
    expect(ex.items[0].detail).toMatch(/oms.over_credited/);
    await ok(
      api.post(`/books/posting/exceptions/${again.exceptionId}/ignore`, {
        reason: 'Duplicate sent by OMS',
      }),
      200,
    );
  });

  it('a return for an order Books has not invoiced waits as an exception, then replays', async () => {
    const data = {
      ...SAMPLES['order-cancelled:marketplace'].event.data,
      invoice_id: 'oms-inv-late',
      order_id: 'ORD-LATE',
    };
    const first = await event('oms.order.cancelled', data);
    expect(first).toMatchObject({ outcome: 'exception', reason: 'invalid_payload' });
    expect(
      (
        await asOrg(`SELECT count(*)::int AS n FROM books.journals WHERE event_id = $1`, [
          first.eventId,
        ])
      )[0].n,
    ).toBe(0);
    await event('oms.order.invoiced', {
      ...SAMPLES['order-invoiced:marketplace'].event.data,
      seller_gstin: OWN_MH,
      invoice_id: 'oms-inv-late',
      invoice_no: 'AMZ-IN-90001',
      order_id: 'ORD-LATE',
    });
    const replay = await ok(
      api.post(`/books/posting/exceptions/${first.exceptionId}/replay`, {}),
      200,
    );
    expect(replay).toMatchObject({ outcome: 'posted' });
  });

  it('a warehouse GRN event books a Goods Received note; GRNI shows it until billed', async () => {
    const r = await event('wms.grn.posted', {
      vendorId: id.pack,
      receiveDate: '2026-11-21',
      externalId: 'GRN-77',
      lines: [{ sku: 'BTL-1', quantity: 100, unitCostPaise: 15_00 }],
    });
    expect(r.outcome).toBe('posted');
    const [receive] = await asOrg(
      `SELECT source, external_id, journal_id FROM books.purchase_receives`,
    );
    expect(receive).toMatchObject({
      source: 'wms',
      external_id: 'GRN-77',
      journal_id: r.journalId,
    });
    expect(row(await ties('2026-11-30'), 'grni')).toMatchObject({
      balancePaise: -150000,
      openItems: 1,
      status: 'tied',
    });
  });

  it('settings: revenue at delivery picks the deferral rules (simulated)', async () => {
    expect(
      await ok(
        api.put('/books/automation/settings', { entityId, revenueRecognition: 'delivery' }),
        200,
      ),
    ).toEqual({
      revenueRecognition: 'delivery',
      recoveryPosting: 'income',
    });
    const rule = (
      (await ok(
        api.get(`/books/posting/rules?entityId=${entityId}&eventType=oms.order.invoiced`),
        200,
      )) as Json[]
    ).find((r) => r.defaultKey === 'order-invoiced:cod:deferred')!;
    const sim = await ok(
      api.post('/books/posting/simulate', {
        entityId,
        ruleId: rule.id,
        events: [{ ...SAMPLES['order-invoiced:cod'].event, entity_id: entityId }],
      }),
      200,
    );
    expect(sim[0]).toMatchObject({ ok: true });
    expect(sim[0].lines.map((l: Json) => l.accountRef)).toContain('deferred_revenue');
    await ok(
      api.put('/books/automation/settings', { entityId, revenueRecognition: 'dispatch' }),
      200,
    );
  });

  it('scenario 12: a USD invoice, revalued at month end, paid at a better rate: gain realised', async () => {
    await ok(
      api.put('/books/fx/rates', { currency: 'USD', rateDate: '2026-11-03', rate: '83.25' }),
      200,
    );
    await ok(
      api.put('/books/fx/rates', { currency: 'USD', rateDate: '2026-11-30', rate: '84' }),
      200,
    );
    const inv = await ok(
      api.post('/books/invoices', {
        entityId,
        customerId: id.usbuyer,
        invoiceDate: '2026-11-03',
        gstTreatment: 'export_under_lut',
        post: true,
        lines: [{ itemId: id.serum, quantity: 10, unitPricePaise: 100_00 }],
      }),
    );
    expect(inv).toMatchObject({
      currency: 'USD',
      exchangeRate: '83.25000000',
      gstTreatment: 'export_under_lut',
      totalPaise: 83_250_00,
      fcTotalPaise: 1000_00,
      fcBalancePaise: 1000_00,
      igstPaise: 0,
    });
    expect(inv.lines[0]).toMatchObject({
      unitPricePaise: 8325_00,
      fcUnitPricePaise: 100_00,
      fcAmountPaise: 1000_00,
    });

    const preview = await ok(
      api.get(`/books/fx/revaluations/preview?entityId=${entityId}&asOf=2026-11-30`),
      200,
    );
    expect(preview).toMatchObject({
      rates: { USD: '84.00000000' },
      missingRates: [],
      gainPaise: 750_00,
    });
    const run = await ok(api.post('/books/fx/revaluations', { entityId, asOf: '2026-11-30' }));
    expect(await journalLines(run.journalId)).toEqual([
      ['1200', 750_00, 0],
      ['4900', 0, 750_00],
    ]);
    const reversal = await ok(api.get(`/books/journals/${run.reversalJournalId}`), 200);
    expect(reversal.journalDate).toBe('2026-12-01');
    await refused(
      api.post('/books/fx/revaluations', { entityId, asOf: '2026-11-30' }),
      'fx.revaluation_exists',
    );

    const pay = await ok(
      api.post('/books/payments-received', {
        entityId,
        customerId: id.usbuyer,
        paymentDate: '2026-12-05',
        mode: 'bank_transfer',
        depositAccountId: id.bank,
        amountPaise: 84_100_00,
        fcAmountPaise: 1000_00,
        allocations: [{ invoiceId: inv.id, amountPaise: 1000_00 }],
      }),
    );
    expect(pay).toMatchObject({
      currency: 'USD',
      exchangeRate: '84.10000000',
      fxGainPaise: 850_00,
      unappliedPaise: 0,
    });
    expect((await journalLines(pay.journalId)).find((l) => l[0] === '4900')).toEqual([
      '4900',
      0,
      850_00,
    ]);
    const paid = await ok(api.get(`/books/invoices/${inv.id}`), 200);
    expect(paid).toMatchObject({ balancePaise: 0, fcBalancePaise: 0, displayStatus: 'paid' });

    // Void gives the foreign balance back; a partial or unallocated foreign payment is refused.
    await ok(api.post(`/books/payments-received/${pay.id}/void`, { reason: 'Wrong rate' }));
    expect(await ok(api.get(`/books/invoices/${inv.id}`), 200)).toMatchObject({
      balancePaise: 83_250_00,
      fcBalancePaise: 1000_00,
    });
    await refused(
      api.post('/books/payments-received', {
        entityId,
        customerId: id.usbuyer,
        paymentDate: '2026-12-05',
        mode: 'bank_transfer',
        depositAccountId: id.bank,
        amountPaise: 42_000_00,
        fcAmountPaise: 500_00,
        allocations: [{ invoiceId: inv.id, amountPaise: 400_00 }],
      }),
      'fully allocated',
    );
    await refused(
      api.post('/books/credit-notes', {
        entityId,
        invoiceId: inv.id,
        creditNoteDate: '2026-12-06',
        reason: 'discount',
        lines: [{ itemId: id.serum, quantity: 1, unitPricePaise: 100_00 }],
      }),
      'fx.not_supported',
    );
    expect(
      (await ok(api.post(`/books/fx/revaluations/${run.id}/undo`, { reason: 'Rate typo' }))).status,
    ).toBe('undone');
    // Undone: the revaluation leaves nothing on the receivable, on the month end or after.
    const fxOnAr = async (until: string) =>
      Number(
        (
          await asOrg(
            `SELECT COALESCE(sum(jl.debit_paise - jl.credit_paise), 0)::bigint AS net
               FROM books.journal_lines jl JOIN books.journals j ON j.id = jl.journal_id
              WHERE jl.account_id = $1 AND jl.journal_date BETWEEN '2026-11-30' AND $2
                AND (j.source_kind = 'fx' OR j.reversal_of_id IN (SELECT id FROM books.journals WHERE source_kind = 'fx'
                     OR reversal_of_id IN (SELECT id FROM books.journals WHERE source_kind = 'fx')))`,
            [account.accounts_receivable, until],
          )
        )[0].net,
      );
    expect(await fxOnAr('2026-11-30')).toBe(0);
    expect(await fxOnAr('2026-12-31')).toBe(0);
  });

  it('a USD bill paid at a worse rate: loss realised', async () => {
    const bill = await ok(
      api.post('/books/bills', {
        entityId,
        vendorId: id.usvendor,
        billNo: 'CT-2026-118',
        billDate: '2026-11-03',
        post: true,
        lines: [
          {
            description: 'Design software, yearly',
            hsnSac: '998431',
            isService: true,
            quantity: 1,
            unitPricePaise: 500_00,
            taxCode: 'GST18',
            accountId: account.software,
          },
        ],
      }),
    );
    expect(bill).toMatchObject({
      currency: 'USD',
      exchangeRate: '83.25000000',
      taxablePaise: 41_625_00,
      fcBalancePaise: 500_00,
      reverseCharge: true,
    });
    const pay = await ok(
      api.post('/books/payments-made', {
        entityId,
        vendorId: id.usvendor,
        paymentDate: '2026-12-02',
        mode: 'bank_transfer',
        paidThroughAccountId: id.bank,
        amountPaise: 42_000_00,
        fcAmountPaise: 500_00,
        allocations: [{ billId: bill.id, amountPaise: 500_00 }],
      }),
    );
    expect(pay).toMatchObject({ fxGainPaise: -375_00 });
    expect((await journalLines(pay.journalId)).find((l) => l[0] === '4900')).toEqual([
      '4900',
      375_00,
      0,
    ]);
    expect(await ok(api.get(`/books/bills/${bill.id}`), 200)).toMatchObject({
      balancePaise: 0,
      fcBalancePaise: 0,
    });
  });

  it('scenario 1: opening balances from the CSV template, bill-wise; a correction posts only the change', async () => {
    const template = await api.get('/books/opening-balances/template');
    expect(template.text).toContain('Account code,Account name,Debit,Credit');
    const csv = [
      'Account code,Account name,Debit,Credit,Customer or vendor,Document no,Document date,Due date,Description',
      '1200,,11800.00,,Acme Retail Pvt Ltd,OB-INV-1,18-03-2026,17/04/2026,',
      '2100,,,5000.00,PackRight Bottles,PB-77,2026-03-20,,',
      '1300,Inventory,20000.00,,,,,,Stock at cost',
      '3000,,,26800.00,,,,,',
    ].join('\r\n');
    const draft = await ok(
      api.post('/books/opening-balances/import-csv', {
        entityId,
        fileName: 'opening.csv',
        content: csv,
      }),
    );
    expect(draft).toMatchObject({
      kind: 'opening',
      status: 'draft',
      asOf: '2026-04-01',
      debitPaise: 31800_00,
      creditPaise: 31800_00,
    });
    expect(draft.preview).toEqual({ plainLines: 2, newDocuments: 2, problems: [] });
    const posted = await ok(api.post(`/books/opening-balances/${draft.id}/post`), 200);
    expect(posted.status).toBe('posted');
    const docs = await asOrg(
      `SELECT 'invoice' AS k, invoice_no AS no, invoice_date::text AS d, due_date::text AS due, balance_paise FROM books.invoices WHERE source = 'opening'
       UNION ALL SELECT 'bill', bill_no, bill_date::text, due_date::text, balance_paise FROM books.bills WHERE source = 'opening' ORDER BY 1`,
    );
    expect(docs).toEqual([
      { k: 'bill', no: 'PB-77', d: '2026-03-20', due: '2026-03-20', balance_paise: '500000' },
      {
        k: 'invoice',
        no: 'OB-INV-1',
        d: '2026-03-18',
        due: '2026-04-17',
        balance_paise: '1180000',
      },
    ]);
    // The opening invoice is paid like any other.
    const inv = (await asOrg(`SELECT id FROM books.invoices WHERE invoice_no = 'OB-INV-1'`))[0].id;
    await ok(
      api.post('/books/payments-received', {
        entityId,
        customerId: id.acme,
        paymentDate: '2026-04-10',
        mode: 'bank_transfer',
        depositAccountId: id.bank,
        amountPaise: 11800_00,
        allocations: [{ invoiceId: inv, amountPaise: 11800_00 }],
      }),
    );
    expect(await ok(api.get(`/books/invoices/${inv}`), 200)).toMatchObject({ balancePaise: 0 });

    // A second batch with inventory 25,000 and capital 31,800: only the change posts.
    const lines = [
      {
        accountId: account.accounts_receivable,
        debitPaise: 11800_00,
        creditPaise: 0,
        partyId: id.acme,
        docNo: 'OB-INV-1',
        docDate: '2026-03-18',
      },
      {
        accountId: account.accounts_payable,
        debitPaise: 0,
        creditPaise: 5000_00,
        partyId: id.pack,
        docNo: 'PB-77',
        docDate: '2026-03-20',
      },
      { accountId: account.inventory, debitPaise: 25000_00, creditPaise: 0 },
      { accountId: account.share_capital, debitPaise: 0, creditPaise: 31800_00 },
    ];
    const correction = await ok(api.post('/books/opening-balances', { entityId, lines }));
    expect(correction).toMatchObject({
      kind: 'correction',
      preview: { plainLines: 2, newDocuments: 0, problems: [] },
    });
    const done = await ok(api.post(`/books/opening-balances/${correction.id}/post`), 200);
    expect(await journalLines(done.journalId)).toEqual([
      ['1300', 5000_00, 0],
      ['3000', 0, 5000_00],
    ]);
    const same = await ok(api.post('/books/opening-balances', { entityId, lines }));
    await refused(api.post(`/books/opening-balances/${same.id}/post`), 'opening.nothing');
    const unbalanced = await ok(
      api.post('/books/opening-balances', { entityId, lines: lines.slice(0, 3) }),
    );
    expect(unbalanced.preview.problems[0]).toMatch(/differ by ₹31,800.00/);
    await ok(call('delete', `/books/opening-balances/${unbalanced.id}`), 204);
  });

  it('scenario 16: Tally masters in (contacts, accounts, bill-wise openings), vouchers out', async () => {
    const tallyEntity = (
      await ok(
        api.post('/books/entities', {
          name: 'Tally Co',
          legalName: 'Tally Co Private Limited',
          stateCode: '27',
          booksBeginDate: '2026-04-01',
        }),
      )
    ).id;
    await ok(
      api.post('/books/gst/registrations', {
        entityId: tallyEntity,
        gstin: TALLY_CO,
        effectiveFrom: '2026-04-01',
        address: { line1: '1 Main Road', city: 'Pune', pincode: '411001' },
      }),
    );
    const xml = readFileSync(join(__dirname, 'fixtures/tally-masters.xml'), 'utf8');
    const utf16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(xml, 'utf16le')]).toString(
      'base64',
    );
    const imp = await ok(
      api.post('/books/tally/imports', {
        entityId: tallyEntity,
        fileName: 'Master.xml',
        contentBase64: utf16,
      }),
    );
    expect(imp).toMatchObject({ status: 'parsed', companyName: 'Glow & Co Pvt Ltd' });
    expect(imp.summary).toMatchObject({ ledgers: 6, customers: 1, differencePaise: 0, bills: 1 });
    const byName = (l: Json[], n: string): Json => l.find((x) => x.name === n)!;
    expect(byName(imp.ledgers, 'Output CGST')).toMatchObject({ action: 'map' });
    expect(byName(imp.ledgers, 'HDFC Bank 0123')).toMatchObject({
      action: 'create',
      accountType: 'bank',
    });
    expect(byName(imp.ledgers, 'Mystery')).toMatchObject({ action: 'create' });

    const committed = await ok(
      api.post(`/books/tally/imports/${imp.id}/commit`, {
        mappings: [{ name: 'Mystery', action: 'skip' }],
      }),
    );
    expect(committed.status).toBe('committed');
    expect(byName(committed.ledgers, 'HDFC Bank 0123').result).toMatch(
      /Created account 1101 HDFC Bank 0123/,
    );
    const [acme] = await asOrg(
      `SELECT display_name, gstin, pan, place_of_supply, is_customer FROM books.contacts WHERE entity_id = $1`,
      [tallyEntity],
    );
    expect(acme).toEqual({
      display_name: 'Acme Retail Pvt Ltd',
      gstin: '27AAACA1234C1ZG',
      pan: 'AAACA1234C',
      place_of_supply: '27',
      is_customer: true,
    });
    const opening = await ok(api.get(`/books/opening-balances/${committed.openingId}`), 200);
    expect(opening).toMatchObject({
      source: 'tally',
      debitPaise: 268300_00,
      creditPaise: 268300_00,
      preview: { newDocuments: 2, problems: [] },
    });
    expect(
      opening.lines
        .filter((l: Json) => l.docNo)
        .map((l: Json) => [l.docNo, l.debitPaise, l.dueDate]),
    ).toEqual([
      ['INV/24-25/0412', 11800_00, '2025-04-17'],
      [expect.stringMatching(/^OB-20260401-\d+$/), 5000_00, '2026-03-31'],
    ]);
    await ok(api.post(`/books/opening-balances/${committed.openingId}/post`), 200);

    // Importing again remembers where each ledger went.
    const again = await ok(
      api.post('/books/tally/imports', { entityId: tallyEntity, content: xml }),
    );
    expect(byName(again.ledgers, 'Acme Retail Pvt Ltd')).toMatchObject({
      action: 'customer',
      contactId: expect.any(String),
    });
    expect(byName(again.ledgers, 'HDFC Bank 0123')).toMatchObject({ action: 'map' });

    const vouchers = await api.get(
      `/books/tally/export?entityId=${tallyEntity}&from=2026-04-01&to=2026-04-30`,
    );
    expect(vouchers.status).toBe(200);
    expect(vouchers.headers['x-record-count']).toBe('1');
    const voucher = findAll(parseXml(vouchers.text), 'VOUCHER')[0];
    expect(voucher.attrs.VCHTYPE).toBe('Journal');
    const entries = findAll(voucher, 'ALLLEDGERENTRIES.LIST').map((e) => [
      childText(e, 'LEDGERNAME'),
      childText(e, 'AMOUNT'),
    ]);
    expect(entries).toEqual(
      expect.arrayContaining([
        ['Acme Retail Pvt Ltd', '-16800.00'],
        ['HDFC Bank 0123', '-250000.00'],
        ['Capital', '264100.00'],
      ]),
    );
    const masters = await api.get(
      `/books/tally/export?entityId=${tallyEntity}&from=2026-04-01&to=2026-04-30&kind=masters`,
    );
    const ledgers = findAll(parseXml(masters.text), 'LEDGER').map((l) => [
      l.attrs.NAME,
      childText(l, 'PARENT'),
    ]);
    expect(ledgers).toEqual(
      expect.arrayContaining([
        ['Acme Retail Pvt Ltd', 'Sundry Debtors'],
        ['HDFC Bank 0123', 'Bank Accounts'],
        ['Output CGST', 'Duties & Taxes'],
      ]),
    );
    id.tallyEntity = tallyEntity;
  });

  it('scenario 13: the close checklist blocks until clean, then soft close, lock and reopen', async () => {
    const months = await ok(api.get(`/books/close/periods?entityId=${entityId}`), 200);
    const nov = (months as Json[]).find((p) => p.periodStart === '2026-11-01')!;
    const view = await ok(api.get(`/books/close/periods/${nov.id}`), 200);
    expect(view.items).toHaveLength(15);
    const item = (v: Json, key: string): Json => (v.items as Json[]).find((i) => i.key === key)!;
    expect(item(view, 'banks_reconciled').evaluation).toMatchObject({
      state: 'attention',
      detail: expect.stringContaining('1 of 1'),
    });
    expect(item(view, 'unbilled_grn').evaluation).toMatchObject({ state: 'attention', count: 1 });
    expect(item(view, 'gst_reviewed').evaluation.state).toBe('attention'); // GSTR-3B not prepared
    await refused(
      api.patch(`/books/close/periods/${nov.id}/items/banks_reconciled`, { status: 'done' }),
      'close.blocking',
    );
    await refused(api.post(`/books/close/periods/${nov.id}/soft-close`), 'close.not_ready');

    // The Tally company's April: only reviewable findings and manual items.
    const april = (
      (await ok(api.get(`/books/close/periods?entityId=${id.tallyEntity}`), 200)) as Json[]
    ).find((p) => p.periodStart === '2026-04-01')!;
    let close = await ok(api.get(`/books/close/periods/${april.id}`), 200);
    expect(item(close, 'banks_reconciled').evaluation.state).toBe('ok');
    expect(item(close, 'controls_tied').evaluation.state).toBe('ok');
    for (const i of close.items as Json[])
      if (!i.done)
        close = await ok(
          api.patch(`/books/close/periods/${april.id}/items/${i.key}`, {
            status: i.key === 'intercompany' ? 'not_applicable' : 'done',
            owner: 'Satyam',
            note: i.key === 'pnl_reviewed' ? 'Opening month: balance sheet only' : 'Checked',
          }),
          200,
        );
    expect(close).toMatchObject({ blockers: [], doneCount: 15 });
    expect((await ok(api.post(`/books/close/periods/${april.id}/soft-close`))).period.status).toBe(
      'soft_closed',
    );
    expect((await ok(api.post(`/books/close/periods/${april.id}/lock`, {}))).period.status).toBe(
      'locked',
    );
    await refused(
      api.patch(`/books/close/periods/${april.id}/items/pnl_reviewed`, { note: 'x' }),
      'close.locked',
    );
    await refused(api.post(`/books/close/periods/${april.id}/reopen`, {}), 'close.reason');
    expect(
      (
        await ok(
          api.post(`/books/close/periods/${april.id}/reopen`, { reason: 'Late vendor bill' }),
        )
      ).period.status,
    ).toBe('open');
  });
});
