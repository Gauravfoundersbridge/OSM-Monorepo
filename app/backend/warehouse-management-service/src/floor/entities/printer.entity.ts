import { Column, Entity } from 'typeorm';
import { StandardEntity } from '../../common/entity-columns';

export type PrinterKind = 'thermal_4x6_zpl' | 'laser_a4';
export type HardwareConnection =
  'browser' | 'print_agent' | 'web_serial' | 'web_bluetooth' | 'manual';
export type HardwareStatus = 'active' | 'inactive' | 'faulty';

@Entity({ schema: 'wms', name: 'printers' })
export class Printer extends StandardEntity {
  @Column({ name: 'location_id', type: 'uuid' }) locationId!: string;
  @Column({ type: 'text', nullable: true }) code!: string | null;
  @Column({ type: 'text' }) name!: string;
  @Column({ type: 'text', nullable: true }) model!: string | null;
  @Column({ type: 'text' }) kind!: PrinterKind;
  @Column({ type: 'text', default: 'browser' }) connection!: HardwareConnection;
  @Column({ type: 'text', nullable: true }) address!: string | null;
  @Column({ type: 'text', nullable: true }) protocol!: string | null;
  @Column({ type: 'text', default: 'active' }) status!: HardwareStatus;
  @Column({ name: 'is_certified', type: 'boolean', default: false }) isCertified!: boolean;
  @Column({ name: 'last_print_at', type: 'timestamptz', nullable: true })
  lastPrintAt!: Date | null;
  @Column({ name: 'last_failure_at', type: 'timestamptz', nullable: true })
  lastFailureAt!: Date | null;
  @Column({ name: 'last_failure_reason', type: 'text', nullable: true })
  lastFailureReason!: string | null;
}
