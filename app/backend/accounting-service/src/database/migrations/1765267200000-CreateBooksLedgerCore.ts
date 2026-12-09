import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Books B0 + B1: ledger core (Spec 3 §4, §10; docs/accounting/01-ledger-core.md).
 *
 * Everything lives in the `books` schema so it cannot collide with other services that
 * share the `oms` database. Every table carries `organisation_id` and a FORCEd row-level
 * security policy on `app.organisation_id` (set per transaction by OrgContext).
 *
 * Ledger guarantees enforced by the database, not only by the service:
 *  - a posted journal balances (debits = credits, base debits = base credits, >= 2 lines,
 *    totals match the header) - deferred constraint trigger, checked at commit;
 *  - posted and reversed journals and their lines never change; the only allowed edit is
 *    posted -> reversed with the link to the reversing journal;
 *  - nothing posts into a locked period or outside its period's dates;
 *  - lines carry the journal's entity and date (composite foreign keys).
 */
export class CreateBooksLedgerCore1765267200000 implements MigrationInterface {
  name = 'CreateBooksLedgerCore1765267200000';

  async up(queryRunner: QueryRunner): Promise<void> {
    const q = (sql: string) => queryRunner.query(sql);

    await q(`CREATE SCHEMA IF NOT EXISTS "books"`);
    // Trusted extension (PG 13+): lets EXCLUDE constraints mix uuid equality with date ranges.
    await q(`CREATE EXTENSION IF NOT EXISTS btree_gist`);

    // ---------- enums ----------
    await q(`
      CREATE TYPE "books"."account_type" AS ENUM (
        'bank', 'cash', 'accounts_receivable', 'other_current_asset', 'stock', 'fixed_asset',
        'other_asset', 'input_tax', 'accounts_payable', 'credit_card', 'other_current_liability',
        'long_term_liability', 'output_tax', 'tds_payable', 'equity', 'income', 'other_income',
        'cost_of_goods_sold', 'expense', 'other_expense'
      )`);
    await q(`
      CREATE TYPE "books"."control_kind" AS ENUM ('party', 'platform', 'gateway', 'courier', 'grn', 'location')`);
    await q(`CREATE TYPE "books"."period_status" AS ENUM ('open', 'soft_closed', 'locked')`);
    await q(`
      CREATE TYPE "books"."journal_type" AS ENUM (
        'sales', 'purchase', 'receipt', 'payment', 'contra', 'journal', 'automatic', 'opening'
      )`);
    await q(`
      CREATE TYPE "books"."journal_source" AS ENUM (
        'manual', 'automatic', 'reversal', 'opening', 'invoice', 'bill', 'payment', 'receipt',
        'recurring'
      )`);
    await q(`CREATE TYPE "books"."journal_status" AS ENUM ('draft', 'posted', 'reversed')`);
    await q(`
      CREATE TYPE "books"."exception_reason" AS ENUM (
        'no_rule', 'unbalanced', 'locked_period', 'no_period', 'missing_account',
        'unknown_fee_code', 'invalid_payload', 'negative_amount'
      )`);
    await q(`CREATE TYPE "books"."exception_status" AS ENUM ('open', 'resolved', 'ignored')`);
    await q(
      `CREATE TYPE "books"."inbox_status" AS ENUM ('received', 'posted', 'exception', 'ignored')`,
    );

    // ---------- legal entities (Books-local until a masters service exists; ADR-B001) ----------
    await q(`
      CREATE TABLE "books"."legal_entities" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "name" varchar(200) NOT NULL,
        "legal_name" varchar(200) NOT NULL,
        "entity_type" varchar(32) NOT NULL DEFAULT 'pvt_ltd',
        "pan" char(10),
        "cin" varchar(21),
        "state_code" char(2) NOT NULL,
        "base_currency" char(3) NOT NULL DEFAULT 'INR',
        "fy_start_month" smallint NOT NULL DEFAULT 4,
        "books_begin_date" date NOT NULL,
        "is_active" boolean NOT NULL DEFAULT true,
        "created_by" varchar(128) NOT NULL DEFAULT 'system',
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        "version" integer NOT NULL DEFAULT 1,
        CONSTRAINT "pk_legal_entities" PRIMARY KEY ("id"),
        CONSTRAINT "ck_legal_entities_fy_month" CHECK ("fy_start_month" BETWEEN 1 AND 12),
        CONSTRAINT "ck_legal_entities_pan" CHECK ("pan" IS NULL OR "pan" ~ '^[A-Z]{5}[0-9]{4}[A-Z]$'),
        CONSTRAINT "ck_legal_entities_state" CHECK ("state_code" ~ '^[0-9]{2}$')
      )`);
    await q(
      `CREATE UNIQUE INDEX "uq_legal_entities_org_name" ON "books"."legal_entities" ("organisation_id", lower("name"))`,
    );

    // ---------- chart of accounts ----------
    await q(`
      CREATE TABLE "books"."accounts" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "entity_id" uuid NOT NULL,
        "code" varchar(32) NOT NULL,
        "name" varchar(200) NOT NULL,
        "account_type" "books"."account_type" NOT NULL,
        "parent_id" uuid,
        "schedule3_line" varchar(64),
        "is_control" boolean NOT NULL DEFAULT false,
        "control_kind" "books"."control_kind",
        "currency" char(3),
        "is_bank" boolean NOT NULL DEFAULT false,
        "is_active" boolean NOT NULL DEFAULT true,
        "is_system" boolean NOT NULL DEFAULT false,
        "system_key" varchar(64),
        "description" text,
        "created_by" varchar(128) NOT NULL DEFAULT 'system',
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        "version" integer NOT NULL DEFAULT 1,
        CONSTRAINT "pk_accounts" PRIMARY KEY ("id"),
        CONSTRAINT "uq_accounts_entity_id" UNIQUE ("entity_id", "id"),
        CONSTRAINT "fk_accounts_entity" FOREIGN KEY ("entity_id")
          REFERENCES "books"."legal_entities" ("id") ON DELETE RESTRICT,
        CONSTRAINT "fk_accounts_parent" FOREIGN KEY ("entity_id", "parent_id")
          REFERENCES "books"."accounts" ("entity_id", "id") ON DELETE RESTRICT,
        CONSTRAINT "ck_accounts_control" CHECK ("is_control" = ("control_kind" IS NOT NULL)),
        CONSTRAINT "ck_accounts_not_own_parent" CHECK ("parent_id" IS DISTINCT FROM "id")
      )`);
    await q(
      `CREATE UNIQUE INDEX "uq_accounts_entity_code" ON "books"."accounts" ("organisation_id", "entity_id", "code")`,
    );
    await q(
      `CREATE UNIQUE INDEX "uq_accounts_entity_system_key" ON "books"."accounts" ("organisation_id", "entity_id", "system_key") WHERE "system_key" IS NOT NULL`,
    );
    await q(
      `CREATE INDEX "ix_accounts_parent" ON "books"."accounts" ("parent_id") WHERE "parent_id" IS NOT NULL`,
    );

    // ---------- fiscal years and periods ----------
    await q(`
      CREATE TABLE "books"."fiscal_years" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "entity_id" uuid NOT NULL REFERENCES "books"."legal_entities" ("id") ON DELETE RESTRICT,
        "name" varchar(32) NOT NULL,
        "start_date" date NOT NULL,
        "end_date" date NOT NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "pk_fiscal_years" PRIMARY KEY ("id"),
        CONSTRAINT "ck_fiscal_years_range" CHECK ("end_date" > "start_date"),
        CONSTRAINT "ex_fiscal_years_overlap" EXCLUDE USING gist (
          "entity_id" WITH =, daterange("start_date", "end_date", '[]') WITH &&
        )
      )`);
    await q(`
      CREATE TABLE "books"."periods" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "entity_id" uuid NOT NULL REFERENCES "books"."legal_entities" ("id") ON DELETE RESTRICT,
        "fiscal_year_id" uuid NOT NULL REFERENCES "books"."fiscal_years" ("id") ON DELETE RESTRICT,
        "name" varchar(16) NOT NULL,
        "period_start" date NOT NULL,
        "period_end" date NOT NULL,
        "status" "books"."period_status" NOT NULL DEFAULT 'open',
        "status_changed_by" varchar(128),
        "status_changed_at" timestamptz,
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        "version" integer NOT NULL DEFAULT 1,
        CONSTRAINT "pk_periods" PRIMARY KEY ("id"),
        CONSTRAINT "ck_periods_range" CHECK ("period_end" >= "period_start"),
        CONSTRAINT "ex_periods_overlap" EXCLUDE USING gist (
          "entity_id" WITH =, daterange("period_start", "period_end", '[]') WITH &&
        )
      )`);
    await q(
      `CREATE INDEX "ix_periods_entity_dates" ON "books"."periods" ("organisation_id", "entity_id", "period_start")`,
    );
    // Append-only history of every period status change, with the reason for reopening.
    await q(`
      CREATE TABLE "books"."period_events" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "period_id" uuid NOT NULL REFERENCES "books"."periods" ("id") ON DELETE RESTRICT,
        "from_status" "books"."period_status" NOT NULL,
        "to_status" "books"."period_status" NOT NULL,
        "reason" text,
        "actor" varchar(128) NOT NULL,
        "at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "pk_period_events" PRIMARY KEY ("id")
      )`);

    // ---------- numbering ----------
    await q(`
      CREATE TABLE "books"."numbering_series" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "entity_id" uuid NOT NULL REFERENCES "books"."legal_entities" ("id") ON DELETE RESTRICT,
        "doc_type" varchar(32) NOT NULL,
        "prefix" varchar(16) NOT NULL,
        "padding" smallint NOT NULL DEFAULT 6,
        "reset" varchar(8) NOT NULL DEFAULT 'fy',
        "gapless" boolean NOT NULL DEFAULT true,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "pk_numbering_series" PRIMARY KEY ("id"),
        CONSTRAINT "ck_numbering_series_reset" CHECK ("reset" IN ('never', 'fy')),
        CONSTRAINT "ck_numbering_series_padding" CHECK ("padding" BETWEEN 1 AND 12)
      )`);
    await q(
      `CREATE UNIQUE INDEX "uq_numbering_series_doc" ON "books"."numbering_series" ("organisation_id", "entity_id", "doc_type")`,
    );
    await q(`
      CREATE TABLE "books"."numbering_counters" (
        "series_id" uuid NOT NULL REFERENCES "books"."numbering_series" ("id") ON DELETE RESTRICT,
        "organisation_id" uuid NOT NULL,
        "period_key" varchar(16) NOT NULL,
        "next_no" bigint NOT NULL DEFAULT 1,
        CONSTRAINT "pk_numbering_counters" PRIMARY KEY ("series_id", "period_key"),
        CONSTRAINT "ck_numbering_counters_next" CHECK ("next_no" >= 1)
      )`);

    // ---------- posting rules ----------
    await q(`
      CREATE TABLE "books"."posting_rules" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "entity_id" uuid NOT NULL REFERENCES "books"."legal_entities" ("id") ON DELETE RESTRICT,
        "event_type" varchar(96) NOT NULL,
        "name" varchar(120) NOT NULL,
        "priority" integer NOT NULL DEFAULT 100,
        "conditions" jsonb NOT NULL DEFAULT '{}'::jsonb,
        "template" jsonb NOT NULL,
        "version" integer NOT NULL DEFAULT 1,
        "effective_from" date NOT NULL,
        "effective_to" date,
        "is_active" boolean NOT NULL DEFAULT true,
        "created_by" varchar(128) NOT NULL DEFAULT 'system',
        "created_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "pk_posting_rules" PRIMARY KEY ("id"),
        CONSTRAINT "ck_posting_rules_range" CHECK ("effective_to" IS NULL OR "effective_to" >= "effective_from"),
        CONSTRAINT "ck_posting_rules_version" CHECK ("version" >= 1)
      )`);
    await q(
      `CREATE UNIQUE INDEX "uq_posting_rules_version" ON "books"."posting_rules" ("organisation_id", "entity_id", "event_type", "name", "version")`,
    );
    await q(
      `CREATE INDEX "ix_posting_rules_lookup" ON "books"."posting_rules" ("organisation_id", "entity_id", "event_type") WHERE "is_active"`,
    );

    // ---------- journals ----------
    await q(`
      CREATE TABLE "books"."journals" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "entity_id" uuid NOT NULL REFERENCES "books"."legal_entities" ("id") ON DELETE RESTRICT,
        "journal_no" varchar(40),
        "journal_date" date NOT NULL,
        "period_id" uuid NOT NULL REFERENCES "books"."periods" ("id") ON DELETE RESTRICT,
        "type" "books"."journal_type" NOT NULL DEFAULT 'journal',
        "source_kind" "books"."journal_source" NOT NULL,
        "source_id" varchar(128),
        "event_id" uuid,
        "event_type" varchar(96),
        "posting_rule_id" uuid REFERENCES "books"."posting_rules" ("id") ON DELETE RESTRICT,
        "rule_version" integer,
        "narration" text,
        "currency" char(3) NOT NULL DEFAULT 'INR',
        "exchange_rate" numeric(18,8) NOT NULL DEFAULT 1,
        "total_debit_paise" bigint NOT NULL DEFAULT 0,
        "total_credit_paise" bigint NOT NULL DEFAULT 0,
        "status" "books"."journal_status" NOT NULL DEFAULT 'draft',
        "reversal_of_id" uuid REFERENCES "books"."journals" ("id") ON DELETE RESTRICT,
        "reversed_by_id" uuid REFERENCES "books"."journals" ("id") ON DELETE RESTRICT,
        "reversal_reason" text,
        "is_late_posting" boolean NOT NULL DEFAULT false,
        "posted_at" timestamptz,
        "posted_by" varchar(128),
        "created_by" varchar(128) NOT NULL DEFAULT 'system',
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        "version" integer NOT NULL DEFAULT 1,
        CONSTRAINT "pk_journals" PRIMARY KEY ("id"),
        CONSTRAINT "uq_journals_line_key" UNIQUE ("id", "entity_id", "journal_date"),
        CONSTRAINT "ck_journals_totals" CHECK ("total_debit_paise" >= 0 AND "total_credit_paise" >= 0),
        CONSTRAINT "ck_journals_rate" CHECK ("exchange_rate" > 0),
        CONSTRAINT "ck_journals_posted_numbered" CHECK (
          "status" = 'draft' OR ("journal_no" IS NOT NULL AND "posted_at" IS NOT NULL)
        ),
        CONSTRAINT "ck_journals_reversed_link" CHECK (
          ("status" = 'reversed') = ("reversed_by_id" IS NOT NULL)
        ),
        CONSTRAINT "ck_journals_rule_version" CHECK (("posting_rule_id" IS NULL) = ("rule_version" IS NULL))
      )`);
    await q(
      `CREATE UNIQUE INDEX "uq_journals_number" ON "books"."journals" ("organisation_id", "entity_id", "journal_no") WHERE "journal_no" IS NOT NULL`,
    );
    // One event, one journal (Spec 3 §9). Reversals of an automatic journal carry no event id.
    await q(
      `CREATE UNIQUE INDEX "uq_journals_event" ON "books"."journals" ("organisation_id", "event_id") WHERE "event_id" IS NOT NULL`,
    );
    await q(
      `CREATE UNIQUE INDEX "uq_journals_reversal_of" ON "books"."journals" ("reversal_of_id") WHERE "reversal_of_id" IS NOT NULL`,
    );
    await q(
      `CREATE INDEX "ix_journals_entity_date" ON "books"."journals" ("organisation_id", "entity_id", "journal_date")`,
    );
    await q(
      `CREATE INDEX "ix_journals_rule" ON "books"."journals" ("posting_rule_id", "posted_at") WHERE "posting_rule_id" IS NOT NULL`,
    );

    await q(`
      CREATE TABLE "books"."journal_lines" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "journal_id" uuid NOT NULL,
        "entity_id" uuid NOT NULL,
        "journal_date" date NOT NULL,
        "line_no" integer NOT NULL,
        "account_id" uuid NOT NULL,
        "debit_paise" bigint NOT NULL DEFAULT 0,
        "credit_paise" bigint NOT NULL DEFAULT 0,
        "debit_base_paise" bigint NOT NULL DEFAULT 0,
        "credit_base_paise" bigint NOT NULL DEFAULT 0,
        "party_id" uuid,
        "tax_code" varchar(32),
        "gst_registration_id" uuid,
        "location_id" uuid,
        "cost_centre_id" uuid,
        "sub_ledger_kind" varchar(32),
        "sub_ledger_id" varchar(128),
        "dimensions" jsonb,
        "description" text,
        CONSTRAINT "pk_journal_lines" PRIMARY KEY ("id"),
        CONSTRAINT "fk_journal_lines_journal" FOREIGN KEY ("journal_id", "entity_id", "journal_date")
          REFERENCES "books"."journals" ("id", "entity_id", "journal_date")
          ON DELETE CASCADE ON UPDATE CASCADE,
        CONSTRAINT "fk_journal_lines_account" FOREIGN KEY ("entity_id", "account_id")
          REFERENCES "books"."accounts" ("entity_id", "id") ON DELETE RESTRICT,
        CONSTRAINT "ck_journal_lines_one_side" CHECK (
          "debit_paise" >= 0 AND "credit_paise" >= 0 AND
          "debit_base_paise" >= 0 AND "credit_base_paise" >= 0 AND
          (("debit_paise" > 0 AND "credit_paise" = 0) OR ("credit_paise" > 0 AND "debit_paise" = 0))
        ),
        CONSTRAINT "ck_journal_lines_sub_ledger" CHECK (("sub_ledger_kind" IS NULL) = ("sub_ledger_id" IS NULL)),
        CONSTRAINT "ck_journal_lines_line_no" CHECK ("line_no" > 0)
      )`);
    await q(
      `CREATE UNIQUE INDEX "uq_journal_lines_no" ON "books"."journal_lines" ("journal_id", "line_no")`,
    );
    await q(
      `CREATE INDEX "ix_journal_lines_account_date" ON "books"."journal_lines" ("organisation_id", "entity_id", "account_id", "journal_date")`,
    );
    await q(
      `CREATE INDEX "ix_journal_lines_party" ON "books"."journal_lines" ("organisation_id", "entity_id", "party_id", "journal_date") WHERE "party_id" IS NOT NULL`,
    );
    await q(
      `CREATE INDEX "ix_journal_lines_sub_ledger" ON "books"."journal_lines" ("organisation_id", "account_id", "sub_ledger_kind", "sub_ledger_id") WHERE "sub_ledger_id" IS NOT NULL`,
    );

    // ---------- event inbox and posting exceptions ----------
    await q(`
      CREATE TABLE "books"."event_inbox" (
        "organisation_id" uuid NOT NULL,
        "event_id" uuid NOT NULL,
        "event_type" varchar(96) NOT NULL,
        "entity_id" uuid,
        "occurred_at" timestamptz NOT NULL,
        "payload" jsonb NOT NULL,
        "status" "books"."inbox_status" NOT NULL DEFAULT 'received',
        "journal_id" uuid REFERENCES "books"."journals" ("id") ON DELETE RESTRICT,
        "received_at" timestamptz NOT NULL DEFAULT now(),
        "processed_at" timestamptz,
        CONSTRAINT "pk_event_inbox" PRIMARY KEY ("organisation_id", "event_id")
      )`);
    await q(
      `CREATE INDEX "ix_event_inbox_type" ON "books"."event_inbox" ("organisation_id", "event_type", "occurred_at")`,
    );
    await q(`
      CREATE TABLE "books"."posting_exceptions" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "entity_id" uuid,
        "event_id" uuid NOT NULL,
        "event_type" varchar(96) NOT NULL,
        "reason" "books"."exception_reason" NOT NULL,
        "detail" text NOT NULL,
        "attempted_rule_id" uuid REFERENCES "books"."posting_rules" ("id") ON DELETE RESTRICT,
        "attempted_rule_version" integer,
        "status" "books"."exception_status" NOT NULL DEFAULT 'open',
        "attempts" integer NOT NULL DEFAULT 1,
        "journal_id" uuid REFERENCES "books"."journals" ("id") ON DELETE RESTRICT,
        "resolved_by" varchar(128),
        "resolved_at" timestamptz,
        "resolution" text,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "pk_posting_exceptions" PRIMARY KEY ("id"),
        CONSTRAINT "fk_posting_exceptions_event" FOREIGN KEY ("organisation_id", "event_id")
          REFERENCES "books"."event_inbox" ("organisation_id", "event_id") ON DELETE RESTRICT
      )`);
    await q(
      `CREATE UNIQUE INDEX "uq_posting_exceptions_event" ON "books"."posting_exceptions" ("organisation_id", "event_id")`,
    );
    await q(
      `CREATE INDEX "ix_posting_exceptions_open" ON "books"."posting_exceptions" ("organisation_id", "status", "created_at")`,
    );

    // ---------- ledger triggers ----------
    await q(`
      CREATE FUNCTION "books"."guard_journals"() RETURNS trigger LANGUAGE plpgsql AS $$
      DECLARE
        p record;
        frozen text[] := ARRAY['status', 'reversed_by_id', 'updated_at', 'version'];
      BEGIN
        IF TG_OP = 'DELETE' THEN
          IF OLD.status <> 'draft' THEN
            RAISE EXCEPTION 'books.journal_immutable: % journal % cannot be deleted', OLD.status, OLD.id;
          END IF;
          RETURN OLD;
        END IF;

        IF TG_OP = 'UPDATE' AND OLD.status <> 'draft' THEN
          IF OLD.status = 'posted' AND NEW.status = 'reversed' AND NEW.reversed_by_id IS NOT NULL
             AND (to_jsonb(NEW) - frozen) = (to_jsonb(OLD) - frozen) THEN
            RETURN NEW;
          END IF;
          RAISE EXCEPTION 'books.journal_immutable: % journal % cannot be changed', OLD.status, OLD.id;
        END IF;

        IF NEW.status <> 'draft' THEN
          SELECT "status", "period_start", "period_end", "entity_id" INTO p
            FROM "books"."periods" WHERE "id" = NEW.period_id;
          IF NOT FOUND THEN
            RAISE EXCEPTION 'books.period_missing: period % not found', NEW.period_id;
          END IF;
          IF p.entity_id <> NEW.entity_id OR NEW.journal_date < p.period_start OR NEW.journal_date > p.period_end THEN
            RAISE EXCEPTION 'books.period_mismatch: journal date % is outside period %', NEW.journal_date, NEW.period_id;
          END IF;
          IF p.status = 'locked' THEN
            RAISE EXCEPTION 'books.period_locked: period % is locked', NEW.period_id;
          END IF;
        END IF;
        RETURN NEW;
      END $$`);
    await q(`
      CREATE TRIGGER "trg_journals_guard" BEFORE INSERT OR UPDATE OR DELETE ON "books"."journals"
        FOR EACH ROW EXECUTE FUNCTION "books"."guard_journals"()`);

    await q(`
      CREATE FUNCTION "books"."guard_journal_lines"() RETURNS trigger LANGUAGE plpgsql AS $$
      DECLARE
        s "books"."journal_status";
      BEGIN
        IF TG_OP IN ('UPDATE', 'DELETE') THEN
          SELECT "status" INTO s FROM "books"."journals" WHERE "id" = OLD.journal_id;
          -- NOT FOUND happens only while a draft journal is being deleted (cascade).
          IF FOUND AND s <> 'draft' THEN
            RAISE EXCEPTION 'books.journal_immutable: lines of % journal % cannot change', s, OLD.journal_id;
          END IF;
        END IF;
        IF TG_OP IN ('INSERT', 'UPDATE') THEN
          SELECT "status" INTO s FROM "books"."journals" WHERE "id" = NEW.journal_id;
          IF FOUND AND s <> 'draft' THEN
            RAISE EXCEPTION 'books.journal_immutable: lines of % journal % cannot change', s, NEW.journal_id;
          END IF;
          RETURN NEW;
        END IF;
        RETURN OLD;
      END $$`);
    await q(`
      CREATE TRIGGER "trg_journal_lines_guard" BEFORE INSERT OR UPDATE OR DELETE ON "books"."journal_lines"
        FOR EACH ROW EXECUTE FUNCTION "books"."guard_journal_lines"()`);

    // Checked once per journal at commit, so a journal and its lines can be written in any order.
    await q(`
      CREATE FUNCTION "books"."check_journal_balance"() RETURNS trigger LANGUAGE plpgsql AS $$
      DECLARE
        j record;
        d bigint; c bigint; db bigint; cb bigint; n integer;
      BEGIN
        SELECT "status", "total_debit_paise", "total_credit_paise" INTO j
          FROM "books"."journals" WHERE "id" = NEW.id;
        IF NOT FOUND OR j.status = 'draft' THEN
          RETURN NULL;
        END IF;
        SELECT COALESCE(sum("debit_paise"), 0), COALESCE(sum("credit_paise"), 0),
               COALESCE(sum("debit_base_paise"), 0), COALESCE(sum("credit_base_paise"), 0), count(*)
          INTO d, c, db, cb, n
          FROM "books"."journal_lines" WHERE "journal_id" = NEW.id;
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
      END $$`);
    await q(`
      CREATE CONSTRAINT TRIGGER "trg_journals_balance" AFTER INSERT OR UPDATE ON "books"."journals"
        DEFERRABLE INITIALLY DEFERRED
        FOR EACH ROW EXECUTE FUNCTION "books"."check_journal_balance"()`);

    await q(`
      CREATE FUNCTION "books"."forbid_change"() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        RAISE EXCEPTION 'books.append_only: % on %.% is not allowed', TG_OP, TG_TABLE_SCHEMA, TG_TABLE_NAME;
      END $$`);
    await q(`
      CREATE TRIGGER "trg_period_events_append_only" BEFORE UPDATE OR DELETE ON "books"."period_events"
        FOR EACH ROW EXECUTE FUNCTION "books"."forbid_change"()`);

    // ---------- row-level security ----------
    for (const table of BOOKS_TABLES) {
      await q(`ALTER TABLE "books"."${table}" ENABLE ROW LEVEL SECURITY`);
      await q(`ALTER TABLE "books"."${table}" FORCE ROW LEVEL SECURITY`);
      await q(`
        CREATE POLICY "org_isolation" ON "books"."${table}"
          USING ("organisation_id" = NULLIF(current_setting('app.organisation_id', true), '')::uuid)
          WITH CHECK ("organisation_id" = NULLIF(current_setting('app.organisation_id', true), '')::uuid)`);
    }
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    const q = (sql: string) => queryRunner.query(sql);
    for (const table of [...BOOKS_TABLES].reverse()) await q(`DROP TABLE "books"."${table}"`);
    await q(`DROP FUNCTION "books"."forbid_change"()`);
    await q(`DROP FUNCTION "books"."check_journal_balance"()`);
    await q(`DROP FUNCTION "books"."guard_journal_lines"()`);
    await q(`DROP FUNCTION "books"."guard_journals"()`);
    for (const type of BOOKS_TYPES) await q(`DROP TYPE "books"."${type}"`);
    await q(`DROP SCHEMA "books"`);
  }
}

/** Creation order; dropped in reverse. Every one of them has the RLS policy. */
export const BOOKS_TABLES = [
  'legal_entities',
  'accounts',
  'fiscal_years',
  'periods',
  'period_events',
  'numbering_series',
  'numbering_counters',
  'posting_rules',
  'journals',
  'journal_lines',
  'event_inbox',
  'posting_exceptions',
] as const;

const BOOKS_TYPES = [
  'inbox_status',
  'exception_status',
  'exception_reason',
  'journal_status',
  'journal_source',
  'journal_type',
  'period_status',
  'control_kind',
  'account_type',
] as const;
