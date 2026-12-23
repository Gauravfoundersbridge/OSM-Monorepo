/**
 * Warehouse Management (WMS) shared contracts — P1-BE-08.
 * Source: D2C OS Spec 2 (WMS), mapped in task.md §5 (stock model), §9 (events), §12 (roles).
 * Values marked "proposed" in task.md are included so code can reference them; they still
 * need owner approval before they are used in postings (see task.md D-11, D-15).
 */

/** Stock states (`inventory_items.state`, task.md §5.1). Only `available` is sellable. */
export const WMS_STOCK_STATES = [
  'received',
  'qc_hold',
  'available',
  'reserved',
  'picked',
  'packed',
  'dispatched',
  'returned',
  'damaged',
  'scrapped',
] as const;
export type WmsStockState = (typeof WMS_STOCK_STATES)[number];

/** Ledger reason codes (task.md §5.2): spec list + proposed additions. */
export const WMS_LEDGER_REASONS = [
  'receipt',
  'putaway',
  'pick',
  'pack',
  'dispatch',
  'return_receipt',
  'grade',
  'adjust_count',
  'adjust_damage',
  'adjust_found',
  'transfer_out',
  'transfer_in',
  'kit_build',
  'kit_break',
  'scrap',
  // proposed (D-11, D-15 and §5.2)
  'opening_balance',
  'reserve',
  'unreserve',
  'unpack',
  'move',
  'replenish',
  'qc_accept',
  'qc_reject',
] as const;
export type WmsLedgerReason = (typeof WMS_LEDGER_REASONS)[number];

/** Ledger document kinds (task.md §5.3): spec list + proposed additions. */
export const WMS_DOCUMENT_KINDS = [
  'grn',
  'picklist',
  'package',
  'manifest',
  'count',
  'adjustment',
  'stn',
  'return_receipt',
  'kitting_order',
  // proposed
  'stock_import',
  'move_task',
  'replenishment_task',
  'putaway_task',
  'reservation',
] as const;
export type WmsDocumentKind = (typeof WMS_DOCUMENT_KINDS)[number];

export const WMS_LOCATION_KINDS = ['warehouse', 'owned_not_controlled', 'in_transit'] as const;
export type WmsLocationKind = (typeof WMS_LOCATION_KINDS)[number];

export const WMS_ZONE_KINDS = [
  'receiving',
  'qc',
  'bulk',
  'pick',
  'packing',
  'staging',
  'returns',
  'quarantine',
  'damaged',
] as const;
export type WmsZoneKind = (typeof WMS_ZONE_KINDS)[number];

export const WMS_BIN_STATUSES = ['active', 'blocked', 'full'] as const;
export type WmsBinStatus = (typeof WMS_BIN_STATUSES)[number];

export const WMS_APPROVAL_STATUSES = ['pending', 'approved', 'rejected'] as const;
export type WmsApprovalStatus = (typeof WMS_APPROVAL_STATUSES)[number];

/** Permission codes (spec §14, task.md §12). */
export const WMS_PERMISSIONS = [
  'wms.read',
  'wms.setup.manage',
  'wms.inbound.receive',
  'wms.inbound.qc',
  'wms.inbound.post_grn',
  'wms.putaway.execute',
  'wms.stock.adjust',
  'wms.stock.approve_adjustment',
  'wms.stock.hold',
  'wms.stock.move',
  'wms.batches.block',
  'wms.waves.manage',
  'wms.picking.execute',
  'wms.picking.assign',
  'wms.packing.execute',
  'wms.packing.override_weight',
  'wms.packing.unpack',
  'wms.dispatch.scan',
  'wms.dispatch.close',
  'wms.returns.receive',
  'wms.returns.grade',
  'wms.counts.manage',
  'wms.counts.execute',
  'wms.counts.approve',
  'wms.transfers.create',
  'wms.transfers.approve',
  'wms.transfers.dispatch',
  'wms.transfers.receive',
  'wms.kitting.execute',
  'wms.valuation.read',
  'wms.devices.supervisor_override',
  'wms.reports.read',
] as const;
export type WmsPermission = (typeof WMS_PERMISSIONS)[number];

/** Roles (spec §2, plus Owner per D-18). */
export const WMS_ROLES = [
  'warehouse_manager',
  'supervisor',
  'floor',
  'qc',
  'ops_head',
  'finance',
  'admin',
  'owner',
] as const;
export type WmsRole = (typeof WMS_ROLES)[number];

