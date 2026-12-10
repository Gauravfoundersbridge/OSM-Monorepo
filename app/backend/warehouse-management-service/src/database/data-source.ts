import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { appConfig } from '../config/config';
import { WMS_ENTITIES } from './entities';
import { WMS_MIGRATIONS, WMS_MIGRATIONS_TABLE } from './migrations';

/** Used by the TypeORM CLI (`npm run migration:run`) and the seed, against the built `dist/`. */
const settings = appConfig();

export default new DataSource({
  type: 'postgres',
  host: settings.postgresHost,
  port: settings.postgresPort,
  username: settings.postgresUser,
  password: settings.postgresPassword,
  database: settings.postgresDatabase,
  entities: WMS_ENTITIES,
  migrations: WMS_MIGRATIONS,
  migrationsTableName: WMS_MIGRATIONS_TABLE,
  synchronize: false,
});
