import { Process, Processor } from '@nestjs/bull';
import { Job } from 'bull';
import { ImportJobsService, ORDER_IMPORT_JOB, ORDER_IMPORT_QUEUE } from './import-jobs.service';

/** Runs queued bulk imports (spec §5.4 "run as a job") on the `order-imports` Bull queue. */
@Processor(ORDER_IMPORT_QUEUE)
export class OrderImportProcessor {
  constructor(private readonly imports: ImportJobsService) {}

  @Process(ORDER_IMPORT_JOB)
  async handle(job: Job<{ jobId: string; organisationId: string }>): Promise<void> {
    await this.imports.run(job.data.organisationId, job.data.jobId);
  }
}