/** Default role → permission map (task.md §12, proposed; owner to confirm). */
export const WMS_ROLE_PERMISSIONS: Record<WmsRole, readonly WmsPermission[]> = {
  warehouse_manager: [
    'wms.read',
    'wms.setup.manage',
    'wms.inbound.receive',
    'wms.putaway.execute',
    'wms.inbound.qc',
    'wms.inbound.post_grn',
    'wms.stock.adjust',
    'wms.stock.move',
    'wms.stock.hold',
    'wms.stock.approve_adjustment',
    'wms.batches.block',
    'wms.waves.manage',
    'wms.picking.assign',
    'wms.picking.execute',
    'wms.packing.execute',
    'wms.dispatch.scan',
    'wms.packing.override_weight',
    'wms.devices.supervisor_override',
    'wms.dispatch.close',
    'wms.packing.unpack',
    'wms.returns.receive',
    'wms.returns.grade',
    'wms.counts.manage',
    'wms.counts.execute',
    'wms.counts.approve',
    'wms.transfers.create',
    'wms.transfers.approve',
    'wms.transfers.dispatch',
    'wms.transfers.receive',
    'wms.kitting.execute',
    'wms.reports.read',
  ],
  supervisor: [
    'wms.read',
    'wms.inbound.receive',
    'wms.putaway.execute',
    'wms.inbound.post_grn',
    'wms.stock.adjust',
    'wms.stock.move',
    'wms.stock.hold',
    'wms.waves.manage',
    'wms.picking.assign',
    'wms.picking.execute',
    'wms.packing.execute',
    'wms.dispatch.scan',
    'wms.packing.override_weight',
    'wms.devices.supervisor_override',
    'wms.dispatch.close',
    'wms.packing.unpack',
    'wms.returns.receive',
    'wms.returns.grade',
    'wms.counts.manage',
    'wms.counts.execute',
    'wms.counts.approve',
    'wms.transfers.dispatch',
    'wms.transfers.receive',
    'wms.kitting.execute',
    'wms.reports.read',
  ],
  floor: [
    'wms.read',
    'wms.inbound.receive',
    'wms.putaway.execute',
    'wms.stock.move',
    'wms.picking.execute',
    'wms.packing.execute',
    'wms.dispatch.scan',
    'wms.returns.receive',
    'wms.returns.grade',
    'wms.counts.execute',
    'wms.kitting.execute',
  ],
  qc: [
    'wms.read',
    'wms.inbound.qc',
    'wms.stock.hold',
    'wms.batches.block',
    'wms.returns.grade',
    'wms.reports.read',
  ],
  ops_head: ['wms.read', 'wms.setup.manage', 'wms.valuation.read', 'wms.reports.read'],
  finance: ['wms.read', 'wms.valuation.read', 'wms.reports.read'],
  admin: ['wms.read', 'wms.setup.manage'],
  owner: [
    'wms.read',
    'wms.setup.manage',
    'wms.stock.adjust',
    'wms.stock.move',
    'wms.stock.hold',
    'wms.stock.approve_adjustment',
    'wms.batches.block',
    'wms.counts.manage',
    'wms.counts.execute',
    'wms.counts.approve',
    'wms.transfers.create',
    'wms.transfers.approve',
    'wms.transfers.dispatch',
    'wms.transfers.receive',
    'wms.valuation.read',
    'wms.reports.read',
  ],
};

/** Machine error codes carried at the start of `exceptionMessage` (P1-BE-04). */
export const WMS_ERROR_CODES = {
  DUPLICATE_CODE: 409,
  INSUFFICIENT_AVAILABLE: 409,
  VERSION_CONFLICT: 409,
  BIN_HAS_STOCK: 409,
  CAPACITY_EXCEEDED: 422,
  MIXED_SKU_NOT_ALLOWED: 422,
  BATCH_REQUIRED: 422,
  EXPIRY_REQUIRED: 422,
  BIN_BLOCKED: 422,
  // P4: inventory operations
  ITEM_CLASS_NOT_ALLOWED: 422,
  INVALID_STATUS: 409,
  APPROVAL_LIMIT_EXCEEDED: 403,
  SELF_APPROVAL: 403,
  HOLD_EXISTS: 409,
  // P5: inbound
  EXCESS_APPROVAL_REQUIRED: 422,
  OVERRIDE_REASON_REQUIRED: 422,
  QC_INCOMPLETE: 409,
  // P6: devices and the floor app
  DEVICE_UNKNOWN: 401,
  DEVICE_REVOKED: 403,
  DEVICE_TOKEN_EXPIRED: 401,
  REGISTRATION_CODE_INVALID: 401,
  PIN_INVALID: 401,
  PIN_LOCKED: 423,
  PIN_NOT_SET: 403,
  SESSION_INVALID: 401,
  SESSION_IDLE_LOCKED: 401,
  TASK_CLAIMED: 409,
  SYNC_REQUIRED: 409,
  // P7: outbound I (ready list, waves, picking)
  WRONG_BIN: 422,
  WRONG_SKU: 422,
  WRONG_BATCH: 422,
  ORDER_NOT_READY: 409,
  TOTE_IN_USE: 409,
  // P8: outbound II (packing, unpack, manifests, dispatch)
  OVER_PACK: 422,
  BUNDLE_INCOMPLETE: 422,
  WEIGHT_OUT_OF_TOLERANCE: 422,
  PHOTO_REQUIRED: 422,
  LABEL_REQUIRED: 422,
  AWB_MISMATCH: 422,
  WRONG_COURIER: 422,
  MANIFEST_EXCEPTIONS: 422,
  ALREADY_MANIFESTED: 409,
  // P9: returns, counts, transfers, kitting
  GRADE_REQUIRED: 422,
  RECOUNT_SAME_USER: 409,
  TRANSFER_APPROVAL_REQUIRED: 403,
  COMPONENTS_SHORT: 409,
} as const;
export type WmsErrorCode = keyof typeof WMS_ERROR_CODES;

/** Events WMS publishes (task.md §9). Phase 1 defines the envelope; payloads grow per phase. */
export type WmsEventType =
  | 'wms.stock.changed'
  | 'wms.stock.reserved'
  | 'wms.stock.released'
  | 'wms.stock.adjusted'
  | 'wms.stock.moved'
  | 'wms.batch.blocked'
  | 'wms.batch.recalled'
  | 'wms.batch.unblocked'
  | 'wms.batch.expired'
  | 'wms.hold.placed'
  | 'wms.hold.released'
  | 'wms.grn.created'
  | 'wms.grn.qc_completed'
  | 'wms.grn.posted'
  | 'wms.grn.cancelled'
  | 'wms.grn.debit_note_requested'
  | 'wms.expectation.created'
  | 'wms.expectation.closed'
  | 'wms.putaway.completed'
  | 'wms.device.registered'
  | 'wms.device.revoked'
  | 'wms.wave.created'
  | 'wms.wave.released'
  | 'wms.wave.cancelled'
  | 'wms.picklist.created'
  | 'wms.picklist.completed'
  | 'wms.picklist.short_pick'
  | 'wms.outbound.returned_to_oms'
  | 'wms.count_task.created'
  | 'wms.package.packed'
  | 'wms.package.unpacked'
  | 'wms.package.dispatch_exception'
  | 'wms.manifest.scanned'
  | 'wms.manifest.closed'
  | 'wms.dispatch.completed'
  | 'wms.sku.weight_flagged'
  | 'wms.return.expected'
  | 'wms.return.received'
  | 'wms.rto.received'
  | 'wms.return.graded'
  | 'wms.count.posted'
  | 'wms.count_task.submitted'
  | 'wms.transfer.approved'
  | 'wms.transfer.dispatched'
  | 'wms.transfer.received'
  | 'wms.transfer.disputed'
  | 'wms.transfer.resolved'
  | 'wms.transfer.in_transit_alert'
  | 'wms.kitting.completed'
  | 'wms.system.ping';

