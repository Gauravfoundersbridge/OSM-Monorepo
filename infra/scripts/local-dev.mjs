#!/usr/bin/env node
/**
 * `npm run dev` — one command to set up and run the whole platform locally.
 *
 * First run on a new machine:
 *   1. installs dependencies if they are missing;
 *   2. writes a `.env` for every service and the web app from its `.env.example` (existing files are kept);
 *   3. makes sure PostgreSQL and Redis are up (starts them with Docker when available);
 *   4. creates the `oms` database role and database if they do not exist;
 *   5. builds the three modules with data (orders, warehouse, accounting) and runs their migrations;
 *   6. loads reference data (couriers' master data, India Post pincodes, warehouse demo stock);
 *   7. starts every service and the web app (`turbo run dev`);
 *   8. once the services answer, fills an empty database with demo orders, shipments and a demo company.
 *
 * Every step checks first and skips work already done, so later runs start in seconds.
 * Options (environment variables): POSTGRES_HOST, POSTGRES_PORT, POSTGRES_USER, POSTGRES_PASSWORD,
 * POSTGRES_DATABASE (used only when writing new .env files), SKIP_SETUP=1, SKIP_DEMO_DATA=1.
 * `npm run setup` (`--setup-only`) does steps 1–6 and stops without starting anything.
 */
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import net from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const BACKEND = join(ROOT, 'app/backend');
const WEB = join(ROOT, 'app/frontend/platform-web');
const ORG_ID = '00000000-0000-4000-8000-000000000001';
const DATA_SERVICES = [
  'order-management-service',
  'warehouse-management-service',
  'accounting-service',
];

const DB = {
  host: process.env.POSTGRES_HOST ?? 'localhost',
  port: Number(process.env.POSTGRES_PORT ?? 5432),
  user: process.env.POSTGRES_USER ?? 'oms',
  password: process.env.POSTGRES_PASSWORD ?? 'local-development-only',
  database: process.env.POSTGRES_DATABASE ?? 'oms',
};

const c = { dim: '\x1b[2m', green: '\x1b[32m', red: '\x1b[31m', bold: '\x1b[1m', off: '\x1b[0m' };
const step = (msg) => console.log(`${c.green}▶${c.off} ${c.bold}${msg}${c.off}`);
const note = (msg) => console.log(`  ${c.dim}${msg}${c.off}`);
let services;
const fail = (msg) => {
  console.error(`\n${c.red}✖ ${msg}${c.off}\n`);
  services?.kill('SIGTERM');
  process.exit(1);
};

function run(cmd, args, { env, cwd = ROOT, quiet = false, soft = false } = {}) {
  const result = spawnSync(cmd, args, {
    cwd,
    env: { ...process.env, ...env },
    stdio: quiet ? ['ignore', 'pipe', 'pipe'] : 'inherit',
    encoding: 'utf8',
  });
  if (result.status !== 0) {
    if (quiet) process.stderr.write(`${result.stdout ?? ''}${result.stderr ?? ''}`);
    if (soft) {
      console.log(`${c.red}  ! ${cmd} ${args.join(' ')} failed; continuing${c.off}`);
      return null;
    }
    fail(`Command failed: ${cmd} ${args.join(' ')}`);
  }
  return result.stdout ?? '';
}

const has = (cmd) => spawnSync('sh', ['-c', `command -v ${cmd}`], { stdio: 'ignore' }).status === 0;

function readEnv(file) {
  const env = {};
  if (!existsSync(file)) return env;
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (m) env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
  return env;
}

const portOpen = (port, host = 'localhost') =>
  new Promise((done) => {
    const socket = net.connect({ port, host });
    socket.setTimeout(1000);
    socket.once('connect', () => (socket.destroy(), done(true)));
    socket.once('error', () => done(false));
    socket.once('timeout', () => (socket.destroy(), done(false)));
  });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(check, seconds) {
  for (let i = 0; i < seconds; i += 1) {
    if (await check()) return true;
    await sleep(1000);
  }
  return false;
}

