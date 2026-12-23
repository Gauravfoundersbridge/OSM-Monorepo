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
  /** P5: excess above expected that a Manager must approve, in percent. */
  receiptExcessTolerancePct?: string;
  /** P5: put-away tasks older than this raise the dashboard alert. */
  putawayAgeingHours?: number;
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
  version: number;
}

export type SkuBarcodeKind = 'unit' | 'inner' | 'case' | 'gtin';

/** Body of `POST /wms/catalogue/skus` and `PATCH /wms/catalogue/skus/:id` (Products screen). */
export interface SkuInput {
  code?: string;
  name?: string;
  category?: string;
  subCategory?: string;
  brand?: string;
  itemClass?: string;
  uom?: string;
  weightG?: number;
  lengthMm?: number;
  widthMm?: number;
  heightMm?: number;
  mrpPaise?: string;
  standardCostPaise?: string;
  hsnCode?: string;
  imageUrl?: string;
  isBatchTracked?: boolean;
  isExpiryTracked?: boolean;
  isSerialCaptured?: boolean;
  minShelfLifeDays?: number;
  abcClass?: 'A' | 'B' | 'C';
  status?: 'active' | 'inactive';
  barcodes?: { barcode: string; kind: SkuBarcodeKind; qtyPer: number }[];
  components?: { componentCode: string; qty: number }[];
  version?: number;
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
  /** P5: inbound vs received today, open receiving work and the put-away ageing alert. */
  inbound?: {
    expectedToday: number;
    expectedTodayQty: number;
    receivedTodayQty: number;
    overdue: number;
    openGrns: number;
    excessPending: number;
    qcPending: number;
    putawayOpen: number;
    putawayAgeing: { tasks: number; units: number; oldest: string | null };
  };
  /** P7: outbound by stage against cut-offs, pick work and short picks; P8 packing and dispatch. No costs. */
  outbound?: {
    stages: {
      stage: 'ready' | 'waved' | 'picking' | 'picked' | 'packing' | 'packed';
      orders: number;
      units: number;
      pastCutoff: number;
      dueSoon: number;
      nextCutoffAt: string | null;
    }[];
    draftWaves: number;
    openPicklists: number;
    unassignedPicklists: number;
    shortLinesToday: number;
    shortUnitsToday: number;
    openShortCounts: number;
    ordersWithShort: number;
    flaggedOrders: number;
    /** P8: packing work and weight evidence. */
    packing?: {
      openPackages: number;
      packedToday: number;
      awaitingManifest: number;
      unpackRequired: number;
      putBackOrders: number;
      weightOverridesToday: number;
      flaggedSkuWeights: number;
    };
    /** P8: manifests and dispatch; `exceptions` = packed over 24 h and not dispatched. */
    dispatch?: {
      openManifests: number;
      awaitingSignature: number;
      dispatchedPackagesToday: number;
      dispatchedOrdersToday: number;
      exceptions: number;
    };
  };
  /** P9: returns, counts, transfers and kitting (absent on older servers). */
  returns?: {
    expected: number;
    expectedOverdue: number;
    awaitingGrading: number;
    gradedToday: number;
    exceptions: number;
    restockedUnitsToday: number;
  };
  counts?: {
    openTasks: number;
    inProgress: number;
    recountsOpen: number;
    pendingVariances: number;
    binsCounted30d: number;
    accuracyPct30d: number | null;
  };
  transfers?: {
    drafts: number;
    awaitingDispatch: number;
    inTransitOut: number;
    inTransitIn: number;
    overdue: number;
    disputed: number;
  };
  kitting?: { drafts: number; completedToday: number; unitsBuiltToday: number };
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

// ---------------------------------------------------------------- P5: inbound

export type ExpectationKind = 'po' | 'asn' | 'transfer' | 'return';
export type ExpectationStatus =
  'expected' | 'overdue' | 'partially_received' | 'received' | 'closed' | 'cancelled';
export type GrnStatus =
  'open' | 'counting' | 'qc_pending' | 'qc_done' | 'putaway_pending' | 'posted' | 'cancelled';
/** Result of one QC check (wms.qc_checks.outcome). */
export type QcOutcome = 'pass' | 'fail' | 'partial';
export type QcLineStatus = 'not_required' | 'pending' | 'passed' | 'failed' | 'partial';
export type PutawayTarget =
  'fixed_bin' | 'same_sku_bin' | 'zone' | 'nearest_empty' | 'bulk_or_pick';
export type PutawayTaskStatus = 'open' | 'in_progress' | 'done' | 'cancelled' | 'exception';

export interface ExpectationRow {
  id: string;
  expectationNo: string;
  kind: ExpectationKind;
  referenceNo: string;
  sourceKind: 'manual' | 'csv' | 'books' | 'oms' | 'transfer';
  vendorName: string | null;
  expectedOn: string;
  appointmentAt: string | null;
  dock: string | null;
  status: ExpectationStatus;
  locationId: string;
  locationCode: string;
  closeReason: string | null;
  lines: number;
  expectedQty: number;
  receivedQty: number;
  grnCount: number;
  createdAt: string;
  version: number;
}

export interface ExpectationLine {
  id: string;
  lineNo: number;
  skuId: string;
  skuCode: string;
  skuName: string;
  isBatchTracked: boolean;
  isExpiryTracked: boolean;
  expectedQty: number;
  receivedQty: number;
  openQty: number;
  unitCostPaise: string | null;
  batchRequired: boolean;
  note: string | null;
}

export interface ExpectationDetail extends Omit<
  ExpectationRow,
  'lines' | 'expectedQty' | 'receivedQty' | 'grnCount'
> {
  sourceId: string | null;
  notes: string | null;
  closeNote: string | null;
  closedAt: string | null;
  closedByName: string | null;
  createdByName: string | null;
  lines: ExpectationLine[];
  grns: {
    id: string;
    grnNo: string;
    status: GrnStatus;
    isBlind: boolean;
    startedAt: string;
    postedAt: string | null;
    receivedQty: number;
  }[];
}

export interface ExpectationInput {
  locationId: string;
  kind: ExpectationKind;
  referenceNo: string;
  vendorName?: string;
  expectedOn: string;
  appointmentAt?: string;
  dock?: string;
  notes?: string;
  lines: { skuId: string; expectedQty: number; unitCostPaise?: string }[];
}

export interface ExpectationImportReport {
  rows: number;
  expectations: number;
  lines: number;
  problems: { row: number; message: string }[];
  created: { id: string; expectationNo: string }[];
}

export interface GrnRow {
  id: string;
  grnNo: string;
  kind: string;
  status: GrnStatus;
  isBlind: boolean;
  blindReason: 'no_expectation' | 'closed_expectation' | null;
  locationId: string;
  locationCode: string;
  expectationId: string | null;
  expectationNo: string | null;
  referenceNo: string | null;
  vendorName: string | null;
  docketNo: string | null;
  qcRequired: boolean;
  excessStatus: 'none' | 'pending' | 'approved' | 'rejected';
  lines: number;
  expectedQty: number;
  receivedQty: number;
  acceptedQty: number;
  rejectedQty: number;
  startedAt: string;
  receivedByName: string | null;
  postedAt: string | null;
  putawayCompletedAt: string | null;
  version: number;
}

export interface GrnLine {
  id: string;
  lineNo: number;
  skuId: string;
  skuCode: string;
  skuName: string;
  itemClass: string;
  isBatchTracked: boolean;
  isExpiryTracked: boolean;
  skuWeightG: number | null;
  weightNeedsReview: boolean;
  expectationLineId: string | null;
  expectedQty: number;
  receivedQty: number;
  acceptedQty: number;
  rejectedQty: number;
  batchNo: string | null;
  batchId: string | null;
  manufacturedOn: string | null;
  expiresOn: string | null;
  unitWeightG: number | null;
  unitCostPaise: string | null;
  damagePhotoIds: string[];
  qcRequired: boolean;
  qcStatus: QcLineStatus;
  putawayStatus: string;
  notes: string | null;
  /** Units above expected beyond the tolerance (per SKU). */
  excessQty: number;
  /** Missing batch / expiry and similar: must be fixed before the count completes. */
  problems: string[];
}

export interface GrnDetail extends Omit<
  GrnRow,
  'lines' | 'expectedQty' | 'receivedQty' | 'acceptedQty' | 'rejectedQty'
> {
  expectationStatus: ExpectationStatus | null;
  vehicleNo: string | null;
  receivingBinId: string;
  receivingBinCode: string;
  excessNote: string | null;
  excessDecidedAt: string | null;
  excessDecidedByName: string | null;
  completedAt: string | null;
  receivedBy: string | null;
  postedByName: string | null;
  cancelledReason: string | null;
  notes: string | null;
  tolerancePct: number | null;
  needsExcessApproval: boolean;
  lines: GrnLine[];
  putawayTasks: {
    id: string;
    taskNo: string;
    labelNo: string;
    grnLineId: string;
    status: PutawayTaskStatus;
    qty: number;
    qtyDone: number;
    suggestedBinCode: string | null;
    assignedToName: string | null;
  }[];
  qcChecks: {
    id: string;
    grnLineId: string;
    outcome: QcOutcome;
    acceptedQty: number;
    rejectedQty: number;
    reasonCode: string | null;
    rejectedTo: string | null;
    photoFileIds: string[];
    batchHoldId: string | null;
    checkedAt: string;
    checkedByName: string | null;
    note: string | null;
  }[];
}

export interface GrnLineInput {
  batchNo?: string;
  expiresOn?: string;
  manufacturedOn?: string;
  unitWeightG?: number;
  notes?: string;
}

export interface QcChecklistStep {
  step: string;
  type?: string;
  photoRequired?: boolean;
}

export interface QcQueueRow {
  grnLineId: string;
  grnId: string;
  grnNo: string;
  locationId: string;
  locationCode: string;
  vendorName: string | null;
  receivedAt: string | null;
  skuId: string;
  skuCode: string;
  skuName: string;
  itemClass: string;
  batchNo: string | null;
  batchId: string | null;
  expiresOn: string | null;
  receivedQty: number;
  qcStatus: QcLineStatus;
  damagePhotoIds: string[];
  checklist: { id: string; name: string; steps: QcChecklistStep[] } | null;
  checkId: string | null;
  outcome: QcOutcome | null;
  acceptedQty: number | null;
  rejectedQty: number | null;
  reasonCode: string | null;
  rejectedTo: string | null;
  checkedAt: string | null;
  checkedByName: string | null;
  note: string | null;
}

export interface QcResultInput {
  acceptedQty: number;
  rejectedQty: number;
  reasonCode?: string;
  rejectedTo?: 'damaged' | 'vendor_return';
  results?: { step: string; passed?: boolean; note?: string }[];
  photoFileIds?: string[];
  holdBatch?: boolean;
  note?: string;
}

export interface PutawaySuggestion {
  binId: string;
  binCode: string;
  ruleId: string | null;
  ruleName: string;
  freeUnits: number;
  fits: boolean;
}

export interface PutawayTaskRow {
  id: string;
  taskNo: string;
  labelNo: string;
  status: PutawayTaskStatus;
  locationId: string;
  locationCode: string;
  grnId: string;
  grnNo: string;
  grnLineId: string;
  skuId: string;
  skuCode: string;
  skuName: string;
  batchId: string | null;
  batchNo: string | null;
  expiresOn: string | null;
  qty: number;
  qtyDone: number;
  remaining: number;
  fromBinId: string;
  fromBinCode: string;
  suggestedBinId: string | null;
  suggestedBinCode: string | null;
  suggestions: PutawaySuggestion[];
  ruleId: string | null;
  assignedTo: string | null;
  assignedToName: string | null;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  ageing: boolean;
  version: number;
}

export interface PutawayTaskDetail extends PutawayTaskRow {
  lines: {
    id: string;
    toBinId: string;
    toBinCode: string;
    qty: number;
    overrideReason: string | null;
    forcedCapacity: boolean;
    executedAt: string;
    executedByName: string | null;
  }[];
}

export interface PutawayCompleteInput {
  lines: { toBinId: string; qty: number; overrideReason?: string }[];
  forceCapacity?: boolean;
  clientEventId?: string;
  note?: string;
}

export interface PutawayConditions {
  itemClass?: string;
  category?: string;
  skuId?: string;
  batchTracked?: boolean;
  expiryWithinDays?: number;
  minQty?: number;
  vendorPartyId?: string;
}

export interface PutawayRule {
  id: string;
  locationId: string;
  locationCode: string;
  priority: number;
  name: string;
  conditions: PutawayConditions;
  targetKind: PutawayTarget;
  targetZoneId: string | null;
  targetZoneCode: string | null;
  targetBinId: string | null;
  targetBinCode: string | null;
  isActive: boolean;
  version: number;
}

export interface UploadedFile {
  id: string;
  kind: 'photo' | 'document';
  contentType: string;
  sizeBytes: number;
  sha256: string;
}

// ---------------- Users & roles, opening stock (additions beyond Spec 2, pending sign-off)
export interface UserAssignment {
  id: string;
  roleCode: string;
  locationId: string | null;
  locationCode: string | null;
  isActive: boolean;
}
export interface WmsUser {
  userId: string;
  employeeCode: string;
  displayName: string;
  isActive: boolean;
  pinSet: boolean;
  assignments: UserAssignment[];
}
export interface UserInput {
  employeeCode: string;
  displayName: string;
  assignments: { roleCode: string; locationId: string | null }[];
}
export interface OpeningLine {
  skuCode: string;
  binCode?: string;
  batchNo?: string;
  expiresOn?: string;
  manufacturedOn?: string;
  state?: string;
  qty: number;
  unitCostPaise: string;
}
export interface OpeningInput {
  locationId: string;
  documentId: string;
  dryRun: boolean;
  forceCapacity?: boolean;
  lines: OpeningLine[];
}
export interface OpeningResult {
  postingId: string;
  replayed: boolean;
  lines: number;
  batchesCreated: number;
  dryRun?: boolean;
}

// ---------------------------------------------------------------- P6 hardware, devices, lookup
export type DeviceStatus =
  'pending_registration' | 'online' | 'offline' | 'token_expiring' | 'token_expired' | 'revoked';
export interface FloorDevice {
  id: string;
  locationId: string;
  label: string;
  stationId: string | null;
  stationCode: string | null;
  status: DeviceStatus;
  os: string | null;
  model: string | null;
  appVersion: string | null;
  batteryPct: number | null;
  pendingEvents: number;
  lastSeenAt: string | null;
  lastSyncAt: string | null;
  lastUserName: string | null;
  tokenExpiresAt: string | null;
  registrationExpiresAt: string | null;
  trusted: boolean;
  isCertified: boolean;
  revokedAt: string | null;
  revokeReason: string | null;
  version: number;
}
export interface RegistrationTicket {
  deviceId: string;
  label: string;
  registrationCode: string;
  registrationExpiresAt: string;
  qrPayload: string;
}
export interface Station {
  id: string;
  code: string;
  name: string;
  kind: 'packing' | 'receiving';
  zoneId: string | null;
  printerId: string | null;
  scaleId: string | null;
  status: 'active' | 'inactive';
  version: number;
}
export interface Printer {
  id: string;
  code: string | null;
  name: string;
  model: string | null;
  kind: 'thermal_4x6_zpl' | 'laser_a4';
  connection: string;
  address: string | null;
  status: 'active' | 'inactive' | 'faulty';
  lastPrintAt: string | null;
  version: number;
}
export interface Scale {
  id: string;
  code: string | null;
  name: string;
  model: string | null;
  connection: string;
  protocol: string;
  unit: 'g' | 'kg';
  toleranceG: number;
  status: 'active' | 'inactive' | 'faulty';
  version: number;
}
export interface LookupResult {
  kind: 'sku' | 'bin' | 'putaway_label' | 'grn' | 'expectation' | 'unknown';
  scan: {
    raw: string;
    symbology: string;
    gs1?: { gtin?: string; batch?: string; expiry?: string; serial?: string };
  };
  sku?: {
    id: string;
    code: string;
    name: string;
    uom: string;
    barcodeKind?: string;
    qtyPer?: number;
  };
  positions?: {
    bin: string | null;
    state: string;
    batchNo: string | null;
    expiresOn: string | null;
    qty: number;
  }[];
  bin?: {
    id: string;
    code: string;
    zone: string;
    status: string;
    capacityUnits: number | null;
    usedUnits: number;
  };
  contents?: { sku: string; name: string; state: string; batchNo: string | null; qty: number }[];
  task?: {
    id: string;
    labelNo: string;
    status: string;
    sku: string;
    qty: number;
    qtyDone: number;
    suggestedBin: string | null;
  };
  grn?: { id: string; grnNo: string; status: string; vendorName: string | null };
  expectation?: { id: string; expectationNo: string; referenceNo: string; status: string };
  recent?: {
    occurredAt: string;
    reason: string;
    sku: string;
    qty: number;
    fromBin: string | null;
    toBin: string | null;
  }[];
}

// ---------------------------------------------------------------- outbound I (P7-FE-01)

export type OutboundOrderStatus =
  | 'ready'
  | 'waved'
  | 'picking'
  | 'picked'
  | 'packing'
  | 'packed'
  | 'dispatched'
  | 'returned_to_oms'
  | 'cancelled';
export type StockCheck = 'ok' | 'at_risk' | 'not_reserved';
export type WaveStatus =
  'draft' | 'released' | 'picking' | 'picked' | 'packing' | 'complete' | 'cancelled';
export type WaveKind = 'single' | 'batch' | 'cluster' | 'transfer' | 'mixed';
export type PicklistKind = 'single' | 'batch' | 'cluster';
export type PicklistStatus = 'open' | 'assigned' | 'in_progress' | 'completed' | 'cancelled';
export type WavePickMode = 'auto' | 'single' | 'batch' | 'cluster';

/** GET /wms/outbound/ready row: an OMS order allocated to this warehouse. */
export interface ReadyOrderRow {
  id: string;
  orderId: string;
  orderNo: string | null;
  status: OutboundOrderStatus;
  locationId: string;
  locationCode: string;
  channelId: string | null;
  courierAccountId: string | null;
  courierMode: string | null;
  cutoffAt: string | null;
  priority: number;
  shipBy: string | null;
  minShelfLifeDays: number | null;
  lineCount: number;
  unitCount: number;
  lines: { orderLineId: string; skuId: string; skuCode: string; qty: number }[];
  waveId: string | null;
  waveNo: string | null;
  allocatedAt: string;
  hasShort: boolean;
  flaggedAt: string | null;
  flagReason: string | null;
  closedAt: string | null;
  closedReason: string | null;
  closedNote: string | null;
  version: number;
  cutoffMissed: boolean;
  stockCheck: StockCheck | null;
}

export interface ReadySummary {
  orders: number;
  units: number;
  ok: number;
  atRisk: number;
  notReserved: number;
  cutoffMissed: number;
}
export type ReadyList = ListResponse<ReadyOrderRow> & { summary: ReadySummary };

/** Wave rule conditions + outcome; ad-hoc criteria override the chosen rule's. */
export interface WaveCriteria {
  cutoffWithinHours?: number;
  courierAccountIds?: string[];
  channelIds?: string[];
  priorityOnly?: boolean;
  lineMode?: 'single' | 'multi' | 'any';
  pickMode?: WavePickMode;
  maxOrders?: number;
  maxLines?: number;
  clusterSize?: number;
  batchMaxOrders?: number;
}

export interface WaveRule {
  id: string;
  locationId: string;
  locationCode: string;
  name: string;
  priority: number;
  conditions: WaveCriteria;
  outcome: WaveCriteria;
  isActive: boolean;
  version: number;
}

export interface WaveRequest {
  locationId: string;
  ruleId?: string;
  criteria?: WaveCriteria;
  orderIds?: string[];
}

export interface WaveExcluded {
  orderId: string;
  orderNo: string | null;
  reason: 'not_reserved' | 'stock_short';
  skuId: string;
  skuCode: string | null;
  shortQty: number | null;
}

export interface WaveTotals {
  orders: number;
  lines: number;
  units: number;
  picklists: number;
  picklistsByKind: Partial<Record<PicklistKind, number>>;
}

/** POST /wms/waves/preview: what a wave would hold, nothing written. */
export interface WavePreview {
  locationId: string;
  ruleId: string | null;
  criteria: WaveCriteria;
  readyOrders: number;
  matched: number;
  cappedOut: number;
  kind: WaveKind | null;
  totals: WaveTotals;
  excluded: WaveExcluded[];
  picklists: {
    kind: PicklistKind;
    orderIds: string[];
    lineCount: number;
    units: number;
    bins: number;
  }[];
}

export interface WaveRow {
  id: string;
  waveNo: string;
  kind: WaveKind;
  status: WaveStatus;
  locationId: string;
  locationCode: string;
  ruleId: string | null;
  ruleName: string | null;
  criteria: WaveCriteria;
  orderCount: number;
  lineCount: number;
  unitCount: number;
  picklistCount: number;
  releasedAt: string | null;
  releasedByName: string | null;
  completedAt: string | null;
  cancelledReason: string | null;
  createdAt: string;
  createdByName: string | null;
  version: number;
}

export interface WaveDetail extends WaveRow {
  orders: {
    id: string;
    orderId: string;
    orderNo: string | null;
    status: OutboundOrderStatus;
    cutoffAt: string | null;
    courierAccountId: string | null;
    channelId: string | null;
    priority: number;
    lineCount: number;
    unitCount: number;
    hasShort: boolean;
    flagReason: string | null;
  }[];
  picklists: {
    id: string;
    picklistNo: string;
    kind: PicklistKind;
    status: PicklistStatus;
    orderCount: number;
    lineCount: number;
    unitCount: number;
    assignedTo: string | null;
    assignedToName: string | null;
    unitsPicked: number;
    unitsShort: number;
  }[];
}

export interface PicklistRow {
  id: string;
  picklistNo: string;
  kind: PicklistKind;
  status: PicklistStatus;
  locationId: string;
  locationCode: string;
  waveId: string;
  waveNo: string;
  assignedTo: string | null;
  assignedToName: string | null;
  toteCodes: string[] | null;
  orderCount: number;
  lineCount: number;
  unitCount: number;
  unitsPicked: number;
  unitsShort: number;
  binCount: number;
  startedAt: string | null;
  completedAt: string | null;
  binVisits: number | null;
  durationS: number | null;
  flaggedAt: string | null;
  flagReason: string | null;
  createdAt: string;
  version: number;
}

export interface PicklistLineRow {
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
  pickedAt: string | null;
  pickedByName: string | null;
}

export interface PicklistDetail extends PicklistRow {
  lines: PicklistLineRow[];
  totes: { id: string; code: string; status: string }[];
  next: {
    binId: string;
    binCode: string;
    zoneCode: string;
    lineIds: string[];
    remaining: number;
  } | null;
}

/** Count task as listed (P7 short-pick counts; the full P9 shape). */
export type CountTaskRow = CountTask;

// ---------------------------------------------------------------- P8: outbound II (packing, unpack, manifests, dispatch)

export type PackageStatus = 'open' | 'closed' | 'manifested' | 'dispatched' | 'unpacked';
export type WeightSource = 'scale' | 'manual';
export type WeightStatus = 'pending' | 'ok' | 'out_of_tolerance' | 'overridden' | 'unchecked';
export type ManifestStatus = 'open' | 'closed' | 'dispatched';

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

/** GET /wms/packages/:id (list rows carry `items: []`). */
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
  status: PackageStatus;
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

/** GET /wms/pack-queue row. */
export interface PackQueueRow {
  id: string;
  orderId: string;
  orderNo: string | null;
  locationId: string;
  locationCode: string;
  status: string;
  courierAccountId: string | null;
  channelId: string | null;
  cutoffAt: string | null;
  cutoffMissed: boolean;
  priority: number;
  waveId: string | null;
  waveNo: string | null;
  lineCount: number;
  unitsPicked: number;
  unitsPacked: number;
  unitsToPack: number;
  packageCount: number;
  openPackageId: string | null;
  toteCodes: string[];
  hasBundle: boolean;
  flaggedAt: string | null;
  flagReason: string | null;
  updatedAt: string;
}
export type PackQueueList = ListResponse<PackQueueRow> & {
  summary: { orders: number; units: number; pastCutoff: number; packing: number };
};

export interface PackBox {
  id: string;
  code: string;
  name: string;
  lengthMm: number;
  widthMm: number;
  heightMm: number;
  tareG: number;
  maxWeightG: number | null;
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
  batches: {
    batchId: string | null;
    batchNo: string | null;
    expiresOn: string | null;
    picked: number;
    packed: number;
    remaining: number;
  }[];
}

/** GET /wms/pack-queue/:orderId: everything the desk packer needs for one order. */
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
  boxes: PackBox[];
  settings: { weightTolerancePct: number; minToleranceG: number; photoRequired: boolean };
  complete: boolean;
}