export interface WmsEventEnvelope<TPayload = Record<string, unknown>> {
  eventId: string;
  eventType: WmsEventType;
  organisationId: string;
  aggregateKind: string;
  aggregateId: string;
  occurredAt: string;
  payload: TPayload;
}

/** Standard paginated list response (P1-BE-03). */
export interface WmsListResponse<T> {
  data: T[];
  meta: { page: number; page_size: number; total: number };
}

/**
 * OMS ↔ WMS inventory contract (task.md P3-BE-10). order-management-service calls these over
 * HTTP with its service token; the typed client on the OMS side is to be agreed with its owner.
 */
export interface WmsAvailability {
  skuId: string;
  skuCode: string;
  locationId: string;
  locationCode: string;
  sellableAvailable: number;
  reservedUnpinned: number;
  reservedPinned: number;
  /** sellable available − unpinned reservations, floored at 0 */
  availableToPromise: number;
  negativeRisk: boolean;
}

/** GET /wms/inventory/available?sku_ids=a,b&location_id= */
export interface WmsInventoryQuery {
  available(skuIds: string[], locationId?: string): Promise<WmsAvailability[]>;
}

export interface WmsReserveRequest {
  locationId: string;
  skuId: string;
  qty: number;
  ownerKind: 'order_line' | 'transfer_line' | 'kitting';
  ownerId: string;
  /** ISO time; defaults to the warehouse's reservation expiry (24 h). */
  expiresAt?: string;
}

export interface WmsReservation {
  id: string;
  locationId: string;
  skuId: string;
  binId: string | null;
  batchId: string | null;
  qty: number;
  pickedQty: number;
  ownerKind: WmsReserveRequest['ownerKind'];
  ownerId: string;
  status: 'active' | 'picked' | 'released' | 'expired' | 'consumed';
  expiresAt: string | null;
}

/**
 * POST /wms/reservations (idempotent per owner + SKU; 409 INSUFFICIENT_AVAILABLE when short),
 * POST /wms/reservations/:id/release { reason }.
 */
export interface WmsInventoryCommand {
  reserve(request: WmsReserveRequest): Promise<WmsReservation[]>;
  release(reservationId: string, reason: string): Promise<WmsReservation>;
}

// ---------------------------------------------------------------- P4: inventory operations

/** Holds remove stock from available without changing its state (task.md §7.5). */
export const WMS_HOLD_SCOPES = ['bin', 'batch', 'sku', 'item'] as const;
export type WmsHoldScope = (typeof WMS_HOLD_SCOPES)[number];

/** Adjustment kinds and lifecycle (task.md §6.4, §7.5). */
export const WMS_ADJUSTMENT_KINDS = ['count', 'damage', 'found', 'scrap', 'correction'] as const;
export type WmsAdjustmentKind = (typeof WMS_ADJUSTMENT_KINDS)[number];

export const WMS_ADJUSTMENT_STATUSES = [
  'draft',
  'pending_approval',
  'approved',
  'posted',
  'rejected',
  'cancelled',
] as const;
export type WmsAdjustmentStatus = (typeof WMS_ADJUSTMENT_STATUSES)[number];

/** Who must approve an adjustment, from its value against the warehouse thresholds. */
export type WmsApprovalLevel = 'none' | 'manager' | 'owner';

/** Move and replenishment tasks share one table (task.md §6.4 move_tasks). */
export const WMS_MOVE_TASK_KINDS = ['move', 'replenishment'] as const;
export type WmsMoveTaskKind = (typeof WMS_MOVE_TASK_KINDS)[number];
/** `returns` (P9): a grade-A return restocked in the returns zone, waiting for put-away. */
export const WMS_MOVE_TASK_SOURCES = [
  'manual',
  'min_max',
  'wave_shortfall',
  'quarantine',
  'returns',
] as const;
export type WmsMoveTaskSource = (typeof WMS_MOVE_TASK_SOURCES)[number];
export const WMS_MOVE_TASK_STATUSES = ['open', 'in_progress', 'done', 'cancelled'] as const;
export type WmsMoveTaskStatus = (typeof WMS_MOVE_TASK_STATUSES)[number];

/** Batch control actions (PATCH /wms/batches/:id). */
export const WMS_BATCH_ACTIONS = ['block', 'recall', 'unblock'] as const;
export type WmsBatchAction = (typeof WMS_BATCH_ACTIONS)[number];

/** `wms.stock.adjusted` payload (consumer: Books). */
export interface WmsStockAdjustedPayload {
  adjustmentId: string;
  adjustmentNo: string;
  locationId: string;
  kind: WmsAdjustmentKind;
  reasonCode: string;
  postingId: string;
  lines: {
    skuId: string;
    binId: string | null;
    batchId: string | null;
    state: WmsStockState;
    qtyDelta: number;
    unitCostPaise: string;
  }[];
}

/** `wms.stock.moved` payload (consumer: Reports). */
export interface WmsStockMovedPayload {
  taskId: string;
  taskNo: string;
  kind: WmsMoveTaskKind;
  locationId: string;
  skuId: string;
  batchId: string | null;
  fromBinId: string;
  toBinId: string;
  qty: number;
  postingId: string;
}

/** `wms.batch.*` payload (consumer: OMS listing hold). */
export interface WmsBatchStatusPayload {
  batchId: string;
  batchNo: string;
  skuId: string;
  status: 'active' | 'expired' | 'recalled' | 'blocked';
  previousStatus: string;
  reasonCode: string | null;
  locationIds: string[];
}

// ---------------------------------------------------------------- P5: inbound

