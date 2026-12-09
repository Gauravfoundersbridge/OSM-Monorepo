import { Injectable } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Every Books database access runs inside a transaction that first sets
 * `app.organisation_id` (SET LOCAL). The row-level security policies on every
 * `books.*` table compare against it, so a query that forgets its organisation filter
 * still sees only that organisation's rows, and a query with no context sees none.
 * Services also filter on `organisation_id` explicitly; RLS is the second wall.
 */
@Injectable()
export class OrgContext {
  constructor(private readonly dataSource: DataSource) {}

  run<T>(organisationId: string, work: (manager: EntityManager) => Promise<T>): Promise<T> {
    if (!UUID.test(organisationId)) throw new Error('organisationId must be a UUID');
    return this.dataSource.transaction(async (manager) => {
      await manager.query(`SELECT set_config('app.organisation_id', $1, true)`, [organisationId]);
      return work(manager);
    });
  }
}
