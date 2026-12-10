import { Column, Entity } from 'typeorm';
import { StandardEntity } from '../../common/entity-columns';

export type CapacityMeasure = 'units' | 'volume' | 'weight';

@Entity({ schema: 'wms', name: 'bin_types' })
export class BinType extends StandardEntity {
  @Column({ type: 'text' }) code!: string;
  @Column({ type: 'text' }) name!: string;
  @Column({ type: 'text' }) kind!: 'pallet' | 'shelf' | 'carton_flow' | 'tote_slot' | 'floor';
  @Column({ name: 'length_mm', type: 'int', nullable: true }) lengthMm!: number | null;
  @Column({ name: 'width_mm', type: 'int', nullable: true }) widthMm!: number | null;
  @Column({ name: 'height_mm', type: 'int', nullable: true }) heightMm!: number | null;
  @Column({ name: 'default_capacity_units', type: 'int', nullable: true }) defaultCapacityUnits!:
    number | null;
  @Column({ name: 'default_capacity_volume_cm3', type: 'bigint', nullable: true })
  defaultCapacityVolumeCm3!: string | null;
  @Column({ name: 'default_capacity_weight_g', type: 'bigint', nullable: true })
  defaultCapacityWeightG!: string | null;
  @Column({ name: 'capacity_measure', type: 'text', default: 'units' })
  capacityMeasure!: CapacityMeasure;
  @Column({ name: 'is_active', type: 'boolean', default: true }) isActive!: boolean;
}
