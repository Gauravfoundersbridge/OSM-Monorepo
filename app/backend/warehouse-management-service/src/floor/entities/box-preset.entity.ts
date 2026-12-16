import { Column, Entity } from 'typeorm';
import { StandardEntity } from '../../common/entity-columns';

/** Packaging box (P6 table, used by packing in P7–P8). `locationId = null` → every location. */
@Entity({ schema: 'wms', name: 'box_presets' })
export class BoxPreset extends StandardEntity {
  @Column({ name: 'location_id', type: 'uuid', nullable: true }) locationId!: string | null;
  @Column({ type: 'text' }) code!: string;
  @Column({ type: 'text' }) name!: string;
  @Column({ name: 'length_mm', type: 'int' }) lengthMm!: number;
  @Column({ name: 'width_mm', type: 'int' }) widthMm!: number;
  @Column({ name: 'height_mm', type: 'int' }) heightMm!: number;
  @Column({ name: 'tare_g', type: 'int', default: 0 }) tareG!: number;
  @Column({ name: 'max_weight_g', type: 'int', nullable: true }) maxWeightG!: number | null;
  @Column({ name: 'is_active', type: 'boolean', default: true }) isActive!: boolean;
}
