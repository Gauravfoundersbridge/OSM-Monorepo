import { CreateWmsSchemaAndShared1796860800000 } from './migrations/1796860800000-CreateWmsSchemaAndShared';
import { CreateSetupAndCatalogue1796947200000 } from './migrations/1796947200000-CreateSetupAndCatalogue';
import { CreateInventoryCore1797033600000 } from './migrations/1797033600000-CreateInventoryCore';
import { CreateInventoryOperations1797120000000 } from './migrations/1797120000000-CreateInventoryOperations';
import { CreateInbound1797206400000 } from './migrations/1797206400000-CreateInbound';
import { CreateFloor1797292800000 } from './migrations/1797292800000-CreateFloor';
import { CreateOutbound1797379200000 } from './migrations/1797379200000-CreateOutbound';
import { AllowPickFloorTasks1797465600000 } from './migrations/1797465600000-AllowPickFloorTasks';
import { CreatePacking1797552000000 } from './migrations/1797552000000-CreatePacking';
import { CreateReturnsCountsTransfers1797638400000 } from './migrations/1797638400000-CreateReturnsCountsTransfers';

/** Ordered WMS migrations (task.md §6.5). Never edit a merged migration; append a new one. */
export const WMS_MIGRATIONS = [
  CreateWmsSchemaAndShared1796860800000,
  CreateSetupAndCatalogue1796947200000,
  CreateInventoryCore1797033600000,
  CreateInventoryOperations1797120000000,
  CreateInbound1797206400000,
  CreateFloor1797292800000,
  CreateOutbound1797379200000,
  AllowPickFloorTasks1797465600000,
  CreatePacking1797552000000,
  CreateReturnsCountsTransfers1797638400000,
];

/** Kept apart from order-management's `typeorm_migrations` in the shared `oms` database. */
export const WMS_MIGRATIONS_TABLE = 'wms_typeorm_migrations';
