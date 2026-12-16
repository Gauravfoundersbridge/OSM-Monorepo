import { randomUUID } from 'node:crypto';
import { FindOperator } from 'typeorm';

/**
 * Test-only in-memory stand-in for the small part of TypeORM's Repository API the courier,
 * rate-card and shipping services use (find/findOne/save/update/delete/insert, equality and
 * `In(...)` filters, `order` + `take`, a transaction that hands back the same repositories).
 * Not wired into the app.
 */
type Row = Record<string, unknown>;
type Where = Record<string, unknown>;

function matches(row: Row, where: Where | undefined): boolean {
  if (!where) return true;
  return Object.entries(where).every(([key, expected]) => {
    const actual = row[key];
    if (expected instanceof FindOperator) {
      const op = expected as FindOperator<unknown>;
      if (op.type === 'in') return (op.value as unknown as unknown[]).includes(actual);
      if (op.type === 'isNull') return actual === null || actual === undefined;
      throw new Error(`in-memory repository: operator ${op.type} not supported`);
    }
    return actual === expected;
  });
}

export class InMemoryRepository<T extends Row> {
  rows: T[] = [];
  manager: {
    transaction: <R>(fn: (m: unknown) => Promise<R>) => Promise<R>;
    getRepository: (entity: unknown) => unknown;
    query: (sql: string, params?: unknown[]) => Promise<unknown[]>;
  };

  constructor(
    private readonly defaults: Partial<T> = {},
    registry?: Map<unknown, InMemoryRepository<Row>>,
  ) {
    const manager = {
      transaction: async <R>(fn: (m: unknown) => Promise<R>) => fn(manager),
      getRepository: (entity: unknown) => {
        const repo = registry?.get(entity);
        if (!repo) throw new Error('in-memory repository: entity not registered');
        return repo;
      },
      query: async (): Promise<unknown[]> => [],
    };
    this.manager = manager;
  }

  create(value: Partial<T>): T {
    return { ...value } as T;
  }

  private filter(options?: {
    where?: Where | Where[];
    order?: Record<string, 'ASC' | 'DESC'>;
    take?: number;
  }): T[] {
    const wheres = Array.isArray(options?.where) ? options!.where : [options?.where];
    let out = this.rows.filter((r) => wheres.some((w) => matches(r, w)));
    if (options?.order) {
      const [[key, dir]] = Object.entries(options.order);
      out = [...out].sort((a, b) => {
        const x = a[key] as number | string;
        const y = b[key] as number | string;
        return (x < y ? -1 : x > y ? 1 : 0) * (dir === 'DESC' ? -1 : 1);
      });
    }
    return options?.take ? out.slice(0, options.take) : out;
  }

  async find(options?: {
    where?: Where | Where[];
    order?: Record<string, 'ASC' | 'DESC'>;
    take?: number;
  }): Promise<T[]> {
    return this.filter(options).map((r) => ({ ...r }));
  }

  async findOne(options: { where: Where | Where[] }): Promise<T | null> {
    const [row] = this.filter(options);
    return row ? { ...row } : null;
  }

  async save(value: T | T[]): Promise<T | T[]> {
    const list = Array.isArray(value) ? value : [value];
    const saved = list.map((item) => {
      const existing = item.id ? this.rows.find((r) => r.id === item.id) : undefined;
      if (existing) {
        Object.assign(existing, item, { updatedAt: new Date() });
        return { ...existing };
      }
      const row = {
        ...this.defaults,
        createdAt: new Date(),
        updatedAt: new Date(),
        ...item,
        id: (item.id as string) ?? randomUUID(),
      } as T;
      this.rows.push(row);
      return { ...row };
    });
    return Array.isArray(value) ? saved : saved[0];
  }

  async insert(value: Partial<T> | Partial<T>[]): Promise<void> {
    await this.save((Array.isArray(value) ? value : [value]) as T[]);
  }

  async update(where: Where, changes: Partial<T>): Promise<{ affected: number }> {
    const hits = this.rows.filter((r) => matches(r, where));
    hits.forEach((r) => Object.assign(r, changes, { updatedAt: new Date() }));
    return { affected: hits.length };
  }

  async delete(where: Where): Promise<{ affected: number }> {
    const before = this.rows.length;
    this.rows = this.rows.filter((r) => !matches(r, where));
    return { affected: before - this.rows.length };
  }
}
