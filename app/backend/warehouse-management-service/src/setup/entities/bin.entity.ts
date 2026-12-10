import { Column, Entity } from 'typeorm';
import { WmsBinStatus } from '@oms/shared-types';
import { qtyTransformer, StandardEntity } from '../../common/entity-columns';
import { TemperatureClass } from './zone.entity';

@Entity({ schema: 'wms', name: 'bins' })
export class Bin extends StandardEntity {
  @Column({ name: 'location_id', type: 'uuid' }) locationId!: string;
  @Column({ name: 'zone_id', type: 'uuid' }) zoneId!: string;
  @Column({ name: 'bin_type_id', type: 'uuid' }) binTypeId!: string;
  @Column({ type: 'text' }) code!: string;
  @Column({ type: 'text' }) barcode!: string;
  @Column({ type: 'text', nullable: true }) aisle!: string | null;
  @Column({ type: 'text', nullable: true }) rack!: string | null;
  @Column({ type: 'text', nullable: true }) shelf!: string | null;
  @Column({ type: 'text', nullable: true }) position!: string | null;
  @Column({ name: 'pick_sequence', type: 'int', default: 0 }) pickSequence!: number;
  @Column({ name: 'capacity_units', type: 'int', nullable: true }) capacityUnits!: number | null;
  @Column({ name: 'capacity_volume_cm3', type: 'bigint', nullable: true }) capacityVolumeCm3!:
    string | null;
  @Column({ name: 'capacity_weight_g', type: 'bigint', nullable: true }) capacityWeightG!:
    string | null;
  @Column({ name: 'temperature_class', type: 'text', default: 'ambient' })
  temperatureClass!: TemperatureClass;
  @Column({ name: 'allowed_item_classes', type: 'text', array: true, default: () => "'{}'" })
  allowedItemClasses!: string[];
  @Column({ name: 'is_pickable', type: 'boolean', default: true }) isPickable!: boolean;
  @Column({ name: 'is_receivable', type: 'boolean', default: true }) isReceivable!: boolean;
  @Column({ name: 'mixed_sku_allowed', type: 'boolean', default: false }) mixedSkuAllowed!: boolean;
  @Column({ name: 'mixed_batch_allowed', type: 'boolean', default: false })
  mixedBatchAllowed!: boolean;
  @Column({ type: 'text', default: 'active' }) status!: WmsBinStatus;
  @Column({ name: 'block_reason', type: 'text', nullable: true }) blockReason!: string | null;
  @Column({ name: 'over_capacity', type: 'boolean', default: false }) overCapacity!: boolean;
  @Column({ name: 'fixed_sku_id', type: 'uuid', nullable: true }) fixedSkuId!: string | null;
  @Column({ name: 'last_counted_at', type: 'timestamptz', nullable: true })
  lastCountedAt!: Date | null;
  /** Maintained only by LedgerService through wms.refresh_bin_usage(). */
  @Column({
    name: 'used_units',
    type: 'numeric',
    transformer: qtyTransformer,
    update: false,
    insert: false,
  })
  usedUnits!: number;
  @Column({
    name: 'used_volume_cm3',
    type: 'numeric',
    transformer: qtyTransformer,
    update: false,
    insert: false,
  })
  usedVolumeCm3!: number;
  @Column({
    name: 'used_weight_g',
    type: 'numeric',
    transformer: qtyTransformer,
    update: false,
    insert: false,
  })
  usedWeightG!: number;
}
