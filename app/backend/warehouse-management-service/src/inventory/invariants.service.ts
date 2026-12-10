import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { DataSource } from 'typeorm';

export interface InvariantViolation {
  invariant: string;
  detail: string;
}

/**
 * Nightly-style invariant check and ledger partition upkeep (task.md §5.5, P3-BE-09).
 * Runs in-process every 6 hours until cron-scheduler wiring lands (noted in PROGRESS.md);
 * violations are logged as errors and exposed on GET /wms/system/invariants.
 */
@Injectable()
export class InvariantsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(InvariantsService.name);
  private timer?: NodeJS.Timeout;
  private last: { checkedAt: string; violations: InvariantViolation[] } | null = null;

  constructor(private readonly dataSource: DataSource) {}

  onModuleInit(): void {
    if (process.env.NODE_ENV === 'test') return;
    this.timer = setInterval(
      () => void this.runAll().catch((e) => this.logger.error(e)),
      6 * 3_600_000,
    );
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async check(organisationId: string): Promise<InvariantViolation[]> {
    return this.dataSource.query(
      `SELECT invariant, detail FROM wms.check_invariants($1) LIMIT 500`,
      [organisationId],
    );
  }

  async runAll(): Promise<void> {
    await this.dataSource.query(`SELECT wms.ensure_ledger_partitions(3)`);
    const tenants: { organisation_id: string }[] = await this.dataSource.query(
      `SELECT id AS organisation_id FROM wms.tenants`,
    );
    const violations: InvariantViolation[] = [];
    for (const t of tenants) violations.push(...(await this.check(t.organisation_id)));
    this.last = { checkedAt: new Date().toISOString(), violations };
    if (violations.length)
      this.logger.error(`Stock invariants violated: ${JSON.stringify(violations.slice(0, 20))}`);
  }

  async status(organisationId: string) {
    const violations = await this.check(organisationId);
    return {
      checkedAt: new Date().toISOString(),
      healthy: violations.length === 0,
      violations,
      lastScheduledRun: this.last?.checkedAt ?? null,
    };
  }
}
