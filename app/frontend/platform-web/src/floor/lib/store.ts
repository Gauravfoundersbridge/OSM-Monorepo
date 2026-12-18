import type { OutboxEvent } from './types';

/**
 * Device storage for the floor app (task.md §11 Offline). The outbox and the cached masters
 * live in IndexedDB, written with the browser API directly (D-07: no new dependencies). An
 * in-memory store stands in where IndexedDB does not exist (tests, very old browsers); the
 * app then works but loses unsent events on reload, and Settings says so.
 */
export interface FloorStore {
  readonly persistent: boolean;
  putEvent(event: OutboxEvent): Promise<void>;
  deleteEvents(ids: string[]): Promise<void>;
  /** Every outbox row, oldest first (ULIDs sort by time). */
  listEvents(): Promise<OutboxEvent[]>;
  get<T>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown): Promise<void>;
  remove(key: string): Promise<void>;
}

const DB_NAME = 'wms-floor';
const DB_VERSION = 1;
const OUTBOX = 'floor_events';
const KV = 'kv';

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

export class IdbStore implements FloorStore {
  readonly persistent = true;
  private db: Promise<IDBDatabase> | null = null;

  constructor(private readonly factory: IDBFactory = indexedDB) {}

  private open(): Promise<IDBDatabase> {
    this.db ??= new Promise((resolve, reject) => {
      const req = this.factory.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(OUTBOX)) {
          const outbox = db.createObjectStore(OUTBOX, { keyPath: 'clientEventId' });
          outbox.createIndex('status', 'status');
        }
        if (!db.objectStoreNames.contains(KV)) db.createObjectStore(KV);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return this.db;
  }

  async putEvent(event: OutboxEvent): Promise<void> {
    const tx = (await this.open()).transaction(OUTBOX, 'readwrite');
    tx.objectStore(OUTBOX).put(event);
    await done(tx);
  }

  async deleteEvents(ids: string[]): Promise<void> {
    if (!ids.length) return;
    const tx = (await this.open()).transaction(OUTBOX, 'readwrite');
    const store = tx.objectStore(OUTBOX);
    for (const id of ids) store.delete(id);
    await done(tx);
  }

  async listEvents(): Promise<OutboxEvent[]> {
    const tx = (await this.open()).transaction(OUTBOX, 'readonly');
    return request(tx.objectStore(OUTBOX).getAll() as IDBRequest<OutboxEvent[]>);
  }

  async get<T>(key: string): Promise<T | undefined> {
    const tx = (await this.open()).transaction(KV, 'readonly');
    return request(tx.objectStore(KV).get(key) as IDBRequest<T | undefined>);
  }

  async set(key: string, value: unknown): Promise<void> {
    const tx = (await this.open()).transaction(KV, 'readwrite');
    tx.objectStore(KV).put(value, key);
    await done(tx);
  }

  async remove(key: string): Promise<void> {
    const tx = (await this.open()).transaction(KV, 'readwrite');
    tx.objectStore(KV).delete(key);
    await done(tx);
  }
}

export class MemoryStore implements FloorStore {
  readonly persistent = false;
  private events = new Map<string, OutboxEvent>();
  private kv = new Map<string, unknown>();

  async putEvent(event: OutboxEvent): Promise<void> {
    this.events.set(event.clientEventId, structuredClone(event));
  }
  async deleteEvents(ids: string[]): Promise<void> {
    for (const id of ids) this.events.delete(id);
  }
  async listEvents(): Promise<OutboxEvent[]> {
    return [...this.events.values()]
      .sort((a, b) => (a.clientEventId < b.clientEventId ? -1 : 1))
      .map((e) => structuredClone(e));
  }
  async get<T>(key: string): Promise<T | undefined> {
    const value = this.kv.get(key);
    return value === undefined ? undefined : (structuredClone(value) as T);
  }
  async set(key: string, value: unknown): Promise<void> {
    this.kv.set(key, structuredClone(value));
  }
  async remove(key: string): Promise<void> {
    this.kv.delete(key);
  }
}

export function createStore(): FloorStore {
  return typeof indexedDB === 'undefined' ? new MemoryStore() : new IdbStore();
}
