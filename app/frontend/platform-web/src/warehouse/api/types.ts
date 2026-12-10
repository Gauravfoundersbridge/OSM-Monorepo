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
}
