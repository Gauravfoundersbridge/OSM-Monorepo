import { QueryRunner } from 'typeorm';
import { CreateOutbound1797379200000 } from './1797379200000-CreateOutbound';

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
  'pick_strategies',
  'wave_rules',
  'waves',
  'outbound_orders',
  'totes',
  'picklists',
  'picklist_lines',
  'count_tasks',
];

describe('CreateOutbound migration (P7-DB-01)', () => {
  const migration = new CreateOutbound1797379200000();

  it('creates every P7 table, waves before orders and pick lists before their lines', async () => {
    const { runner, sql } = recordingRunner();
    await migration.up(runner);
    const at = (table: string): number =>
      sql.findIndex((s) => s.startsWith(`CREATE TABLE "wms"."${table}"`));
    for (const table of TABLES) expect(at(table)).toBeGreaterThanOrEqual(0);
    expect(at('waves')).toBeLessThan(at('outbound_orders'));
    expect(at('picklists')).toBeLessThan(at('picklist_lines'));
    expect(sql.join('\n')).toContain(
      '"uq_wms_outbound_orders_order" UNIQUE ("organisation_id", "order_id")',
    );
  });

  it('down drops everything up created, in reverse dependency order', async () => {
    const { runner, sql } = recordingRunner();
    await migration.down(runner);
    const dropped = sql
      .filter((s) => s.startsWith('DROP TABLE'))
      .map((s) => /"wms"\."([a-z_]+)"/.exec(s)![1]);
    expect(new Set(dropped)).toEqual(new Set(TABLES));
    expect(dropped.indexOf('picklist_lines')).toBeLessThan(dropped.indexOf('picklists'));
    expect(dropped.indexOf('outbound_orders')).toBeLessThan(dropped.indexOf('waves'));
    expect(sql.filter((s) => s.startsWith('DROP SEQUENCE'))).toHaveLength(3);
  });
});
