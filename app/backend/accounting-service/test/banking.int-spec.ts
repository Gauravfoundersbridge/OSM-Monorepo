/**
 * Books B5 banking against a real PostgreSQL (docs/accounting/18-b5-banking.md), Spec 3
 * acceptance scenario 8: HDFC and ICICI statements imported, duplicates refused, a rule
 * categorises rent, the UTR matches an invoice, a transfer matches both accounts, an EMI is
 * split, bank charges carry GST, the reconciliation reaches zero and locks what it covers.
 * Same setup as invoices.int-spec.ts.
 */
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { readFileSync } from 'fs';
import { join } from 'path';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { BOOKS_ENTITIES, BooksModule } from '../src/books/books.module';
import { appConfig } from '../src/config/config';
import { BOOKS_MIGRATIONS } from '../src/database/migrations';
import { HttpExceptionFilter } from '../src/exceptions/http-exception.filter';
import { gstinCheckChar } from '../src/tax/gstin';

const url = process.env.BOOKS_IT_DATABASE_URL;
const suite = url ? describe : describe.skip;

const ORG_A = '0192f7a0-0000-7000-8000-0000000000a9';
const ORG_B = '0192f7a0-0000-7000-8000-0000000000b9';
const gstin = (body: string) => body + gstinCheckChar(body);
const OWN_MH = gstin('27AAACG1234K1Z');
const BEAUTY_MH = gstin('27AABCB5678M1Z');
const PACK_MH = gstin('27AABCP1234K1Z');
const HDFC_MH = gstin('27AAACH2702H1Z');
const fixture = (name: string) => readFileSync(join(__dirname, 'fixtures', name), 'utf8');

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

