import { QueryRunner } from 'typeorm';
import { OutboxDispatchAndProcessedEvents1765370300000 } from './1765370300000-OutboxDispatchAndProcessedEvents';

function recordingRunner(): { runner: QueryRunner; sql: string[] } {
  const sql: string[] = [];
  const runner = {
    query: jest.fn(async (statement: string) => {
      sql.push(statement.replace(/\s+/g, ' ').trim());
    }),
  } as unknown as QueryRunner;
  return { runner, sql };
}

describe('OutboxDispatchAndProcessedEvents migration', () => {
  const migration = new OutboxDispatchAndProcessedEvents1765370300000();

  it('adds retry and dead-letter columns and the processed_events ledger', async () => {
    const { runner, sql } = recordingRunner();
    await migration.up(runner);
    const all = sql.join('\n');
    expect(all).toContain('ADD COLUMN "next_attempt_at" timestamptz');
    expect(all).toContain('ADD COLUMN "dead_at" timestamptz');
    expect(all).toContain('WHERE "published_at" IS NULL AND "dead_at" IS NULL');
    expect(all).toContain('PRIMARY KEY ("event_id", "consumer")');
    expect(sql).toContain('DROP INDEX "ix_outbox_events_unpublished"');
  });

  it('restores the P1-03 shape on revert', async () => {
    const { runner, sql } = recordingRunner();
    await migration.down(runner);
    expect(sql).toContain('DROP TABLE "processed_events"');
    expect(sql.join('\n')).toContain('CREATE INDEX "ix_outbox_events_unpublished"');
    expect(sql[sql.length - 1]).toBe(
      'ALTER TABLE "outbox_events" DROP COLUMN "dead_at", DROP COLUMN "next_attempt_at"',
    );
  });
});
