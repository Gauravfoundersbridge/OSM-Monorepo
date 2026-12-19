import { QueryRunner } from 'typeorm';
import { CreateReturnsCountsTransfers1797638400000 } from './1797638400000-CreateReturnsCountsTransfers';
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

const TABLES = [
  'expected_returns',
  'return_receipts',
  'return_receipt_items',
  'count_plans',
  'count_lines',
  'transfers',
  'transfer_lines',
  'transfer_picks',
  'kitting_orders',
  'kitting_lines',
];

describe('CreateReturnsCountsTransfers migration (P9-DB-01)', () => {
  const migration = new CreateReturnsCountsTransfers1797638400000();

  it('creates every P9 table, parents before children, and extends count_tasks', async () => {
    const { runner, sql } = recordingRunner();
    await migration.up(runner);
    const at = (table: string): number =>
      sql.findIndex((s) => s.startsWith(`CREATE TABLE "wms"."${table}"`));
    for (const table of TABLES) expect(at(table)).toBeGreaterThanOrEqual(0);
    expect(at('expected_returns')).toBeLessThan(at('return_receipts'));
    expect(at('return_receipts')).toBeLessThan(at('return_receipt_items'));
    expect(at('count_plans')).toBeLessThan(at('count_lines'));
    expect(at('transfers')).toBeLessThan(at('transfer_lines'));
    expect(at('transfer_lines')).toBeLessThan(at('transfer_picks'));
    expect(at('kitting_orders')).toBeLessThan(at('kitting_lines'));
    const all = sql.join('\n');
    // P7's count_tasks is extended, not duplicated.
    expect(all).not.toContain('CREATE TABLE "wms"."count_tasks"');
    expect(all).toContain(`'open', 'in_progress', 'submitted', 'completed', 'cancelled'`);
    expect(all).toContain(`'pack', 'dispatch', 'count', 'return'`);
    expect(all).toContain(`'manual', 'batch_sweep', 'count'`);
    expect(all).toContain(`"grade" IN ('A', 'B', 'C', 'D', 'E')`);
  });

  it('adds the in-transit invariant on top of the P8 checks', async () => {
    const { runner, sql } = recordingRunner();
    await migration.up(runner);
    const rename = sql.findIndex((s) => s.includes('RENAME TO "check_invariants_p8"'));
    const create = sql.findIndex((s) => s.startsWith('CREATE FUNCTION "wms"."check_invariants"'));
    expect(rename).toBeGreaterThanOrEqual(0);
    expect(create).toBeGreaterThan(rename);
    expect(sql[create]).toContain('wms.check_invariants_p8(p_org)');
    expect(sql[create]).toContain(`'transfer_in_transit'`);
  });

  it('down restores the P8 state in reverse order', async () => {
    const { runner, sql } = recordingRunner();
    await migration.down(runner);
    const dropped = sql
      .filter((s) => s.startsWith('DROP TABLE'))
      .map((s) => /"wms"\."([a-z_]+)"/.exec(s)![1]);
    expect(new Set(dropped)).toEqual(new Set(TABLES));
    expect(dropped.indexOf('kitting_lines')).toBeLessThan(dropped.indexOf('kitting_orders'));
    expect(dropped.indexOf('transfer_picks')).toBeLessThan(dropped.indexOf('transfer_lines'));
    expect(dropped.indexOf('return_receipt_items')).toBeLessThan(
      dropped.indexOf('return_receipts'),
    );
    expect(sql[1]).toContain('RENAME TO "check_invariants"');
    expect(sql.join('\n')).toContain(
      `CHECK ("task_kind" IN ('receive', 'qc', 'putaway', 'pick', 'pack', 'dispatch'))`,
    );
    expect(sql.filter((s) => s.startsWith('DROP SEQUENCE'))).toHaveLength(6);
  });

  it('is the last migration', () => {
    expect(WMS_MIGRATIONS.map((m) => m.name).at(-1)).toBe(
      'CreateReturnsCountsTransfers1797638400000',
    );
  });
});