// ---------------------------------------------------------------------------------------------
// 1. Dependencies
function ensureDependencies() {
  if (
    existsSync(join(ROOT, 'node_modules/.bin/turbo')) &&
    existsSync(join(ROOT, 'node_modules/pg'))
  )
    return;
  step('Installing dependencies (first run only)');
  run('npm', ['install', '--no-audit', '--no-fund']);
}

// 2. .env files
function ensureEnvFiles() {
  step('Checking .env files');
  const services = readdirSync(BACKEND).filter((d) => existsSync(join(BACKEND, d, '.env.example')));
  for (const dir of [...services.map((s) => join(BACKEND, s)), WEB]) {
    const target = join(dir, '.env');
    if (existsSync(target)) continue;
    let text = readFileSync(join(dir, '.env.example'), 'utf8');
    const set = (key, value) => {
      text = new RegExp(`^${key}=`, 'm').test(text)
        ? text.replace(new RegExp(`^${key}=.*$`, 'm'), `${key}=${value}`)
        : text;
    };
    set('POSTGRES_HOST', DB.host);
    set('POSTGRES_PORT', DB.port);
    set('POSTGRES_USER', DB.user);
    set('POSTGRES_PASSWORD', DB.password);
    set('POSTGRES_DATABASE', DB.database);
    set('NODE_ENV', 'development');
    set('AUTH_DISABLED', 'true');
    if (/^CUSTOMER_HASH_PEPPER=replace-me$/m.test(text))
      set('CUSTOMER_HASH_PEPPER', `local-${randomBytes(16).toString('hex')}`);
    writeFileSync(target, text);
    note(`created ${target.replace(`${ROOT}/`, '')}`);
  }
}

/** Database settings the services will actually use (the order service's .env wins). */
function serviceDb() {
  const env = readEnv(join(BACKEND, 'order-management-service/.env'));
  return {
    host: env.POSTGRES_HOST || DB.host,
    port: Number(env.POSTGRES_PORT || DB.port),
    user: env.POSTGRES_USER || DB.user,
    password: env.POSTGRES_PASSWORD || DB.password,
    database: env.POSTGRES_DATABASE || DB.database,
  };
}

// 3. PostgreSQL + Redis
async function ensureDatastores(db) {
  step('Checking PostgreSQL and Redis');
  const pgUp = () => portOpen(db.port, db.host);
  const redisUp = () => portOpen(6379);
  if ((await pgUp()) && (await redisUp())) return note('both running');

  if (has('docker')) {
    note('starting them with Docker (infra/docker/docker-compose.yml)');
    run(
      'docker',
      ['compose', '-f', 'infra/docker/docker-compose.yml', 'up', '-d', 'oms-postgres', 'oms-redis'],
      {
        env: { POSTGRES_USER: db.user, POSTGRES_PASSWORD: db.password },
      },
    );
    if ((await waitFor(pgUp, 60)) && (await waitFor(redisUp, 30))) return note('both running');
  } else if (has('brew')) {
    note('starting them with Homebrew services');
    const formulas = spawnSync('brew', ['list', '--formula'], { encoding: 'utf8' }).stdout ?? '';
    const pgFormula = formulas
      .split('\n')
      .filter((f) => /^postgresql(@\d+)?$/.test(f))
      .pop();
    if (pgFormula && !(await pgUp()))
      spawnSync('brew', ['services', 'start', pgFormula], { stdio: 'inherit' });
    if (formulas.split('\n').includes('redis') && !(await redisUp()))
      spawnSync('brew', ['services', 'start', 'redis'], { stdio: 'inherit' });
    if ((await waitFor(pgUp, 30)) && (await waitFor(redisUp, 15))) return note('both running');
  }
  fail(
    'PostgreSQL (port 5432) and Redis (port 6379) must be running.\n' +
      '  Easiest: install Docker Desktop and run `npm run dev` again, or\n' +
      '  macOS: `brew install postgresql@16 redis && brew services start postgresql@16 && brew services start redis`.',
  );
}

