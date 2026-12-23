import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

/** One risk evaluation (Build Spec 1 §9 `risk_evaluations`; feature snapshot for the later model). */
@Entity({ name: 'risk_evaluations' })
export class RiskEvaluation {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'order_id', type: 'uuid' }) orderId!: string;
  @Column({ name: 'evaluated_at', type: 'timestamptz', default: () => 'now()' })
  evaluatedAt!: Date;
  @Column({ type: 'smallint' }) score!: number;
  @Column({ type: 'varchar', length: 8 }) band!: 'low' | 'medium' | 'high';
  @Column({ type: 'jsonb' }) features!: Record<string, unknown>;
  @Column({ name: 'rules_fired', type: 'jsonb' })
  rulesFired!: { code: string; label: string; weight: number; detail: string }[];
  @Column({ name: 'rule_version', type: 'varchar', length: 32 }) ruleVersion!: string;
  @Column({ type: 'varchar', length: 32 }) outcome!: string;
  @Column({ type: 'varchar', length: 16, default: 'created' }) trigger!: string;
  @Column({ name: 'created_by', type: 'varchar', length: 128, nullable: true })
  createdBy!: string | null;
}
