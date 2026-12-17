import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { PARTITION_MONTHS_AHEAD, PartitionsScheduler } from './partitions.scheduler';

describe('journal partitions job', () => {
  const make = (enabled: boolean, query = jest.fn().mockResolvedValue([])) => {
    const config = { get: () => ({ booksSchedulerEnabled: enabled }) } as unknown as ConfigService;
    return { job: new PartitionsScheduler({ query } as unknown as DataSource, config), query };
  };

  it('makes the partitions of this month and the next twelve', async () => {
    const { job, query } = make(true);
    await job.run();
    expect(query).toHaveBeenCalledWith(expect.stringContaining('books.ensure_journal_partition'), [
      PARTITION_MONTHS_AHEAD,
    ]);
    expect(PARTITION_MONTHS_AHEAD).toBe(12);
  });

  it('does nothing when the scheduler is off, and never throws', async () => {
    const off = make(false);
    await off.job.run();
    expect(off.query).not.toHaveBeenCalled();
    const failing = make(true, jest.fn().mockRejectedValue(new Error('down')));
    await expect(failing.job.run()).resolves.toBeUndefined();
  });
});
