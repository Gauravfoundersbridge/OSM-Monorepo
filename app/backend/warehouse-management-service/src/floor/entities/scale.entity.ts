import { Column, Entity } from 'typeorm';
import { StandardEntity } from '../../common/entity-columns';
import { HardwareConnection, HardwareStatus } from './printer.entity';

export type ScaleProtocol = 'essae' | 'phoenix' | 'mettler_basic' | 'generic_ascii';

@Entity({ schema: 'wms', name: 'scales' })
export class Scale extends StandardEntity {
  @Column({ name: 'location_id', type: 'uuid' }) locationId!: string;
  @Column({ type: 'text', nullable: true }) code!: string | null;
  @Column({ type: 'text' }) name!: string;
  @Column({ type: 'text', nullable: true }) model!: string | null;
  @Column({ type: 'text', default: 'manual' }) connection!: HardwareConnection;
  @Column({ type: 'text', nullable: true }) address!: string | null;
  @Column({ type: 'text', default: 'generic_ascii' }) protocol!: ScaleProtocol;
  @Column({ type: 'text', default: 'g' }) unit!: 'g' | 'kg';
  @Column({ name: 'tolerance_g', type: 'int', default: 5 }) toleranceG!: number;
  @Column({ type: 'text', default: 'active' }) status!: HardwareStatus;
  @Column({ name: 'is_certified', type: 'boolean', default: false }) isCertified!: boolean;
  @Column({ name: 'last_reading_at', type: 'timestamptz', nullable: true })
  lastReadingAt!: Date | null;
}