/** Inbound document kinds (task.md §6.4 inbound_expectations.kind / grns.kind). */
export const WMS_INBOUND_KINDS = ['po', 'asn', 'transfer', 'return', 'blind'] as const;
export type WmsInboundKind = (typeof WMS_INBOUND_KINDS)[number];

export const WMS_EXPECTATION_STATUSES = [
  'expected',
  'overdue',
  'partially_received',
  'received',
  'closed',
  'cancelled',
] as const;
export type WmsExpectationStatus = (typeof WMS_EXPECTATION_STATUSES)[number];

/**
 * GRN lifecycle (task.md P5-BE-02). Stock is booked to the ledger when counting ends
 * (`received` / `qc_hold`); `post` commits the receipt for Books and creates put-away tasks
 * (`putaway_pending`); the GRN is `posted` once every task is put away.
 */
export const WMS_GRN_STATUSES = [
  'open',
  'counting',
  'qc_pending',
  'qc_done',
  'putaway_pending',
  'posted',
  'cancelled',
] as const;
export type WmsGrnStatus = (typeof WMS_GRN_STATUSES)[number];

export const WMS_QC_STATUSES = ['not_required', 'pending', 'passed', 'failed', 'partial'] as const;
export type WmsQcStatus = (typeof WMS_QC_STATUSES)[number];

export const WMS_PUTAWAY_TARGETS = [
  'fixed_bin',
  'same_sku_bin',
  'zone',
  'nearest_empty',
  'bulk_or_pick',
] as const;
export type WmsPutawayTarget = (typeof WMS_PUTAWAY_TARGETS)[number];

export const WMS_PUTAWAY_TASK_STATUSES = [
  'open',
  'in_progress',
  'done',
  'exception',
  'cancelled',
] as const;
export type WmsPutawayTaskStatus = (typeof WMS_PUTAWAY_TASK_STATUSES)[number];

/** Put-away rule conditions; every set condition must match (task.md §7.6). */
export interface WmsPutawayConditions {
  itemClass?: string;
  category?: string;
  skuId?: string;
  batchTracked?: boolean;
  /** Matches when the batch expires within this many days. */
  expiryWithinDays?: number;
  /** Matches when the received quantity is at least this many units. */
  minQty?: number;
  vendorPartyId?: string;
}

/** `wms.grn.posted` payload (consumer: Books — GRNI accrual, three-way match). */
export interface WmsGrnPostedPayload {
  grnId: string;
  grnNo: string;
  locationId: string;
  kind: WmsInboundKind;
  isBlind: boolean;
  expectationId: string | null;
  referenceNo: string | null;
  vendorPartyId: string | null;
  vendorName: string | null;
  postedAt: string;
  lines: {
    lineId: string;
    skuId: string;
    expectedQty: number;
    receivedQty: number;
    acceptedQty: number;
    rejectedQty: number;
    batchId: string | null;
    batchNo: string | null;
    expiresOn: string | null;
    unitCostPaise: string;
  }[];
}

/** `wms.grn.debit_note_requested` payload (consumer: Books debit-note draft). */
export interface WmsDebitNoteRequestedPayload {
  grnId: string;
  grnNo: string;
  vendorPartyId: string | null;
  vendorName: string | null;
  lines: {
    skuId: string;
    rejectedQty: number;
    shortQty: number;
    unitCostPaise: string;
    reasonCode: string | null;
  }[];
}

/** `wms.putaway.completed` payload (consumer: Reports). */
export interface WmsPutawayCompletedPayload {
  taskId: string;
  taskNo: string;
  grnId: string;
  grnLineId: string;
  locationId: string;
  skuId: string;
  batchId: string | null;
  bins: { binId: string; qty: number; overrideReason: string | null }[];
  qty: number;
  postingId: string;
}

// ---------------------------------------------------------------- P6: devices and the floor app

/**
 * Floor security policy (task.md §7.9). The server enforces these; the floor app reads the
 * same values from `/floor/bootstrap` to drive its idle lock and offline block.
 *
 * PROPOSED (P6-D5), awaiting founder approval: lockout 30 min, supervisor override 5 min,
 * rotation offered in the last 14 days, registration code 24 h, offline after 15 min. Shift
 * 8 h, idle lock 10 min, 5 failures and 90-day tokens come from the spec. Rotation grace (60
 * min, `floor-secrets.ts`) and rate limits (`floor-rate-limiter.ts`) are proposed too.
 */
export const WMS_FLOOR_POLICY = {
  pinMinLength: 4,
  pinMaxLength: 6,
  pinMaxFailures: 5,
  /** How long 5 PIN failures lock the user out (an admin PIN reset unlocks earlier). */
  pinLockMinutes: 30,
  shiftHours: 8,
  idleLockMinutes: 10,
  supervisorOverrideMinutes: 5,
  deviceTokenDays: 90,
  /** Rotation is offered this many days before the token expires. */
  deviceTokenRotateWithinDays: 14,
  registrationCodeHours: 24,
  offlineBlockHours: 4,
  maxSyncBatch: 200,
  masterRefreshMinutes: 15,
  /** A device not seen for this long is shown as offline on the Devices screen. */
  deviceOfflineMinutes: 15,
} as const;

/** Header names the floor app sends (it holds no platform user token). */
export const WMS_FLOOR_HEADERS = {
  device: 'x-floor-device',
  session: 'x-floor-session',
  supervisor: 'x-floor-supervisor',
} as const;

export const WMS_PRINTER_KINDS = ['thermal_4x6_zpl', 'laser_a4'] as const;
export type WmsPrinterKind = (typeof WMS_PRINTER_KINDS)[number];
export const WMS_HARDWARE_CONNECTIONS = [
  'browser',
  'print_agent',
  'web_serial',
  'web_bluetooth',
  'manual',
] as const;
export type WmsHardwareConnection = (typeof WMS_HARDWARE_CONNECTIONS)[number];
export const WMS_HARDWARE_STATUSES = ['active', 'inactive', 'faulty'] as const;
export type WmsHardwareStatus = (typeof WMS_HARDWARE_STATUSES)[number];
export const WMS_SCALE_PROTOCOLS = ['essae', 'phoenix', 'mettler_basic', 'generic_ascii'] as const;
export type WmsScaleProtocol = (typeof WMS_SCALE_PROTOCOLS)[number];
export const WMS_STATION_KINDS = ['packing', 'receiving'] as const;
export type WmsStationKind = (typeof WMS_STATION_KINDS)[number];