suite('Books banking (PostgreSQL)', () => {
  let app: INestApplication;
  let db: DataSource;
  let entityId: string;
  const id: Record<string, string> = {};
  const account: Record<string, string> = {};
  /** Statement lines by a word of their narration. */
  const line: Record<string, Json> = {};

  const api = (org = ORG_A) => ({
    get: (path: string) => request(app.getHttpServer()).get(path).set('x-organisation-id', org),
    post: (path: string, body: object = {}) =>
      request(app.getHttpServer())
        .post(path)
        .set('x-organisation-id', org)
        .set('x-user-id', 'it')
        .send(body),
    delete: (path: string) =>
      request(app.getHttpServer()).delete(path).set('x-organisation-id', org),
  });
  const ok = async (res: request.Test, status = 201) => {
    const r = await res;
    if (r.status !== status) throw new Error(`${r.status} ${JSON.stringify(r.body)}`);
    return r.body as Json;
  };
  const lines = async (bank: string) => {
    const page = await ok(
      api().get(`/books/bank-accounts/${id[bank]}/transactions?pageSize=100`),
      200,
    );
    for (const t of page.items as Json[])
      for (const word of [
        'BEAUTY',
        'RENT',
        'PACKRIGHT',
        'RAZORPAY',
        'TRF',
        'EMI',
        'SMS',
        'INTEREST',
        'HDFC0000001',
        'SWIFT',
      ])
        if ((t.narration as string).includes(word)) line[`${bank}:${word}`] = t;
    return page;
  };
  const bankAccount = (key: string) => ok(api().get(`/books/bank-accounts/${id[key]}`), 200);
  const journalLines = async (journalId: string) =>
    (await ok(api().get(`/books/journals/${journalId}`), 200)).lines as Json[];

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
      (id[key] = (await ok(api().post('/books/contacts', { entityId, ...body }))).id);
    await contact('beauty', {
      displayName: 'Beauty Mart Pvt Ltd',
      isCustomer: true,
      gstTreatment: 'registered',
      gstin: BEAUTY_MH,
      paymentTermsDays: 30,
    });
    await contact('pack', {
      displayName: 'PackRight Bottles',
      isCustomer: false,
      isVendor: true,
      gstTreatment: 'registered',
      gstin: PACK_MH,
      paymentTermsDays: 30,
    });
    // The bank charges GST on its fees; the credit needs the bank as a registered vendor.
    await contact('hdfcBank', {
      displayName: 'HDFC Bank Ltd',
      isCustomer: false,
      isVendor: true,
      gstTreatment: 'registered',
      gstin: HDFC_MH,
    });
    id.serum = (
      await ok(
        api().post('/books/items', {
          entityId,
          itemType: 'goods',
          name: 'Face Serum',
          hsnSac: '33049910',
          taxCode: 'GST18',
          salesPricePaise: 600_00,
          unit: 'pcs',
        }),
      )
    ).id;
    // Invoice INV/26-27/00001 of ₹70,800 (60,000 + 18% GST) and a bill of ₹14,868.
    const inv = await ok(
      api().post('/books/invoices', {
        entityId,
        customerId: id.beauty,
        invoiceDate: '2026-04-01',
        post: true,
        lines: [{ itemId: id.serum, quantity: 100 }],
      }),
    );
    expect(inv).toMatchObject({ invoiceNo: 'INV/26-27/00001', totalPaise: 70_800_00 });
    id.invoice = inv.id;
    const bill = await ok(
      api().post('/books/bills', {
        entityId,
        vendorId: id.pack,
        billNo: 'PRB-118',
        billDate: '2026-04-01',
        post: true,
        lines: [
          {
            description: 'Serum bottles',
            quantity: 1,
            unitPricePaise: 12_600_00,
            taxCode: 'GST18',
          },
        ],
      }),
    );
    expect(bill.totalPaise).toBe(14_868_00);
    id.bill = bill.id;
  });

  afterAll(async () => app?.close());

  it('migration down and up again', async () => {
    const exists = async () =>
      (await db.query(`SELECT to_regclass('books.bank_transactions') IS NOT NULL AS e`))[0]
        .e as boolean;
    expect(await exists()).toBe(true);
    for (let i = 0; i < BOOKS_MIGRATIONS.length && (await exists()); i++)
      await db.undoLastMigration();
    expect(await exists()).toBe(false);
    await db.runMigrations();
    expect(await exists()).toBe(true);
  });

  it('bank accounts with an opening balance; only the last 4 digits of the number', async () => {
    const bad = await api()
      .post('/books/bank-accounts', {
        entityId,
        name: 'HDFC',
        type: 'current',
        accountNoLast4: '50100012345678',
      })
      .expect(400);
    expect(JSON.stringify(bad.body)).toContain('accountNoLast4');

    const hdfc = await ok(
      api().post('/books/bank-accounts', {
        entityId,
        name: 'HDFC Current',
        bankName: 'HDFC Bank',
        type: 'current',
        accountNoLast4: '1234',
        ifsc: 'HDFC0000001',
        statementParser: 'hdfc',
        openingBalancePaise: 5_00_000_00,
        openingDate: '2026-04-01',
      }),
    );
    id.hdfc = hdfc.id;
    expect(hdfc).toMatchObject({
      ledgerCode: '1100.01',
      booksBalancePaise: 5_00_000_00,
      lastReconciledOn: '2026-04-01',
      uncategorisedCount: 0,
    });
    const icici = await ok(
      api().post('/books/bank-accounts', {
        entityId,
        name: 'ICICI Current',
        bankName: 'ICICI Bank',
        type: 'current',
        accountNoLast4: '4321',
        statementParser: 'icici',
        openingBalancePaise: 25_000_00,
        openingDate: '2026-04-01',
      }),
    );
    id.icici = icici.id;
    expect(icici.ledgerCode).toBe('1100.02');
    // The opening balance is posted against "Opening balance adjustments".
    const opening = await journalLines(hdfc.openingJournalId);
    expect(opening).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ accountId: hdfc.accountId, debitPaise: 5_00_000_00 }),
        expect.objectContaining({
          accountId: account.opening_balance_offset,
          creditPaise: 5_00_000_00,
        }),
      ]),
    );
  });

  it('statement import: preview saves nothing, duplicates are never added again', async () => {
    const path = `/books/bank-accounts/${id.hdfc}/statements`;
    const body = { fileName: 'hdfc-april.csv', content: fixture('hdfc-statement.csv') };
    const preview = await ok(api().post(path, { ...body, preview: true }));
    expect(preview).toMatchObject({
      preview: true,
      rowsRead: 8,
      rowsNew: 8,
      importId: null,
      problems: [],
    });
    expect((await lines('hdfc')).total).toBe(0);

    const first = await ok(api().post(path, body));
    expect(first).toMatchObject({
      rowsNew: 8,
      rowsDuplicate: 0,
      from: '2026-04-02',
      to: '2026-04-30',
      closingBalancePaise: 4_81_605_40,
    });
    const again = await ok(api().post(path, { ...body, fileName: 'hdfc-april-again.csv' }));
    expect(again).toMatchObject({ rowsNew: 0, rowsDuplicate: 8 });
    expect((await lines('hdfc')).total).toBe(8);

    const icici = await ok(
      api().post(`/books/bank-accounts/${id.icici}/statements`, {
        fileName: 'icici-april.csv',
        content: fixture('icici-statement.csv'),
      }),
    );
    expect(icici).toMatchObject({ rowsNew: 2, closingBalancePaise: 1_21_460_00 });
    await lines('icici');
    expect((await ok(api().get(`/books/bank-accounts/${id.hdfc}/statements`), 200)).length).toBe(2);
    expect(await bankAccount('hdfc')).toMatchObject({
      bankBalancePaise: 4_81_605_40,
      uncategorisedCount: 8,
    });
  });

  it('a rule categorises the rent; confirmed in bulk', async () => {
    const rule = await ok(
      api().post('/books/bank-rules', {
        entityId,
        name: 'Monthly rent',
        bankAccountId: id.hdfc,
        direction: 'debit',
        conditions: { narrationContains: ['RENT'] },
        action: { kind: 'categorise', accountId: account.rent },
      }),
    );
    await lines('hdfc');
    const rent = line['hdfc:RENT'];
    expect(rent.suggestions[0]).toMatchObject({ kind: 'rule', ruleId: rule.id });
    // The rule only suggests; nothing is posted until confirmed.
    expect(rent.status).toBe('uncategorised');
    const results = await ok(
      api().post('/books/bank-transactions/bulk', {
        action: 'apply_rule',
        ids: [rent.id, line['hdfc:SMS'].id],
      }),
    );
    expect(results).toEqual([
      expect.objectContaining({ id: rent.id, ok: true }),
      expect.objectContaining({ id: line['hdfc:SMS'].id, ok: false }),
    ]);
    const after = await ok(api().get(`/books/bank-transactions/${rent.id}`), 200);
    expect(after).toMatchObject({ status: 'categorised', ruleId: rule.id });
    expect(await journalLines(after.createdJournalId)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ accountId: account.rent, debitPaise: 50_000_00 }),
      ]),
    );
  });

  it('the UTR names the invoice: a payment received settles it', async () => {
    const beauty = line['hdfc:BEAUTY'];
    expect(beauty.suggestions[0]).toMatchObject({
      kind: 'invoice',
      confidence: 1,
      contactId: id.beauty,
      targets: [{ id: id.invoice, amountPaise: 70_800_00 }],
    });
    const done = await ok(
      api().post(`/books/bank-transactions/${beauty.id}/receive-payment`, {
        customerId: id.beauty,
        allocations: [{ documentId: id.invoice, amountPaise: 70_800_00 }],
      }),
    );
    expect(done).toMatchObject({ status: 'matched', documentKind: 'payment_received' });
    const invoice = await ok(api().get(`/books/invoices/${id.invoice}`), 200);
    expect(invoice.balancePaise).toBe(0);
  });

  it('the vendor payment settles the bill (amount and name)', async () => {
    const pack = line['hdfc:PACKRIGHT'];
    expect(pack.suggestions[0]).toMatchObject({
      kind: 'bill',
      confidence: 0.8,
      contactId: id.pack,
    });
    await ok(
      api().post(`/books/bank-transactions/${pack.id}/make-payment`, {
        vendorId: id.pack,
        allocations: [{ documentId: id.bill, amountPaise: 14_868_00 }],
      }),
    );
    expect((await ok(api().get(`/books/bills/${id.bill}`), 200)).balancePaise).toBe(0);
  });

  it('a transfer matches the line in both accounts', async () => {
    const out = line['hdfc:TRF'];
    const into = line['icici:HDFC0000001'];
    expect(out.suggestions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: 'transfer',
          targets: [expect.objectContaining({ id: into.id })],
        }),
      ]),
    );
    await ok(
      api().post(`/books/bank-transactions/${out.id}/transfer`, {
        toBankAccountId: id.icici,
        counterpartTransactionId: into.id,
      }),
    );
    const other = await ok(api().get(`/books/bank-transactions/${into.id}`), 200);
    expect(other.status).not.toBe('uncategorised');
    expect(other.transferTxnId).toBe(out.id);
  });

  it('a loan EMI is split into principal and interest by the schedule', async () => {
    const loan = await ok(
      api().post('/books/loans', {
        entityId,
        name: 'HDFC term loan 998877',
        lender: 'HDFC Bank',
        principalPaise: 5_00_000_00,
        annualRateBp: 1200,
        tenureMonths: 24,
        firstEmiDate: '2026-04-15',
        bankAccountId: id.hdfc,
      }),
    );
    id.loan = loan.id;
    expect(loan).toMatchObject({
      emiPaise: 23_537_00,
      loanAccountName: expect.stringMatching(/^2900\.01 /),
    });
    expect(loan.installments).toHaveLength(24);
    expect(loan.installments[0]).toMatchObject({
      interestPaise: 5_000_00,
      principalPaise: 18_537_00,
    });

    await lines('hdfc');
    const emi = line['hdfc:EMI'];
    expect(emi.suggestions).toEqual(
      expect.arrayContaining([expect.objectContaining({ kind: 'loan_emi', loanId: loan.id })]),
    );
    const done = await ok(
      api().post(`/books/bank-transactions/${emi.id}/loan-emi`, { loanId: loan.id }),
    );
    expect(await journalLines(done.createdJournalId)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ accountId: loan.loanAccountId, debitPaise: 18_537_00 }),
        expect.objectContaining({ accountId: account.interest_expense, debitPaise: 5_000_00 }),
      ]),
    );
    const after = await ok(api().get(`/books/loans/${loan.id}`), 200);
    expect(after).toMatchObject({ paidCount: 1, outstandingPrincipalPaise: 4_81_463_00 });
  });

  it('bank charges with GST become an expense; interest and the gateway payout are categorised', async () => {
    const sms = await ok(
      api().post(`/books/bank-transactions/${line['hdfc:SMS'].id}/categorise`, {
        contactId: id.hdfcBank,
        lines: [
          {
            accountId: account.bank_charges,
            amountPaise: 23_60,
            taxCode: 'GST18',
            isService: true,
          },
        ],
      }),
    );
    expect(sms).toMatchObject({ status: 'categorised', documentKind: 'expense' });
    const expense = await ok(api().get(`/books/expenses/${sms.documentId}`), 200);
    expect(expense).toMatchObject({ amountPaise: 20_00, totalPaise: 23_60, itcPaise: 3_60 });

    // GST on money received belongs on an invoice.
    const refused = await api()
      .post(`/books/bank-transactions/${line['hdfc:INTEREST'].id}/categorise`, {
        lines: [{ accountId: account.interest_income, amountPaise: 1_234_00, taxCode: 'GST18' }],
      })
      .expect(422);
    expect(refused.body.errors[0]).toContain('GST on money received');
    await ok(
      api().post(`/books/bank-transactions/${line['hdfc:INTEREST'].id}/categorise`, {
        lines: [{ accountId: account.interest_income, amountPaise: 1_234_00 }],
      }),
    );
    // A split must add up to the line.
    const split = await api()
      .post(`/books/bank-transactions/${line['hdfc:RAZORPAY'].id}/categorise`, {
        lines: [
          { accountId: account['4100'] ?? account.interest_income, amountPaise: 90_000_00 },
          { accountId: account.bank_charges, amountPaise: 7_000_00 },
        ],
      })
      .expect(422);
    expect(split.body.errors[0]).toContain('add up to');
    await ok(
      api().post(`/books/bank-transactions/${line['hdfc:RAZORPAY'].id}/categorise`, {
        lines: [
          {
            accountId: account.customer_advances,
            amountPaise: 98_000_00,
            description: 'Gateway payout',
          },
        ],
      }),
    );
  });

  it('exclude and restore a line', async () => {
    const chq = line['icici:SWIFT'];
    await api().post(`/books/bank-transactions/${chq.id}/exclude`, {}).expect(400);
    const ex = await ok(
      api().post(`/books/bank-transactions/${chq.id}/exclude`, {
        reason: 'Duplicate cheque entry',
      }),
    );
    expect(ex.status).toBe('excluded');
    expect((await ok(api().post(`/books/bank-transactions/${chq.id}/restore`))).status).toBe(
      'uncategorised',
    );
  });

  it('reconciliation reaches zero, completes, and locks what it covers', async () => {
    expect((await bankAccount('hdfc')).uncategorisedCount).toBe(0);
    // Starts from the day after the opening balance, with every matched entry ticked.
    const recon = await ok(
      api().post(`/books/bank-accounts/${id.hdfc}/reconciliations`, {
        periodEnd: '2026-04-30',
        statementClosingPaise: 4_81_605_40,
      }),
    );
    id.recon = recon.id;
    expect(recon).toMatchObject({ periodStart: '2026-04-02', status: 'draft' });
    expect(recon.summary.differencePaise).toBe(0);
    expect(recon.entries.every((e: Json) => e.ticked)).toBe(true);
    // One reconciliation in progress per account.
    await api()
      .post(`/books/bank-accounts/${id.hdfc}/reconciliations`, {
        periodEnd: '2026-04-30',
        statementClosingPaise: 0,
      })
      .expect(422);

    const done = await ok(api().post(`/books/bank-reconciliations/${recon.id}/complete`));
    expect(done.status).toBe('completed');
    expect(await bankAccount('hdfc')).toMatchObject({
      booksBalancePaise: 4_81_605_40,
      differencePaise: 0,
      lastReconciledOn: '2026-04-30',
    });
    const locked = await api()
      .post(`/books/bank-transactions/${line['hdfc:RENT'].id}/unmatch`)
      .expect(422);
    expect(JSON.stringify(locked.body)).toContain('reconciled');
  });

  it('a reconciliation that does not add up cannot complete', async () => {
    const icici = await ok(
      api().post(`/books/bank-accounts/${id.icici}/reconciliations`, {
        periodEnd: '2026-04-30',
        statementClosingPaise: 1_21_460_00,
      }),
    );
    // The cheque is still uncategorised: ₹3,540 short.
    expect(icici).toMatchObject({ uncategorisedLines: 1 });
    expect(icici.summary.differencePaise).toBe(-3_540_00);
    const refused = await api()
      .post(`/books/bank-reconciliations/${icici.id}/complete`)
      .expect(422);
    expect(refused.body.errors[0]).toContain('₹-3540.00');
    await api().delete(`/books/bank-reconciliations/${icici.id}`).expect(204);
  });

  it('undo the reconciliation; then unmatch reverses only what the bank line created', async () => {
    await api().post(`/books/bank-reconciliations/${id.recon}/undo`, {}).expect(400);
    const undone = await ok(
      api().post(`/books/bank-reconciliations/${id.recon}/undo`, { reason: 'Rent was for May' }),
    );
    expect(undone.status).toBe('undone');
    const before = await ok(api().get(`/books/bank-transactions/${line['hdfc:RENT'].id}`), 200);
    const rent = await ok(api().post(`/books/bank-transactions/${line['hdfc:RENT'].id}/unmatch`));
    expect(rent).toMatchObject({ status: 'uncategorised', createdJournalId: null });
    const reversed = await ok(api().get(`/books/journals/${before.createdJournalId}`), 200);
    expect(reversed.reversedById).toBeTruthy();

    // The payment received stays (it is a document of its own); the line is free again.
    const beauty = await ok(
      api().post(`/books/bank-transactions/${line['hdfc:BEAUTY'].id}/unmatch`),
    );
    expect(beauty.status).toBe('uncategorised');
    expect(beauty.kept.join(' ')).toContain('payment');
    expect((await ok(api().get(`/books/invoices/${id.invoice}`), 200)).balancePaise).toBe(0);
    // Now the payment's book entry is suggested back for the same line.
    const again = await ok(api().get(`/books/bank-transactions/${line['hdfc:BEAUTY'].id}`), 200);
    expect(again.suggestions[0]).toMatchObject({ kind: 'entry' });
    await ok(
      api().post(`/books/bank-transactions/${again.id}/match`, {
        journalLineIds: again.suggestions[0].targets.map((t: Json) => t.id),
      }),
    );
  });

  it('organisation B sees none of it', async () => {
    expect(await ok(api(ORG_B).get(`/books/bank-accounts?entityId=${entityId}`), 200)).toEqual([]);
    await api(ORG_B).get(`/books/bank-accounts/${id.hdfc}`).expect(404);
    await api(ORG_B).get(`/books/bank-transactions/${line['hdfc:RENT'].id}`).expect(404);
  });
});
