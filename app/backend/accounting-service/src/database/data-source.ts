import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { BOOKS_ENTITIES } from '../books/books.module';
import { appConfig } from '../config/config';
import { CreateBooksLedgerCore1765267200000 } from './migrations/1765267200000-CreateBooksLedgerCore';

/** Used by the TypeORM CLI (`npm run migration:run`) against the built `dist/`. */
const settings = appConfig();

export const BOOKS_MIGRATIONS = [CreateBooksLedgerCore1765267200000];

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
