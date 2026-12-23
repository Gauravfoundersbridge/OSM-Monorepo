import type { FloorApi } from './api';
import type { FloorStore } from './store';
import type { FloorTask, OutboxEvent } from './types';
import { ulid } from './ulid';

export const LAST_SYNC_KEY = 'lastSyncAt';

/**
 * Events that create a record the next events refer to by the creating event's id until the
 * server id is known (P8: a package started offline). The outbox keeps the id the server gave.
 */
const CREATES = new Set(['pack.start']);
export const createdIdKey = (clientEventId: string): string => `created:${clientEventId}`;

export interface SyncOutcome {
  sent: number;
  applied: number;
  rejected: OutboxEvent[];
  warnings: { summary: string; warning: string }[];
  /** Task changes since the `since` passed in (only when one was given). */
  tasks?: FloorTask[];
  serverTime: string;
}

export type NewEvent = Omit<OutboxEvent, 'clientEventId' | 'occurredAt' | 'status'> & {
  clientEventId?: string;
  occurredAt?: string;
};

/**
 * The offline outbox (P6-FL-04, task.md §7.9 / §11). Every floor action is written here first
 * and sent by `sync()`; an event leaves the outbox only when the server answered for it:
 * applied / duplicate → removed; rejected → kept with the server's reason in the exceptions
 * inbox until the person dismisses it. A failed call changes nothing, so nothing is lost.
 */
export class Outbox {
  constructor(
    private readonly store: FloorStore,
    private readonly maxBatch: () => number = () => 200,
  ) {}

  async add(input: NewEvent): Promise<OutboxEvent> {
    const event: OutboxEvent = {
      ...input,
      clientEventId: input.clientEventId ?? ulid(),
      occurredAt: input.occurredAt ?? new Date().toISOString(),
      status: 'pending',
    };
    await this.store.putEvent(event);
    return event;
  }

  async pending(userId?: string): Promise<OutboxEvent[]> {
    return (await this.store.listEvents()).filter(
      (e) => e.status === 'pending' && (!userId || e.userId === userId),
    );
  }

  async exceptions(): Promise<OutboxEvent[]> {
    return (await this.store.listEvents()).filter((e) => e.status === 'rejected');
  }

  async dismiss(clientEventId: string): Promise<void> {
    await this.store.deleteEvents([clientEventId]);
  }

  async lastSyncAt(): Promise<string | null> {
    return (await this.store.get<string>(LAST_SYNC_KEY)) ?? null;
  }

  /**
   * Sends the signed-in user's pending events, oldest first, in batches of up to 200. Events
   * recorded by someone else on this device wait for that person (the server books each event
   * to the session that sends it). Throws if the server can't be reached or refuses the
   * session; whatever was already answered stays answered.
   */
  async sync(api: FloorApi, userId: string, since?: string): Promise<SyncOutcome> {
    const outcome: SyncOutcome = {
      sent: 0,
      applied: 0,
      rejected: [],
      warnings: [],
      serverTime: new Date().toISOString(),
    };
    const queue = await this.pending(userId);
    let first = true;
    while (first || queue.length) {
      const batch = queue.splice(0, Math.max(1, this.maxBatch()));
      // The first call carries `since`, so an empty outbox still refreshes the task list.
      const res = await api.sync(batch, first ? since : undefined);
      if (first && res.tasks) outcome.tasks = res.tasks;
      outcome.serverTime = res.serverTime;
      first = false;
      outcome.sent += batch.length;

      const byId = new Map(batch.map((e) => [e.clientEventId, e]));
      const remove: string[] = [];
      for (const r of res.results) {
        const event = byId.get(r.clientEventId);
        if (!event) continue;
        const firstResult = (r.response as { firstResult?: string } | undefined)?.firstResult;
        const rejected =
          r.result === 'rejected' || (r.result === 'duplicate' && firstResult === 'rejected');
        if (rejected) {
          const failed: OutboxEvent = {
            ...event,
            status: 'rejected',
            error: r.error ?? 'Rejected by the server',
            rejectedAt: new Date().toISOString(),
          };
          await this.store.putEvent(failed);
          outcome.rejected.push(failed);
        } else {
          remove.push(event.clientEventId);
          outcome.applied++;
          const createdId = (r.response as { id?: unknown } | undefined)?.id;
          if (CREATES.has(event.kind) && typeof createdId === 'string')
            await this.store.set(createdIdKey(event.clientEventId), createdId);
          if (r.warning) outcome.warnings.push({ summary: event.summary, warning: r.warning });
        }
      }
      await this.store.deleteEvents(remove);
    }
    await this.store.set(LAST_SYNC_KEY, new Date().toISOString());
    return outcome;
  }
}

/**
 * §7.9: after 4 hours without a successful sync the app blocks new tasks (work in hand can be
 * finished; it goes to the outbox). No sync yet at all counts as "just synced" only right after
 * sign-in, which always syncs, so `null` is treated as blocked.
 */
export function syncBlocked(
  lastSyncAt: string | null,
  offlineBlockHours: number,
  now = Date.now(),
): boolean {
  if (!lastSyncAt) return true;
  return now - Date.parse(lastSyncAt) >= offlineBlockHours * 3_600_000;
}

/** Replaces changed tasks, drops closed ones, keeps the rest (task deltas from `since`). */
export function mergeTasks(current: FloorTask[], changes: FloorTask[]): FloorTask[] {
  const byKey = new Map(current.map((t) => [`${t.kind}|${t.id}`, t]));
  for (const t of changes) {
    const key = `${t.kind}|${t.id}`;
    if (t.open) byKey.set(key, t);
    else byKey.delete(key);
  }
  return [...byKey.values()].sort((a, b) => (a.updatedAt < b.updatedAt ? -1 : 1));
}
