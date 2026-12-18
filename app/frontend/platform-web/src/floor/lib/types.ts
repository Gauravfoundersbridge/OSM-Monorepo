/**
 * Shapes of the floor API (`warehouse-management-service` `/floor/*`, task.md §8.6). Written
 * here like `src/warehouse/api/types.ts`: platform-web does not depend on @oms/shared-types.
 */

export interface FloorPolicy {
  pinMinLength: number;
  pinMaxLength: number;
  pinMaxFailures: number;
  pinLockMinutes: number;
  shiftHours: number;
  idleLockMinutes: number;
  supervisorOverrideMinutes: number;
  deviceTokenDays: number;
  deviceTokenRotateWithinDays: number;
  registrationCodeHours: number;
  offlineBlockHours: number;
  maxSyncBatch: number;
  masterRefreshMinutes: number;
  deviceOfflineMinutes: number;
}

/** Same values as WMS_FLOOR_POLICY; used until the server's copy arrives. */
export const DEFAULT_POLICY: FloorPolicy = {
  pinMinLength: 4,
  pinMaxLength: 6,
  pinMaxFailures: 5,
  pinLockMinutes: 30,
  shiftHours: 8,
  idleLockMinutes: 10,
  supervisorOverrideMinutes: 5,
  deviceTokenDays: 90,
  deviceTokenRotateWithinDays: 14,
  registrationCodeHours: 24,
  offlineBlockHours: 4,
  maxSyncBatch: 200,
  masterRefreshMinutes: 15,
  deviceOfflineMinutes: 15,
};

export interface DeviceInfo {
  deviceId: string;
  label: string;
  locationId: string;
  stationId: string | null;
  tokenExpiresAt: string;
  policy: FloorPolicy;
}

export interface RegisterResponse extends DeviceInfo {
  deviceToken: string;
}

export interface FloorUser {
  userId: string;
  employeeCode?: string | null;
  displayName: string;
  roles?: string[];
  permissions: string[];
}

export interface LoginResponse {
  sessionId: string;
  sessionToken: string;
  expiresAt: string;
  idleLockMinutes: number;
  user: FloorUser;
  device: { deviceId: string; label: string; stationId: string | null };
  locationId: string;
}

export type FloorTaskKind = 'receive' | 'qc' | 'putaway' | 'pick';

export interface FloorTask {
  kind: FloorTaskKind;
  id: string;
  ref: string;
  title: string;
  detail: string;
  qty: number | null;
  open: boolean;
  claimedBy: { userId: string; deviceId: string; mine: boolean } | null;
  updatedAt: string;
}

export interface FloorSku {
  id: string;
  code: string;
  name: string;
  uom: string;
  isBatchTracked: boolean;
  isExpiryTracked: boolean;
  isSerialCaptured: boolean;
  status: string;
  updatedAt: string;
  barcodes: { barcode: string; kind: string; qtyPer: number | string }[];
}

export interface FloorBin {
  id: string;
  code: string;
  barcode: string | null;
  zone: string;
  zoneKind: string;
  status: string;
  isPickable: boolean;
  pickSequence: number | null;
  updatedAt: string;
}

export interface FloorReason {
  kind: string;
  code: string;
  label: string;
  requiresPhoto: boolean;
}

export interface Bootstrap {
  serverTime: string;
  location: { id: string; code: string; name: string; timezone: string };
  device: { deviceId: string; label: string; stationId: string | null };
  user: { userId: string; displayName: string; permissions: string[] };
  policy: FloorPolicy;
  masters: { full: boolean; skus: FloorSku[]; bins: FloorBin[]; reasons: FloorReason[] };
  tasks: FloorTask[];
}

export type FloorEventKind =
  | 'receive.start'
  | 'receive.line'
  | 'receive.finish'
  | 'qc.result'
  | 'putaway.complete'
  | 'move'
  | 'pick.totes'
  | 'pick.confirm'
  | 'pick.short'
  | 'pick.skip'
  | 'pick.complete';

/** One outbox row (task.md §11 Offline: IndexedDB outbox `floor_events`). */
export interface OutboxEvent {
  clientEventId: string;
  kind: FloorEventKind;
  occurredAt: string;
  taskKind?: FloorTaskKind;
  taskId?: string;
  payload: Record<string, unknown>;
  deviceId: string;
  userId: string;
  /** What the person sees in the pending list and the exceptions inbox. */
  summary: string;
  status: 'pending' | 'rejected';
  error?: string;
  rejectedAt?: string;
}

export interface SyncResult {
  clientEventId: string;
  result: 'applied' | 'duplicate' | 'rejected';
  error?: string;
  warning?: string;
  response?: unknown;
}

export interface SyncResponse {
  serverTime: string;
  results: SyncResult[];
  tasks?: FloorTask[];
}

export type LookupResult =
  | {
      kind: 'sku';
      sku: Record<string, unknown>;
      positions: Record<string, unknown>[];
      recent: Record<string, unknown>[];
    }
  | {
      kind: 'bin';
      bin: Record<string, unknown>;
      contents: Record<string, unknown>[];
      recent: Record<string, unknown>[];
    }
  | { kind: 'putaway_label'; task: Record<string, unknown> }
  | { kind: 'grn'; grn: Record<string, unknown> }
  | { kind: 'expectation'; expectation: Record<string, unknown> }
  | { kind: 'unknown' };

export interface SupervisorOverride {
  overrideId: string;
  supervisorToken: string;
  permission: string;
  supervisorName: string;
  expiresAt: string;
}

/** One line of a pick list (`GET /floor/picklists/:id`, P7-FL-01). */
export interface PickLine {
  id: string;
  sequence: number;
  status: 'open' | 'picked' | 'short' | 'cancelled';
  orderId: string;
  orderNo: string | null;
  skuId: string;
  skuCode: string;
  skuName: string;
  binId: string;
  binCode: string;
  zoneCode: string;
  batchId: string | null;
  batchNo: string | null;
  expiresOn: string | null;
  qtyToPick: number;
  qtyPicked: number;
  qtyShort: number;
  remaining: number;
  toteSlot: number | null;
  toteCode: string | null;
  shortReason: string | null;
  skippedAt: string | null;
}

export interface PickListDetail {
  id: string;
  picklistNo: string;
  kind: 'single' | 'batch' | 'cluster';
  status: 'open' | 'assigned' | 'in_progress' | 'completed' | 'cancelled';
  locationId: string;
  waveNo: string;
  orderCount: number;
  unitCount: number;
  toteCodes: string[] | null;
  lines: PickLine[];
}

/** Short-pick offer: the same SKU and batch in the nearest other pickable bin. */
export interface PickAlternatives {
  lineId: string;
  qty: number;
  offer: { binId: string; binCode: string; batchId: string | null; qty: number } | null;
  others: { binId: string; binCode: string; batchId: string | null; qty: number }[];
}
