import { Column, Entity } from 'typeorm';
import { WmsZoneKind } from '@oms/shared-types';
import { StandardEntity } from '../../common/entity-columns';

export type TemperatureClass = 'ambient' | 'cool' | 'cold' | 'frozen';

@Entity({ schema: 'wms', name: 'zones' })
export class Zone extends StandardEntity {
  @Column({ name: 'location_id', type: 'uuid' }) locationId!: string;
  @Column({ type: 'text' }) code!: string;
  @Column({ type: 'text' }) name!: string;
  @Column({ type: 'text' }) kind!: WmsZoneKind;
  @Column({ name: 'temperature_class', type: 'text', default: 'ambient' })
  temperatureClass!: TemperatureClass;
  @Column({ name: 'pick_sequence_start', type: 'int', default: 1 }) pickSequenceStart!: number;
  @Column({ name: 'is_sellable_zone', type: 'boolean', default: true }) isSellableZone!: boolean;
  @Column({ type: 'text', default: 'active' }) status!: 'active' | 'inactive';
}
