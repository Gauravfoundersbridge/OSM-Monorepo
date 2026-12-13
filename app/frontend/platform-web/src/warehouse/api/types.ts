export type WmsRole =
  'warehouse_manager' | 'supervisor' | 'floor' | 'qc' | 'ops_head' | 'finance' | 'admin' | 'owner';

export interface DevUser {
  employeeCode: string;
  displayName: string;
  roleCode: WmsRole;
  locationId: string | null;
}

export interface WmsActor {
  userId: string;
  employeeCode: string;
  displayName: string;
  organisationId: string;
  roles: WmsRole[];
  permissions: string[];
  locationIds: string[] | null;
}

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

// ---------------------------------------------------------------- P2 setup + catalogue
export interface ListMeta {
  page: number;
  page_size: number;
  total: number;
}
export interface ListResponse<T> {
  data: T[];
  meta: ListMeta;
}

export type LocationKind = 'warehouse' | 'owned_not_controlled' | 'in_transit';

export interface Warehouse {
  id: string;
  code: string;
  name: string;
  kind: LocationKind;
  subKind: string | null;
  address: Record<string, string>;
  gstin: string | null;
  stateCode: string | null;
  pincode: string | null;
  timezone: string;
  isSellable: boolean;
  isDefaultShipFrom: boolean;
  status: 'active' | 'closed';
  version: number;
  zoneCount: number;
  binCount: number;
  blockedBinCount: number;
  skuCount: number;
  onHandQty: number;
}

export interface WarehouseProfile {
  locationId: string;
  qcPolicy: 'none' | 'by_item_class' | 'all';
  weightTolerancePct: string;
  photoRequired: boolean;
  manualQtyThreshold: number;
  adjustmentApprovalPaise: string;
  adjustmentOwnerApprovalPaise: string;
  countVariancePct: string;
  reservationExpiryHours: number;
  strictFefo: boolean;
  version: number;
}

export interface WarehouseDetail extends Warehouse {
  profile: WarehouseProfile | null;
}

export interface WarehouseInput {
  code?: string;
  name: string;
  kind?: LocationKind;
  subKind?: string;
  address?: Record<string, string>;
  gstin?: string;
  stateCode?: string;
  pincode?: string;
  timezone?: string;
  isSellable?: boolean;
  version?: number;
}

export type ZoneKind =
  | 'receiving'
  | 'qc'
  | 'bulk'
  | 'pick'
  | 'packing'
  | 'staging'
  | 'returns'
  | 'quarantine'
  | 'damaged';
export type TemperatureClass = 'ambient' | 'cool' | 'cold' | 'frozen';

export interface Zone {
  id: string;
  locationId: string;
  code: string;
  name: string;
  kind: ZoneKind;
  temperatureClass: TemperatureClass;
  pickSequenceStart: number;
  isSellableZone: boolean;
  status: 'active' | 'inactive';
  version: number;
  binCount: number;
  blockedBinCount: number;
  usedUnits: number;
  capacityUnits: number;
}

export interface BinType {
  id: string;
  code: string;
  name: string;
  kind: 'pallet' | 'shelf' | 'carton_flow' | 'tote_slot' | 'floor';
  lengthMm: number | null;
  widthMm: number | null;
  heightMm: number | null;
  defaultCapacityUnits: number | null;
  defaultCapacityVolumeCm3: string | null;
  defaultCapacityWeightG: string | null;
  capacityMeasure: 'units' | 'volume' | 'weight';
  isActive: boolean;
  version: number;
  binCount: number;
}

export interface BinRow {
  id: string;
  locationId: string;
  zoneId: string;
  zoneCode: string;
  zoneKind: ZoneKind;
  binTypeId: string;
  binTypeCode: string;
  capacityMeasure: 'units' | 'volume' | 'weight';
  code: string;
  barcode: string;
  aisle: string | null;
  rack: string | null;
  shelf: string | null;
  position: string | null;
  pickSequence: number;
  capacityUnits: number | null;
  capacityVolumeCm3: string | null;
  capacityWeightG: string | null;
  temperatureClass: TemperatureClass;
  isPickable: boolean;
  isReceivable: boolean;
  mixedSkuAllowed: boolean;
  mixedBatchAllowed: boolean;
  status: 'active' | 'blocked' | 'full';
  blockReason: string | null;
  overCapacity: boolean;
  lastCountedAt: string | null;
  usedUnits: number;
  usedVolumeCm3: number;
  usedWeightG: number;
  utilisationPct: number;
  version: number;
  skuCount?: number;
}

