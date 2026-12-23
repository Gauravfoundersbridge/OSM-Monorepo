import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { DataSource } from 'typeorm';
import { AppModule } from '../../app.module';
import { systemCtx } from '../../common/request-context';
import { appConfig } from '../../config/config';
import { LedgerService } from '../../inventory/ledger/ledger.service';
import { ReservationsService } from '../../inventory/reservations/reservations.service';
import { StockCommandsService } from '../../inventory/stock-commands.service';
import { DEMO_ORGANISATION_ID, DEMO_USERS, SECOND_BRAND } from './demo-users';
import { seedSetup } from './seed-setup';
import { seedInbound } from './seed-inbound';
import { seedOperations } from './seed-operations';
import { seedOutbound } from './seed-outbound';
import { seedStock } from './seed-stock';

/**
 * Deterministic WMS dev seed (task.md §18), built through the domain services so every rule
 * and invariant holds: tenant + users, reference data, 5 locations, zones, ≈1,100 bins,
 * 51 SKUs, ≈120 batches, ≈60k units across states, ≈150 reservations. Ends by running
 * `wms.check_invariants` and fails on any violation. Development only; wipes the wms schema.
 */
async function seed(): Promise<void> {
  const settings = appConfig();
  if (settings.nodeEnv !== 'development')
    throw new Error(`Refusing to seed: NODE_ENV is "${settings.nodeEnv}", expected "development"`);

  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
  try {
    const dataSource = app.get(DataSource);
    const pending = await dataSource.showMigrations();
    if (pending) throw new Error('Pending WMS migrations: run `npm run migration:run` first');

    await wipe(dataSource);
    await dataSource.query(
      `INSERT INTO wms.tenants (id, code, name) VALUES ($1, 'DEMO-D2C', 'Demo D2C Brand')`,
      [DEMO_ORGANISATION_ID],
    );
    const ctx = systemCtx(DEMO_ORGANISATION_ID);

    const setup = await seedSetup(app, ctx);
    console.log(`  setup: ${setup.summary}`);

    for (const user of DEMO_USERS)
      await dataSource.query(
        `INSERT INTO wms.user_location_scopes (organisation_id, user_id, employee_code, display_name, role_code, location_id)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          DEMO_ORGANISATION_ID,
          user.userId,
          user.employeeCode,
          user.displayName,
          user.roleCode,
          user.locationCode ? setup.locations[user.locationCode] : null,
        ],
      );

    const stock = await seedStock(
      {
        dataSource,
        ledger: app.get(LedgerService),
        commands: app.get(StockCommandsService),
        reservations: app.get(ReservationsService),
        setup: app,
      },
      ctx,
      setup,
    );
    console.log(`  stock: ${stock}`);

    const operations = await seedOperations(app, DEMO_ORGANISATION_ID, setup);
    console.log(`  operations: ${operations}`);

    const inbound = await seedInbound(app, DEMO_ORGANISATION_ID, setup);
    console.log(`  inbound: ${inbound}`);

    const outbound = await seedOutbound(app, DEMO_ORGANISATION_ID, setup);
    console.log(`  outbound: ${outbound}`);

    const violations: { invariant: string; detail: string }[] = await dataSource.query(
      `SELECT * FROM wms.check_invariants($1)`,
      [DEMO_ORGANISATION_ID],
    );
    if (violations.length) {
      console.error(violations.slice(0, 20));
      throw new Error(`Seed broke ${violations.length} stock invariant(s)`);
    }

    await dataSource.query(`INSERT INTO wms.tenants (id, code, name) VALUES ($1, $2, $3)`, [
      SECOND_BRAND.organisationId,
      SECOND_BRAND.code,
      SECOND_BRAND.name,
    ]);
    const brandUsers = DEMO_USERS.filter((user) => user.locationCode === null);
    for (const user of brandUsers)
      await dataSource.query(
        `INSERT INTO wms.user_location_scopes (organisation_id, user_id, employee_code, display_name, role_code, location_id)
         VALUES ($1, $2, $3, $4, $5, NULL)`,
        [
          SECOND_BRAND.organisationId,
          user.userId,
          user.employeeCode,
          user.displayName,
          user.roleCode,
        ],
      );
    console.log(`  ${SECOND_BRAND.name}: tenant + ${brandUsers.length} users, no warehouses`);

    console.log('WMS seed complete: invariants hold');
  } finally {
    await app.close();
  }
}

/** Empties every wms table (dev only). TRUNCATE bypasses the append-only row triggers. */
async function wipe(dataSource: DataSource): Promise<void> {
  const tables: { t: string }[] = await dataSource.query(
    `SELECT c.relname AS t FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'wms' AND c.relkind IN ('r', 'p') AND NOT c.relispartition`,
  );
  await dataSource.query(`TRUNCATE ${tables.map((x) => `wms."${x.t}"`).join(', ')} CASCADE`);
  // Document numbers (GRN-…-1001, ADJ-…) start again, so every reseed gives the same demo data.
  const sequences: { s: string }[] = await dataSource.query(
    `SELECT sequencename AS s FROM pg_sequences WHERE schemaname = 'wms'`,
  );
  for (const { s } of sequences) await dataSource.query(`ALTER SEQUENCE wms."${s}" RESTART`);
}

seed().catch((error: unknown) => {
  console.error(error instanceof Error ? (error.stack ?? error.message) : error);
  process.exit(1);
});