/** Device health shown on the Devices screen, derived from the device row. */
export type WmsDeviceStatus =
  'pending_registration' | 'online' | 'offline' | 'token_expiring' | 'token_expired' | 'revoked';

/**
 * Floor task kinds the floor app can claim: pick since P7; pack (task id = the outbound order)
 * and dispatch (task id = the manifest) since P8; count (task id = the count task) and return
 * (task id = the expected return) since P9.
 */
export const WMS_FLOOR_TASK_KINDS = [
  'receive',
  'qc',
  'putaway',
  'pick',
  'pack',
  'dispatch',
  'count',
  'return',
] as const;
export type WmsFloorTaskKind = (typeof WMS_FLOOR_TASK_KINDS)[number];

// ---------------------------------------------------------------- P7: outbound I (ready list, waves, picking)

/** Ready-to-pick projection of an OMS order (task.md §6.4 outbound_orders, §7.7). */
export const WMS_OUTBOUND_ORDER_STATUSES = [
  'ready',
  'waved',
  'picking',
  'picked',
  'packing',
  'packed',
  'dispatched',
  'returned_to_oms',
  'cancelled',
] as const;
export type WmsOutboundOrderStatus = (typeof WMS_OUTBOUND_ORDER_STATUSES)[number];

/**
 * Stock check on the ready list: every line holds an active WMS reservation (`not_reserved`
 * otherwise) and the SKU's pickable stock covers its open unpinned claims (`at_risk` otherwise).
 */
export const WMS_STOCK_CHECKS = ['ok', 'at_risk', 'not_reserved'] as const;
export type WmsStockCheck = (typeof WMS_STOCK_CHECKS)[number];

/** Wave kinds; `mixed` = one wave that produced more than one pick-list mode (§16 scenario 3). */
export const WMS_WAVE_KINDS = ['single', 'batch', 'cluster', 'transfer', 'mixed'] as const;
export type WmsWaveKind = (typeof WMS_WAVE_KINDS)[number];

export const WMS_WAVE_STATUSES = [
  'draft',
  'released',
  'picking',
  'picked',
  'packing',
  'complete',
  'cancelled',
] as const;
export type WmsWaveStatus = (typeof WMS_WAVE_STATUSES)[number];

/** Pick-list modes (§7.7): one order per tote, one SKU across single-line orders, N orders per cart. */
export const WMS_PICKLIST_KINDS = ['single', 'batch', 'cluster'] as const;
export type WmsPicklistKind = (typeof WMS_PICKLIST_KINDS)[number];
/** `auto`: same-SKU single-line orders → batch, the rest → cluster (a lone leftover → single). */
export const WMS_WAVE_PICK_MODES = ['auto', 'single', 'batch', 'cluster'] as const;
export type WmsWavePickMode = (typeof WMS_WAVE_PICK_MODES)[number];

export const WMS_PICKLIST_STATUSES = [
  'open',
  'assigned',
  'in_progress',
  'completed',
  'cancelled',
] as const;
export type WmsPicklistStatus = (typeof WMS_PICKLIST_STATUSES)[number];

export const WMS_PICKLIST_LINE_STATUSES = ['open', 'picked', 'short', 'cancelled'] as const;
export type WmsPicklistLineStatus = (typeof WMS_PICKLIST_LINE_STATUSES)[number];

export const WMS_TOTE_STATUSES = ['available', 'in_use', 'inactive'] as const;
export type WmsToteStatus = (typeof WMS_TOTE_STATUSES)[number];

/**
 * Count tasks: created by a short pick in P7; plans, lines and submission in P9.
 * open → in_progress (claimed) → submitted (variances waiting for approval) → completed.
 */
export const WMS_COUNT_TASK_STATUSES = [
  'open',
  'in_progress',
  'submitted',
  'completed',
  'cancelled',
] as const;
export type WmsCountTaskStatus = (typeof WMS_COUNT_TASK_STATUSES)[number];
export const WMS_COUNT_TASK_SOURCES = ['short_pick', 'manual', 'plan'] as const;
export type WmsCountTaskSource = (typeof WMS_COUNT_TASK_SOURCES)[number];

/** Allocation order (§7.3). */
export const WMS_ALLOCATION_METHODS = ['fefo', 'fifo'] as const;
export type WmsAllocationMethod = (typeof WMS_ALLOCATION_METHODS)[number];

/** Wave rule conditions (which ready orders join the wave); every set condition must match. */
export interface WmsWaveRuleConditions {
  /** Orders whose courier cut-off is within this many hours (or already past). */
  cutoffWithinHours?: number;
  courierAccountIds?: string[];
  channelIds?: string[];
  /** Only OMS priority orders. */
  priorityOnly?: boolean;
  /** Single-line and multi-line orders are waved separately. */
  lineMode?: 'single' | 'multi' | 'any';
}

/** Wave rule outcome (caps and pick-list building). */
export interface WmsWaveRuleOutcome {
  pickMode?: WmsWavePickMode;
  maxOrders?: number;
  maxLines?: number;
  /** Orders per cart in cluster mode (one tote slot each). */
  clusterSize?: number;
  /** Max orders in one batch pick list. */
  batchMaxOrders?: number;
}

/** Ad-hoc wave criteria = rule conditions + outcome; request values override the rule. */
export type WmsWaveCriteria = WmsWaveRuleConditions & WmsWaveRuleOutcome;

/** Pick strategy: the first active matching rule (priority order) picks FEFO or FIFO. */
export interface WmsPickStrategyConditions {
  itemClass?: string;
  category?: string;
  skuId?: string;
  expiryTracked?: boolean;
}
export interface WmsPickStrategyOutcome {
  allocation: WmsAllocationMethod;
}