export interface BinContent {
  skuId: string;
  skuCode: string;
  skuName: string;
  batchId: string | null;
  batchNo: string | null;
  expiresOn: string | null;
  batchStatus: string | null;
  state: string;
  qty: number;
  lastMovementAt: string;
}

export interface BinDetail extends BinRow {
  contents: BinContent[];
  history: { action: string; reason: string | null; occurredAt: string }[];
}

export interface BinTreeNode {
  key: string;
  label: string;
  level: 'zone' | 'aisle' | 'rack' | 'shelf' | 'bin';
  id?: string;
  binCount: number;
  blockedCount: number;
  fullCount: number;
  utilisationPct: number;
  status?: string;
  children?: BinTreeNode[];
}

export interface BulkCreateInput {
  locationId: string;
  zoneId: string;
  binTypeId: string;
  prefix?: string;
  aisles: { from: number; to: number };
  racks: { from: number; to: number };
  shelves: { from: string; to: string };
  bins: { from: number; to: number };
  dryRun?: boolean;
  isPickable?: boolean;
  isReceivable?: boolean;
  mixedSkuAllowed?: boolean;
  mixedBatchAllowed?: boolean;
}

export interface BulkCreateReport {
  dryRun: boolean;
  requested: number;
  created: number;
  skippedExisting: string[];
  conflicts: string[];
  preview: { code: string; pickSequence: number }[];
  firstCode: string | null;
  lastCode: string | null;
}

export interface ImportReport {
  ok: boolean;
  dryRun: boolean;
  rows: number;
  created: number;
  errors: { row: number; field: string; message: string }[];
}

export type ReasonKind =
  | 'adjustment'
  | 'damage'
  | 'short_pick'
  | 'override'
  | 'return_grade'
  | 'hold'
  | 'block'
  | 'close_short'
  | 'return_to_oms';

export interface ReasonCode {
  id: string;
  kind: ReasonKind;
  code: string;
  label: string;
  requiresPhoto: boolean;
  requiresApproval: boolean;
  isActive: boolean;
  version: number;
}

export interface QcStep {
  step: string;
  type: 'pass_fail' | 'measure';
  photoRequired?: boolean;
  min?: number;
  max?: number;
}

export interface QcChecklist {
  id: string;
  itemClass: string;
  name: string;
  steps: QcStep[];
  isActive: boolean;
  version: number;
}

export interface SkuRow {
  id: string;
  code: string;
  name: string;
  category: string;
  subCategory: string | null;
  brand: string | null;
  itemClass: string;
  uom: string;
  weightG: number | null;
  mrpPaise: string | null;
  standardCostPaise?: string | null;
  isBatchTracked: boolean;
  isExpiryTracked: boolean;
  isSerialCaptured: boolean;
  isBundle: boolean;
  abcClass: 'A' | 'B' | 'C' | null;
  status: string;
  unitBarcode: string | null;
  onHandQty: number;
  availableQty: number;
  reservedQty: number;
}

export interface SkuStockRow {
  locationId: string;
  locationCode: string;
  locationName: string;
  locationKind: LocationKind;
  onHand: number;
  available: number;
  sellableAvailable: number;
  reservedUnpinned: number;
  reserved: number;
  qcHold: number;
  received: number;
  damaged: number;
  returned: number;
  inTransit: number;
  availableForSale: number;
  lastMovementAt: string | null;
}

export interface SkuBatch {
  id: string;
  batchNo: string;
  manufacturedOn: string | null;
  expiresOn: string | null;
  receivedOn: string;
  status: string;
  unitCostPaise?: string | null;
  onHand: number;
}

