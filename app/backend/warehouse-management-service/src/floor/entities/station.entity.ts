import { Column, Entity } from 'typeorm';
import { StandardEntity } from '../../common/entity-columns';

export type StationKind = 'packing' | 'receiving';

@Entity({ schema: 'wms', name: 'stations' })
export class Station extends StandardEntity {
  @Column({ name: 'location_id', type: 'uuid' }) locationId!: string;
  @Column({ type: 'text' }) code!: string;
  @Column({ type: 'text' }) name!: string;
  @Column({ type: 'text' }) kind!: StationKind;
  @Column({ name: 'zone_id', type: 'uuid', nullable: true }) zoneId!: string | null;
  @Column({ name: 'printer_id', type: 'uuid', nullable: true }) printerId!: string | null;
  @Column({ name: 'document_printer_id', type: 'uuid', nullable: true })
  documentPrinterId!: string | null;
  @Column({ name: 'scale_id', type: 'uuid', nullable: true }) scaleId!: string | null;
  @Column({ name: 'camera_mode', type: 'text', default: 'device' })
  cameraMode!: 'device' | 'usb_webcam';
  /** Box preset ids offered at this station. */
  @Column({ name: 'box_set', type: 'jsonb', default: () => "'[]'::jsonb" }) boxSet!: string[];
  @Column({ type: 'text', default: 'active' }) status!: 'active' | 'inactive';
  @Column({ name: 'last_activity_at', type: 'timestamptz', nullable: true })
  lastActivityAt!: Date | null;
  @Column({ name: 'last_print_failure_at', type: 'timestamptz', nullable: true })
  lastPrintFailureAt!: Date | null;
}