export interface PackItemResult {
  package: PackageDetail;
  added: {
    itemId: string;
    orderLineId: string;
    skuId: string;
    batchId: string | null;
    qty: number;
  }[];
  remaining: number;
  warnings: string[];
}
export interface LabelResult {
  package: PackageDetail;
  awb: string;
  shipmentId: string;
  zpl: string;
  pdfBase64: string;
  labelFileId: string;
  invoiceFileId: string;
  reprint: string[];
}
export interface CloseResult {
  package: PackageDetail;
  orderStatus: string;
  orderPacked: boolean;
  postingId: string;
}
export interface UnpackResult {
  package: PackageDetail;
  outcome: 'restock' | 'repack' | 'discarded_open';
  postingId: string | null;
}

export interface PutBackOrder {
  outboundOrderId: string;
  orderId: string;
  orderNo: string | null;
  status: string;
  flagReason: string | null;
  units: number;
  positions: {
    skuId: string;
    skuCode: string;
    batchId: string | null;
    batchNo: string | null;
    binId: string;
    binCode: string;
    qty: number;
  }[];
}
export interface UnpackQueue {
  packages: PackageDetail[];
  putBack: PutBackOrder[];
}

export interface WeightFlag {
  skuId: string;
  skuCode: string;
  skuName: string;
  weightG: number | null;
  flaggedAt: string;
  overrides: number;
}

