/**
 * Books performance test (Spec 3 §17: "trial balance and P&L under 3 seconds for a year with
 * 10 million journal lines"; docs/accounting/29-b8d-acceptance-performance.md). Runs only
 * when BOOKS_PERF_LINES is set, against a throw-away database (it drops the books schema):
 *
 *   BOOKS_IT_DATABASE_URL=postgres://… BOOKS_PERF_LINES=10000000 \
 *     npm run test:perf -w accounting-service
 *
 * It loads a fiscal year of journals month by month through the real posting path (drafts,
 * then posted: the balance check and the daily totals run for every journal), then times
 * the reports through the API, whole year and part months.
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

const url = process.env.BOOKS_IT_DATABASE_URL;
const LINES = Number(process.env.BOOKS_PERF_LINES ?? 0);
const LIMIT_MS = Number(process.env.BOOKS_PERF_LIMIT_MS ?? 3000);
const suite = url && LINES > 0 ? describe : describe.skip;

const ORG = '0192f7a0-0000-7000-8000-0000000000f1';
const LINES_PER_JOURNAL = 4;

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

suite(`Books performance: a year of ${LINES.toLocaleString('en-IN')} journal lines`, () => {
  let app: INestApplication;
  let db: DataSource;
  let entityId: string;
  const timings: string[] = [];

  const call = (path: string) =>
    request(app.getHttpServer()).get(path).set('x-organisation-id', ORG).set('x-user-id', 'perf');
  const timed = async (label: string, path: string) => {
    const started = Date.now();
    const r = await call(path);
    const ms = Date.now() - started;
    if (r.status !== 200) throw new Error(`${label}: ${r.status} ${JSON.stringify(r.body)}`);
    timings.push(`${label}: ${ms} ms`);
    return { ms, body: r.body as Json };
  };
  const asOrg = <T>(fn: (q: (sql: string, params?: unknown[]) => Promise<Json[]>) => Promise<T>) =>
    db.transaction(async (m) => {
      await m.query(`SELECT set_config('app.organisation_id', $1, true)`, [ORG]);
      return fn((sql, params) => m.query(sql, params));
    });

  beforeAll(
    async () => {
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
      const created = await request(app.getHttpServer())
        .post('/books/entities')
        .set('x-organisation-id', ORG)
        .send({
          name: 'Perf Brand',
          legalName: 'Perf Brand Private Limited',
          pan: 'AAACP9999K',
          stateCode: '27',
          booksBeginDate: '2026-04-01',
        });
      entityId = created.body.id;

      // Accounts to post to: pairs of (debit, credit) spread over the chart.
      const accounts = await asOrg((q) =>
        q(`SELECT id FROM books.accounts WHERE entity_id = $1 AND is_active ORDER BY code`, [
          entityId,
        ]),
      );
      const ids = accounts.map((a) => a.id as string);
      const periods = await asOrg((q) =>
        q(
          `SELECT id, to_char(period_start, 'YYYY-MM-DD') AS start, to_char(period_end, 'YYYY-MM-DD') AS "end"
           FROM books.periods WHERE entity_id = $1 ORDER BY period_start`,
          [entityId],
        ),
      );
      const journalsPerMonth = Math.ceil(LINES / LINES_PER_JOURNAL / periods.length);
      const loadStarted = Date.now();
      for (const p of periods) {
        await asOrg(async (q) => {
          // Drafts with their lines: two debits and two credits on accounts chosen by number.
          await q(
            `INSERT INTO books.journals (id, organisation_id, entity_id, journal_date, period_id, type, source_kind,
                                       narration, total_debit_paise, total_credit_paise, created_by)
           SELECT gen_random_uuid(), $1, $2,
                  $3::date + ((g % (($4::date - $3::date) + 1)))::int, $5, 'journal', 'manual',
                  'perf ' || g, 2 * (1000 + g % 9000), 2 * (1000 + g % 9000), 'perf'
             FROM generate_series(1, $6) g`,
            [ORG, entityId, p.start, p.end, p.id, journalsPerMonth],
          );
          await q(
            `INSERT INTO books.journal_lines (organisation_id, journal_id, entity_id, journal_date, line_no, account_id,
                                            debit_paise, credit_paise, debit_base_paise, credit_base_paise)
           SELECT j.organisation_id, j.id, j.entity_id, j.journal_date, n,
                  ($6::uuid[])[1 + (abs(hashtext(j.id::text || n)) % $7)],
                  CASE WHEN n <= 2 THEN j.total_debit_paise / 2 ELSE 0 END,
                  CASE WHEN n > 2 THEN j.total_debit_paise / 2 ELSE 0 END,
                  CASE WHEN n <= 2 THEN j.total_debit_paise / 2 ELSE 0 END,
                  CASE WHEN n > 2 THEN j.total_debit_paise / 2 ELSE 0 END
             FROM books.journals j CROSS JOIN generate_series(1, 4) n
            WHERE j.entity_id = $2 AND j.period_id = $5 AND j.status = 'draft'
              AND j.journal_date BETWEEN $3 AND $4 AND j.created_by = 'perf' AND j.organisation_id = $1`,
            [ORG, entityId, p.start, p.end, p.id, ids, ids.length],
          );
          // Posted: the balance check and the daily totals run at commit for each journal.
          await q(
            `UPDATE books.journals SET status = 'posted', journal_no = 'P' || replace(id::text, '-', ''),
                  posted_at = now(), posted_by = 'perf'
            WHERE entity_id = $1 AND period_id = $2 AND status = 'draft'`,
            [entityId, p.id],
          );
        });
      }
      timings.push(
        `load ${(journalsPerMonth * periods.length * LINES_PER_JOURNAL).toLocaleString('en-IN')} lines: ${Math.round((Date.now() - loadStarted) / 1000)} s`,
      );
      await db.query(`ANALYZE books.journal_lines`);
      await db.query(`ANALYZE books.account_day_totals`);
      await db.query(`ANALYZE books.journals`);
    },
    4 * 60 * 60 * 1000,
  );

  afterAll(async () => {
    // eslint-disable-next-line no-console
    console.log(
      `Books performance (${LINES.toLocaleString('en-IN')} lines)\n${timings.join('\n')}`,
    );
    await app?.close();
  });

  it(
    'has the lines, and the daily totals agree with them',
    async () => {
      const [{ n }] = await asOrg((q) =>
        q(`SELECT count(*)::bigint AS n FROM books.journal_lines WHERE entity_id = $1`, [entityId]),
      );
      expect(Number(n)).toBeGreaterThanOrEqual(LINES);
      const [{ lines }] = await asOrg((q) =>
        q(`SELECT sum(lines)::bigint AS lines FROM books.account_day_totals WHERE entity_id = $1`, [
          entityId,
        ]),
      );
      expect(Number(lines)).toBe(Number(n));
    },
    60 * 60 * 1000,
  );

  it.each([
    ['trial balance, whole year', '/books/reports/trial-balance?from=2026-04-01&to=2027-03-31'],
    ['trial balance, part months', '/books/reports/trial-balance?from=2026-04-16&to=2027-03-15'],
    [
      'P&L, whole year',
      '/books/reports/run/profit_and_loss?preset=custom&from=2026-04-01&to=2027-03-31',
    ],
    [
      'P&L, by month',
      '/books/reports/run/profit_and_loss?preset=custom&from=2026-04-01&to=2027-03-31&columns=month',
    ],
    [
      'balance sheet, year end',
      '/books/reports/run/balance_sheet?preset=custom&from=2026-04-01&to=2027-03-31',
    ],
  ])(`%s in under ${LIMIT_MS} ms`, async (label, path) => {
    await timed(`${label} (first)`, `${path}&entityId=${entityId}`);
    const { ms, body } = await timed(label, `${path}&entityId=${entityId}`);
    if (path.includes('trial-balance')) expect(body.balanced).toBe(true);
    expect(ms).toBeLessThan(LIMIT_MS);
  });
});
