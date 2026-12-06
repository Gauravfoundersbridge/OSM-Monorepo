import { QueryRunner } from 'typeorm';
import { CreateOrdersAndOrderLines1765008000000 } from './1765008000000-CreateOrdersAndOrderLines';

function recordingRunner(): { runner: QueryRunner; sql: string[] } {
  const sql: string[] = [];
  const runner = {
    query: jest.fn(async (statement: string) => {
      sql.push(statement.replace(/\s+/g, ' ').trim());
    }),
  } as unknown as QueryRunner;
  return { runner, sql };
}

describe('CreateOrdersAndOrderLines migration', () => {
  const migration = new CreateOrdersAndOrderLines1765008000000();

  it('creates enums before tables and order_lines after orders', async () => {
    const { runner, sql } = recordingRunner();
    await migration.up(runner);
    const index = (prefix: string) => sql.findIndex((s) => s.startsWith(prefix));
    expect(index('CREATE TYPE "order_status"')).toBeLessThan(index('CREATE TABLE "orders"'));
    expect(index('CREATE TYPE "payment_mode"')).toBeLessThan(index('CREATE TABLE "orders"'));
    expect(index('CREATE TABLE "orders"')).toBeLessThan(index('CREATE TABLE "order_lines"'));
    expect(sql.join('\n')).toContain('REFERENCES "orders" ("id") ON DELETE CASCADE');
  });

  it('reverts in the opposite order', async () => {
    const { runner, sql } = recordingRunner();
    await migration.down(runner);
    expect(sql).toEqual([
      'DROP TABLE "order_lines"',
      'DROP TABLE "orders"',
      'DROP TYPE "payment_mode"',
      'DROP TYPE "order_status"',
    ]);
  });
});
