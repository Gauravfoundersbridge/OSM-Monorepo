import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { SlaJobResult, SlaJobService } from './sla-job.service';
import { OPEN_ORDER_STATUSES, SlaService } from './sla.service';

export interface SlaRecomputeResult {
  stamped: number;
  breaches: SlaJobResult;
}

/** Restamp open orders of one organisation, then run the breach job for it. */
@Injectable()
export class SlaRecomputeService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly sla: SlaService,
    private readonly job: SlaJobService,
  ) {}

  async run(organisationId: string): Promise<SlaRecomputeResult> {
    const ids = await this.dataSource.query<{ id: string }[]>(
      `SELECT id FROM orders WHERE organisation_id = $1 AND status = ANY($2) ORDER BY order_date`,
      [organisationId, [...OPEN_ORDER_STATUSES]],
    );
    let stamped = 0;
    for (const { id } of ids) {
      await this.dataSource.transaction(async (manager) => {
        if (await this.sla.stampOrder(manager, id)) stamped++;
      });
    }
    return { stamped, breaches: await this.job.run(organisationId) };
  }
}
