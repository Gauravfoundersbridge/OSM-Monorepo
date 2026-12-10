import { QueryRunner } from 'typeorm';
import { CourierAccountsAndRateCards1765380000000 } from './1765380000000-CourierAccountsAndRateCards';

function recordingRunner(): { runner: QueryRunner; sql: string[] } {
  const sql: string[] = [];
  const runner = {
    query: jest.fn(async (statement: string) => {
      sql.push(statement.replace(/\s+/g, ' ').trim());
    }),
  } as unknown as QueryRunner;
  return { runner, sql };
}

describe('CourierAccountsAndRateCards migration', () => {
  const migration = new CourierAccountsAndRateCards1765380000000();
  const tables = ['courier_accounts', 'rate_cards', 'rate_card_slabs', 'zone_rules'];

  it('creates tenant-scoped courier and rate card tables', async () => {
    const { runner, sql } = recordingRunner();
    await migration.up(runner);
    const table = (name: string) => sql.find((s) => s.startsWith(`CREATE TABLE "${name}"`)) ?? '';
    for (const name of tables) expect(table(name)).toContain('"organisation_id" uuid NOT NULL');
    expect(table('courier_accounts')).toContain('"credentials_enc" text');
    expect(table('courier_accounts')).toContain('"modes" text[] NOT NULL');
    expect(table('rate_card_slabs')).toContain('"charge_paise" bigint NOT NULL');
    expect(table('rate_cards')).toContain('"effective_to" date');
    expect(sql.some((s) => s.startsWith('INSERT'))).toBe(false);
  });

  it('allows one active rate card per account and unique versions', async () => {
    const { runner, sql } = recordingRunner();
    await migration.up(runner);
    const all = sql.join('\n');
    expect(all).toContain(
      'CREATE UNIQUE INDEX "uq_rate_cards_one_active" ON "rate_cards" ("organisation_id", "courier_account_id") WHERE "status" = \'active\'',
    );
    expect(all).toContain('ON "rate_cards" ("organisation_id", "courier_account_id", "version")');
    expect(all).toContain('ON "courier_accounts" ("organisation_id", "label")');
  });

  it('drops every table it created, children first, on revert', async () => {
    const { runner, sql } = recordingRunner();
    await migration.down(runner);
    expect(sql).toEqual([...tables].reverse().map((name) => `DROP TABLE "${name}"`));
  });
});
