import { Column, Entity } from 'typeorm';
import { StandardEntity } from '../../common/entity-columns';

@Entity({ schema: 'wms', name: 'label_templates' })
export class LabelTemplate extends StandardEntity {
  @Column({ type: 'text' }) kind!: 'bin' | 'putaway' | 'tote' | 'package' | 'courier';
  @Column({ type: 'text' }) name!: string;
  @Column({ type: 'text' }) format!: 'zpl' | 'pdf';
  @Column({ type: 'text' }) body!: string;
  @Column({ type: 'text', array: true, default: () => "'{}'" }) variables!: string[];
  @Column({ name: 'is_default', type: 'boolean', default: false }) isDefault!: boolean;
}
