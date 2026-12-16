#!/usr/bin/env node
/**
 * Loads the full India Post pincode master (Build Spec 1 §13 "seeded from the public dataset";
 * source approved by the client on 11 Dec 2026) into the global `pincodes` table.
 *
 *   npm run seed:pincodes -w order-management-service
 *   node --env-file-if-exists=.env scripts/seed-pincodes-india-post.mjs [--file <india-post.csv>]
 *
 * Default input: data/india-post-pincodes.csv.gz (pincode, city, district, state), built from
 * data.gov.in "All India Pincode Directory" (all_india_pin_code.csv, 154,823 post offices →
 * 19,097 pincodes): one row per pincode with its most common district and state; Telangana
 * pincodes (50xxxx) and Leh/Kargil (Ladakh) corrected for the post-2014/2019 state changes.
 * `--file` accepts a newer raw India Post CSV (officename, pincode, …, Districtname, statename).
 *
 * Existing rows (the hand-checked starter set from seed:master) are kept; only missing pincodes
 * are added. Pass --overwrite to replace city/district/state for every pincode.
 */
import { createReadStream } from 'node:fs';
import { createGunzip } from 'node:zlib';
import { createInterface } from 'node:readline';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const args = process.argv.slice(2);
const fileArg = args.includes('--file') ? args[args.indexOf('--file') + 1] : null;
const overwrite = args.includes('--overwrite');
const here = dirname(fileURLToPath(import.meta.url));
const file = fileArg ?? join(here, '..', 'data', 'india-post-pincodes.csv.gz');

// GST state code and courier zone, same table as seed-master-data.mjs.
const STATES = {
  'Jammu and Kashmir': ['01', 'north'],
  'Himachal Pradesh': ['02', 'north'],
  Punjab: ['03', 'north'],
  Chandigarh: ['04', 'north'],
  Uttarakhand: ['05', 'north'],
  Haryana: ['06', 'north'],
  Delhi: ['07', 'north'],
  Rajasthan: ['08', 'north'],
  'Uttar Pradesh': ['09', 'north'],
  Bihar: ['10', 'east'],
  Sikkim: ['11', 'north_east'],
  'Arunachal Pradesh': ['12', 'north_east'],
  Nagaland: ['13', 'north_east'],
  Manipur: ['14', 'north_east'],
  Mizoram: ['15', 'north_east'],
  Tripura: ['16', 'north_east'],
  Meghalaya: ['17', 'north_east'],
  Assam: ['18', 'north_east'],
  'West Bengal': ['19', 'east'],
  Jharkhand: ['20', 'east'],
  Odisha: ['21', 'east'],
  Chhattisgarh: ['22', 'west'],
  'Madhya Pradesh': ['23', 'west'],
  Gujarat: ['24', 'west'],
  'Dadra and Nagar Haveli and Daman and Diu': ['26', 'west'],
  Maharashtra: ['27', 'west'],
  Karnataka: ['29', 'south'],
  Goa: ['30', 'west'],
  Lakshadweep: ['31', 'south'],
  Kerala: ['32', 'south'],
  'Tamil Nadu': ['33', 'south'],
  Puducherry: ['34', 'south'],
  'Andaman and Nicobar Islands': ['35', 'east'],
  Telangana: ['36', 'south'],
  'Andhra Pradesh': ['37', 'south'],
  Ladakh: ['38', 'north'],
};
const RAW_STATE = {
  'ANDAMAN & NICOBAR ISLANDS': 'Andaman and Nicobar Islands',
  CHATTISGARH: 'Chhattisgarh',
  'DADRA & NAGAR HAVELI': 'Dadra and Nagar Haveli and Daman and Diu',
  'DAMAN & DIU': 'Dadra and Nagar Haveli and Daman and Diu',
  'JAMMU & KASHMIR': 'Jammu and Kashmir',
  PONDICHERRY: 'Puducherry',
};
const METRO_CITIES = new Set([
  'Delhi',
  'New Delhi',
  'Gurugram',
  'Noida',
  'Ghaziabad',
  'Faridabad',
  'Mumbai',
  'Thane',
  'Kolkata',
  'Chennai',
  'Bengaluru',
  'Hyderabad',
  'Pune',
  'Ahmedabad',
]);
/** Islands and Ladakh: most couriers need a special service; a hint only. */
const REMOTE_STATES = new Set(['Andaman and Nicobar Islands', 'Lakshadweep', 'Ladakh']);

function parseCsvLine(line) {
  const out = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted) {
      if (c === '"' && line[i + 1] === '"') ((cur += '"'), i++);
      else if (c === '"') quoted = false;
      else cur += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') (out.push(cur), (cur = ''));
    else cur += c;
  }
  out.push(cur);
  return out.map((v) => v.trim());
}

