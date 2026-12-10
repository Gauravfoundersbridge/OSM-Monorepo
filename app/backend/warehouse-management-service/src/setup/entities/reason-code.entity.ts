import { Column, Entity } from 'typeorm';
import { StandardEntity } from '../../common/entity-columns';

export const REASON_KINDS = [
  'adjustment',
  'damage',
  'short_pick',
  'override',
  'return_grade',
  'hold',
  'block',
  'close_short',
  'return_to_oms',
] as const;
export type ReasonKind = (typeof REASON_KINDS)[number];

@Entity({ schema: 'wms', name: 'reason_codes' })
export class ReasonCode extends StandardEntity {
  @Column({ type: 'text' }) kind!: ReasonKind;
  @Column({ type: 'text' }) code!: string;
  @Column({ type: 'text' }) label!: string;
  @Column({ name: 'requires_photo', type: 'boolean', default: false }) requiresPhoto!: boolean;
  @Column({ name: 'requires_approval', type: 'boolean', default: false })
  requiresApproval!: boolean;
  @Column({ name: 'is_active', type: 'boolean', default: true }) isActive!: boolean;
}
