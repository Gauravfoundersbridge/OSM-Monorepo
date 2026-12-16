import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BundleComponent } from '../catalogue/entities/bundle-component.entity';
import { SkuBarcode } from '../catalogue/entities/sku-barcode.entity';
import { Sku } from '../catalogue/entities/sku.entity';
import { SkuImportController, SkuImportService } from '../catalogue/skus/sku-import';
import { SkusController, SkusService } from '../catalogue/skus/skus';
import { BinTypesController, BinTypesService } from './bin-types/bin-types';
import { BinsController } from './bins/bins.controller';
import { BinsService } from './bins/bins.service';
import { BinType } from './entities/bin-type.entity';
import { Bin } from './entities/bin.entity';
import { LabelTemplate } from './entities/label-template.entity';
import { Location } from './entities/location.entity';
import { QcChecklist } from './entities/qc-checklist.entity';
import { ReasonCode } from './entities/reason-code.entity';
import { WarehouseProfile } from './entities/warehouse-profile.entity';
import { Zone } from './entities/zone.entity';
import { ReferenceDataController, ReferenceDataService } from './reasons/reference-data';
import { WarehousesController } from './warehouses/warehouses.controller';
import { WarehousesService } from './warehouses/warehouses.service';
import { ZonesController, ZonesService } from './zones/zones';

/** P2 — warehouse setup and the SKU read-model. */
@Module({
  imports: [
    TypeOrmModule.forFeature([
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
    ]),
  ],
  controllers: [
    WarehousesController,
    ZonesController,
    BinTypesController,
    BinsController,
    ReferenceDataController,
    SkuImportController, // before SkusController: "skus/import-template" must not hit "skus/:id"
    SkusController,
  ],
  providers: [
    WarehousesService,
    ZonesService,
    BinTypesService,
    BinsService,
    ReferenceDataService,
    SkusService,
    SkuImportService,
  ],
  exports: [
    WarehousesService,
    ZonesService,
    BinTypesService,
    BinsService,
    ReferenceDataService,
    SkusService,
  ],
})
export class SetupModule {}
