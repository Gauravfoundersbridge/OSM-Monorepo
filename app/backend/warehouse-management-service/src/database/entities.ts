import { UserLocationScope } from '../access/entities/user-location-scope.entity';
import { Approval } from '../approvals/entities/approval.entity';
import { AuditEntry } from '../audit/entities/audit-entry.entity';
import { BundleComponent } from '../catalogue/entities/bundle-component.entity';
import { SkuBarcode } from '../catalogue/entities/sku-barcode.entity';
import { Sku } from '../catalogue/entities/sku.entity';
import { Batch } from '../inventory/entities/batch.entity';
import { Reservation } from '../inventory/entities/reservation.entity';
import { OutboxEvent } from '../outbox/entities/outbox-event.entity';
import { BinType } from '../setup/entities/bin-type.entity';
import { Bin } from '../setup/entities/bin.entity';
import { LabelTemplate } from '../setup/entities/label-template.entity';
import { Location } from '../setup/entities/location.entity';
import { QcChecklist } from '../setup/entities/qc-checklist.entity';
import { ReasonCode } from '../setup/entities/reason-code.entity';
import { WarehouseProfile } from '../setup/entities/warehouse-profile.entity';
import { Zone } from '../setup/entities/zone.entity';
import { BoxPreset } from '../floor/entities/box-preset.entity';
import { FloorDevice } from '../floor/entities/floor-device.entity';
import { Printer } from '../floor/entities/printer.entity';
import { Scale } from '../floor/entities/scale.entity';
import { Station } from '../floor/entities/station.entity';
import { Tenant } from '../tenants/entities/tenant.entity';

/** Every WMS entity, for the CLI data source and the seed context. */
export const WMS_ENTITIES = [
  Tenant,
  OutboxEvent,
  AuditEntry,
  Approval,
  UserLocationScope,
  Location,
  WarehouseProfile,
  Zone,
  BinType,
  Bin,
  ReasonCode,
  QcChecklist,
  LabelTemplate,
  Sku,
  SkuBarcode,
  BundleComponent,
  Batch,
  Reservation,
  Printer,
  Scale,
  BoxPreset,
  Station,
  FloorDevice,
];
