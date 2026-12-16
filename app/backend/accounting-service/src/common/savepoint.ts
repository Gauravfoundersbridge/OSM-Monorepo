import { EntityManager } from 'typeorm';

/** Runs `work` in a savepoint so a refused posting leaves the outer transaction usable. */
export async function savepoint<T>(
  manager: EntityManager,
  work: (inner: EntityManager) => Promise<T>,
): Promise<T> {
  return manager.transaction(async (inner) => {
    const result = await work(inner);
    await inner.query('SET CONSTRAINTS ALL IMMEDIATE');
    await inner.query('SET CONSTRAINTS ALL DEFERRED');
    return result;
  });
}
