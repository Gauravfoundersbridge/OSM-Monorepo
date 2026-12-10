import 'reflect-metadata';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { DataSource } from 'typeorm';
import { BOOKS_ENTITIES } from '../books/books.module';
import { appConfig } from '../config/config';
import { BOOKS_MIGRATIONS } from './migrations';

/**
 * The TypeORM CLI does not start Nest, so the service's `.env` is not read for it. Load it
 * here (Node's built-in loader; variables already set in the shell win) so migrations use
 * the same database settings as the running service.
 */
const envFile = resolve(__dirname, '../../.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

/** Used by the TypeORM CLI (`npm run migration:run`) against the built `dist/`. */
const settings = appConfig();

export default new DataSource({
  type: 'postgres',
  host: settings.postgresHost,
  port: settings.postgresPort,
  username: settings.postgresUser,
  password: settings.postgresPassword,
  database: settings.postgresDatabase,
  entities: BOOKS_ENTITIES,
  migrations: BOOKS_MIGRATIONS,
  // Own table so accounting migrations never mix with order-management's in the shared database.
  migrationsTableName: 'books_typeorm_migrations',
  synchronize: false,
});