/** OMS events WMS consumes for the ready list (task.md §9 "Consumed by WMS"). */
export const WMS_CONSUMED_OMS_ORDER_EVENTS = [
  'oms.order.allocated',
  'oms.order.deallocated',
  'oms.order.cancelled',
  'oms.order.updated',
] as const;
export type WmsConsumedOmsOrderEvent = (typeof WMS_CONSUMED_OMS_ORDER_EVENTS)[number];

/** `oms.order.allocated` data as order-management-service emits it (plus optional stub fields). */
export interface OmsOrderAllocatedPayload {
  orderId: string;
  orderNo?: string;
  allocationId?: string | null;
  locationId: string;
  channel?: string | null;
  channelId?: string | null;
  /**
   * A line may name a bundle SKU (P8): WMS explodes it into its components, keeping the
   * order line id; OMS (or the stub) reserves each component under that order line id.
   */
  lines: {
    orderLineId: string;
    sku?: string;
    skuId?: string | null;
    qty: number;
    reservationId?: string | null;
  }[];
  reservationIds?: string[];
  courier?: { courierAccountId: string; mode?: string | null } | null;
  cutoffAt?: string | null;
  priority?: boolean | number;
  shipBy?: string | null;
  /** Channel minimum shelf life (§7.3); batches closer to expiry are not allocated. */
  minShelfLifeDays?: number | null;
  reason?: string | null;
}

/** `oms.order.deallocated` / `oms.order.cancelled` data. */
export interface OmsOrderReleasedPayload {
  orderId: string;
  orderNo?: string;
  reservationIds?: string[];
  reason?: string | null;
}

/** `oms.order.updated` data (fields WMS reads; anything else is ignored). */
export interface OmsOrderUpdatedPayload {
  orderId: string;
  orderNo?: string;
  changes?: string[];
  priority?: boolean | number;
  shipBy?: string | null;
  cutoffAt?: string | null;
  courier?: { courierAccountId: string; mode?: string | null } | null;
}

/** `wms.picklist.created` (consumer: OMS). */
export interface WmsPicklistCreatedPayload {
  picklistId: string;
  picklistNo: string;
  waveId: string;
  waveNo: string;
  locationId: string;
  kind: WmsPicklistKind;
  orderIds: string[];
  lines: number;
  units: number;
}

/** `wms.picklist.completed` (consumer: OMS). */
export interface WmsPicklistCompletedPayload {
  picklistId: string;
  picklistNo: string;
  waveId: string;
  locationId: string;
  orders: {
    orderId: string;
    lines: { orderLineId: string; skuId: string; qtyPicked: number; qtyShort: number }[];
  }[];
  shortLines: number;
}

/** `wms.picklist.short_pick` (consumer: OMS decides split, hold or cancel). */
export interface WmsPicklistShortPickPayload {
  picklistId: string;
  picklistNo: string;
  waveId: string;
  locationId: string;
  orderId: string;
  orderLineId: string;
  skuId: string;
  binId: string;
  batchId: string | null;
  qtyShort: number;
  reasonCode: string;
  countTaskId: string;
  reservationId: string | null;
}

/** `wms.outbound.returned_to_oms` (consumer: OMS re-allocates or holds the order). */
export interface WmsOrderReturnedToOmsPayload {
  orderId: string;
  orderNo: string | null;
  locationId: string;
  reasonCode: string;
  note: string | null;
  releasedReservationIds: string[];
}

// ---------------------------------------------------------------- P8: outbound II (packing, manifests, dispatch)

/** Package lifecycle (task.md §6.4 packages): open → closed (packed) → manifested → dispatched. */
export const WMS_PACKAGE_STATUSES = [
  'open',
  'closed',
  'manifested',
  'dispatched',
  'unpacked',
] as const;
export type WmsPackageStatus = (typeof WMS_PACKAGE_STATUSES)[number];

/** Where a package weight came from; `manual` is weaker evidence for Recon (§14). */
export const WMS_WEIGHT_SOURCES = ['scale', 'manual'] as const;
export type WmsWeightSource = (typeof WMS_WEIGHT_SOURCES)[number];

/**
 * Weight check against Σ(SKU weight × qty) + box tare, tolerance max(pct × expected, 20 g)
 * (§7.7). `unchecked`: some SKU has no weight, so there is nothing to compare against.
 */
export const WMS_WEIGHT_STATUSES = [
  'pending',
  'ok',
  'out_of_tolerance',
  'overridden',
  'unchecked',
] as const;
export type WmsWeightStatus = (typeof WMS_WEIGHT_STATUSES)[number];

/** Minimum weight tolerance in grams (§7.7: max(pct × expected, 20 g)). */
export const WMS_MIN_WEIGHT_TOLERANCE_G = 20;
/** Weight overrides on one SKU before its weights are flagged for review (§7.7). */
export const WMS_WEIGHT_OVERRIDES_BEFORE_FLAG = 3;
/** Packed but not dispatched for this long is a dispatch exception (§7.7). */
export const WMS_DISPATCH_EXCEPTION_HOURS = 24;

/** WMS-side courier manifest (one open per courier per warehouse). */
export const WMS_MANIFEST_STATUSES = ['open', 'closed', 'dispatched'] as const;
export type WmsManifestStatus = (typeof WMS_MANIFEST_STATUSES)[number];

/** OMS shipment events WMS consumes at packing (task.md §9). */
export const WMS_CONSUMED_OMS_SHIPMENT_EVENTS = ['oms.shipment.label_generated'] as const;

/** `oms.shipment.label_generated` data: the courier label and AWB for one package. */
export interface OmsShipmentLabelPayload {
  orderId: string;
  packageNo: number;
  shipmentId: string;
  awb: string;
  courierAccountId?: string | null;
}

