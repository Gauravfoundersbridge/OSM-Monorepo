import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Books B3e — sending and reminders (docs/accounting/14-b3e-documents-messaging.md).
 *  - message_templates: per-company wording for each kind of message (defaults in code);
 *  - outbound_messages: every email or WhatsApp message Books asked to send, with its
 *    status (queued until a delivery provider is connected);
 *  - reminder_rules + reminder_log: payment reminders by days before or after the due date,
 *    at most once per invoice and rule (read across organisations by the scheduler only
 *    while `app.scheduler_scan = 'on'`);
 *  - invoices.reminders_stopped: no reminders for an invoice (e.g. under dispute).
 */
export const MESSAGING_TABLES = [
  'message_templates',
  'outbound_messages',
  'reminder_rules',
  'reminder_log',
] as const;

export class BooksMessaging1765958400000 implements MigrationInterface {
  name = 'BooksMessaging1765958400000';

  async up(queryRunner: QueryRunner): Promise<void> {
    const q = (sql: string) => queryRunner.query(sql);

    await q(`
      CREATE TABLE "books"."message_templates" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "entity_id" uuid NOT NULL REFERENCES "books"."legal_entities" ("id") ON DELETE CASCADE,
        "template_key" varchar(24) NOT NULL,
        "subject" varchar(300) NOT NULL,
        "body" text NOT NULL,
        "updated_by" varchar(128) NOT NULL DEFAULT 'system',
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "pk_message_templates" PRIMARY KEY ("id"),
        CONSTRAINT "ck_message_templates_key" CHECK ("template_key" IN ('invoice', 'credit_note', 'estimate', 'sales_order', 'challan', 'payment_receipt', 'statement', 'reminder'))
      )`);
    await q(
      `CREATE UNIQUE INDEX "uq_message_templates_key" ON "books"."message_templates" ("organisation_id", "entity_id", "template_key")`,
    );

    await q(`
      CREATE TABLE "books"."outbound_messages" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "entity_id" uuid NOT NULL REFERENCES "books"."legal_entities" ("id") ON DELETE RESTRICT,
        "channel" varchar(10) NOT NULL,
        "to_addresses" jsonb NOT NULL,
        "cc_addresses" jsonb NOT NULL DEFAULT '[]',
        "subject" varchar(300) NOT NULL,
        "body" text NOT NULL,
        "document_kind" varchar(24) NOT NULL,
        "document_id" uuid NOT NULL,
        "document_no" varchar(40),
        "customer_id" uuid REFERENCES "books"."contacts" ("id") ON DELETE RESTRICT,
        "attach_pdf" boolean NOT NULL DEFAULT true,
        "period_from" date,
        "period_to" date,
        "reminder_rule_id" uuid,
        "status" varchar(10) NOT NULL DEFAULT 'queued',
        "provider" varchar(32) NOT NULL DEFAULT 'none',
        "provider_ref" varchar(200),
        "error" text,
        "sent_at" timestamptz,
        "created_by" varchar(128) NOT NULL DEFAULT 'system',
        "created_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "pk_outbound_messages" PRIMARY KEY ("id"),
        CONSTRAINT "ck_outbound_messages_channel" CHECK ("channel" IN ('email', 'whatsapp')),
        CONSTRAINT "ck_outbound_messages_status" CHECK ("status" IN ('queued', 'sent', 'failed')),
        CONSTRAINT "ck_outbound_messages_kind" CHECK ("document_kind" IN ('invoice', 'credit_note', 'estimate', 'sales_order', 'challan', 'payment_receipt', 'statement', 'reminder')),
        CONSTRAINT "ck_outbound_messages_to" CHECK (jsonb_typeof("to_addresses") = 'array' AND jsonb_array_length("to_addresses") > 0)
      )`);
    await q(
      `CREATE INDEX "ix_outbound_messages_document" ON "books"."outbound_messages" ("organisation_id", "document_id", "created_at")`,
    );
    await q(
      `CREATE INDEX "ix_outbound_messages_list" ON "books"."outbound_messages" ("organisation_id", "entity_id", "created_at")`,
    );

    await q(`
      CREATE TABLE "books"."reminder_rules" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "entity_id" uuid NOT NULL REFERENCES "books"."legal_entities" ("id") ON DELETE CASCADE,
        "name" varchar(80) NOT NULL,
        "days_offset" integer NOT NULL,
        "is_active" boolean NOT NULL DEFAULT true,
        "created_by" varchar(128) NOT NULL DEFAULT 'system',
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        "version" integer NOT NULL DEFAULT 1,
        CONSTRAINT "pk_reminder_rules" PRIMARY KEY ("id"),
        CONSTRAINT "ck_reminder_rules_offset" CHECK ("days_offset" BETWEEN -60 AND 365)
      )`);
    await q(
      `CREATE UNIQUE INDEX "uq_reminder_rules_offset" ON "books"."reminder_rules" ("organisation_id", "entity_id", "days_offset")`,
    );

    await q(`
      CREATE TABLE "books"."reminder_log" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organisation_id" uuid NOT NULL,
        "invoice_id" uuid NOT NULL REFERENCES "books"."invoices" ("id") ON DELETE CASCADE,
        "rule_id" uuid NOT NULL REFERENCES "books"."reminder_rules" ("id") ON DELETE CASCADE,
        "reminded_on" date NOT NULL,
        "outcome" varchar(12) NOT NULL,
        "message_id" uuid REFERENCES "books"."outbound_messages" ("id") ON DELETE SET NULL,
        "note" text,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "pk_reminder_log" PRIMARY KEY ("id"),
        CONSTRAINT "ck_reminder_log_outcome" CHECK ("outcome" IN ('queued', 'sent', 'failed', 'no_contact'))
      )`);
    // Once per invoice and rule, even with two scheduler replicas.
    await q(
      `CREATE UNIQUE INDEX "uq_reminder_log_once" ON "books"."reminder_log" ("invoice_id", "rule_id")`,
    );

    await q(`ALTER TABLE "books"."invoices"
      ADD COLUMN "reminders_stopped" boolean NOT NULL DEFAULT false,
      ADD COLUMN "reminders_stop_reason" text`);

    for (const table of MESSAGING_TABLES) {
      await q(`ALTER TABLE "books"."${table}" ENABLE ROW LEVEL SECURITY`);
      await q(`ALTER TABLE "books"."${table}" FORCE ROW LEVEL SECURITY`);
      await q(`
        CREATE POLICY "org_isolation" ON "books"."${table}"
          USING ("organisation_id" = NULLIF(current_setting('app.organisation_id', true), '')::uuid)
          WITH CHECK ("organisation_id" = NULLIF(current_setting('app.organisation_id', true), '')::uuid)`);
    }
    await q(`
      CREATE POLICY "scheduler_scan" ON "books"."reminder_rules" FOR SELECT
        USING (current_setting('app.scheduler_scan', true) = 'on')`);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    const q = (sql: string) => queryRunner.query(sql);
    await q(
      `ALTER TABLE "books"."invoices" DROP COLUMN "reminders_stop_reason", DROP COLUMN "reminders_stopped"`,
    );
    for (const table of [...MESSAGING_TABLES].reverse()) await q(`DROP TABLE "books"."${table}"`);
  }
}
