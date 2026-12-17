import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Books B8d — performance (docs/accounting/29-b8d-acceptance-performance.md, Spec 3 §10
 * "journal_lines partitioned by month", §17 "trial balance and P&L under 3 seconds for a
 * year with 10 million journal lines … monthly aggregates maintained incrementally" — kept
 * per day, finer than asked, so any dates are answered without reading lines;
 * ADR-B007, ADR-B022):
 *  - journal_lines becomes a table partitioned by month of journal_date. Its key is
 *    (id, journal_date) and line numbers are unique per (journal_id, journal_date, line_no)
 *    — the same rules, as a journal has one date. A month's partition is made when the
 *    first journal of that month is written (trigger on journals), and 24 months ahead
 *    here. Partitions refuse direct access (row-level security on, no policy): they are
 *    read through journal_lines only, which keeps its organisation policy.
 *  - bank_clearings pointed to journal_lines by a foreign key, which a partitioned table
 *    cannot take on id alone: a trigger now checks the line exists (posted lines are never
 *    deleted, so it stays true).
 *  - account_day_totals: debits, credits and line counts per account and day (opening
 *    journals apart), added when a journal is posted (at commit, with the balance check).
 *    Reports not filtered by GSTIN, location or cost centre read these instead of the lines:
 *    a year is at most a few hundred accounts × 365 days, whatever the volume.
 *  - The balance check reads a journal's lines with its date, so it looks in one partition.
 */

const POLICY = `
  USING ("organisation_id" = NULLIF(current_setting('app.organisation_id', true), '')::uuid)
  WITH CHECK ("organisation_id" = NULLIF(current_setting('app.organisation_id', true), '')::uuid)`;

const LINE_INDEXES = [
  `CREATE INDEX "ix_journal_lines_account_date" ON "books"."journal_lines" ("organisation_id", "entity_id", "account_id", "journal_date")`,
  `CREATE INDEX "ix_journal_lines_party" ON "books"."journal_lines" ("organisation_id", "entity_id", "party_id", "journal_date") WHERE "party_id" IS NOT NULL`,
  `CREATE INDEX "ix_journal_lines_sub_ledger" ON "books"."journal_lines" ("organisation_id", "account_id", "sub_ledger_kind", "sub_ledger_id") WHERE "sub_ledger_id" IS NOT NULL`,
];

const LINE_FKS = [
  `ALTER TABLE "books"."journal_lines" ADD CONSTRAINT "fk_journal_lines_journal" FOREIGN KEY ("journal_id", "entity_id", "journal_date")
     REFERENCES "books"."journals" ("id", "entity_id", "journal_date") ON DELETE CASCADE ON UPDATE CASCADE`,
  `ALTER TABLE "books"."journal_lines" ADD CONSTRAINT "fk_journal_lines_account" FOREIGN KEY ("entity_id", "account_id")
     REFERENCES "books"."accounts" ("entity_id", "id") ON DELETE RESTRICT`,
];

/** The balance check of B1 (CreateBooksLedgerCore), with `lines_where` for the lines. */
const balanceCheck = (linesWhere: string) => `
  CREATE OR REPLACE FUNCTION "books"."check_journal_balance"() RETURNS trigger LANGUAGE plpgsql AS $$
  DECLARE
    j record;
    d bigint; c bigint; db bigint; cb bigint; n integer;
  BEGIN
    SELECT "status", "total_debit_paise", "total_credit_paise", "journal_date" INTO j
      FROM "books"."journals" WHERE "id" = NEW.id;
    IF NOT FOUND OR j.status = 'draft' THEN
      RETURN NULL;
    END IF;
    SELECT COALESCE(sum("debit_paise"), 0), COALESCE(sum("credit_paise"), 0),
           COALESCE(sum("debit_base_paise"), 0), COALESCE(sum("credit_base_paise"), 0), count(*)
      INTO d, c, db, cb, n
      FROM "books"."journal_lines" WHERE ${linesWhere};
    IF n < 2 THEN
      RAISE EXCEPTION 'books.journal_too_few_lines: journal % has % line(s)', NEW.id, n;
    END IF;
    IF d <> c OR db <> cb THEN
      RAISE EXCEPTION 'books.journal_unbalanced: journal % debits % credits % (base % / %)', NEW.id, d, c, db, cb;
    END IF;
    IF d = 0 THEN
      RAISE EXCEPTION 'books.journal_zero: journal % has no amount', NEW.id;
    END IF;
    IF d <> j.total_debit_paise OR c <> j.total_credit_paise THEN
      RAISE EXCEPTION 'books.journal_totals_mismatch: journal % header % / % lines % / %',
        NEW.id, j.total_debit_paise, j.total_credit_paise, d, c;
    END IF;
    RETURN NULL;
  END $$`;

