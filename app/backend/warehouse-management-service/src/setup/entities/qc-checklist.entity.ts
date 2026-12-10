import { Column, Entity } from 'typeorm';
import { StandardEntity } from '../../common/entity-columns';

export interface QcStep {
  step: string;
  type: 'pass_fail' | 'measure';
  photoRequired?: boolean;
  min?: number;
  max?: number;
}

@Entity({ schema: 'wms', name: 'qc_checklists' })
export class QcChecklist extends StandardEntity {
  @Column({ name: 'item_class', type: 'text' }) itemClass!: string;
  @Column({ type: 'text' }) name!: string;
  @Column({ type: 'jsonb', default: () => "'[]'::jsonb" }) steps!: QcStep[];
  @Column({ name: 'is_active', type: 'boolean', default: true }) isActive!: boolean;
}