export interface SkuDetail {
  id: string;
  code: string;
  name: string;
  category: string;
  subCategory: string | null;
  brand: string | null;
  itemClass: string;
  uom: string;
  weightG: number | null;
  lengthMm: number | null;
  widthMm: number | null;
  heightMm: number | null;
  mrpPaise: string | null;
  standardCostPaise?: string | null;
  hsnCode: string | null;
  imageUrl: string | null;
  weightNeedsReview: boolean;
  isBatchTracked: boolean;
  isExpiryTracked: boolean;
  isSerialCaptured: boolean;
  minShelfLifeDays: number | null;
  isBundle: boolean;
  abcClass: string | null;
  status: string;
  barcodes: { id: string; barcode: string; kind: string; qtyPer: number }[];
  components: { id: string; code: string; name: string; qty: number }[];
  stock: SkuStockRow[];
  batches: SkuBatch[];
}

export type QueryParams = Record<string, string | number | boolean | undefined>;

/** GET /wms/dashboard/summary (P3): live aggregates, nothing precomputed. */
export interface DashboardSummary {
  stock: {
    skusInStock: number;
    onHand: number;
    available: number;
    sellableAvailable: number;
    availableToPromise: number;
    reserved: number;
    reservedPinned: number;
    received: number;
    qcHold: number;
    picked: number;
    packed: number;
    damaged: number;
    returned: number;
    inTransit: number;
    negativeRiskSkus: number;
  };
  bins: {
    total: number;
    occupied: number;
    full: number;
    blocked: number;
    overCapacity: number;
    avgUtilisationPct: number;
  };
  expiry: {
    bucket: 'expired' | 'lt30' | '30to90' | 'gt90' | 'no_expiry';
    batches: number;
    qty: number;
  }[];
  reservations: { active: number; qty: number; expiringSoon: number };
  /** Stripped by the server without wms.valuation.read. */
  inventoryValuePaise?: string;
  movements: { reasonCode: string; postings: number; qty: number }[];
  negativeRisk: {
    skuId: string;
    skuCode: string;
    skuName: string;
    locationCode: string;
    sellableAvailable: number;
    reservedUnpinned: number;
  }[];
  /** P4: open work and stock controls. */
  operations?: {
    activeHolds: number;
    heldQty: number;
    pendingApprovals: number;
    openAdjustments: number;
    openMoves: number;
    openReplenishment: number;
    blockedBatches: number;
  };
}

// ---------------------------------------------------------------- P4: inventory screens

export type StockState =
  | 'received'
  | 'qc_hold'
  | 'available'
  | 'reserved'
  | 'picked'
  | 'packed'
  | 'dispatched'
  | 'returned'
  | 'damaged'
  | 'scrapped';

/** GET /wms/inventory: stock by SKU × location (§5.6 columns). */
export interface StockRow {
  skuId: string;
  skuCode: string;
  skuName: string;
  category: string | null;
  imageUrl: string | null;
  abcClass: string | null;
  isBatchTracked: boolean;
  isExpiryTracked: boolean;
  locationId: string;
  locationCode: string;
  onHand: number;
  available: number;
  sellableAvailable: number;
  reservedUnpinned: number;
  reservedPinned: number;
  received: number;
  qcHold: number;
  picked: number;
  packed: number;
  damaged: number;
  returned: number;
  inTransit: number;
  heldQty: number;
  availableToPromise: number;
  negativeRisk: boolean;
  binCount: number;
  nearestExpiry: string | null;
  lastMovementAt: string | null;
  /** Stripped by the server without wms.valuation.read. */
  valuePaise?: string;
}

/** GET /wms/inventory/positions */
export interface PositionRow {
  id: string;
  locationId: string;
  locationCode: string;
  locationKind: LocationKind;
  binId: string | null;
  binCode: string | null;
  zoneCode: string | null;
  zoneKind: ZoneKind | null;
  binStatus: string | null;
  skuId: string;
  skuCode: string;
  skuName: string;
  batchId: string | null;
  batchNo: string | null;
  expiresOn: string | null;
  batchStatus: string | null;
  state: StockState;
  qty: number;
  held: boolean;
  lastMovementAt: string;
}

