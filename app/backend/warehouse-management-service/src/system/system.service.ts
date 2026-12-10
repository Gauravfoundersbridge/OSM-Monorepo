import { InjectQueue } from '@nestjs/bull';
import { Injectable } from '@nestjs/common';
import { Queue } from 'bull';
import { DataSource } from 'typeorm';
import { AuditService } from '../audit/audit.service';
import { WMS_MIGRATIONS_TABLE } from '../database/migrations';
import { OutboxService } from '../outbox/outbox.service';
import { WMS_EVENTS_QUEUE } from '../outbox/outbox-relay.service';
import { Tenant } from '../tenants/entities/tenant.entity';
import { WmsActor } from '../access/wms-actor';

export interface SystemStatus {
  phase: string;
  checkedAt: string;
  database: {
    connected: boolean;
    schema: string;
    migrations: { name: string; appliedAt: string }[];
    tables: { name: string; rows: number }[];
    error?: string;
  };
  tenant: { id: string; code: string; name: string } | null;
  outbox: { pending: number; published: number; failing: number };
  queue: { name: string; connected: boolean; counts?: Record<string, number>; error?: string };
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) =>
      setTimeout(() => reject(new Error(`timed out after ${ms} ms`)), ms),
    ),
  ]);
}

/** Foundation health for the P1 dashboard: DB, migrations, tables, outbox, queue. Read-only. */
@Injectable()
export class SystemService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly outbox: OutboxService,
    private readonly audit: AuditService,
    @InjectQueue(WMS_EVENTS_QUEUE) private readonly queue: Queue,
  ) {}

  async status(organisationId: string): Promise<SystemStatus> {
    const status: SystemStatus = {
      phase: 'P1–P3 — Foundation, setup, stock ledger core',
      checkedAt: new Date().toISOString(),
      database: { connected: false, schema: 'wms', migrations: [], tables: [] },
      tenant: null,
      outbox: { pending: 0, published: 0, failing: 0 },
      queue: { name: WMS_EVENTS_QUEUE, connected: false },
    };
    try {
      const migrations: { name: string; timestamp: string }[] = await this.dataSource.query(
        `SELECT name, timestamp FROM "${WMS_MIGRATIONS_TABLE}" ORDER BY timestamp`,
      );
      status.database.migrations = migrations.map((m) => ({
        name: m.name,
        appliedAt: new Date(Number(m.timestamp)).toISOString(),
      }));
      const tables: { table_name: string }[] = await this.dataSource.query(
        `SELECT table_name FROM information_schema.tables
          WHERE table_schema = 'wms' AND table_type = 'BASE TABLE' ORDER BY table_name`,
      );
      for (const { table_name } of tables) {
        const [{ count }] = await this.dataSource.query(
          `SELECT count(*)::int AS count FROM "wms"."${table_name.replace(/"/g, '')}"`,
        );
        status.database.tables.push({ name: table_name, rows: count });
      }
      status.database.connected = true;
      const tenant = await this.dataSource
        .getRepository(Tenant)
        .findOne({ where: { id: organisationId } });
      status.tenant = tenant ? { id: tenant.id, code: tenant.code, name: tenant.name } : null;
      const [outbox] = await this.dataSource.query(
        `SELECT count(*) FILTER (WHERE published_at IS NULL)::int AS pending,
                count(*) FILTER (WHERE published_at IS NOT NULL)::int AS published,
                count(*) FILTER (WHERE published_at IS NULL AND last_error IS NOT NULL)::int AS failing
           FROM "wms"."outbox_events" WHERE organisation_id = $1`,
        [organisationId],
      );
      status.outbox = outbox;
    } catch (error) {
      status.database.error = (error as Error).message;
    }
    try {
      status.queue.counts = (await withTimeout(
        this.queue.getJobCounts(),
        1500,
      )) as unknown as Record<string, number>;
      status.queue.connected = true;
    } catch (error) {
      status.queue.error = (error as Error).message;
    }
    return status;
  }

  /** Writes one `wms.system.ping` outbox event + audit row, to prove the event path end to end. */
  async pingEvent(actor: WmsActor): Promise<{ eventId: string }> {
    return this.dataSource.transaction(async (manager) => {
      const event = await this.outbox.enqueue(manager, {
        organisationId: actor.organisationId,
        eventType: 'wms.system.ping',
        aggregateKind: 'system',
        aggregateId: 'wms',
        payload: { requestedBy: actor.employeeCode },
      });
      await this.audit.record(manager, {
        organisationId: actor.organisationId,
        action: 'system.ping_event',
        subjectKind: 'outbox_event',
        subjectId: event.id,
        actorUserId: actor.userId,
      });
      return { eventId: event.id };
    });
  }
}