/** `wms.package.packed` (consumers: OMS, Recon). */
export interface WmsPackagePackedPayload {
  packageId: string;
  packageRef: string;
  orderId: string;
  orderNo: string | null;
  shipmentId: string | null;
  awb: string | null;
  courierAccountId: string | null;
  locationId: string;
  packageNo: number;
  packageCount: number;
  weightG: number;
  weightSource: WmsWeightSource;
  expectedWeightG: number | null;
  weightStatus: WmsWeightStatus;
  weightOverride: { by: string; reasonCode: string; note: string | null } | null;
  dims: { lengthMm: number; widthMm: number; heightMm: number } | null;
  boxPresetId: string | null;
  photoFileIds: string[];
  labelFileId: string | null;
  invoiceFileId: string | null;
  stationId: string | null;
  packedBy: string | null;
  items: {
    orderLineId: string;
    skuId: string;
    batchId: string | null;
    qty: number;
    serials: string[];
    bundleSkuId: string | null;
  }[];
  /** True when this close packed the last open units of the order. */
  orderPacked: boolean;
}

/** `wms.package.unpacked` (consumer: OMS). */
export interface WmsPackageUnpackedPayload {
  packageId: string;
  packageRef: string;
  orderId: string;
  locationId: string;
  reason: string;
  /** `restock`: units went back to stock (order cancelled); `repack`: back to picked. */
  outcome: 'restock' | 'repack' | 'discarded_open';
}

/** `wms.manifest.scanned` (consumer: OMS). */
export interface WmsManifestScannedPayload {
  manifestId: string;
  manifestNo: string;
  omsManifestId: string | null;
  courierAccountId: string;
  locationId: string;
  packageIds: string[];
  awbs: string[];
}

/** `wms.manifest.closed` (consumer: OMS). */
export interface WmsManifestClosedPayload {
  manifestId: string;
  manifestNo: string;
  courierAccountId: string;
  locationId: string;
  packageIds: string[];
  exceptions: { packageId: string; awb: string | null; orderId: string }[];
  exceptionsAcceptedBy: string | null;
}

/** `wms.dispatch.completed` (consumers: OMS, Books via OMS). */
export interface WmsDispatchCompletedPayload {
  manifestId: string;
  manifestNo: string;
  omsManifestId: string | null;
  courierAccountId: string;
  locationId: string;
  packageIds: string[];
  orderIds: string[];
  signature: {
    courierRepName: string;
    signatureFileId: string | null;
    vehicleNo: string | null;
    signedAt: string;
  };
}

// ---------------------------------------------------------------- P9: returns, counts, transfers, kitting

/** Where a return receipt came from (task.md §6.4 return_receipts.source_kind). */
export const WMS_RETURN_SOURCE_KINDS = ['return', 'rto', 'unexpected'] as const;
export type WmsReturnSourceKind = (typeof WMS_RETURN_SOURCE_KINDS)[number];

/** Expected returns (from `oms.return.approved` / `oms.shipment.rto_*`). */
export const WMS_EXPECTED_RETURN_STATUSES = ['expected', 'received', 'cancelled'] as const;
export type WmsExpectedReturnStatus = (typeof WMS_EXPECTED_RETURN_STATUSES)[number];

/**
 * Return receipt lifecycle: open (scanning items) → received (ledger `return_receipt` into
 * `returned`; grading queue) → graded (dispositions posted). Cancel only while open.
 */
export const WMS_RETURN_RECEIPT_STATUSES = ['open', 'received', 'graded', 'cancelled'] as const;
export type WmsReturnReceiptStatus = (typeof WMS_RETURN_RECEIPT_STATUSES)[number];

/** Return grades (task.md §7.8). */
export const WMS_RETURN_GRADES = ['A', 'B', 'C', 'D', 'E'] as const;
export type WmsReturnGrade = (typeof WMS_RETURN_GRADES)[number];

export const WMS_RETURN_DISPOSITIONS = [
  'restock',
  'refurbish',
  'damaged',
  'claim',
  'quarantine',
] as const;
export type WmsReturnDisposition = (typeof WMS_RETURN_DISPOSITIONS)[number];

/**
 * Grade → disposition (task.md §7.8): A `available` (restock), B refurbish bin (`qc_hold`),
 * C `damaged`, D missing (claim; no stock), E wrong item (quarantine, stays `returned`).
 * Unexpected returns always go to quarantine.
 */
export const WMS_RETURN_GRADE_RULES: Record<
  WmsReturnGrade,
  {
    disposition: WmsReturnDisposition;
    toState: WmsStockState | null;
    zoneKind: WmsZoneKind | null;
    photoRequired: boolean;
  }
> = {
  A: { disposition: 'restock', toState: 'available', zoneKind: 'returns', photoRequired: false },
  B: { disposition: 'refurbish', toState: 'qc_hold', zoneKind: 'qc', photoRequired: true },
  C: { disposition: 'damaged', toState: 'damaged', zoneKind: 'damaged', photoRequired: true },
  D: { disposition: 'claim', toState: null, zoneKind: null, photoRequired: true },
  E: {
    disposition: 'quarantine',
    toState: 'returned',
    zoneKind: 'quarantine',
    photoRequired: true,
  },
};

/** OMS events that create expected returns (task.md §9 "Consumed by WMS"). */
export const WMS_CONSUMED_OMS_RETURN_EVENTS = [
  'oms.return.approved',
  'oms.shipment.rto_initiated',
  'oms.shipment.rto_delivered',
] as const;
export type WmsConsumedOmsReturnEvent = (typeof WMS_CONSUMED_OMS_RETURN_EVENTS)[number];

/** `oms.return.approved` / `oms.shipment.rto_*` data (fields WMS reads). */
export interface OmsReturnExpectedPayload {
  /** OMS return id (customer returns) — absent for RTOs. */
  returnId?: string | null;
  shipmentId?: string | null;
  orderId: string;
  orderNo?: string | null;
  /** Reverse-pickup AWB for returns; the forward AWB for RTOs. */
  awb?: string | null;
  courierAccountId?: string | null;
  locationId?: string | null;
  expectedOn?: string | null;
  reasonCode?: string | null;
  lines: { orderLineId: string; skuId?: string | null; skuCode?: string | null; qty: number }[];
}

