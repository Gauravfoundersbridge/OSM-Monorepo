import { createContext, useContext } from 'react';
import type { FloorApi } from './lib/api';
import type { StoredDevice, StoredSession } from './lib/credentials';
import type { NewEvent, SyncOutcome } from './lib/outbox';
import type { FloorStore } from './lib/store';
import type {
  Bootstrap,
  FloorPolicy,
  FloorTask,
  OutboxEvent,
  PackingConfig,
  ReturnsConfig,
} from './lib/types';

/** What the app keeps between visits (IndexedDB key `boot`). */
export interface CachedBoot {
  userId: string;
  location: Bootstrap['location'];
  policy: FloorPolicy;
  masters: Bootstrap['masters'];
  tasks: FloorTask[];
  /** Pack-station set-up (P8); null before the first P8 bootstrap. */
  packing?: PackingConfig | null;
  /** Return grade rules and bin suggestions (P9); null before the first P9 bootstrap. */
  returns?: ReturnsConfig | null;
  /** Server time of the last bootstrap: the `since` for the next master refresh. */
  mastersAt: string;
  tasksAt: string;
}

export interface Notice {
  kind: 'info' | 'warning' | 'error';
  text: string;
}

export type RecordInput = Omit<NewEvent, 'deviceId' | 'userId'>;

export interface FloorState {
  device: StoredDevice | null;
  session: StoredSession | null;
  locked: boolean;
  online: boolean;
  boot: CachedBoot | null;
  policy: FloorPolicy;
  pending: OutboxEvent[];
  exceptions: OutboxEvent[];
  lastSyncAt: string | null;
  blocked: boolean;
  syncing: boolean;
  notice: Notice | null;
  persistent: boolean;
  api: FloorApi;
  /** Device storage, for screens that cache their own work (the pick list being picked). */
  store: FloorStore;
  register(code: string): Promise<void>;
  signIn(employeeCode: string, pin: string): Promise<void>;
  unlock(pin: string): Promise<void>;
  lockNow(): void;
  signOut(reason?: string): Promise<void>;
  record(event: RecordInput): Promise<OutboxEvent>;
  syncNow(quiet?: boolean): Promise<SyncOutcome | null>;
  refresh(): Promise<void>;
  dismissException(id: string): Promise<void>;
  setNotice(notice: Notice | null): void;
  /** Routes API failures: offline, idle lock, ended session, revoked device. Returns the message. */
  handleError(error: unknown): string;
  rotateToken(): Promise<void>;
}

export const FloorCtx = createContext<FloorState | null>(null);

export function useFloor(): FloorState {
  const ctx = useContext(FloorCtx);
  if (!ctx) throw new Error('useFloor must be used inside <FloorProvider>');
  return ctx;
}

/** Tasks the person already finished on this device but the server hasn't heard about yet. */
const FINISHING = new Set([
  'receive.finish',
  'qc.result',
  'putaway.complete',
  'pick.complete',
  'dispatch.signature',
  'count.submit',
  'return.complete',
]);
export function locallyFinished(pending: OutboxEvent[]): Set<string> {
  return new Set(pending.filter((e) => FINISHING.has(e.kind) && e.taskId).map((e) => e.taskId!));
}