export interface BinStockContent {
  id: string;
  skuId: string;
  skuCode: string;
  skuName: string;
  batchId: string | null;
  batchNo: string | null;
  expiresOn: string | null;
  state: StockState;
  qty: number;
  held: boolean;
}

/** GET /wms/inventory/bins: stock by bin (§5.7). */
export interface StockBinRow {
  id: string;
  code: string;
  locationId: string;
  locationCode: string;
  zoneCode: string;
  zoneKind: ZoneKind;
  binTypeCode: string;
  capacityMeasure: 'units' | 'volume' | 'weight';
  status: 'active' | 'blocked' | 'full';
  blockReason: string | null;
  overCapacity: boolean;
  isPickable: boolean;
  lastCountedAt: string | null;
  utilisationPct: number | null;
  usedUnits: number;
  binHeld: boolean;
  contents: BinStockContent[];
}

export type BatchStatus = 'active' | 'expired' | 'recalled' | 'blocked';

/** GET /wms/batches (P3 + P4 columns). */
export interface BatchRow {
  id: string;
  batchNo: string;
  skuId: string;
  skuCode: string;
  skuName: string;
  manufacturedOn: string | null;
  expiresOn: string | null;
  receivedOn: string | null;
  status: BatchStatus;
  expiryBucket: string;
  daysToExpiry: number | null;
  unitCostPaise?: string | null;
  onHand: number;
  binCount: number;
  locationCount: number;
  qtyByState: Partial<Record<StockState, number>>;
  statusReason: string | null;
  statusNote: string | null;
  statusChangedAt: string | null;
}

export interface BatchList extends ListResponse<BatchRow> {
  buckets: { bucket: string; batches: number; qty: number }[];
}

export interface BatchActionResult {
  id: string;
  batchNo: string;
  status: BatchStatus;
  locations: number;
  sweep: { expired: number; drafts: number; moveTasks: number; skipped: string[] } | null;
}

/** GET /wms/ledger (keyset paging). */
export interface LedgerRow {
  id: string;
  postingId: string;
  recordedAt: string;
  occurredAt: string;
  locationCode: string;
  skuCode: string;
  skuName: string;
  batchNo: string | null;
  fromBin: string | null;
  toBin: string | null;
  fromState: StockState | null;
  toState: StockState | null;
  qty: number;
  reasonCode: string;
  documentKind: string;
  documentId: string;
  unitCostPaise?: string | null;
  actorUserId: string | null;
  actorName: string | null;
  note: string | null;
}

export interface LedgerPage {
  data: LedgerRow[];
  meta: { limit: number; next_cursor: string | null };
}

export type ReservationStatus = 'active' | 'picked' | 'released' | 'expired' | 'consumed';

export interface ReservationRow {
  id: string;
  locationId: string;
  locationCode: string;
  skuId: string;
  skuCode: string;
  skuName: string;
  binId: string | null;
  binCode: string | null;
  batchId: string | null;
  batchNo: string | null;
  qty: number;
  pickedQty: number;
  ownerKind: 'order_line' | 'transfer_line' | 'kitting';
  ownerId: string;
  status: ReservationStatus;
  expiresAt: string | null;
  createdAt: string;
  releasedAt: string | null;
  releaseReason: string | null;
}

export type HoldScope = 'bin' | 'batch' | 'sku' | 'item';

export interface HoldRow {
  id: string;
  locationId: string | null;
  locationCode: string | null;
  scopeKind: HoldScope;
  scopeId: string;
  scopeLabel: string;
  reasonCode: string;
  reasonLabel: string | null;
  note: string | null;
  placedByName: string | null;
  placedAt: string;
  releasedByName: string | null;
  releasedAt: string | null;
  releaseReason: string | null;
  heldQty: number;
  onHandQty: number;
}

export interface HoldInput {
  locationId: string;
  scopeKind: HoldScope;
  scopeId: string;
  reasonCode: string;
  note?: string;
}

export type AdjustmentKind = 'count' | 'damage' | 'found' | 'scrap' | 'correction';
export type AdjustmentStatus =
  'draft' | 'pending_approval' | 'approved' | 'posted' | 'rejected' | 'cancelled';