const titleCase = (s) =>
  s === s.toUpperCase() ? s.toLowerCase().replace(/\b\w/g, (m) => m.toUpperCase()) : s;

function normaliseRawState(raw, pincode, district) {
  if (raw === 'ANDHRA PRADESH' && pincode.startsWith('50')) return 'Telangana';
  if (raw === 'JAMMU & KASHMIR' && /^(leh|kargil)/i.test(district)) return 'Ladakh';
  return RAW_STATE[raw] ?? titleCase(raw);
}

async function readRows() {
  const input = file.endsWith('.gz')
    ? createReadStream(file).pipe(createGunzip())
    : createReadStream(file);
  const lines = createInterface({ input, crlfDelay: Infinity });
  let header = null;
  const byPin = new Map();
  for await (const line of lines) {
    if (!line.trim()) continue;
    const cells = parseCsvLine(line);
    if (!header) {
      header = cells.map((h) => h.toLowerCase());
      continue;
    }
    const get = (name) => cells[header.indexOf(name)] ?? '';
    const pincode = get('pincode');
    if (!/^[1-9]\d{5}$/.test(pincode)) continue;
    if (header.includes('statename')) {
      // Raw India Post file: aggregate post offices per pincode (most common district/state).
      const district = titleCase(get('districtname'));
      const state = normaliseRawState(get('statename').toUpperCase(), pincode, district);
      const entry = byPin.get(pincode) ?? { counts: new Map() };
      const key = `${district}|${state}`;
      entry.counts.set(key, (entry.counts.get(key) ?? 0) + 1);
      byPin.set(pincode, entry);
    } else {
      byPin.set(pincode, {
        city: get('city'),
        district: get('district'),
        state: get('state'),
      });
    }
  }
  const rows = [];
  for (const [pincode, entry] of byPin) {
    if (entry.counts) {
      const [key] = [...entry.counts.entries()].sort((a, b) => b[1] - a[1])[0];
      const [district, state] = key.split('|');
      rows.push({ pincode, city: state === 'Delhi' ? 'Delhi' : district, district, state });
    } else rows.push({ pincode, ...entry });
  }
  return rows;
}

const rows = await readRows();
const unknown = rows.filter((r) => !STATES[r.state]);
if (unknown.length) {
  console.error('Unknown states:', [...new Set(unknown.map((r) => r.state))].join(', '));
  process.exit(1);
}

const client = new pg.Client({
  host: process.env.POSTGRES_HOST ?? 'localhost',
  port: Number(process.env.POSTGRES_PORT ?? 5432),
  user: process.env.POSTGRES_USER ?? 'oms',
  password: process.env.POSTGRES_PASSWORD ?? 'oms',
  database: process.env.POSTGRES_DATABASE ?? 'oms',
});
await client.connect();
const before = Number((await client.query('SELECT count(*) FROM pincodes')).rows[0].count);

const conflict = overwrite
  ? `ON CONFLICT ("pincode") DO UPDATE SET "city" = EXCLUDED."city", "district" = EXCLUDED."district",
       "state" = EXCLUDED."state", "state_code" = EXCLUDED."state_code", "zone" = EXCLUDED."zone",
       "is_metro" = EXCLUDED."is_metro", "is_serviceable_hint" = EXCLUDED."is_serviceable_hint", "updated_at" = now()`
  : 'ON CONFLICT ("pincode") DO NOTHING';

await client.query('BEGIN');
const BATCH = 1000;
for (let i = 0; i < rows.length; i += BATCH) {
  const chunk = rows.slice(i, i + BATCH);
  const values = [];
  const params = [];
  chunk.forEach((r, j) => {
    const [stateCode, zone] = STATES[r.state];
    const b = j * 8;
    values.push(
      `($${b + 1}, $${b + 2}, $${b + 3}, $${b + 4}, $${b + 5}, $${b + 6}, $${b + 7}, $${b + 8})`,
    );
    params.push(
      r.pincode,
      r.city.slice(0, 128),
      r.district.slice(0, 128),
      r.state,
      stateCode,
      zone,
      METRO_CITIES.has(r.city),
      !REMOTE_STATES.has(r.state),
    );
  });
  await client.query(
    `INSERT INTO "pincodes" ("pincode", "city", "district", "state", "state_code", "zone", "is_metro", "is_serviceable_hint")
     VALUES ${values.join(', ')} ${conflict}`,
    params,
  );
}
await client.query('COMMIT');
const after = Number((await client.query('SELECT count(*) FROM pincodes')).rows[0].count);
await client.end();
console.log(
  `India Post pincodes: ${rows.length} in file; table ${before} → ${after} (${after - before} added${overwrite ? ', existing overwritten' : ''}).`,
);
