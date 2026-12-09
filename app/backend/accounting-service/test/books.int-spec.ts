/**
 * Books ledger core against a real PostgreSQL (Spec 3 §17 scenarios that B1 covers).
 *
 * Runs only when BOOKS_IT_DATABASE_URL is set, e.g.
 *   BOOKS_IT_DATABASE_URL=postgres://oms:oms@localhost:5432/oms_books_it npm run test:int -w accounting-service
 * The database is wiped (books schema dropped) and migrated from zero. Use a role WITHOUT
 * superuser/BYPASSRLS, otherwise the row-level-security checks below cannot fail.
 */
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { BOOKS_ENTITIES, BooksModule } from '../src/books/books.module';
import { CreateBooksLedgerCore1765267200000 } from '../src/database/migrations/1765267200000-CreateBooksLedgerCore';
import { HttpExceptionFilter } from '../src/exceptions/http-exception.filter';

const url = process.env.BOOKS_IT_DATABASE_URL;
const suite = url ? describe : describe.skip;

const ORG_A = '0192f7a0-0000-7000-8000-00000000000a';
const ORG_B = '0192f7a0-0000-7000-8000-00000000000b';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

suite('Books ledger core (PostgreSQL)', () => {
  let app: INestApplication;
  let db: DataSource;
  let entityId: string;
  const acct: Record<string, string> = {};

  const api = (org = ORG_A) => ({
    get: (path: string) => request(app.getHttpServer()).get(path).set('x-organisation-id', org),
    post: (path: string, body: object = {}) =>
      request(app.getHttpServer())
        .post(path)
        .set('x-organisation-id', org)
        .set('x-user-id', 'it-user')
        .send(body),
    patch: (path: string, body: object) =>
      request(app.getHttpServer()).patch(path).set('x-organisation-id', org).send(body),
    delete: (path: string) =>
      request(app.getHttpServer()).delete(path).set('x-organisation-id', org),
  });

  const journal = (date: string, lines: Array<[string, number, number]>, extra: object = {}) => ({
    entityId,
    journalDate: date,
    narration: 'IT journal',
    lines: lines.map(([code, debitPaise, creditPaise]) => ({
      accountId: acct[code],
      debitPaise,
      creditPaise,
    })),
    ...extra,
  });

  const event = (type: string, occurredAt: string, data: Json) => ({
    id: randomUUID(),
    type,
    entity_id: entityId,
    occurred_at: occurredAt,
    aggregate: { kind: 'order', id: String(data.order_no ?? 'x') },
    data,
  });

  /** Runs raw SQL as the application would: inside a transaction with the org context. */
  const asOrg = (
    org: string,
    work: (q: (sql: string, params?: unknown[]) => Promise<Json[]>) => Promise<unknown>,
  ) =>
    db.transaction(async (m) => {
      await m.query(`SELECT set_config('app.organisation_id', $1, true)`, [org]);
      return work((sql, params) => m.query(sql, params));
    });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        TypeOrmModule.forRoot({
          type: 'postgres',
          url,
          entities: BOOKS_ENTITIES,
          migrations: [CreateBooksLedgerCore1765267200000],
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
  });

  afterAll(async () => app?.close());

  it('creates a legal entity with the D2C chart, FY 2026-27 and a journal series', async () => {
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
    expect(res.body.accountsSeeded).toBeGreaterThan(90);
    expect(res.body.fiscalYear).toMatchObject({ name: 'FY 2026-27', periods: 12 });
    const accounts = await api().get(`/books/accounts?entityId=${entityId}`).expect(200);
    for (const a of accounts.body as Json[]) acct[a.code] = a.id;
    expect(acct['1211']).toBeDefined(); // Amazon receivable
    await api()
      .post('/books/entities', {
        name: 'Glow Labs',
        legalName: 'x',
        stateCode: '27',
        booksBeginDate: '2026-04-01',
      })
      .expect(409);
  });

  it('posts a balanced manual journal with a gapless fiscal-year number', async () => {
    const draft = await api()
      .post(
        '/books/journals',
        journal(
          '2026-04-10',
          [
            ['6710', 5000000],
            ['1100', 0, 5000000],
          ].map(fix),
        ),
      )
      .expect(201);
    expect(draft.body).toMatchObject({ status: 'draft', journalNo: null });
    const posted = await api().post(`/books/journals/${draft.body.id}/post`).expect(200);
    expect(posted.body).toMatchObject({
      status: 'posted',
      journalNo: 'JV/26-27/000001',
      totalDebitPaise: 5000000,
    });
    expect(posted.body.lines.map((l: Json) => l.accountCode)).toEqual(['6710', '1100']);
    const second = await api()
      .post('/books/journals', {
        ...journal('2026-04-11', [
          ['1100', 2500000, 0],
          ['3000', 0, 2500000],
        ]),
        post: true,
      })
      .expect(201);
    expect(second.body.journalNo).toBe('JV/26-27/000002');
  });

  it('refuses an unbalanced journal with the difference, and keeps drafts editable', async () => {
    const draft = await api()
      .post(
        '/books/journals',
        journal('2026-04-12', [
          ['6720', 1000, 0],
          ['1100', 0, 999],
        ]),
      )
      .expect(201);
    const res = await api().post(`/books/journals/${draft.body.id}/post`).expect(422);
    expect(res.body.exceptionMessage).toContain('journal.unbalanced');
    await api()
      .post('/books/journals', {
        ...journal('2026-04-12', [
          ['6720', 1000, 0],
          ['1100', 0, 999],
        ]),
        post: true,
      })
      .expect(422);
    await api().delete(`/books/journals/${draft.body.id}`).expect(204);
  });

  it('enforces balance and immutability in the database itself', async () => {
    // A posted journal whose lines do not balance fails at commit, even written by hand.
    await expect(
      asOrg(ORG_A, async (q) => {
        const [period] = await q(
          `SELECT id FROM books.periods WHERE entity_id = $1 AND name = '2026-04'`,
          [entityId],
        );
        const [j] = await q(
          `INSERT INTO books.journals (organisation_id, entity_id, journal_date, period_id, source_kind, total_debit_paise, total_credit_paise)
           VALUES ($1, $2, '2026-04-15', $3, 'manual', 100, 100) RETURNING id`,
          [ORG_A, entityId, period.id],
        );
        for (const [code, d, c, n] of [
          ['1100', 100, 0, 1],
          ['3000', 0, 90, 2],
        ] as const)
          await q(
            `INSERT INTO books.journal_lines (organisation_id, journal_id, entity_id, journal_date, line_no, account_id, debit_paise, credit_paise, debit_base_paise, credit_base_paise)
             VALUES ($1, $2, $3, '2026-04-15', $4, $5, $6, $7, $6, $7)`,
            [ORG_A, j.id, entityId, n, acct[code], d, c],
          );
        await q(
          `UPDATE books.journals SET status = 'posted', journal_no = 'HAND-1', posted_at = now() WHERE id = $1`,
          [j.id],
        );
      }),
    ).rejects.toThrow('books.journal_unbalanced');

    const [posted] = await asOrg(ORG_A, (q) =>
      q(`SELECT id FROM books.journals WHERE journal_no = 'JV/26-27/000001'`),
    ).then((r) => r as Json[]);
    await expect(
      asOrg(ORG_A, (q) =>
        q(`UPDATE books.journal_lines SET debit_paise = 1 WHERE journal_id = $1`, [posted.id]),
      ),
    ).rejects.toThrow('books.journal_immutable');
    await expect(
      asOrg(ORG_A, (q) =>
        q(`UPDATE books.journals SET narration = 'edited' WHERE id = $1`, [posted.id]),
      ),
    ).rejects.toThrow('books.journal_immutable');
    await expect(
      asOrg(ORG_A, (q) => q(`DELETE FROM books.journals WHERE id = $1`, [posted.id])),
    ).rejects.toThrow('books.journal_immutable');
  });

  it('reverses a posted journal with a linked reversing entry', async () => {
    const original = await api()
      .post('/books/journals', {
        ...journal('2026-04-20', [
          ['6730', 300000, 0],
          ['1100', 0, 300000],
        ]),
        post: true,
      })
      .expect(201);
    const reversal = await api()
      .post(`/books/journals/${original.body.id}/reverse`, { reason: 'Booked to wrong vendor' })
      .expect(201);
    expect(reversal.body).toMatchObject({
      sourceKind: 'reversal',
      reversalOfId: original.body.id,
      status: 'posted',
    });
    expect(
      reversal.body.lines.map((l: Json) => [l.accountCode, l.debitPaise, l.creditPaise]),
    ).toEqual([
      ['6730', 0, 300000],
      ['1100', 300000, 0],
    ]);
    const after = await api().get(`/books/journals/${original.body.id}`).expect(200);
    expect(after.body).toMatchObject({ status: 'reversed', reversedById: reversal.body.id });
    await api()
      .post(`/books/journals/${original.body.id}/reverse`, { reason: 'again' })
      .expect(422);
  });

  it('numbers concurrent postings without gaps or duplicates', async () => {
    const results = await Promise.all(
      Array.from({ length: 12 }, () =>
        api().post('/books/journals', {
          ...journal('2026-05-02', [
            ['6720', 100, 0],
            ['1100', 0, 100],
          ]),
          post: true,
        }),
      ),
    );
    expect(results.every((r) => r.status === 201)).toBe(true);
    const numbers = results
      .map((r) => Number(r.body.journalNo.split('/')[2]))
      .sort((a, b) => a - b);
    expect(new Set(numbers).size).toBe(12);
    expect(numbers[11] - numbers[0]).toBe(11);
  });

  describe('posting engine', () => {
    const invoicedRule = {
      eventType: 'oms.order.invoiced',
      name: 'Marketplace sale',
      conditions: { 'data.channel_kind': 'marketplace' },
      template: {
        narration: 'Invoice {{data.invoice_no}} ({{data.platform}})',
        date: 'data.invoice_date',
        sourceId: 'data.invoice_id',
        lines: [
          {
            account: 'marketplace_receivable.{{data.platform}}',
            side: 'debit',
            amount: 'data.total_paise',
          },
          { account: 'sales_revenue.marketplace', side: 'credit', amount: 'data.taxable_paise' },
          { account: 'output_gst.igst', side: 'credit', amount: 'data.igst_paise', optional: true },
          { account: 'output_gst.cgst', side: 'credit', amount: 'data.cgst_paise', optional: true },
          { account: 'output_gst.sgst', side: 'credit', amount: 'data.sgst_paise', optional: true },
        ],
      },
      effectiveFrom: '2026-04-01',
    };
    const invoice = (platform: string, date: string, extra: Json = {}) =>
      event('oms.order.invoiced', `${date}T10:00:00+05:30`, {
        channel_kind: 'marketplace',
        platform,
        invoice_no: `INV-${platform}-${date}`,
        invoice_id: randomUUID(),
        invoice_date: date,
        total_paise: 118000,
        taxable_paise: 100000,
        igst_paise: 18000,
        ...extra,
      });
    let ruleId: string;

    it('posts an event through a versioned rule, once per event id', async () => {
      const rule = await api()
        .post('/books/posting/rules', { entityId, ...invoicedRule })
        .expect(201);
      ruleId = rule.body.id;
      expect(rule.body.version).toBe(1);
      const e = invoice('Amazon', '2026-06-05');
      const first = await api().post('/books/posting/events', e).expect(201);
      expect(first.body).toMatchObject({ outcome: 'posted', exceptionId: null });
      const j = await api().get(`/books/journals/${first.body.journalId}`).expect(200);
      expect(j.body).toMatchObject({
        sourceKind: 'automatic',
        eventType: 'oms.order.invoiced',
        postingRuleId: ruleId,
        ruleVersion: 1,
        journalDate: '2026-06-05',
        narration: `Invoice INV-Amazon-2026-06-05 (Amazon)`,
      });
      expect(j.body.lines.map((l: Json) => [l.accountCode, l.debitPaise, l.creditPaise])).toEqual([
        ['1211', 118000, 0],
        ['4020', 0, 100000],
        ['2203', 0, 18000],
      ]);
      const again = await api().post('/books/posting/events', e).expect(200);
      expect(again.body).toMatchObject({ outcome: 'duplicate', journalId: first.body.journalId });
    });

    it('falls back from a specific control account to its parent key', async () => {
      const res = await api()
        .post('/books/posting/events', invoice('JioMart', '2026-06-06'))
        .expect(201);
      const j = await api().get(`/books/journals/${res.body.journalId}`).expect(200);
      expect(j.body.lines[0].accountCode).toBe('1210');
    });

    it('turns an unknown account into an exception, and replays it once mapped', async () => {
      await api()
        .post('/books/posting/rules', {
          entityId,
          eventType: 'wms.stock.adjusted',
          name: 'Shrinkage',
          template: {
            lines: [
              { account: 'shrinkage_by_location', side: 'debit', amount: 'data.value_paise' },
              { account: 'inventory', side: 'credit', amount: 'data.value_paise' },
            ],
          },
          effectiveFrom: '2026-04-01',
        })
        .expect(201);
      const res = await api()
        .post(
          '/books/posting/events',
          event('wms.stock.adjusted', '2026-06-07T09:00:00Z', { value_paise: 4500 }),
        )
        .expect(201);
      expect(res.body).toMatchObject({
        outcome: 'exception',
        reason: 'missing_account',
        journalId: null,
      });
      const open = await api().get('/books/posting/exceptions?status=open').expect(200);
      expect(open.body.items.map((x: Json) => x.id)).toContain(res.body.exceptionId);
      await api()
        .post('/books/accounts', {
          entityId,
          code: '5220',
          name: 'Shrinkage by location',
          accountType: 'cost_of_goods_sold',
          systemKey: 'shrinkage_by_location',
        })
        .expect(201);
      const replay = await api()
        .post(`/books/posting/exceptions/${res.body.exceptionId}/replay`)
        .expect(200);
      expect(replay.body.outcome).toBe('posted');
      const closed = await api().get('/books/posting/exceptions?status=resolved').expect(200);
      expect(closed.body.items.find((x: Json) => x.id === res.body.exceptionId)).toMatchObject({
        status: 'resolved',
        journalId: replay.body.journalId,
        attempts: 2,
      });
    });

    it('never plugs an unbalanced event, and reports a missing rule', async () => {
      const res = await api()
        .post('/books/posting/events', invoice('Amazon', '2026-06-08', { igst_paise: 17000 }))
        .expect(201);
      expect(res.body).toMatchObject({ outcome: 'exception', reason: 'unbalanced' });
      const none = await api()
        .post(
          '/books/posting/events',
          event('oms.refund.executed', '2026-06-08T09:00:00Z', { amount_paise: 1 }),
        )
        .expect(201);
      expect(none.body).toMatchObject({ outcome: 'exception', reason: 'no_rule' });
      const ignored = await api()
        .post(`/books/posting/exceptions/${none.body.exceptionId}/ignore`, { reason: 'Test event' })
        .expect(200);
      expect(ignored.body.status).toBe('ignored');
    });

    it('applies the rule version of the event date', async () => {
      const v2 = await api()
        .post('/books/posting/rules', {
          entityId,
          ...invoicedRule,
          template: { ...invoicedRule.template, narration: 'v2 {{data.invoice_no}}' },
          effectiveFrom: '2026-07-01',
        })
        .expect(201);
      expect(v2.body.version).toBe(2);
      const rules = await api()
        .get(`/books/posting/rules?entityId=${entityId}&eventType=oms.order.invoiced`)
        .expect(200);
      expect(rules.body.find((r: Json) => r.version === 1).effectiveTo).toBe('2026-06-30');
      const june = await api()
        .post('/books/posting/events', invoice('Flipkart', '2026-06-30'))
        .expect(201);
      const july = await api()
        .post('/books/posting/events', invoice('Flipkart', '2026-07-01'))
        .expect(201);
      expect((await api().get(`/books/journals/${june.body.journalId}`)).body.ruleVersion).toBe(1);
      expect((await api().get(`/books/journals/${july.body.journalId}`)).body.ruleVersion).toBe(2);
      await api()
        .post('/books/posting/rules', { entityId, ...invoicedRule, effectiveFrom: '2026-06-15' })
        .expect(422);
    });

    it('simulates a candidate template without writing', async () => {
      const count = () => asOrg(ORG_A, (q) => q(`SELECT count(*)::int AS n FROM books.journals`));
      const before = await count();
      const res = await api()
        .post('/books/posting/simulate', {
          entityId,
          template: invoicedRule.template,
          conditions: invoicedRule.conditions,
          events: [
            invoice('Myntra', '2026-07-02'),
            invoice('Myntra', '2026-07-02', { igst_paise: 1 }),
          ],
        })
        .expect(200);
      expect(res.body[0]).toMatchObject({ ok: true, totals: { debit: 118000, credit: 118000 } });
      expect(res.body[0].lines[0].accountCode).toBe('1213');
      expect(res.body[1]).toMatchObject({ ok: false, problem: { reason: 'unbalanced' } });
      expect(await count()).toEqual(before);
    });

    it('reverses the journal of an event when a *.reversed event arrives', async () => {
      const e = invoice('Nykaa', '2026-07-03');
      const posted = await api().post('/books/posting/events', e).expect(201);
      const rev = await api()
        .post(
          '/books/posting/events',
          event('oms.order.invoiced.reversed', '2026-07-04T10:00:00Z', { reverses_event_id: e.id }),
        )
        .expect(201);
      expect(rev.body.outcome).toBe('posted');
      expect((await api().get(`/books/journals/${posted.body.journalId}`)).body.status).toBe(
        'reversed',
      );
    });

    it('soft close: blocks manual entries, lets automatic ones in flagged late', async () => {
      const periods = await api().get(`/books/periods?entityId=${entityId}`).expect(200);
      const august = periods.body.find((p: Json) => p.name === '2026-08');
      await api().post(`/books/periods/${august.id}/soft-close`).expect(200);
      const manual = await api()
        .post('/books/journals', {
          ...journal('2026-08-10', [
            ['6720', 100, 0],
            ['1100', 0, 100],
          ]),
          post: true,
        })
        .expect(422);
      expect(manual.body.exceptionMessage).toContain('period.soft_closed');
      const auto = await api()
        .post('/books/posting/events', invoice('Amazon', '2026-08-10'))
        .expect(201);
      expect((await api().get(`/books/journals/${auto.body.journalId}`)).body.isLatePosting).toBe(
        true,
      );
    });

    it('lock: events land in exceptions with the next open period, and replay there', async () => {
      const periods = await api().get(`/books/periods?entityId=${entityId}`).expect(200);
      const august = periods.body.find((p: Json) => p.name === '2026-08');
      await api().post(`/books/periods/${august.id}/lock`).expect(200);
      await api()
        .post('/books/journals', {
          ...journal('2026-08-11', [
            ['6720', 100, 0],
            ['1100', 0, 100],
          ]),
          post: true,
        })
        .expect(422);
      const res = await api()
        .post('/books/posting/events', invoice('Amazon', '2026-08-12'))
        .expect(201);
      expect(res.body.reason).toBe('locked_period');
      const list = await api().get('/books/posting/exceptions?status=open').expect(200);
      expect(list.body.items.find((x: Json) => x.id === res.body.exceptionId).detail).toContain(
        '2026-09-01',
      );
      const replay = await api()
        .post(`/books/posting/exceptions/${res.body.exceptionId}/replay`, {
          postingDate: '2026-09-01',
        })
        .expect(200);
      expect((await api().get(`/books/journals/${replay.body.journalId}`)).body.journalDate).toBe(
        '2026-09-01',
      );
      await api().post(`/books/periods/${august.id}/reopen`).expect(400);
      await api()
        .post(`/books/periods/${august.id}/reopen`, { reason: 'Late courier bill' })
        .expect(200);
    });
  });

  it('produces a balanced trial balance and a general ledger with running balance', async () => {
    const tb = await api()
      .get(`/books/reports/trial-balance?entityId=${entityId}&from=2026-04-01&to=2027-03-31`)
      .expect(200);
    expect(tb.body.balanced).toBe(true);
    expect(tb.body.totals.debitPaise).toBe(tb.body.totals.creditPaise);
    const amazon = tb.body.rows.find((r: Json) => r.code === '1211');
    expect(amazon.closingDebitPaise).toBe(118000 * 3); // June, soft-closed August, replayed September
    const gl = await api()
      .get(
        `/books/reports/general-ledger?entityId=${entityId}&accountId=${acct['1211']}&from=2026-06-01&to=2026-12-31`,
      )
      .expect(200);
    expect(gl.body.rows.map((r: Json) => r.balancePaise)).toEqual([118000, 236000, 354000]);
    expect(gl.body.closingPaise).toBe(354000);
    const september = await api()
      .get(
        `/books/reports/general-ledger?entityId=${entityId}&accountId=${acct['1211']}&from=2026-09-01&to=2026-09-30`,
      )
      .expect(200);
    expect(september.body.openingPaise).toBe(236000);
  });

  it('protects system accounts and accounts with postings', async () => {
    await api().delete(`/books/accounts/${acct['1211']}`).expect(422);
    const bank = (await api().get(`/books/accounts/${acct['1100']}`)).body;
    await api()
      .patch(`/books/accounts/${acct['1100']}`, { version: bank.version, isActive: false })
      .expect(422);
    const renamed = await api()
      .patch(`/books/accounts/${acct['1100']}`, {
        version: bank.version,
        name: 'HDFC current account',
      })
      .expect(200);
    expect(renamed.body.name).toBe('HDFC current account');
    await api()
      .patch(`/books/accounts/${acct['1100']}`, { version: bank.version, name: 'stale' })
      .expect(409);
    await api()
      .post('/books/accounts', {
        entityId,
        code: '6999',
        name: 'Wrong group',
        accountType: 'expense',
        parentId: acct['1100'],
      })
      .expect(422);
  });

  it('isolates organisations through the API and row-level security', async () => {
    await api(ORG_B).get(`/books/entities/${entityId}`).expect(404);
    expect((await api(ORG_B).get(`/books/accounts?entityId=${entityId}`).expect(200)).body).toEqual(
      [],
    );
    await api(ORG_B)
      .post(
        '/books/journals',
        journal('2026-04-10', [
          ['6710', 1, 0],
          ['1100', 0, 1],
        ]),
      )
      .expect(422);
    const [seenByB] = (await asOrg(ORG_B, (q) =>
      q(`SELECT count(*)::int AS n FROM books.journal_lines`),
    )) as Json[];
    expect(seenByB.n).toBe(0);
    const [noContext] = await db.query(`SELECT count(*)::int AS n FROM books.journals`);
    expect(noContext.n).toBe(0);
    await expect(
      asOrg(ORG_B, (q) =>
        q(
          `INSERT INTO books.legal_entities (organisation_id, name, legal_name, state_code, books_begin_date)
           VALUES ($1, 'Sneaky', 'Sneaky', '27', '2026-04-01')`,
          [ORG_A],
        ),
      ),
    ).rejects.toThrow('row-level security');
  });
});

/** Lets the table literal above use [code, debit] for brevity. */
function fix(row: (string | number)[]): [string, number, number] {
  return [row[0] as string, (row[1] as number) ?? 0, (row[2] as number) ?? 0];
}
