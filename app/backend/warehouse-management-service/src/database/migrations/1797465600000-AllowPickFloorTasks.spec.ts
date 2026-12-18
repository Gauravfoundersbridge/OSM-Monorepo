import { QueryRunner } from 'typeorm';
import { AllowPickFloorTasks1797465600000 } from './1797465600000-AllowPickFloorTasks';
import { WMS_MIGRATIONS } from '../migrations';

function recordingRunner(): { runner: QueryRunner; sql: string[] } {
  const sql: string[] = [];
  const runner = {
    query: jest.fn(async (statement: string) => {
      sql.push(statement.replace(/\s+/g, ' ').trim());
    }),
  } as unknown as QueryRunner;
  return { runner, sql };
}

describe('AllowPickFloorTasks migration (P7-FL-01)', () => {
  const migration = new AllowPickFloorTasks1797465600000();

  it('lets floor claims take pick lists', async () => {
    const { runner, sql } = recordingRunner();
    await migration.up(runner);
    expect(sql.join('\n')).toContain(`CHECK ("task_kind" IN ('receive', 'qc', 'putaway', 'pick'))`);
  });

  it('drops pick claims before narrowing the check again', async () => {
    const { runner, sql } = recordingRunner();
    await migration.down(runner);
    expect(sql[0]).toBe(`DELETE FROM "wms"."floor_task_claims" WHERE "task_kind" = 'pick'`);
    expect(sql.at(-1)).toContain(`CHECK ("task_kind" IN ('receive', 'qc', 'putaway'))`);
  });

  it('runs after the outbound migration', () => {
    const names = WMS_MIGRATIONS.map((m) => m.name);
    expect(names.indexOf('AllowPickFloorTasks1797465600000')).toBe(names.length - 1);
    expect(names.indexOf('CreateOutbound1797379200000')).toBe(names.length - 2);
  });
});
