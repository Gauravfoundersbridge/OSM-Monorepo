import { Column, Entity } from 'typeorm';
import { StandardEntity } from '../../common/entity-columns';

@Entity({ schema: 'wms', name: 'sku_barcodes' })
export class SkuBarcode extends StandardEntity {
  @Column({ name: 'sku_id', type: 'uuid' }) skuId!: string;
  @Column({ type: 'text' }) barcode!: string;
  @Column({ type: 'text', default: 'unit' }) kind!: 'unit' | 'inner' | 'case' | 'gtin';
  @Column({ name: 'qty_per', type: 'int', default: 1 }) qtyPer!: number;
}