// 4. Role + database
async function ensureDatabase(db) {
  step(`Checking database "${db.database}"`);
  const pg = createRequire(join(ROOT, 'package.json'))('pg');
  const tryConnect = async (config) => {
    const client = new pg.Client({ ...config, connectionTimeoutMillis: 4000 });
    try {
      await client.connect();
      return client;
    } catch (error) {
      await client.end().catch(() => {});
      return error;
    }
  };

  const ok = await tryConnect(db);
  if (!(ok instanceof Error)) {
    await ok.end();
    return note('ready');
  }

  // Role or database missing: create them as a local superuser (Homebrew: your login; Linux: postgres).
  const candidates = [process.env.USER, 'postgres'].filter(Boolean);
  let admin;
  for (const user of candidates) {
    const attempt = await tryConnect({ host: db.host, port: db.port, user, database: 'postgres' });
    if (!(attempt instanceof Error)) {
      admin = attempt;
      break;
    }
  }
  if (!admin)
    fail(
      `Cannot connect as "${db.user}" (${ok.message}) and no local superuser is available to create it.\n` +
        `  Create it once:  createuser -s ${db.user} && psql -c "ALTER ROLE ${db.user} PASSWORD '${db.password}'" postgres`,
    );
  const ident = (s) => `"${s.replace(/"/g, '""')}"`;
  const role = await admin.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [db.user]);
  if (!role.rowCount) {
    await admin.query(
      `CREATE ROLE ${ident(db.user)} LOGIN SUPERUSER PASSWORD '${db.password.replace(/'/g, "''")}'`,
    );
    note(`created role ${db.user}`);
  } else if (/password/i.test(ok.message)) {
    fail(`Role "${db.user}" exists but the password in app/backend/*/.env does not match it.`);
  }
  const exists = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [db.database]);
  if (!exists.rowCount) {
    await admin.query(`CREATE DATABASE ${ident(db.database)} OWNER ${ident(db.user)}`);
    note(`created database ${db.database}`);
  }
  await admin.end();
}

// 5. Build + migrations
function migrate() {
  step('Building orders, warehouse and accounting (cached after the first run)');
  run('npx', [
    'turbo',
    'run',
    'build',
    ...DATA_SERVICES.map((s) => `--filter=${s}`),
    '--output-logs=errors-only',
  ]);
  for (const service of DATA_SERVICES) {
    step(`Migrations: ${service}`);
    const out = run('npm', ['run', 'migration:run', '-w', service], {
      env: readEnv(join(BACKEND, service, '.env')),
      quiet: true,
    });
    const applied = (out.match(/has been {1,2}executed successfully/g) ?? []).length;
    note(applied ? `${applied} applied` : 'up to date');
  }
}

async function query(db, sql, params = []) {
  const pg = createRequire(join(ROOT, 'package.json'))('pg');
  const client = new pg.Client(db);
  await client.connect();
  try {
    return (await client.query(sql, params)).rows;
  } catch {
    return null;
  } finally {
    await client.end();
  }
}
const count = async (db, sql) => Number((await query(db, sql))?.[0]?.n ?? 0);

