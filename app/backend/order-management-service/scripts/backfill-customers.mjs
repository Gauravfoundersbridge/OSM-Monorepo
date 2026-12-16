#!/usr/bin/env node
/**
 * Links existing orders to customer parties (P1-10) after the Customers migration. New orders are
 * linked by CustomersService.upsertFromOrder; this script does the same for orders created before
 * it existed. Safe to re-run: only orders with customer_party_id NULL are touched.
 *
 *   npm run backfill:customers -w order-management-service
 *
 * Needs the SAME CUSTOMER_HASH_PEPPER as the running service (hashes made with another pepper
 * never match). Connection: POSTGRES_* with the defaults of src/config/config.ts.
 *
 * normalisePhone/normaliseEmail/hash/mask below mirror src/customers/customer-identity.ts;
 * keep them in step.
 */
import { createHmac } from 'node:crypto';
import pg from 'pg';

const PEPPER = process.env.CUSTOMER_HASH_PEPPER ?? 'replace-me';
const BATCH = 500;

function normalisePhone(raw) {
  if (!raw) return null;
  let digits = raw.replace(/[^0-9]/g, '');
  if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  if (digits.length !== 10 || /^0/.test(digits) || /^(\d)\1{9}$/.test(digits)) return null;
  return digits;
}
function normaliseEmail(raw) {
  if (!raw) return null;
  const email = raw.trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
}
const hash = (kind, value) => createHmac('sha256', PEPPER).update(`${kind}:${value}`).digest('hex');
const maskPhone = (p) => `${p.slice(0, 2)}${'*'.repeat(Math.max(0, p.length - 4))}${p.slice(-2)}`;
const maskEmail = (e) => `${e.slice(0, 1)}***${e.slice(e.lastIndexOf('@'))}`;
function identityKeys(phone, email) {
  const keys = [];
  const p = normalisePhone(phone);
  if (p) keys.push({ kind: 'phone', valueHash: hash('phone', p), masked: maskPhone(p) });
  const e = normaliseEmail(email);
  if (e) keys.push({ kind: 'email', valueHash: hash('email', e), masked: maskEmail(e) });
  return keys;
}

async function insertIdentities(client, org, customerId, keys) {
  const params = [org, customerId];
  const values = keys.map((k) => {
    params.push(k.kind, k.valueHash, k.masked);
    const n = params.length;
    return `($1, $2, $${n - 2}, $${n - 1}, $${n})`;
  });
  const r = await client.query(
    `INSERT INTO "customer_identities" ("organisation_id", "customer_id", "kind", "value_hash", "masked")
     VALUES ${values.join(', ')}
     ON CONFLICT ("organisation_id", "kind", "value_hash") DO NOTHING RETURNING "id"`,
    params,
  );
  return r.rowCount ?? 0;
}

/** Same steps as CustomersService.upsertFromOrder. */
async function link(client, order) {
  const keys = identityKeys(order.customer_phone, order.customer_email);
  if (keys.length === 0) return false;
  const org = order.organisation_id;
  const { rows } = await client.query(
    `SELECT "customer_id", "kind" FROM "customer_identities"
      WHERE "organisation_id" = $1 AND "value_hash" = ANY($2::char(64)[])`,
    [org, keys.map((k) => k.valueHash)],
  );
  let customerId =
    rows.find((r) => r.kind === 'phone')?.customer_id ??
    rows.find((r) => r.kind === 'email')?.customer_id;
  if (customerId) {
    await client.query(
      `UPDATE "customers" SET
         "orders_count" = "orders_count" + 1,
         "lifetime_value_paise" = "lifetime_value_paise" + $3,
         "first_order_at" = LEAST(COALESCE("first_order_at", $4::timestamptz), $4::timestamptz),
         "last_order_at" = GREATEST(COALESCE("last_order_at", $4::timestamptz), $4::timestamptz),
         "version" = "version" + 1, "updated_at" = now()
       WHERE "id" = $1 AND "organisation_id" = $2`,
      [customerId, org, order.total_paise, order.order_date],
    );
    await insertIdentities(client, org, customerId, keys);
  } else {
    const created = await client.query(
      `INSERT INTO "customers"
         ("organisation_id", "display_name", "first_order_at", "last_order_at", "orders_count", "lifetime_value_paise")
       VALUES ($1, $2, $3::timestamptz, $3::timestamptz, 1, $4) RETURNING "id"`,
      [
        org,
        order.customer_name.trim().slice(0, 255) || 'Customer',
        order.order_date,
        order.total_paise,
      ],
    );
    customerId = created.rows[0].id;
    await insertIdentities(client, org, customerId, keys);
  }
  await client.query(
    `UPDATE "orders" SET "customer_party_id" = $1 WHERE "id" = $2 AND "organisation_id" = $3`,
    [customerId, order.id, org],
  );
  return true;
}

if (PEPPER === 'replace-me')
  console.warn('CUSTOMER_HASH_PEPPER is not set; using the development placeholder.');

const client = new pg.Client({
  host: process.env.POSTGRES_HOST ?? 'localhost',
  port: Number(process.env.POSTGRES_PORT ?? 5432),
  user: process.env.POSTGRES_USER ?? 'oms',
  password: process.env.POSTGRES_PASSWORD ?? 'replace-me',
  database: process.env.POSTGRES_DATABASE ?? 'oms',
});
await client.connect();
let linked = 0;
let skipped = 0;
// Orders without a usable phone or email stay unlinked; remember them so the loop ends.
const unlinkable = [];
try {
  for (;;) {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `SELECT "id", "organisation_id", "customer_name", "customer_phone", "customer_email",
              "order_date", "total_paise"
         FROM "orders"
        WHERE "customer_party_id" IS NULL AND NOT ("id" = ANY($1::uuid[]))
        ORDER BY "order_date", "id" LIMIT ${BATCH}`,
      [unlinkable],
    );
    for (const order of rows) {
      if (await link(client, order)) linked++;
      else {
        skipped++;
        unlinkable.push(order.id);
      }
    }
    await client.query('COMMIT');
    if (rows.length < BATCH) break;
  }
  console.log(JSON.stringify({ linked, skipped }));
} catch (error) {
  await client.query('ROLLBACK');
  console.error(`Customer backfill failed: ${error.message}`);
  process.exitCode = 1;
} finally {
  await client.end();
}
