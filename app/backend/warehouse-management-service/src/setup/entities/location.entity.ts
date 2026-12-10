import { Column, Entity } from 'typeorm';
import { WmsLocationKind } from '@oms/shared-types';
import { StandardEntity } from '../../common/entity-columns';

/** Local stand-in for Spec 0 location masters (task.md §6.1). */
@Entity({ schema: 'wms', name: 'locations' })
export class Location extends StandardEntity {
  @Column({ type: 'text' }) code!: string;
  @Column({ type: 'text' }) name!: string;
  @Column({ type: 'text' }) kind!: WmsLocationKind;
  @Column({ name: 'sub_kind', type: 'text', nullable: true }) subKind!: string | null;
  @Column({ type: 'jsonb', default: () => "'{}'::jsonb" }) address!: Record<string, string>;
  @Column({ type: 'text', nullable: true }) gstin!: string | null;
  @Column({ name: 'state_code', type: 'text', nullable: true }) stateCode!: string | null;
  @Column({ type: 'text', nullable: true }) pincode!: string | null;
  @Column({ type: 'text', default: 'Asia/Kolkata' }) timezone!: string;
  @Column({ name: 'is_sellable', type: 'boolean', default: true }) isSellable!: boolean;
  @Column({ name: 'is_default_ship_from', type: 'boolean', default: false })
  isDefaultShipFrom!: boolean;
  @Column({ type: 'text', default: 'active' }) status!: 'active' | 'closed';
}
