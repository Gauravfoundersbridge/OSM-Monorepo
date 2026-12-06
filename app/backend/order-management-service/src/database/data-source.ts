import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { appConfig } from '../config/config';
import { Order } from '../orders/entities/order.entity';
import { OrderLine } from '../orders/entities/order-line.entity';
import { CreateOrdersAndOrderLines1765008000000 } from './migrations/1765008000000-CreateOrdersAndOrderLines';

/** Used by the TypeORM CLI (`npm run migration:run`) against the built `dist/`. */
const settings = appConfig();

export default new DataSource({
  type: 'postgres',
  host: settings.postgresHost,
  port: settings.postgresPort,
  username: settings.postgresUser,
  password: settings.postgresPassword,
  database: settings.postgresDatabase,
  entities: [Order, OrderLine],
  migrations: [CreateOrdersAndOrderLines1765008000000],
  migrationsTableName: 'typeorm_migrations',
  synchronize: false,
});
