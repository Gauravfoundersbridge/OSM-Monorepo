import { QueryRunner } from 'typeorm';
import { Customers1765370500000 } from './1765370500000-Customers';

function recordingRunner(): { runner: QueryRunner; sql: string[] } {
  const sql: string[] = [];
  const runner = {
    query: jest.fn(async (statement: string) => {
      sql.push(statement.replace(/\s+/g, ' ').trim());
    }),
  } as unknown as QueryRunner;
  return { runner, sql };
}

describe('Customers migration', () => {
  const migration = new Customers1765370500000();

  it('stores only hashed and masked identities, unique per organisation', async () => {
    const { runner, sql } = recordingRunner();
    await migration.up(runner);
    const identities = sql.find((s) => s.startsWith('CREATE TABLE "customer_identities"')) ?? '';
    expect(identities).toContain('"value_hash" char(64) NOT NULL');
    expect(identities).not.toMatch(/"(phone|email|value)" /);
    expect(sql.join('\n')).toContain(
      'ON "customer_identities" ("organisation_id", "kind", "value_hash")',
    );
    const customers = sql.find((s) => s.startsWith('CREATE TABLE "customers"')) ?? '';
    expect(customers).not.toMatch(/phone|email/);
  });

  it('creates the customer tables before linking orders to them', async () => {
    const { runner, sql } = recordingRunner();
    await migration.up(runner);
    const index = (prefix: string) => sql.findIndex((s) => s.startsWith(prefix));
    expect(index('CREATE TABLE "customers"')).toBeLessThan(
      index('ALTER TABLE "orders" ADD CONSTRAINT "fk_orders_customer_party"'),
    );
  });

  it('removes the order link before dropping the tables on revert', async () => {
    const { runner, sql } = recordingRunner();
    await migration.down(runner);
    const index = (prefix: string) => sql.findIndex((s) => s.startsWith(prefix));
    expect(index('ALTER TABLE "orders" DROP CONSTRAINT')).toBeLessThan(
      index('DROP TABLE "customers"'),
    );
    expect(sql).toContain('DROP TABLE "customer_identities"');
  });
});