// 6. Reference data that does not need the services running
async function seedBeforeStart(db) {
  const oms = readEnv(join(BACKEND, 'order-management-service/.env'));
  if ((await count(db, 'SELECT count(*) AS n FROM locations')) === 0) {
    step('Loading order master data (locations, SKUs, pincodes)');
    run('npm', ['run', 'seed:master', '-w', 'order-management-service'], { env: oms, quiet: true });
  }
  if ((await count(db, 'SELECT count(*) AS n FROM pincodes')) < 10000) {
    step('Loading India Post pincodes');
    run('npm', ['run', 'seed:pincodes', '-w', 'order-management-service'], {
      env: oms,
      quiet: true,
    });
  }
  if ((await count(db, 'SELECT count(*) AS n FROM wms.tenants')) === 0) {
    step('Loading warehouse demo data (5 locations, ~1,100 bins, 51 SKUs, ~60k units)');
    run('npm', ['run', 'seed', '-w', 'warehouse-management-service'], {
      env: readEnv(join(BACKEND, 'warehouse-management-service/.env')),
      quiet: true,
    });
  }
}

// 8. Demo data that goes through the running services
async function seedAfterStart(db) {
  const healthy = (port) => () =>
    fetch(`http://localhost:${port}/health`).then(
      (r) => r.ok,
      () => false,
    );
  const ready = await waitFor(
    async () => (await healthy(3002)()) && (await healthy(3006)()) && (await healthy(3004)()),
    300,
  );
  if (!ready)
    return console.log(
      `${c.red}Services did not answer within 5 minutes; demo data skipped.${c.off}`,
    );

  const oms = readEnv(join(BACKEND, 'order-management-service/.env'));
  if ((await count(db, 'SELECT count(*) AS n FROM orders')) === 0) {
    step('Loading demo orders, couriers, shipments and NDR cases (first run only, ~1 minute)');
    for (const script of [
      'seed:demo',
      'backfill:customers',
      'seed:lifecycle',
      'seed:couriers',
      'seed:allocation',
      'seed:shipments',
      'seed:ndr',
      'seed:p9',
      'seed:p10',
    ]) {
      note(script);
      run('npm', ['run', script, '-w', 'order-management-service'], {
        env: oms,
        quiet: true,
        soft: true,
      });
    }
  }

  if ((await count(db, 'SELECT count(*) AS n FROM books.legal_entities')) === 0) {
    step('Creating the demo company in Books');
    const res = await fetch('http://localhost:3006/books/entities', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-organisation-id': ORG_ID },
      body: JSON.stringify({
        name: 'Demo Brand',
        legalName: 'Demo Brand Private Limited',
        stateCode: '27',
        booksBeginDate: `${new Date().getMonth() >= 3 ? new Date().getFullYear() : new Date().getFullYear() - 1}-04-01`,
      }),
    });
    note(
      res.ok ? 'Demo Brand created with the D2C chart of accounts' : `failed: HTTP ${res.status}`,
    );
  }

  console.log(
    `\n${c.green}${c.bold}✔ Ready — open http://localhost:3000${c.off}\n` +
      `  Orders     http://localhost:3000/orders\n` +
      `  Warehouse  http://localhost:3000/warehouse\n` +
      `  Books      http://localhost:3000/accounting\n`,
  );
}

// ---------------------------------------------------------------------------------------------
async function main() {
  ensureDependencies();
  let db = serviceDb();
  if (process.env.SKIP_SETUP !== '1') {
    ensureEnvFiles();
    db = serviceDb();
    await ensureDatastores(db);
    await ensureDatabase(db);
    migrate();
    if (process.env.SKIP_DEMO_DATA !== '1') await seedBeforeStart(db);
  }

  if (process.argv.includes('--setup-only')) {
    step('Setup finished. Start everything with: npm run dev');
    return;
  }

  step('Starting all services and the web app');
  services = spawn('npx', ['turbo', 'run', 'dev', '--parallel', '--concurrency=25'], {
    cwd: ROOT,
    stdio: 'inherit',
  });
  const child = services;
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
  child.on('exit', (code) => process.exit(code ?? 0));

  if (process.env.SKIP_DEMO_DATA !== '1')
    await seedAfterStart(db).catch((error) =>
      console.log(
        `${c.red}Demo data step failed (services keep running): ${error.message}${c.off}`,
      ),
    );
}

main().catch((error) => fail(error?.stack ?? String(error)));
