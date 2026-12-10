import { Column, Entity } from 'typeorm';
import { StandardEntity } from '../../common/entity-columns';

@Entity({ schema: 'wms', name: 'bundle_components' })
export class BundleComponent extends StandardEntity {
  @Column({ name: 'bundle_sku_id', type: 'uuid' }) bundleSkuId!: string;
  @Column({ name: 'component_sku_id', type: 'uuid' }) componentSkuId!: string;
  @Column({ type: 'int' }) qty!: number;
}