export interface ManifestRow {
  id: string;
  manifestNo: string;
  omsManifestId: string | null;
  locationId: string;
  locationCode: string;
  courierAccountId: string;
  status: ManifestStatus;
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
export interface ManifestDetail extends ManifestRow {
  packages: {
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
  }[];
  pending: {
    id: string;
    ref: string;
    awb: string | null;
    orderId: string;
    orderNo: string | null;
    packageNo: number;
    packageCount: number;
    closedAt: string | null;
  }[];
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
export interface DispatchScanResult {
  manifest: ManifestRow;
  package: { id: string; ref: string; awb: string | null; orderId: string };
  duplicate: boolean;
}
export interface SignatureResult {
  manifest: ManifestDetail;
  postingId: string;
  dispatchedPackages: number;
  dispatchedOrders: number;
}
export interface DispatchLogRow {
  manifestId: string;
  manifestNo: string;
  locationCode: string;
  courierAccountId: string;
  packageCount: number;
  orderCount: number;
  units: number;
  closedAt: string | null;
  dispatchedAt: string | null;
  courierRepName: string | null;
  vehicleNo: string | null;
  signatureFileId: string | null;
  exceptionCount: number;
  exceptionsAcceptedByName: string | null;
}

// ---------------------------------------------------------------- P9: returns, counts, transfers, kitting
// Mirrors the P9 enums in @oms/shared-types (wms.ts), which platform-web does not depend on.

export const RETURN_GRADES = ['A', 'B', 'C', 'D', 'E'] as const;
export type ReturnGrade = (typeof RETURN_GRADES)[number];
export const RETURN_DISPOSITIONS = [
  'restock',
  'refurbish',
  'damaged',
  'claim',
  'quarantine',
] as const;
export type ReturnDisposition = (typeof RETURN_DISPOSITIONS)[number];
export type ReturnSourceKind = 'return' | 'rto' | 'unexpected';
export type ExpectedReturnStatus = 'expected' | 'received' | 'cancelled';
export type ReturnReceiptStatus = 'open' | 'received' | 'graded' | 'cancelled';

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
  status: ExpectedReturnStatus;
  receiptId: string | null;
  receiptNo: string | null;
  lines: ReturnLineRef[];
  unitCount: number;
  ageDays: number;
  createdAt: string;
}

export type BinRef = { binId: string; binCode: string } | null;

export interface ReturnReceipt {
  id: string;
  receiptNo: string;
  locationId: string;
  locationCode: string;
  sourceKind: ReturnSourceKind;
  expectedReturnId: string | null;
  omsReturnId: string | null;
  omsShipmentId: string | null;
  orderId: string | null;
  awb: string | null;
  status: ReturnReceiptStatus;
  exception: boolean;
  exceptionReason: string | null;
  itemCount: number;
  unitCount: number;
  gradedCount: number;
  receivedBy: string | null;
  receivedByName: string | null;
  receivedAt: string | null;
  gradedAt: string | null;
  notes: string | null;
  createdAt: string;
  version: number;
}

export interface ReturnItem {
  id: string;
  orderLineId: string | null;
  skuId: string;
  skuCode: string;
  skuName: string;
  batchId: string | null;
  batchNo: string | null;
  qty: number;
  missing: boolean;
  unexpected: boolean;
  grade: ReturnGrade | null;
  disposition: ReturnDisposition | null;
  reasonCode: string | null;
  photoFileIds: string[];
  toBinId: string | null;
  toBinCode: string | null;
  suggestedBinId: string | null;
  suggestedBinCode: string | null;
  /** Stripped by the server without wms.valuation.read. */
  unitCostPaise?: string | null;
  note: string | null;
  gradedBy: string | null;
  gradedByName: string | null;
  gradedAt: string | null;
}

export interface ReturnReceiptDetail extends ReturnReceipt {
  expectedLines: ReturnLineRef[];
  items: ReturnItem[];
  suggestions: { returns: BinRef; refurbish: BinRef; damaged: BinRef; quarantine: BinRef };
}

export interface ReturnItemRow extends ReturnItem {
  receiptId: string;
  receiptNo: string;
  receiptStatus: ReturnReceiptStatus;
  sourceKind: ReturnSourceKind;
  awb: string | null;
  orderId: string | null;
  locationCode: string;
  receivedAt: string | null;
}

export interface ReturnLookup {
  expected: ExpectedReturn | null;
  receipt: ReturnReceipt | null;
}

export interface StartReturnInput {
  locationId: string;
  expectedReturnId?: string;
  code?: string;
  sourceKind?: ReturnSourceKind;
  awb?: string;
  orderId?: string;
  notes?: string;
  clientEventId?: string;
}

export interface ReturnItemInput {
  skuId?: string;
  barcode?: string;
  qty: number;
  batchId?: string;
  batchNo?: string;
  expiresOn?: string;
  orderLineId?: string;
  reasonCode?: string;
  missing?: boolean;
  note?: string;
}

export interface GradeItemInput {
  itemId: string;
  grade: ReturnGrade;
  reasonCode?: string;
  photoFileIds?: string[];
  toBinId?: string;
  note?: string;
}

// ---- counts

export type CountPlanStatus = 'active' | 'paused' | 'archived';
export const COUNT_FREQUENCIES = ['once', 'daily', 'weekly', 'monthly'] as const;
export type CountFrequency = (typeof COUNT_FREQUENCIES)[number];
export type CountTaskStatus = 'open' | 'in_progress' | 'submitted' | 'completed' | 'cancelled';
export type CountLineStatus = 'match' | 'recount' | 'pending_approval' | 'posted' | 'rejected';

export interface CountPlanScope {
  zoneIds?: string[];
  binIds?: string[];
  skuIds?: string[];
  abcClasses?: ('A' | 'B' | 'C')[];
  onlyWithStock?: boolean;
  notCountedForDays?: number;
}

export interface CountPlanSchedule {
  frequency: CountFrequency;
  dayOfWeek?: number;
  dayOfMonth?: number;
}

export interface CountPlan {
  id: string;
  planNo: string;
  locationId: string;
  locationCode: string;
  name: string;
  scope: CountPlanScope;
  schedule: CountPlanSchedule;
  blind: boolean;
  tolerancePct: number;
  status: CountPlanStatus;
  lastGeneratedAt: string | null;
  nextRunOn: string | null;
  openTasks: number;
  createdAt: string;
  version: number;
}

export interface CountAccuracy {
  binsCounted: number;
  binsZeroVariance: number;
  accuracyPct: number | null;
  linesWithVariance: number;
  netVarianceQty: number;
  pendingApprovals: number;
  byZone: {
    zoneCode: string;
    binsCounted: number;
    binsZeroVariance: number;
    accuracyPct: number | null;
  }[];
}

export interface CountPlanDetail extends CountPlan {
  taskCounts: Partial<Record<CountTaskStatus, number>>;
  accuracy: CountAccuracy;
}

export interface CountPlanInput {
  locationId?: string;
  name?: string;
  scope?: CountPlanScope;
  schedule?: CountPlanSchedule;
  blind?: boolean;
  tolerancePct?: number;
  status?: CountPlanStatus;
  version?: number;
}

export interface CountTask {
  id: string;
  taskNo: string;
  locationId: string;
  locationCode: string;
  binId: string;
  binCode: string;
  zoneCode: string;
  planId: string | null;
  planNo: string | null;
  planName: string | null;
  source: 'short_pick' | 'manual' | 'plan';
  sourceRef: string | null;
  reasonCode: string | null;
  status: CountTaskStatus;
  blind: boolean;
  tolerancePct: number;
  assignedTo: string | null;
  assignedToName: string | null;
  countedBy: string | null;
  countedByName: string | null;
  recountOf: string | null;
  recountOfNo: string | null;
  recountTaskId: string | null;
  startedAt: string | null;
  submittedAt: string | null;
  completedAt: string | null;
  varianceLines: number;
  zeroVariance: boolean | null;
  note: string | null;
  createdAt: string;
  version: number;
}

export interface CountLine {
  id: string;
  skuId: string;
  skuCode: string;
  skuName: string;
  batchId: string | null;
  batchNo: string | null;
  expectedQty: number | null;
  countedQty: number;
  varianceQty: number | null;
  variancePct: number | null;
  varianceValuePaise?: string;
  status: CountLineStatus;
  approvalLevel: 'supervisor' | 'manager' | 'owner' | null;
  approvedBy: string | null;
  approvedByName: string | null;
  approvedAt: string | null;
  adjustmentId: string | null;
  adjustmentNo: string | null;
  note: string | null;
  countedAt: string | null;
}

export interface CountExpected {
  skuId: string;
  skuCode: string;
  skuName: string;
  batchId: string | null;
  batchNo: string | null;
  expectedQty: number | null;
}

export interface CountTaskDetail extends CountTask {
  expectedHidden: boolean;
  expected: CountExpected[];
  lines: CountLine[];
}

export interface CountSubmitInput {
  lines: { skuId: string; batchId?: string; batchNo?: string; countedQty: number }[];
  emptyBin?: boolean;
  occurredAt?: string;
  clientEventId?: string;
  note?: string;
}

export interface VarianceRow extends CountLine {
  taskId: string;
  taskNo: string;
  binCode: string;
  locationId: string;
  locationCode: string;
  countedByName: string | null;
  canApprove: boolean;
  refusal: string | null;
}

// ---- transfers

export type TransferStatus =
  | 'draft'
  | 'approved'
  | 'picking'
  | 'dispatched'
  | 'in_transit'
  | 'received'
  | 'closed'
  | 'disputed'
  | 'cancelled';
export type TransferResolution = 'lost_in_transit' | 'found_at_destination';

export interface Transfer {
  id: string;
  stnNo: string;
  fromLocationId: string;
  fromLocationCode: string;
  toLocationId: string;
  toLocationCode: string;
  toLocationKind: 'warehouse' | 'owned_not_controlled';
  status: TransferStatus;
  expectedDays: number;
  expectedArrivalOn: string | null;
  valuePaise?: string;
  approvalRequired: boolean;
  approvedBy: string | null;
  approvedByName: string | null;
  approvedAt: string | null;
  challanNo: string | null;
  challanFileId: string | null;
  ewayBillNo: string | null;
  vehicleNo: string | null;
  transporterName: string | null;
  dispatchedAt: string | null;
  receivedAt: string | null;
  grnId: string | null;
  grnNo: string | null;
  lineCount: number;
  unitCount: number;
  dispatchedUnits: number;
  receivedUnits: number;
  discrepancyUnits: number;
  overdue: boolean;
  inTransitAlertAt: string | null;
  disputeReason: string | null;
  disputeNote: string | null;
  resolution: TransferResolution | null;
  resolvedAt: string | null;
  notes: string | null;
  createdAt: string;
  createdByName: string | null;
  version: number;
}

export interface TransferLine {
  id: string;
  skuId: string;
  skuCode: string;
  skuName: string;
  batchId: string | null;
  batchNo: string | null;
  qty: number;
  dispatchedQty: number;
  receivedQty: number;
  unitCostPaise?: string | null;
  picks: {
    id: string;
    binId: string;
    binCode: string;
    batchId: string | null;
    batchNo: string | null;
    expiresOn: string | null;
    qty: number;
    receivedQty: number;
  }[];
}

export interface TransferDetail extends Transfer {
  lines: TransferLine[];
  history: {
    action: string;
    actorName: string | null;
    occurredAt: string;
    reason: string | null;
  }[];
}

export interface TransferInput {
  fromLocationId: string;
  toLocationId: string;
  expectedDays?: number;
  notes?: string;
  lines: { skuId: string; batchId?: string; qty: number }[];
}

// ---- kitting

export type KittingKind = 'build' | 'break';
export type KittingStatus = 'draft' | 'completed' | 'cancelled';

export interface KittingOrder {
  id: string;
  orderNo: string;
  locationId: string;
  locationCode: string;
  kind: KittingKind;
  bundleSkuId: string;
  bundleSkuCode: string;
  bundleSkuName: string;
  qty: number;
  outputBinId: string | null;
  outputBinCode: string | null;
  sourceBinId: string | null;
  sourceBinCode: string | null;
  outputBatchId: string | null;
  outputBatchNo: string | null;
  outputExpiresOn: string | null;
  labourCostPaise?: string;
  unitCostPaise?: string | null;
  totalCostPaise?: string | null;
  status: KittingStatus;
  executedBy: string | null;
  executedByName: string | null;
  executedAt: string | null;
  note: string | null;
  createdAt: string;
  version: number;
}

export interface KittingDetail extends KittingOrder {
  components: {
    skuId: string;
    skuCode: string;
    skuName: string;
    perKit: number;
    requiredQty: number;
    availableQty: number;
    short: boolean;
  }[];
  lines: {
    id: string | null;
    componentSkuId: string;
    skuCode: string;
    batchId: string | null;
    batchNo: string | null;
    expiresOn: string | null;
    fromBinId: string | null;
    fromBinCode: string | null;
    toBinId: string | null;
    toBinCode: string | null;
    qty: number;
    unitCostPaise?: string | null;
  }[];
}

export interface KittingBundle {
  bundleSkuId: string;
  code: string;
  name: string;
  components: { skuId: string; code: string; name: string; qty: number }[];
  buildable: number;
  onHand: number;
}

export interface KittingInput {
  locationId: string;
  kind: KittingKind;
  bundleSkuId: string;
  qty: number;
  outputBinId: string;
  sourceBinId?: string;
  labourCostPaise?: string;
  note?: string;
}
