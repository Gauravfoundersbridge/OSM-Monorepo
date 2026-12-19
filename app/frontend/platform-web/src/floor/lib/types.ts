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

export type FloorTaskKind =
  'receive' | 'qc' | 'putaway' | 'pick' | 'pack' | 'dispatch' | 'count' | 'return';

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
  /** Pack-station set-up (P8); absent from servers before P8. */
  packing?: PackingConfig;
  /** Return grading set-up (P9); absent from servers before P9. */
  returns?: ReturnsConfig;
}

export interface BoxPreset {
  id: string;
  code: string;
  name: string;
  lengthMm: number;
  widthMm: number;
  heightMm: number;
  tareG: number;
  maxWeightG: number | null;
}

export interface ScaleConfig {
  id: string;
  code: string;
  name: string;
  connection: string;
  protocol: string;
  unit: string;
}

/** `GET /floor/bootstrap` → `packing` (P8). */
export interface PackingConfig {
  boxes: BoxPreset[];
  scales: ScaleConfig[];
  station: {
    id: string;
    code: string;
    name: string;
    scaleId: string | null;
    printerId: string | null;
  } | null;
  weightTolerancePct: number;
  minToleranceG: number;
  photoRequired: boolean;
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
  | 'pick.complete'
  | 'pack.start'
  | 'pack.item'
  | 'pack.box'
  | 'pack.weight'
  | 'pack.photo'
  | 'pack.close'
  | 'dispatch.scan'
  | 'dispatch.signature'
  | 'count.submit'
  | 'return.complete';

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

// ---------------------------------------------------------------- P8: pack and dispatch

export type WeightSource = 'scale' | 'manual';
export type WeightStatus = 'pending' | 'ok' | 'out_of_tolerance' | 'overridden' | 'unchecked';

export interface PackageItem {
  id: string;
  orderLineId: string;
  skuId: string;
  skuCode: string;
  skuName: string;
  batchId: string | null;
  batchNo: string | null;
  binId: string;
  binCode: string;
  qty: number;
  serials: string[];
  bundleSkuId: string | null;
}

/** `GET /floor/packages/:id` (P8 contract `PackageDetail`). */
export interface PackageDetail {
  id: string;
  ref: string;
  outboundOrderId: string;
  orderId: string;
  orderNo: string | null;
  locationId: string;
  locationCode: string;
  packageNo: number;
  packageCount: number;
  status: 'open' | 'closed' | 'manifested' | 'dispatched' | 'unpacked';
  stationId: string | null;
  stationCode: string | null;
  boxPresetId: string | null;
  boxCode: string | null;
  lengthMm: number | null;
  widthMm: number | null;
  heightMm: number | null;
  weightG: number | null;
  weightSource: WeightSource | null;
  expectedWeightG: number | null;
  expectedWeightMinG: number | null;
  expectedWeightMaxG: number | null;
  weightStatus: WeightStatus;
  weightOverrideBy: string | null;
  weightOverrideByName: string | null;
  weightOverrideReason: string | null;
  weightOverrideNote: string | null;
  photoFileIds: string[];
  labelFileId: string | null;
  invoiceFileId: string | null;
  awb: string | null;
  shipmentId: string | null;
  courierAccountId: string | null;
  labelPrintedAt: string | null;
  labelStale: boolean;
  awbVerifiedAt: string | null;
  manifestId: string | null;
  manifestNo: string | null;
  packedBy: string | null;
  packedByName: string | null;
  createdAt: string;
  closedAt: string | null;
  dispatchedAt: string | null;
  unpackRequiredAt: string | null;
  unpackReason: string | null;
  unpackedAt: string | null;
  dispatchExceptionAt: string | null;
  clientEventId: string | null;
  units: number;
  items: PackageItem[];
  version: number;
}

export interface PackBatch {
  batchId: string | null;
  batchNo: string | null;
  expiresOn: string | null;
  picked: number;
  packed: number;
  remaining: number;
}

export interface PackLine {
  orderLineId: string;
  skuId: string;
  skuCode: string;
  skuName: string;
  imageUrl: string | null;
  unitWeightG: number | null;
  isBatchTracked: boolean;
  isSerialCaptured: boolean;
  barcodes: { barcode: string; kind: string; qtyPer: number }[];
  picked: number;
  packed: number;
  remaining: number;
  bundle: null | {
    skuId: string;
    skuCode: string;
    skuName: string;
    perUnit: number;
    bundleQty: number;
  };
  batches: PackBatch[];
}

/** `GET /floor/pack/:orderId` (P8 contract `PackSession`). */
export interface PackSession {
  order: {
    id: string;
    orderId: string;
    orderNo: string | null;
    status: string;
    locationId: string;
    locationCode: string;
    courierAccountId: string | null;
    channelId: string | null;
    cutoffAt: string | null;
    flaggedAt: string | null;
    flagReason: string | null;
    toteCodes: string[];
  };
  lines: PackLine[];
  bundles: {
    orderLineId: string;
    skuId: string;
    skuCode: string;
    skuName: string;
    qty: number;
    components: { skuId: string; skuCode: string; perUnit: number }[];
  }[];
  packages: PackageDetail[];
  boxes: BoxPreset[];
  settings: { weightTolerancePct: number; minToleranceG: number; photoRequired: boolean };
  complete: boolean;
}

/** `POST /floor/packages/:id/label`. */
export interface LabelResponse {
  package: PackageDetail;
  awb: string;
  shipmentId: string;
  zpl: string;
  pdfBase64: string;
  labelFileId: string;
  invoiceFileId: string;
  /** Earlier packages of the order whose labels are now stale. */
  reprint: string[];
}

export interface ManifestRow {
  id: string;
  manifestNo: string;
  omsManifestId: string | null;
  locationId: string;
  locationCode: string;
  courierAccountId: string;
  status: 'open' | 'closed' | 'dispatched';
  scannedCount: number;
  pendingCount: number;
  exceptionCount: number;
  createdAt: string;
  createdByName: string | null;
  closedAt: string | null;
  closedByName: string | null;
  exceptionsAcceptedByName: string | null;
  exceptionReason: string | null;
  dispatchedAt: string | null;
  courierRepName: string | null;
  version: number;
}

export interface ManifestPackage {
  id: string;
  ref: string;
  awb: string | null;
  orderId: string;
  orderNo: string | null;
  packageNo: number;
  packageCount: number;
  weightG: number | null;
  scannedAt: string;
  scannedByName: string | null;
}

export interface ManifestPending {
  id: string;
  ref: string;
  awb: string | null;
  orderId: string;
  orderNo: string | null;
  packageNo: number;
  packageCount: number;
  closedAt: string | null;
}

/** `GET /floor/manifests/:id` (P8 contract `ManifestDetail`). */
export interface ManifestDetail extends ManifestRow {
  packages: ManifestPackage[];
  pending: ManifestPending[];
  exceptions: {
    packageId: string;
    ref: string;
    awb: string | null;
    orderId: string;
    reason: string;
  }[];
  signature: null | {
    courierRepName: string;
    vehicleNo: string | null;
    signatureFileId: string | null;
    signedAt: string;
    signedByName: string | null;
  };
}

export interface DispatchCourier {
  courierAccountId: string;
  packedPackages: number;
  openManifestId: string | null;
  openManifestNo: string | null;
}

export interface UploadedFile {
  id: string;
  kind: string;
  contentType: string;
  sizeBytes: number;
  sha256: string;
}

// ---------------------------------------------------------------- P9: counts and returns

/** `GET /floor/count-tasks/:id` (P9 contract). `expectedQty` is omitted on blind tasks. */
export interface FloorCountTask {
  id: string;
  taskNo: string;
  status: 'open' | 'in_progress' | 'submitted' | 'completed' | 'cancelled';
  binId: string;
  binCode: string;
  blind: boolean;
  recountOf: string | null;
  tolerancePct: number;
  expected: {
    skuId: string;
    skuCode: string;
    skuName: string;
    batchId: string | null;
    batchNo: string | null;
    expectedQty?: number;
  }[];
}

export type ReturnGrade = 'A' | 'B' | 'C' | 'D' | 'E';
export type ReturnDisposition = 'restock' | 'refurbish' | 'damaged' | 'claim' | 'quarantine';

export interface GradeRule {
  disposition: ReturnDisposition;
  toState: string | null;
  zoneKind: string | null;
  photoRequired: boolean;
}

export type BinRef = { binId: string; binCode: string } | null;

export interface ReturnSuggestions {
  returns: BinRef;
  refurbish: BinRef;
  damaged: BinRef;
  quarantine: BinRef;
}

/** `GET /floor/bootstrap` → `returns` (P9). */
export interface ReturnsConfig {
  gradeRules: Record<ReturnGrade, GradeRule>;
  suggestions: ReturnSuggestions;
}

export interface ReturnLineRef {
  orderLineId: string | null;
  skuId: string;
  skuCode: string;
  skuName: string;
  qty: number;
  batchId: string | null;
  batchNo: string | null;
}

export interface ExpectedReturn {
  id: string;
  locationId: string;
  locationCode: string;
  kind: 'return' | 'rto';
  omsReturnId: string | null;
  omsShipmentId: string | null;
  orderId: string;
  orderNo: string | null;
  awb: string | null;
  courierAccountId: string | null;
  expectedOn: string | null;
  reasonCode: string | null;
  status: 'expected' | 'received' | 'cancelled';
  receiptId: string | null;
  receiptNo: string | null;
  lines: ReturnLineRef[];
  unitCount: number;
  ageDays: number;
  createdAt: string;
}

/** `GET /floor/returns/lookup?code=` (P9 contract; no costs). */
export interface ReturnLookup {
  expected: ExpectedReturn | null;
  receipt: { id: string; receiptNo: string; status: string } | null;
  suggestions: ReturnSuggestions & { restockBySku: Record<string, BinRef> };
}
