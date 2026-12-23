import { QueryRunner } from 'typeorm';
import { CreatePacking1797552000000 } from './1797552000000-CreatePacking';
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

const TABLES = ['manifests', 'packages', 'package_items', 'manifest_scans', 'dispatch_signatures'];

describe('CreatePacking migration (P8-DB-01)', () => {
  const migration = new CreatePacking1797552000000();

  it('creates every P8 table, manifests before packages and packages before their items', async () => {
    const { runner, sql } = recordingRunner();
    await migration.up(runner);
    const at = (table: string): number =>
      sql.findIndex((s) => s.startsWith(`CREATE TABLE "wms"."${table}"`));
    for (const table of TABLES) expect(at(table)).toBeGreaterThanOrEqual(0);
    expect(at('manifests')).toBeLessThan(at('packages'));
    expect(at('packages')).toBeLessThan(at('package_items'));
    expect(at('packages')).toBeLessThan(at('manifest_scans'));
    const all = sql.join('\n');
    expect(all).toContain(`WHERE "status" = 'open'`);
    expect(all).toContain(`'receive', 'qc', 'putaway', 'pick', 'pack', 'dispatch'`);
    expect(all).toContain(`"pack_photo_required" boolean NOT NULL DEFAULT true`);
  });

  it('adds the packed-in-packages invariant on top of the existing checks', async () => {
    const { runner, sql } = recordingRunner();
    await migration.up(runner);
    const rename = sql.findIndex((s) => s.includes('RENAME TO "check_invariants_core"'));
    const create = sql.findIndex((s) => s.startsWith('CREATE FUNCTION "wms"."check_invariants"'));
    expect(rename).toBeGreaterThanOrEqual(0);
    expect(create).toBeGreaterThan(rename);
    expect(sql[create]).toContain('wms.check_invariants_core(p_org)');
    expect(sql[create]).toContain(`'packed_in_packages'`);
    expect(sql[create]).toContain(`p.status IN ('closed', 'manifested')`);
  });

  it('down restores the P7 state in reverse order', async () => {
    const { runner, sql } = recordingRunner();
    await migration.down(runner);
    const dropped = sql
      .filter((s) => s.startsWith('DROP TABLE'))
      .map((s) => /"wms"\."([a-z_]+)"/.exec(s)![1]);
    expect(new Set(dropped)).toEqual(new Set(TABLES));
    expect(dropped.indexOf('package_items')).toBeLessThan(dropped.indexOf('packages'));
    expect(dropped.indexOf('packages')).toBeLessThan(dropped.indexOf('manifests'));
    expect(sql[1]).toContain('RENAME TO "check_invariants"');
    expect(sql.join('\n')).toContain(`CHECK ("task_kind" IN ('receive', 'qc', 'putaway', 'pick'))`);
    expect(sql.filter((s) => s.startsWith('DROP SEQUENCE'))).toHaveLength(3);
  });

  it('is registered right after AllowPickFloorTasks', () => {
    const names = WMS_MIGRATIONS.map((m) => m.name);
    expect(names.indexOf('CreatePacking1797552000000')).toBe(
      names.indexOf('AllowPickFloorTasks1797465600000') + 1,
    );
  });
});