/** `wms.return.received` / `wms.rto.received` (consumers: OMS, Books, Recon). */
export interface WmsReturnReceivedPayload {
  receiptId: string;
  receiptNo: string;
  locationId: string;
  sourceKind: WmsReturnSourceKind;
  omsReturnId: string | null;
  omsShipmentId: string | null;
  orderId: string | null;
  awb: string | null;
  receivedAt: string;
  items: {
    itemId: string;
    orderLineId: string | null;
    skuId: string;
    batchId: string | null;
    qty: number;
    missing: boolean;
  }[];
}

/** `wms.return.graded` (consumers: OMS refund, Books credit note, Recon claims). */
export interface WmsReturnGradedPayload {
  receiptId: string;
  receiptNo: string;
  locationId: string;
  sourceKind: WmsReturnSourceKind;
  omsReturnId: string | null;
  omsShipmentId: string | null;
  orderId: string | null;
  awb: string | null;
  exception: boolean;
  items: {
    itemId: string;
    orderLineId: string | null;
    skuId: string;
    batchId: string | null;
    qty: number;
    grade: WmsReturnGrade | null;
    disposition: WmsReturnDisposition;
    reasonCode: string | null;
    photoFileIds: string[];
    unitCostPaise: string | null;
  }[];
}

// ---- counts

export const WMS_COUNT_PLAN_STATUSES = ['active', 'paused', 'archived'] as const;
export type WmsCountPlanStatus = (typeof WMS_COUNT_PLAN_STATUSES)[number];

export const WMS_COUNT_FREQUENCIES = ['once', 'daily', 'weekly', 'monthly'] as const;
export type WmsCountFrequency = (typeof WMS_COUNT_FREQUENCIES)[number];

/** Which bins a count plan covers; every set filter must match (empty = whole warehouse). */
export interface WmsCountPlanScope {
  zoneIds?: string[];
  binIds?: string[];
  skuIds?: string[];
  abcClasses?: ('A' | 'B' | 'C')[];
  /** Only bins holding stock (default true). */
  onlyWithStock?: boolean;
  /** Skip bins counted within this many days. */
  notCountedForDays?: number;
}

export interface WmsCountPlanSchedule {
  frequency: WmsCountFrequency;
  /** 0 = Sunday, for weekly plans. */
  dayOfWeek?: number;
  /** 1–28, for monthly plans. */
  dayOfMonth?: number;
}

/**
 * Count line outcome: match (no variance) · recount (above tolerance; a recount task by
 * another user replaces it) · pending_approval → approved (posted as `adjust_count`) or rejected.
 */
export const WMS_COUNT_LINE_STATUSES = [
  'match',
  'recount',
  'pending_approval',
  'posted',
  'rejected',
] as const;
export type WmsCountLineStatus = (typeof WMS_COUNT_LINE_STATUSES)[number];

/** `wms.count.posted` (consumer: Books). One per approved variance. */
export interface WmsCountPostedPayload {
  countTaskId: string;
  taskNo: string;
  locationId: string;
  binId: string;
  adjustmentId: string;
  adjustmentNo: string;
  variances: {
    lineId: string;
    skuId: string;
    batchId: string | null;
    expectedQty: number;
    countedQty: number;
    varianceQty: number;
    varianceValuePaise: string;
  }[];
}

// ---- transfers

/**
 * Stock transfer note (STN) lifecycle (task.md §6.4): draft → approved → picking (stock
 * pinned at the source) → in_transit (dispatched; `dispatched` is reserved for an async Books
 * challan) → received (with a discrepancy) / closed; received → disputed → closed.
 */
export const WMS_TRANSFER_STATUSES = [
  'draft',
  'approved',
  'picking',
  'dispatched',
  'in_transit',
  'received',
  'closed',
  'disputed',
  'cancelled',
] as const;
export type WmsTransferStatus = (typeof WMS_TRANSFER_STATUSES)[number];

/** How a disputed transfer is settled (task.md §7.8). */
export const WMS_TRANSFER_RESOLUTIONS = ['lost_in_transit', 'found_at_destination'] as const;
export type WmsTransferResolution = (typeof WMS_TRANSFER_RESOLUTIONS)[number];

/** In transit beyond expected days + this many days raises an alert (§7.8). */
export const WMS_TRANSFER_ALERT_GRACE_DAYS = 3;

export interface WmsTransferLinePayload {
  lineId: string;
  skuId: string;
  batchId: string | null;
  qty: number;
  dispatchedQty: number;
  receivedQty: number;
  unitCostPaise: string | null;
}

/** `wms.transfer.approved` / `.dispatched` / `.received` / `.disputed` / `.resolved` (Books). */
export interface WmsTransferEventPayload {
  transferId: string;
  stnNo: string;
  fromLocationId: string;
  toLocationId: string;
  status: WmsTransferStatus;
  challanNo: string | null;
  ewayBillNo: string | null;
  vehicleNo: string | null;
  valuePaise: string;
  lines: WmsTransferLinePayload[];
  resolution?: WmsTransferResolution | null;
}

// ---- kitting

export const WMS_KITTING_KINDS = ['build', 'break'] as const;
export type WmsKittingKind = (typeof WMS_KITTING_KINDS)[number];
export const WMS_KITTING_STATUSES = ['draft', 'completed', 'cancelled'] as const;
export type WmsKittingStatus = (typeof WMS_KITTING_STATUSES)[number];

/** `wms.kitting.completed` (consumers: Books, OMS). */
export interface WmsKittingCompletedPayload {
  kittingOrderId: string;
  orderNo: string;
  kind: WmsKittingKind;
  locationId: string;
  bundleSkuId: string;
  qty: number;
  outputBatchId: string | null;
  outputBinId: string | null;
  labourCostPaise: string;
  unitCostPaise: string;
  totalCostPaise: string;
  components: {
    skuId: string;
    batchId: string | null;
    binId: string | null;
    qty: number;
    unitCostPaise: string;
  }[];
}
