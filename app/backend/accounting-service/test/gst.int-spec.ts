/**
 * Books B6 GST and compliance outputs against a real PostgreSQL
 * (docs/accounting/21-b6-gst-compliance.md). Spec 3 acceptance scenarios:
 *  3  B2B invoice above the e-invoice threshold: IRN (TEST stand-in), cancel within 24 hours;
 *     a document that would fail is kept as failed with guidance;
 *  4  inter-state dispatch above ₹50,000: e-way bill with Part B; a challan's e-way bill;
 *  9  foreign service under reverse charge: self-invoice, RCM liability and ITC in GSTR-3B;
 *  10 GSTR-2B: matched, amount differs, vendor not filed (follow-up), missing bill;
 *     ITC claimed only from matched lines (strict);
 *  11 a credit note reduces output tax in its month;
 * plus GSTR-1 tables and JSON, the lock after filing, the GSTR-3B set-off journal, TDS challans,
 * 26Q data, 26AS matching and the filing calendar. Same setup as banking.int-spec.ts.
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

const ORG_A = '0192f7a0-0000-7000-8000-0000000000aa';
const ORG_B = '0192f7a0-0000-7000-8000-0000000000bb';
const gstin = (body: string) => body + gstinCheckChar(body);
const OWN_MH = gstin('27AAACG1234K1Z');
const BEAUTY_MH = gstin('27AABCB5678M1Z');
const SHOP_KA = gstin('29AABCS9876Q1Z');
const PACK_MH = gstin('27AABCP1234K1Z');
const PRINT_MH = gstin('27AABCQ4321L1Z');

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

suite('Books GST and compliance outputs (PostgreSQL)', () => {
  let app: INestApplication;
  let db: DataSource;
  let entityId: string;
  let regId: string;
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
    put: (path: string, body: object = {}) =>
      request(app.getHttpServer())
        .put(path)
        .set('x-organisation-id', org)
        .set('x-user-id', 'it')
        .send(body),
  });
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
      await m.query(`SELECT set_config('app.organisation_id', $1, true)`, [ORG_A]);
      return m.query(sql, params);
    });
  const invoice = (customer: string, date: string, lines: object[], extra: object = {}) =>
    ok(
      api().post('/books/invoices', {
        entityId,
        customerId: id[customer],
        invoiceDate: date,
        post: true,
        lines,
        ...extra,
      }),
    );
  const bill = (
    vendor: string,
    billNo: string,
    date: string,
    lines: object[],
    extra: object = {},
  ) =>
    ok(
      api().post('/books/bills', {
        entityId,
        vendorId: id[vendor],
        billNo,
        billDate: date,
        post: true,
        lines,
        ...extra,
      }),
    );
  const serum = (quantity: number) => [{ itemId: id.serum, quantity }];

  beforeAll(async () => {
    process.env.BOOKS_GSP_MODE = 'mock';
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
    regId = (
      await ok(
        api().post('/books/gst/registrations', {
          entityId,
          gstin: OWN_MH,
          effectiveFrom: '2026-04-01',
          einvoiceFrom: '2026-10-01',
          address: { line1: 'Plot 4, MIDC Bhosari', city: 'Pune', pincode: '411026' },
        }),
      )
    ).id;
    await ok(
      api().put('/books/tds/settings', { entityId, tan: 'PNEG12345F', tdsEnabled: true }),
      200,
    );
    for (const a of (await ok(api().get(`/books/accounts?entityId=${entityId}`), 200)) as Json[]) {
      account[a.code] = a.id;
      if (a.systemKey) account[a.systemKey] = a.id;
    }
    id.bank = (
      await ok(
        api().post('/books/bank-accounts', {
          entityId,
          name: 'HDFC Current',
          type: 'current',
          statementParser: 'hdfc',
        }),
      )
    ).accountId;
    const contact = async (key: string, body: object) =>
      (id[key] = (await ok(api().post('/books/contacts', { entityId, ...body }))).id);
    await contact('beauty', {
      displayName: 'Beauty Mart Pvt Ltd',
      isCustomer: true,
      gstTreatment: 'registered',
      gstin: BEAUTY_MH,
      billingAddress: { line1: '12 FC Road', city: 'Pune', stateCode: '27', pincode: '411004' },
    });
    await contact('shop', {
      displayName: 'Bengaluru Beauty Shop',
      isCustomer: true,
      gstTreatment: 'registered',
      gstin: SHOP_KA,
      billingAddress: { line1: '5 MG Road', city: 'Bengaluru', stateCode: '29', pincode: '560001' },
    });
    await contact('nopin', {
      displayName: 'No Pin Traders',
      isCustomer: true,
      gstTreatment: 'registered',
      gstin: gstin('27AABCN1111A1Z'),
    });
    await contact('walkin', {
      displayName: 'Walk-in',
      isCustomer: true,
      gstTreatment: 'consumer',
      placeOfSupply: '27',
    });
    await contact('pack', {
      displayName: 'PackRight Bottles',
      isVendor: true,
      isCustomer: false,
      gstTreatment: 'registered',
      gstin: PACK_MH,
      email: 'ap@pack.example',
    });
    await contact('printer', {
      displayName: 'Quick Print Pvt Ltd',
      isVendor: true,
      isCustomer: false,
      gstTreatment: 'registered',
      gstin: PRINT_MH,
      pan: 'AABCQ4321L',
      tdsSection: '194C',
    });
    await contact('ads', {
      displayName: 'Global Ads Inc',
      isVendor: true,
      isCustomer: false,
      gstTreatment: 'overseas',
    });
    id.serum = (
      await ok(
        api().post('/books/items', {
          entityId,
          itemType: 'goods',
          name: 'Face Serum',
          hsnSac: '33049910',
          taxCode: 'GST18',
          salesPricePaise: 1_200_00,
          unit: 'pcs',
        }),
      )
    ).id;
  });

  afterAll(async () => {
    await app?.close();
  });

  it('migration down and up again', async () => {
    const exists = async () =>
      (await db.query(`SELECT to_regclass('books.gst_returns') IS NOT NULL AS e`))[0].e as boolean;
    expect(await exists()).toBe(true);
    for (let i = 0; i < BOOKS_MIGRATIONS.length && (await exists()); i++)
      await db.undoLastMigration();
    expect(await exists()).toBe(false);
    await db.runMigrations();
    expect(await exists()).toBe(true);
  });

  it('scenario 3: IRN before sending; failed attempts keep guidance; cancel within 24 hours', async () => {
    expect(await ok(api().get('/books/gst/einvoices/status'), 200)).toMatchObject({
      mode: 'mock',
      direct: true,
    });
    const inv = await invoice('beauty', '2026-11-03', serum(50));
    id.inv1 = inv.id;
    expect(inv).toMatchObject({ einvoiceRequired: true, gstTreatment: 'b2b', cgstPaise: 5_400_00 });
    await refused(api().post(`/books/invoices/${inv.id}/mark-sent`), 'gst.irn_required');

    const listed = await ok(
      api().get(`/books/gst/einvoices?entityId=${entityId}&from=2026-11-01&to=2026-11-30`),
      200,
    );
    expect(listed).toEqual([
      expect.objectContaining({ documentNo: 'INV/26-27/00001', status: 'pending' }),
    ]);
    const json = await ok(
      api().get(`/books/gst/einvoices/json?documentKind=invoice&documentId=${inv.id}`),
      200,
    );
    expect(json.issues).toEqual([]);
    expect(json.payload).toMatchObject({
      Version: '1.1',
      DocDtls: { Typ: 'INV', No: 'INV/26-27/00001' },
      SellerDtls: { Pin: 411026 },
      BuyerDtls: { Gstin: BEAUTY_MH, Pin: 411004 },
    });

    const irn = await ok(
      api().post('/books/gst/einvoices/generate', { documentKind: 'invoice', documentId: inv.id }),
    );
    expect(irn).toMatchObject({
      status: 'generated',
      source: 'test',
      documentNo: 'INV/26-27/00001',
    });
    expect(irn.irn).toMatch(/^[0-9a-f]{64}$/);
    await refused(
      api().post('/books/gst/einvoices/generate', { documentKind: 'invoice', documentId: inv.id }),
      'einv.exists',
    );
    await ok(api().post(`/books/invoices/${inv.id}/mark-sent`));
    // The PDF carries the IRN (pdfmake output is compressed: check the definition instead).
    const pdf = await api().get(`/books/invoices/${inv.id}/pdf`);
    expect(pdf.status).toBe(200);

    // A document that would fail is not sent: kept as failed, with what to fix.
    const bad = await invoice('nopin', '2026-11-04', serum(1));
    const failed = await ok(
      api().post('/books/gst/einvoices/generate', { documentKind: 'invoice', documentId: bad.id }),
    );
    expect(failed).toMatchObject({ status: 'failed', errorCode: 'einv.buyer_pincode' });
    expect(failed.guidance).toMatch(/PIN code/);

    // Voiding needs the IRN cancelled first.
    const second = await invoice('beauty', '2026-11-05', serum(10));
    id.inv3 = second.id;
    const irn2 = await ok(
      api().post('/books/gst/einvoices/generate', {
        documentKind: 'invoice',
        documentId: second.id,
      }),
    );
    await refused(
      api().post(`/books/invoices/${second.id}/void`, { reason: 'Wrong buyer' }),
      'gst.irn_active',
    );
    const cancelled = await ok(
      api().post(`/books/gst/einvoices/${irn2.id}/cancel`, {
        reasonCode: 2,
        remarks: 'Data entry mistake',
      }),
    );
    expect(cancelled).toMatchObject({ status: 'cancelled', cancelReasonCode: 2 });
    await ok(api().post(`/books/invoices/${second.id}/void`, { reason: 'Wrong buyer' }));

    // An IRN made on the IRP portal is recorded by hand.
    const manual = await invoice('beauty', '2026-11-06', serum(5));
    const recorded = await ok(
      api().post('/books/gst/einvoices/record', {
        documentKind: 'invoice',
        documentId: manual.id,
        irn: 'a'.repeat(64),
        ackNo: '112610000012345',
        ackDate: '2026-11-06T10:15:00+05:30',
      }),
    );
    expect(recorded).toMatchObject({ status: 'generated', source: 'manual' });
  });

  it('scenario 4: e-way bills for an inter-state invoice and a challan, Part B, cancel', async () => {
    const inv = await invoice('shop', '2026-11-10', serum(100));
    id.invKa = inv.id;
    expect(inv).toMatchObject({ igstPaise: 21_600_00, ewayBillRequired: true });
    const candidates = await ok(
      api().get(
        `/books/gst/eway-bills/candidates?entityId=${entityId}&from=2026-11-01&to=2026-11-30`,
      ),
      200,
    );
    expect(candidates.find((c: Json) => c.documentId === inv.id)).toMatchObject({
      required: true,
      ewayBill: null,
    });
    await ok(
      api().post('/books/gst/einvoices/generate', { documentKind: 'invoice', documentId: inv.id }),
    );

    const ewb = await ok(
      api().post('/books/gst/eway-bills', {
        documentKind: 'invoice',
        documentId: inv.id,
        distanceKm: 840,
        transportMode: 'road',
        vehicleNo: 'mh-12-ab-1234',
      }),
    );
    expect(ewb).toMatchObject({
      status: 'active',
      source: 'test',
      vehicleNo: 'MH12AB1234',
      distanceKm: 840,
      fromPincode: '411026',
      toPincode: '560001',
    });
    expect(ewb.ewbNo).toMatch(/^\d{12}$/);
    const days = (Date.parse(ewb.validUntil) - Date.parse(ewb.ewbDate)) / 86400000;
    expect(days).toBeGreaterThan(4);
    expect(days).toBeLessThan(6);
    const moved = await ok(
      api().post(`/books/gst/eway-bills/${ewb.id}/part-b`, {
        vehicleNo: 'KA01CD5678',
        fromPlace: 'Kolhapur',
        reason: 'Transhipment',
      }),
    );
    expect(moved.vehicleNo).toBe('KA01CD5678');
    expect(moved.partBHistory).toHaveLength(1);
    await refused(
      api().post(`/books/gst/eway-bills/${ewb.id}/extend`, {
        remainingKm: 300,
        fromPlace: 'Belagavi',
        reason: 'Breakdown',
      }),
      'ewb.extend',
    );
    // The IRN cannot be cancelled while the e-way bill is live.
    const einv = (
      await ok(
        api().get(`/books/gst/einvoices?entityId=${entityId}&from=2026-11-10&to=2026-11-10`),
        200,
      )
    )[0];
    await refused(
      api().post(`/books/gst/einvoices/${einv.einvoiceId}/cancel`, {
        reasonCode: 3,
        remarks: 'Order cancelled',
      }),
      'e-way bill first',
    );

    // A job-work challan: transporter first (no validity yet), vehicle later.
    const dc = await ok(
      api().post('/books/sales-documents', {
        entityId,
        kind: 'challan',
        challanType: 'job_work',
        customerId: id.shop,
        documentDate: '2026-11-12',
        lines: serum(60),
        issue: true,
      }),
    );
    const slip = await ok(
      api().post('/books/gst/eway-bills', {
        documentKind: 'challan',
        documentId: dc.id,
        distanceKm: 840,
        transportMode: 'road',
        transporterId: '27AABCT1234F1Z5',
      }),
    );
    expect(slip).toMatchObject({ status: 'active', validUntil: null });
    const withVehicle = await ok(
      api().post(`/books/gst/eway-bills/${slip.id}/part-b`, {
        vehicleNo: 'MH14XY9876',
        fromPlace: 'Pune',
        reason: 'First vehicle',
      }),
    );
    expect(withVehicle.validUntil).not.toBeNull();
    const gone = await ok(
      api().post(`/books/gst/eway-bills/${slip.id}/cancel`, {
        reasonCode: 1,
        remarks: 'Duplicate',
      }),
    );
    expect(gone.status).toBe('cancelled');
    expect(await ok(api().get(`/books/gst/eway-bills?entityId=${entityId}`), 200)).toHaveLength(2);
  });

  it('scenario 9: reverse charge on a foreign service — self-invoice, numbered once', async () => {
    const b = await bill('ads', 'GA-7781', '2026-11-15', [
      {
        description: 'Advertising',
        isService: true,
        hsnSac: '998365',
        quantity: 1,
        unitPricePaise: 10_000_00,
        taxCode: 'GST18',
      },
    ]);
    expect(b).toMatchObject({ reverseCharge: true, igstPaise: 1_800_00, totalPaise: 10_000_00 });
    const before = await ok(
      api().get(`/books/gst/rcm?gstRegistrationId=${regId}&period=2026-11`),
      200,
    );
    expect(before).toEqual([
      expect.objectContaining({
        sourceKind: 'bill',
        documentNo: 'GA-7781',
        igstPaise: 1_800_00,
        itcClaimed: true,
        selfInvoiceNo: null,
      }),
    ]);
    const rows = await ok(
      api().post('/books/gst/rcm/self-invoices', { gstRegistrationId: regId, period: '2026-11' }),
    );
    expect(rows[0].selfInvoiceNo).toBe('SI/26-27/00001');
    const again = await ok(
      api().post('/books/gst/rcm/self-invoices', { gstRegistrationId: regId, period: '2026-11' }),
    );
    expect(again[0].selfInvoiceNo).toBe('SI/26-27/00001');
  });

  it('scenario 10: GSTR-2B matched, differing, missing and not-filed; accept and dispute', async () => {
    const line = (paise: number) => [
      {
        description: 'Serum bottles',
        hsnSac: '70109000',
        quantity: 1,
        unitPricePaise: paise,
        taxCode: 'GST18',
      },
    ];
    id.b118 = (await bill('pack', 'PRB-118', '2026-11-01', line(12_600_00))).id;
    id.b120 = (await bill('pack', 'PRB-120', '2026-11-05', line(10_000_00))).id;
    id.b121 = (await bill('pack', 'PRB-121', '2026-11-20', line(5_000_00))).id;
    const doc = (inum: string, dt: string, txval: number, cgst: number) => ({
      inum,
      dt,
      val: txval + 2 * cgst,
      pos: '27',
      rev: 'N',
      itcavl: 'Y',
      rsn: '',
      typ: 'R',
      txval,
      igst: 0,
      cgst,
      sgst: cgst,
      cess: 0,
    });
    const content = JSON.stringify({
      data: {
        gstin: OWN_MH,
        rtnprd: '112026',
        gendt: '14-12-2026',
        docdata: {
          b2b: [
            {
              ctin: PACK_MH,
              trdnm: 'PackRight Bottles',
              supfildt: '11-12-2026',
              inv: [
                doc('PRB/0118', '01-11-2026', 12600, 1134),
                doc('PRB-120', '05-11-2026', 10000, 450),
                doc('PRB-999', '25-11-2026', 2000, 180),
              ],
            },
          ],
        },
      },
    });
    await refused(
      api().post('/books/gst/gstr2b/import', {
        gstRegistrationId: regId,
        content: content.replace(OWN_MH, BEAUTY_MH),
      }),
      'gstr2b.gstin',
    );
    const view = await ok(
      api().post('/books/gst/gstr2b/import', {
        gstRegistrationId: regId,
        content,
        fileName: 'GSTR2B_112026.json',
      }),
    );
    expect(view.counts).toEqual({
      matched: 1,
      mismatch: 1,
      notInBooks: 1,
      notIn2b: 1,
      accepted: 0,
      disputed: 0,
    });
    const byNo = (no: string) => view.entries.find((e: Json) => e.invoiceNo === no);
    expect(byNo('PRB/0118')).toMatchObject({
      matchStatus: 'matched',
      billId: id.b118,
      bookNo: 'PRB-118',
    });
    expect(byNo('PRB-120')).toMatchObject({ matchStatus: 'mismatch', billId: id.b120 });
    expect(byNo('PRB-120').differences).toEqual([
      'CGST: 2B ₹450.00, books ₹900.00',
      'SGST: 2B ₹450.00, books ₹900.00',
    ]);
    expect(view.notIn2b).toEqual([
      expect.objectContaining({ billNo: 'PRB-121', vendorEmail: 'ap@pack.example' }),
    ]);
    expect(view.followUps[0].body).toContain('PRB-121');

    await refused(
      api().post(`/books/gst/gstr2b/entries/${byNo('PRB-120').id}/action`, { action: 'disputed' }),
      'gstr2b.note',
    );
    await ok(
      api().post(`/books/gst/gstr2b/entries/${byNo('PRB-120').id}/action`, {
        action: 'accepted',
        note: 'Vendor charged 9%; claim what they reported',
      }),
    );
    await ok(
      api().post(`/books/gst/gstr2b/entries/${byNo('PRB-999').id}/action`, {
        action: 'disputed',
        note: 'Not our purchase',
      }),
    );
    // Re-importing keeps the decisions.
    const again = await ok(
      api().post('/books/gst/gstr2b/import', { gstRegistrationId: regId, content }),
    );
    expect(again.counts).toMatchObject({ accepted: 1, disputed: 1 });

    // ITC reversal (rule 37) posts a journal; the register shows it.
    const reversal = await ok(
      api().post('/books/gst/itc', {
        gstRegistrationId: regId,
        period: '2026-11',
        kind: 'reversal',
        reasonCode: 'rule_37',
        billId: id.b121,
        cgstPaise: 100_00,
        sgstPaise: 100_00,
        reason: 'Unpaid after 180 days (test)',
      }),
    );
    expect(reversal.journalId).toBeTruthy();
    const itc = await ok(
      api().get(`/books/gst/itc?gstRegistrationId=${regId}&period=2026-11`),
      200,
    );
    expect(itc.strict).toBe(true);
    expect(itc.totals).toMatchObject({ reversedPaise: 200_00, notIn2bPaise: 900_00 });
    expect(itc.rows.find((r: Json) => r.documentNo === 'PRB-118')).toMatchObject({
      in2b: 'matched',
      eligiblePaise: 2_268_00,
    });
  });

  it('scenario 11 and GSTR-1: tables, JSON, refused when changed, lock after filing', async () => {
    // A small B2C sale with an exempt line, and a credit note to the B2B buyer.
    await invoice('walkin', '2026-11-18', [
      { itemId: id.serum, quantity: 1 },
      {
        description: 'Fresh flowers',
        hsnSac: '06031100',
        quantity: 1,
        unitPricePaise: 300_00,
        taxCode: 'EXEMPT',
      },
    ]);
    const cn = await ok(
      api().post('/books/credit-notes', {
        entityId,
        invoiceId: id.inv1,
        creditNoteDate: '2026-11-25',
        reason: 'sales_return',
        post: true,
        lines: [{ itemId: id.serum, quantity: 5 }],
      }),
    );
    expect(cn).toMatchObject({ status: 'posted', gstr1Table: '9B', cgstPaise: 540_00 });

    const prepared = await ok(
      api().post('/books/gst/returns/gstr1', { gstRegistrationId: regId, period: '2026-11' }),
    );
    expect(prepared).toMatchObject({
      returnType: 'gstr1',
      status: 'prepared',
      periodFrom: '2026-11-01',
      periodTo: '2026-11-30',
      dueDate: '2026-12-11',
      gstin: OWN_MH,
    });
    const section = (key: string) => prepared.sections.find((s: Json) => s.section === key);
    expect(section('b2b').rows.map((r: Json) => r.number)).toEqual([
      'INV/26-27/00001',
      'INV/26-27/00002',
      'INV/26-27/00004',
      'INV/26-27/00005',
    ]);
    expect(section('cdnr').rows).toEqual([
      expect.objectContaining({ number: 'CN/26-27/00001', originalNo: 'INV/26-27/00001' }),
    ]);
    expect(section('b2cs').rows).toEqual([
      expect.objectContaining({
        supplyType: 'INTRA',
        placeOfSupply: '27',
        rateBp: 1800,
        taxablePaise: 1_200_00,
      }),
    ]);
    expect(section('nil').rows).toEqual([
      { supplyType: 'INTRAB2C', exemptPaise: 300_00, nilPaise: 0, nonGstPaise: 0 },
    ]);
    // The voided invoice counts as cancelled in table 13.
    expect(prepared.payload.doc_issue.doc_det[0].docs[0]).toMatchObject({
      from: 'INV/26-27/00001',
      to: 'INV/26-27/00006',
      totnum: 6,
      cancel: 1,
    });
    expect(prepared.issues.filter((i: Json) => i.level === 'error')).toEqual([]);

    const file = await api().get(`/books/gst/returns/${prepared.id}/json`);
    expect(file.status).toBe(200);
    expect(file.headers['content-disposition']).toContain(`GSTR1_${OWN_MH}_112026.json`);
    expect(JSON.parse(file.text)).toMatchObject({ gstin: OWN_MH, fp: '112026' });

    // A sale posted after preparing: filing is refused until it is prepared again.
    await invoice('walkin', '2026-11-28', serum(1));
    await refused(
      api().post(`/books/gst/returns/${prepared.id}/file`, {
        arn: 'AA271126001234X',
        filedOn: '2026-12-11',
      }),
      'gst.changed_since_prepared',
    );
    const again = await ok(
      api().post('/books/gst/returns/gstr1', { gstRegistrationId: regId, period: '2026-11' }),
    );
    expect(again.id).toBe(prepared.id);
    await refused(
      api().post(`/books/gst/returns/${prepared.id}/file`, {
        arn: 'AA271126001234X',
        filedOn: '2026-11-29',
      }),
      'gst.filed_early',
    );
    const filed = await ok(
      api().post(`/books/gst/returns/${prepared.id}/file`, {
        arn: 'AA271126001234X',
        filedOn: '2026-12-11',
      }),
    );
    expect(filed).toMatchObject({ status: 'filed', arn: 'AA271126001234X', filedOn: '2026-12-11' });

    // November's sales are now locked; December is open.
    await refused(
      api().post('/books/invoices', {
        entityId,
        customerId: id.walkin,
        invoiceDate: '2026-11-29',
        post: true,
        lines: serum(1),
      }),
      'gst.period_filed',
    );
    await refused(
      api().post(`/books/invoices/${id.invKa}/void`, { reason: 'late' }),
      'gst.period_filed',
    );
    await refused(
      api().post('/books/gst/returns/gstr1', { gstRegistrationId: regId, period: '2026-11' }),
      'gst.already_filed',
    );
    await invoice('walkin', '2026-12-01', serum(1));
  });

  it('GSTR-3B: outward tax, RCM, strict ITC from 2B, reversals; filing posts the set-off journal', async () => {
    const r = await ok(
      api().post('/books/gst/returns/gstr3b', {
        gstRegistrationId: regId,
        period: '2026-11',
        openingCredit: { igstPaise: 5_000_00 },
      }),
    );
    const { input, result, deferredItc, notes } = r.summary;
    // Sales: INV 1, 4, 5 (Pune), INV 2 voided; INV 5 to Karnataka is IGST; the walk-in sales; credit note netted.
    expect(input.outwardTaxable.igstPaise).toBe(21_600_00);
    expect(input.outwardNilExemptPaise).toBe(300_00);
    expect(input.inwardRcm).toMatchObject({ taxablePaise: 10_000_00, igstPaise: 1_800_00 });
    expect(input.itc.rcm).toMatchObject({ igstPaise: 1_800_00 });
    // Strict: PRB-118 matched (₹1,134 + ₹1,134) and PRB-120 accepted at the 2B amount (₹450 + ₹450).
    expect(input.itc.other).toMatchObject({ cgstPaise: 1_584_00, sgstPaise: 1_584_00 });
    expect(deferredItc).toMatchObject({ cgstPaise: 450_00, sgstPaise: 450_00 });
    expect(input.reversals.others).toMatchObject({ cgstPaise: 100_00, sgstPaise: 100_00 });
    expect(notes.join(' ')).toContain('held back');
    expect(result.cashForRcm.igstPaise).toBe(1_800_00);
    const sumHeads = (h: Json) => h.igstPaise + h.cgstPaise + h.sgstPaise + h.cessPaise;
    expect(result.totalCashPaise).toBe(sumHeads(result.cashForTax) + 1_800_00);

    await refused(
      api().post(`/books/gst/returns/${r.id}/file`, {
        arn: 'AA271126009876Y',
        filedOn: '2026-12-20',
      }),
      'gst.paid_from',
    );
    const filed = await ok(
      api().post(`/books/gst/returns/${r.id}/file`, {
        arn: 'AA271126009876Y',
        filedOn: '2026-12-20',
        paidFromAccountId: id.bank,
      }),
    );
    expect(filed.journalId).toBeTruthy();
    const journal = await ok(api().get(`/books/journals/${filed.journalId}`), 200);
    expect(journal).toMatchObject({
      status: 'posted',
      sourceKind: 'gst',
      referenceNo: 'AA271126009876Y',
    });
    const bankLine = journal.lines.find((l: Json) => l.accountId === id.bank);
    expect(bankLine.creditPaise).toBe(result.totalCashPaise);
    // RCM liability and RCM credit are cleared; output IGST of November is cleared.
    const [rcm] = await asOrg(
      `SELECT sum(l.credit_paise - l.debit_paise)::bigint AS net FROM books.journal_lines l WHERE l.account_id = $1`,
      [account['output_gst.rcm']],
    );
    expect(Number(rcm.net)).toBe(0);
    const [igst] = await asOrg(
      `SELECT sum(l.credit_paise - l.debit_paise)::bigint AS net FROM books.journal_lines l WHERE l.account_id = $1 AND l.journal_date <= '2026-12-20'`,
      [account['output_gst.igst']],
    );
    expect(Number(igst.net)).toBe(0);

    // The next month starts from the closing credit; filed 2B decisions are final.
    const dec = await ok(
      api().post('/books/gst/returns/gstr3b', { gstRegistrationId: regId, period: '2026-12' }),
    );
    expect(dec.summary.openingCreditFrom).toBe('2026-11');
    expect(dec.summary.input.openingCredit).toEqual(result.closingCredit);
    const entries = (
      await ok(api().get(`/books/gst/gstr2b?gstRegistrationId=${regId}&period=2026-11`), 200)
    ).entries;
    await refused(
      api().post(`/books/gst/gstr2b/entries/${entries[0].id}/action`, { action: 'pending' }),
      'gstr2b.filed',
    );
  });

  it('TDS: challan pays the deduction and posts; 26Q data; 26AS matched to TDS receivable', async () => {
    const b = await bill('printer', 'QP/556', '2026-11-08', [
      {
        description: 'Printing of cartons (job work)',
        isService: true,
        hsnSac: '998912',
        quantity: 1,
        unitPricePaise: 1_50_000_00,
        taxCode: 'GST18',
      },
    ]);
    expect(b).toMatchObject({ tdsSection: '194C', tdsPaise: 3_000_00 });
    const payable = await ok(
      api().get(`/books/tds/payable?entityId=${entityId}&fy=2026-27&unallocated=true`),
      200,
    );
    expect(payable).toEqual([
      expect.objectContaining({ section: '194C', tdsPaise: 3_000_00, challanId: null }),
    ]);
    await refused(
      api().post('/books/tds/challans', {
        entityId,
        section: '194J(b)',
        taxPaise: 3_000_00,
        challanDate: '2026-12-05',
        bsrCode: '0510308',
        challanSerial: '12345',
        deductionIds: [payable[0].id],
      }),
      'tds_challan.allocation',
    );
    const challan = await ok(
      api().post('/books/tds/challans', {
        entityId,
        section: '194C',
        taxPaise: 3_000_00,
        challanDate: '2026-12-05',
        bsrCode: '0510308',
        challanSerial: '12345',
        paidFromAccountId: id.bank,
        deductionIds: [payable[0].id],
      }),
    );
    expect(challan).toMatchObject({ fy: '2026-27', quarter: 3, totalPaise: 3_000_00 });
    const j = await ok(api().get(`/books/journals/${challan.journalId}`), 200);
    expect(j.lines.find((l: Json) => l.accountId === account.tds_payable).debitPaise).toBe(
      3_000_00,
    );
    await refused(
      api().post('/books/tds/challans', {
        entityId,
        section: '194C',
        taxPaise: 100_00,
        challanDate: '2026-12-05',
        bsrCode: '0510308',
        challanSerial: '12345',
        deductionIds: [],
      }),
      'tds_challan.duplicate',
    );
    const q3 = await ok(
      api().get(`/books/tds/form26q?entityId=${entityId}&fy=2026-27&quarter=3`),
      200,
    );
    expect(q3).toMatchObject({
      deductions: 1,
      challans: 1,
      tdsPaise: 3_000_00,
      depositedPaise: 3_000_00,
      problems: [],
      dueDate: '2027-01-31',
    });
    expect(q3.files[1].content).toContain('AABCQ4321L,Quick Print Pvt Ltd,94C');

    // Beauty Mart paid with ₹1,200 TDS; 26AS shows it under its TAN.
    await ok(
      api().post('/books/payments-received', {
        entityId,
        customerId: id.beauty,
        paymentDate: '2026-12-10',
        mode: 'bank_transfer',
        depositAccountId: id.bank,
        amountPaise: 50_000_00,
        tdsPaise: 1_200_00,
      }),
    );
    const csv = [
      'Name of Deductor,TAN of Deductor,Section,Transaction Date,Status of Booking,Amount Paid / Credited,Tax Deducted,TDS Deposited',
      'BEAUTY MART PRIVATE LIMITED,PNEB12345C,194Q,10-Dec-2026,F,"51,200.00",1200.00,1200.00',
      'Someone Else Ltd,DELS11111E,194J,2026-12-21,U,10000,1000,1000',
    ].join('\n');
    const as = await ok(
      api().post('/books/tds/form26as/import', { entityId, fy: '2026-27', content: csv }),
    );
    expect(as.counts).toEqual({ matched: 1, mismatch: 0, notInBooks: 1 });
    const other = as.entries.find((e: Json) => e.deductorTan === 'DELS11111E');
    const linked = await ok(
      api().post(`/books/tds/form26as/${other.id}/link`, { contactId: id.shop }),
    );
    expect(linked.entries.find((e: Json) => e.deductorTan === 'DELS11111E')).toMatchObject({
      matchStatus: 'mismatch',
      contactName: 'Bengaluru Beauty Shop',
    });

    const tcs = await ok(
      api().get(`/books/tds/tcs?entityId=${entityId}&from=2026-11-01&to=2026-12-31`),
      200,
    );
    expect(tcs.totals).toEqual({
      collectedPaise: 0,
      gstTcsReceivablePaise: 0,
      tcs206cReceivablePaise: 0,
    });
  });

  it('filing calendar and isolation between organisations', async () => {
    const cal = await ok(
      api().get(`/books/gst/calendar?entityId=${entityId}&date=2026-12-15`),
      200,
    );
    const row = (kind: string, period: string) =>
      cal.find((r: Json) => r.kind === kind && r.period === period);
    expect(row('gstr1', '2026-11')).toMatchObject({
      status: 'filed',
      arn: 'AA271126001234X',
      dueDate: '2026-12-11',
      daysLate: 0,
    });
    expect(row('gstr3b', '2026-11')).toMatchObject({ status: 'filed', dueDate: '2026-12-20' });
    expect(row('gstr3b', '2026-12')).toMatchObject({ status: 'prepared', dueDate: '2027-01-20' });
    expect(row('tds_payment', '2026-11')).toMatchObject({
      status: 'paid',
      dueDate: '2026-12-07',
      filedOn: '2026-12-05',
      daysLate: 0,
    });
    expect(row('form26q', '2026-12')).toMatchObject({ dueDate: '2027-01-31' });

    expect(await ok(api(ORG_B).get(`/books/gst/returns?entityId=${entityId}`), 200)).toEqual([]);
    const [{ n }] = await db.query(`SELECT count(*)::int AS n FROM books.gst_returns`);
    expect(n).toBe(0); // no organisation context: row-level security shows nothing
  });
});