/**
 * Copying lines and checking their foreign keys reads every organisation's rows: the
 * migration's owner is let past row-level security on the tables involved meanwhile.
 */
const OWNER_READS = ['journals', 'accounts', 'bank_clearings'];
const ownerReads = async (q: (sql: string) => Promise<unknown>, on: boolean) => {
  for (const table of OWNER_READS)
    await q(`ALTER TABLE "books"."${table}" ${on ? 'NO FORCE' : 'FORCE'} ROW LEVEL SECURITY`);
};

export class BooksPerformance1766563200000 implements MigrationInterface {
  name = 'BooksPerformance1766563200000';

  async up(queryRunner: QueryRunner): Promise<void> {
    const q = (sql: string, params?: unknown[]) => queryRunner.query(sql, params);
    await ownerReads(q, true);

    // ---------- monthly partitions ----------
    await q(`
      CREATE FUNCTION "books"."ensure_journal_partition"(d date) RETURNS void LANGUAGE plpgsql AS $$
      DECLARE
        first date := date_trunc('month', d)::date;
        part text := format('journal_lines_y%sm%s', to_char(first, 'YYYY'), to_char(first, 'MM'));
      BEGIN
        IF to_regclass(format('books.%I', part)) IS NOT NULL THEN
          RETURN;
        END IF;
        PERFORM pg_advisory_xact_lock(hashtext('books.journal_lines.partitions'));
        IF to_regclass(format('books.%I', part)) IS NOT NULL THEN
          RETURN;
        END IF;
        EXECUTE format('CREATE TABLE books.%I PARTITION OF books.journal_lines FOR VALUES FROM (%L) TO (%L)',
                       part, first, (first + interval '1 month')::date);
        EXECUTE format('ALTER TABLE books.%I ENABLE ROW LEVEL SECURITY', part);
        EXECUTE format('ALTER TABLE books.%I FORCE ROW LEVEL SECURITY', part);
      END $$`);

    await q(
      `ALTER TABLE "books"."bank_clearings" DROP CONSTRAINT "bank_clearings_journal_line_id_fkey"`,
    );
    await q(`ALTER TABLE "books"."journal_lines" NO FORCE ROW LEVEL SECURITY`);
    await q(`ALTER TABLE "books"."journal_lines" RENAME TO "journal_lines_flat"`);
    await q(`
      CREATE TABLE "books"."journal_lines" (LIKE "books"."journal_lines_flat" INCLUDING DEFAULTS INCLUDING CONSTRAINTS)
        PARTITION BY RANGE ("journal_date")`);
    const months: Array<{ m: string }> = await q(`
      SELECT DISTINCT to_char(date_trunc('month', journal_date), 'YYYY-MM-DD') AS m FROM "books"."journal_lines_flat"
      UNION
      SELECT to_char(g, 'YYYY-MM-DD') FROM generate_series(
        date_trunc('month', now()) - interval '12 months', date_trunc('month', now()) + interval '24 months', interval '1 month') g`);
    for (const { m } of months) await q(`SELECT "books"."ensure_journal_partition"($1::date)`, [m]);
    await q(`INSERT INTO "books"."journal_lines" SELECT * FROM "books"."journal_lines_flat"`);
    await q(`DROP TABLE "books"."journal_lines_flat"`);

    await q(
      `ALTER TABLE "books"."journal_lines" ADD CONSTRAINT "pk_journal_lines" PRIMARY KEY ("id", "journal_date")`,
    );
    await q(
      `ALTER TABLE "books"."journal_lines" ADD CONSTRAINT "uq_journal_lines_no" UNIQUE ("journal_id", "journal_date", "line_no")`,
    );
    for (const sql of [...LINE_FKS, ...LINE_INDEXES]) await q(sql);
    await q(`
      CREATE TRIGGER "trg_journal_lines_guard" BEFORE INSERT OR UPDATE OR DELETE ON "books"."journal_lines"
        FOR EACH ROW EXECUTE FUNCTION "books"."guard_journal_lines"()`);
    await q(`ALTER TABLE "books"."journal_lines" ENABLE ROW LEVEL SECURITY`);
    await q(`ALTER TABLE "books"."journal_lines" FORCE ROW LEVEL SECURITY`);
    await q(`CREATE POLICY "org_isolation" ON "books"."journal_lines" ${POLICY}`);

    // The month's partition exists before any line of a journal is written.
    await q(`
      CREATE FUNCTION "books"."journals_partition"() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        PERFORM "books"."ensure_journal_partition"(NEW.journal_date);
        RETURN NEW;
      END $$`);
    await q(`
      CREATE TRIGGER "trg_journals_partition" BEFORE INSERT OR UPDATE OF "journal_date" ON "books"."journals"
        FOR EACH ROW EXECUTE FUNCTION "books"."journals_partition"()`);

    // Bank clearings: the line must exist (and be visible to the organisation).
    await q(`
      CREATE FUNCTION "books"."check_clearing_line"() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM "books"."journal_lines" WHERE "id" = NEW.journal_line_id) THEN
          RAISE EXCEPTION 'books.journal_line_missing: journal line % not found', NEW.journal_line_id
            USING ERRCODE = 'foreign_key_violation';
        END IF;
        RETURN NEW;
      END $$`);
    await q(`
      CREATE TRIGGER "trg_bank_clearings_line" BEFORE INSERT OR UPDATE OF "journal_line_id" ON "books"."bank_clearings"
        FOR EACH ROW EXECUTE FUNCTION "books"."check_clearing_line"()`);

    await q(balanceCheck(`"journal_id" = NEW.id AND "journal_date" = j.journal_date`));

    // ---------- daily totals ----------
    await q(`
      CREATE TABLE "books"."account_day_totals" (
        "organisation_id" uuid NOT NULL,
        "entity_id" uuid NOT NULL,
        "account_id" uuid NOT NULL,
        "day" date NOT NULL,
        "opening" boolean NOT NULL,
        "debit_base_paise" bigint NOT NULL DEFAULT 0,
        "credit_base_paise" bigint NOT NULL DEFAULT 0,
        "lines" integer NOT NULL DEFAULT 0,
        CONSTRAINT "pk_account_day_totals" PRIMARY KEY ("entity_id", "account_id", "day", "opening"),
        CONSTRAINT "fk_account_day_totals_account" FOREIGN KEY ("entity_id", "account_id")
          REFERENCES "books"."accounts" ("entity_id", "id") ON DELETE RESTRICT)`);
    await q(
      `CREATE INDEX "ix_account_day_totals_day" ON "books"."account_day_totals" ("organisation_id", "entity_id", "day")`,
    );
    await q(`ALTER TABLE "books"."journal_lines" NO FORCE ROW LEVEL SECURITY`);
    await q(`
      INSERT INTO "books"."account_day_totals"
      SELECT l.organisation_id, l.entity_id, l.account_id, l.journal_date, j.type = 'opening', sum(l.debit_base_paise), sum(l.credit_base_paise), count(*)
        FROM "books"."journal_lines" l
        JOIN "books"."journals" j ON j.id = l.journal_id AND j.journal_date = l.journal_date
       WHERE j.status <> 'draft'
       GROUP BY 1, 2, 3, 4, 5`);
    await q(`ALTER TABLE "books"."journal_lines" FORCE ROW LEVEL SECURITY`);
    await q(`ALTER TABLE "books"."account_day_totals" ENABLE ROW LEVEL SECURITY`);
    await q(`ALTER TABLE "books"."account_day_totals" FORCE ROW LEVEL SECURITY`);
    await q(`CREATE POLICY "org_isolation" ON "books"."account_day_totals" ${POLICY}`);
    await q(`
      CREATE FUNCTION "books"."add_day_totals"() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        -- Counted once: when written as posted, or when a draft is posted. Drafts never
        -- count; posted lines never change; a reversal is a journal of its own.
        IF NEW.status = 'draft' OR (TG_OP = 'UPDATE' AND OLD.status <> 'draft') THEN
          RETURN NULL;
        END IF;
        INSERT INTO "books"."account_day_totals" AS t
        SELECT l.organisation_id, l.entity_id, l.account_id, l.journal_date, NEW.type = 'opening', sum(l.debit_base_paise), sum(l.credit_base_paise), count(*)
          FROM "books"."journal_lines" l
         WHERE l.journal_id = NEW.id AND l.journal_date = NEW.journal_date
         GROUP BY 1, 2, 3, 4, 5
         ORDER BY 3
        ON CONFLICT ("entity_id", "account_id", "day", "opening") DO UPDATE
           SET "debit_base_paise" = t."debit_base_paise" + EXCLUDED."debit_base_paise",
               "credit_base_paise" = t."credit_base_paise" + EXCLUDED."credit_base_paise",
               "lines" = t."lines" + EXCLUDED."lines";
        RETURN NULL;
      END $$`);
    await q(`
      CREATE CONSTRAINT TRIGGER "trg_journals_day_totals" AFTER INSERT OR UPDATE ON "books"."journals"
        DEFERRABLE INITIALLY DEFERRED
        FOR EACH ROW EXECUTE FUNCTION "books"."add_day_totals"()`);
    // Differences between the totals and the posted lines (none expected): for checks.
    await q(`
      CREATE FUNCTION "books"."day_totals_differences"(p_entity uuid)
        RETURNS TABLE (account_id uuid, day date, opening boolean, totals_net bigint, lines_net bigint)
        LANGUAGE sql STABLE AS $$
        WITH lines AS (
          SELECT l.account_id, l.journal_date AS day, j.type = 'opening' AS opening,
                 sum(l.debit_base_paise - l.credit_base_paise)::bigint AS net
            FROM books.journal_lines l
            JOIN books.journals j ON j.id = l.journal_id AND j.journal_date = l.journal_date
           WHERE l.entity_id = p_entity AND j.status <> 'draft'
           GROUP BY 1, 2, 3),
        totals AS (
          SELECT t.account_id, t.day, t.opening, (t.debit_base_paise - t.credit_base_paise)::bigint AS net
            FROM books.account_day_totals t WHERE t.entity_id = p_entity)
        SELECT COALESCE(t.account_id, l.account_id), COALESCE(t.day, l.day), COALESCE(t.opening, l.opening),
               COALESCE(t.net, 0), COALESCE(l.net, 0)
          FROM totals t FULL JOIN lines l USING (account_id, day, opening)
         WHERE COALESCE(t.net, 0) <> COALESCE(l.net, 0)
      $$`);
    await ownerReads(q, false);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    const q = (sql: string) => queryRunner.query(sql);
    await ownerReads(q, true);
    await q(`DROP FUNCTION "books"."day_totals_differences"(uuid)`);
    await q(`DROP TRIGGER "trg_journals_day_totals" ON "books"."journals"`);
    await q(`DROP FUNCTION "books"."add_day_totals"()`);
    await q(`DROP TABLE "books"."account_day_totals"`);
    await q(balanceCheck(`"journal_id" = NEW.id`));
    await q(`DROP TRIGGER "trg_bank_clearings_line" ON "books"."bank_clearings"`);
    await q(`DROP FUNCTION "books"."check_clearing_line"()`);
    await q(`DROP TRIGGER "trg_journals_partition" ON "books"."journals"`);
    await q(`DROP FUNCTION "books"."journals_partition"()`);

    await q(`ALTER TABLE "books"."journal_lines" NO FORCE ROW LEVEL SECURITY`);
    await q(`ALTER TABLE "books"."journal_lines" RENAME TO "journal_lines_parts"`);
    await q(`
      CREATE TABLE "books"."journal_lines" (LIKE "books"."journal_lines_parts" INCLUDING DEFAULTS INCLUDING CONSTRAINTS)`);
    await q(`INSERT INTO "books"."journal_lines" SELECT * FROM "books"."journal_lines_parts"`);
    await q(`DROP TABLE "books"."journal_lines_parts"`);
    await q(`DROP FUNCTION "books"."ensure_journal_partition"(date)`);
    await q(
      `ALTER TABLE "books"."journal_lines" ADD CONSTRAINT "pk_journal_lines" PRIMARY KEY ("id")`,
    );
    await q(
      `ALTER TABLE "books"."journal_lines" ADD CONSTRAINT "uq_journal_lines_no" UNIQUE ("journal_id", "line_no")`,
    );
    for (const sql of [...LINE_FKS, ...LINE_INDEXES]) await q(sql);
    await q(`
      CREATE TRIGGER "trg_journal_lines_guard" BEFORE INSERT OR UPDATE OR DELETE ON "books"."journal_lines"
        FOR EACH ROW EXECUTE FUNCTION "books"."guard_journal_lines"()`);
    await q(`ALTER TABLE "books"."journal_lines" ENABLE ROW LEVEL SECURITY`);
    await q(`ALTER TABLE "books"."journal_lines" FORCE ROW LEVEL SECURITY`);
    await q(`CREATE POLICY "org_isolation" ON "books"."journal_lines" ${POLICY}`);
    await q(
      `ALTER TABLE "books"."bank_clearings" ADD CONSTRAINT "bank_clearings_journal_line_id_fkey" FOREIGN KEY ("journal_line_id") REFERENCES "books"."journal_lines" ("id") ON DELETE RESTRICT`,
    );
    await ownerReads(q, false);
  }
}
