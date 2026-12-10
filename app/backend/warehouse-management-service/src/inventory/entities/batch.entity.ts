import { Column, Entity } from 'typeorm';
import { StandardEntity } from '../../common/entity-columns';

@Entity({ schema: 'wms', name: 'batches' })
export class Batch extends StandardEntity {
  @Column({ name: 'sku_id', type: 'uuid' }) skuId!: string;
  @Column({ name: 'batch_no', type: 'text' }) batchNo!: string;
  @Column({ name: 'manufactured_on', type: 'date', nullable: true }) manufacturedOn!: string | null;
  @Column({ name: 'expires_on', type: 'date', nullable: true }) expiresOn!: string | null;
  @Column({ name: 'received_on', type: 'date' }) receivedOn!: string;
  @Column({ name: 'supplier_party_id', type: 'uuid', nullable: true }) supplierPartyId!:
    string | null;
  @Column({ name: 'unit_cost_paise', type: 'bigint', nullable: true }) unitCostPaise!:
    string | null;
  @Column({ type: 'text', default: 'active' }) status!:
    'active' | 'expired' | 'recalled' | 'blocked';
  @Column({ name: 'source_kind', type: 'text', default: 'grn' }) sourceKind!:
    'grn' | 'return' | 'kit' | 'opening';
  @Column({ name: 'source_grn_id', type: 'uuid', nullable: true }) sourceGrnId!: string | null;
}