export type ApprovalLevel = 'none' | 'manager' | 'owner';

export interface AdjustmentRow {
  id: string;
  adjustmentNo: string;
  locationId: string;
  locationCode: string;
  kind: AdjustmentKind;
  reasonCode: string;
  reasonLabel: string | null;
  note: string | null;
  status: AdjustmentStatus;
  requiredLevel: ApprovalLevel;
  /** Stripped by the server without wms.valuation.read. */
  totalValuePaise?: string;
  sourceKind: 'manual' | 'batch_sweep';
  createdAt: string;
  createdByName: string | null;
  submittedByName: string | null;
  submittedAt: string | null;
  decidedByName: string | null;
  decidedAt: string | null;
  postedAt: string | null;
  lineCount: number;
  netQty: number;
  version: number;
}

export interface AdjustmentLine {
  id: string;
  lineNo: number;
  skuId: string;
  skuCode: string;
  skuName: string;
  binId: string | null;
  binCode: string | null;
  toBinId: string | null;
  toBinCode: string | null;
  batchId: string | null;
  batchNo: string | null;
  expiresOn: string | null;
  state: StockState;
  qtyDelta: number;
  unitCostPaise?: string;
  valuePaise?: string;
  note: string | null;
  currentQty: number;
}

export interface AdjustmentDetail extends AdjustmentRow {
  locationKind: LocationKind;
  sourceId: string | null;
  decisionNote: string | null;
  postedByName: string | null;
  postingId: string | null;
  negativeValuePaise?: string;
  positiveValuePaise?: string;
  lines: AdjustmentLine[];
  thresholds?: { managerPaise: string; ownerPaise: string };
  canApprove: boolean;
  approvalBlockedBy: 'NOT_PERMITTED' | 'OWNER_REQUIRED' | 'LIMIT_EXCEEDED' | 'SELF' | null;
}

export interface AdjustmentLineInput {
  skuId: string;
  binId?: string;
  toBinId?: string;
  batchId?: string;
  state?: StockState;
  qtyDelta: number;
  note?: string;
}

export interface AdjustmentInput {
  locationId: string;
  kind: AdjustmentKind;
  reasonCode: string;
  note?: string;
  lines: AdjustmentLineInput[];
}

export type MoveTaskStatus = 'open' | 'in_progress' | 'done' | 'cancelled';

export interface MoveTaskRow {
  id: string;
  taskNo: string;
  kind: 'move' | 'replenishment';
  source: 'manual' | 'min_max' | 'wave_shortfall' | 'quarantine';
  status: MoveTaskStatus;
  locationId: string;
  locationCode: string;
  skuId: string;
  skuCode: string;
  skuName: string;
  batchId: string | null;
  batchNo: string | null;
  expiresOn: string | null;
  fromBinId: string;
  fromBinCode: string;
  toBinId: string;
  toBinCode: string;
  toBinStatus: string;
  state: StockState;
  qty: number;
  movedQty: number | null;
  ruleId: string | null;
  note: string | null;
  cancelledReason: string | null;
  createdAt: string;
  createdByName: string | null;
  executedAt: string | null;
  executedByName: string | null;
  fromBinQty: number;
  version: number;
}

export interface MoveInput {
  locationId: string;
  skuId: string;
  batchId?: string;
  fromBinId: string;
  toBinId: string;
  qty: number;
  state?: StockState;
  note?: string;
  executeNow?: boolean;
}

export interface ReplenishmentRule {
  id: string;
  locationId: string;
  locationCode: string;
  binId: string;
  binCode: string;
  binStatus: string;
  skuId: string;
  skuCode: string;
  skuName: string;
  minQty: number;
  maxQty: number;
  isActive: boolean;
  currentQty: number;
  openTaskQty: number;
  belowMin: boolean;
  version: number;
}

export interface GenerateResult {
  rulesChecked: number;
  belowMin: number;
  tasksCreated: number;
  short: { skuCode: string; binCode: string; shortQty: number }[];
}
