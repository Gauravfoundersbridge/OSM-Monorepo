/** Phase 3 + 4 types: shipments, manifests, pickups, tracking (design note 05, spec §6.2–6.5). */

export type ShipmentStatus =
  | 'created'
  | 'label_generated'
  | 'manifested'
  | 'picked_up'
  | 'in_transit'
  | 'out_for_delivery'
  | 'delivered'
  | 'ndr'
  | 'rto_initiated'
  | 'rto_in_transit'
  | 'rto_delivered'
  | 'lost'
  | 'damaged'
  | 'cancelled';

export const SHIPMENT_STATUS_LABELS: Record<ShipmentStatus, string> = {
  created: 'Label pending',
  label_generated: 'Pickup pending',
  manifested: 'Manifested',
  picked_up: 'Picked up',
  in_transit: 'In transit',
  out_for_delivery: 'Out for delivery',
  delivered: 'Delivered',
  ndr: 'NDR',
  rto_initiated: 'RTO initiated',
  rto_in_transit: 'RTO in transit',
  rto_delivered: 'RTO delivered',
  lost: 'Lost',
  damaged: 'Damaged',
  cancelled: 'Cancelled',
};

/** Tone per status for chips (info = moving, good = done, warn = attention, bad = failed). */
export const STATUS_TONE: Record<ShipmentStatus, 'info' | 'good' | 'warn' | 'bad' | 'neutral'> = {
  created: 'neutral',
  label_generated: 'neutral',
  manifested: 'info',
  picked_up: 'info',
  in_transit: 'info',
  out_for_delivery: 'info',
  delivered: 'good',
  ndr: 'warn',
  rto_initiated: 'bad',
  rto_in_transit: 'bad',
  rto_delivered: 'bad',
  lost: 'bad',
  damaged: 'bad',
  cancelled: 'neutral',
};

/** §6.2 status tabs, in spec order. */
export const SHIPMENT_TABS: { key: string; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'label_pending', label: 'Label pending' },
  { key: 'pickup_pending', label: 'Pickup pending' },
  { key: 'manifested', label: 'Manifested' },
  { key: 'in_transit', label: 'In transit' },
  { key: 'out_for_delivery', label: 'Out for delivery' },
  { key: 'delivered', label: 'Delivered' },
  { key: 'ndr', label: 'NDR' },
  { key: 'rto_in_transit', label: 'RTO in transit' },
  { key: 'rto_delivered', label: 'RTO delivered' },
  { key: 'lost_damaged', label: 'Lost or damaged' },
  { key: 'cancelled', label: 'Cancelled' },
];

export interface ShipmentListItem {
  id: string;
  shipmentNo: string;
  awb: string | null;
  orderId: string;
  orderNo: string;
  channel: string | null;
  courierAccountId: string;
  courierCode: string;
  courierLabel: string;
  subCourier: string | null;
  mode: string;
  shipFromLocationId: string;
  shipFromName: string | null;
  destinationCity: string | null;
  destinationState: string | null;
  destinationPincode: string;
  packageCount: number;
  declaredWeightG: number;
  packedWeightG: number | null;
  chargeableWeightG: number;
  paymentMode: string;
  codAmountPaise: number;
  status: ShipmentStatus;
  lastEventStatus: string | null;
  lastEventLocation: string | null;
  lastEventAt: string | null;
  statusChangedAt: string;
  promisedDeliveryDate: string | null;
  expectedDeliveryDate: string | null;
  attempts: number;
  manifestId: string | null;
  manifestNo: string | null;
  expectedTotalPaise: number;
  isDelayed: boolean;
  isStuck: boolean;
  weightVarianceFlag: boolean;
  createdAt: string;
  pickedUpAt: string | null;
  deliveredAt: string | null;
}

export interface ShipmentPage {
  items: ShipmentListItem[];
  nextCursor: string | null;
  total: number;
  facets: { tabs?: Record<string, number> } & Record<string, unknown>;
}

export interface ShipmentPackage {
  id: string;
  packageNo: number;
  lengthMm: number;
  widthMm: number;
  heightMm: number;
  declaredWeightG: number;
  packedWeightG: number | null;
  volumetricWeightG: number;
  contents?: string | null;
}

export interface ShipmentItemRow {
  id: string;
  orderLineId: string;
  sku: string;
  title: string;
  qty: number;
  packageId: string | null;
}

export interface TrackingEvent {
  id: string;
  eventAt: string;
  receivedAt: string;
  courierStatusCode: string;
  courierStatusText: string | null;
  mappedStatus: ShipmentStatus | null;
  clickpostStatusCode: number | null;
  ndrReason: string | null;
  location: string | null;
  source: 'webhook' | 'poll' | 'manual' | 'simulator' | string;
}

export interface NotificationRow {
  id: string;
  shipmentId: string;
  awb?: string | null;
  orderNo?: string | null;
  trigger: string;
  channel: 'whatsapp' | 'email' | 'sms' | string;
  recipientMasked: string | null;
  template: string;
  status: string;
  skipReason: string | null;
  createdAt: string;
  sentAt: string | null;
}

export interface ShipmentAction {
  action: string;
  label: string;
  enabled: boolean;
  reason?: string;
}

export interface ShipmentDocument {
  id: string;
  kind: string;
  filename: string;
  url: string;
}

export interface ShipToAddress {
  name: string;
  phone: string;
  email?: string | null;
  line1: string;
  line2?: string;
  landmark?: string;
  city: string;
  state: string;
  pincode: string;
  country: string;
}

export interface ShipmentRecord extends ShipmentListItem {
  shipToAddress: ShipToAddress;
  routingCode: string | null;
  invoiceNo: string | null;
  labelFileId: string | null;
  labelZplFileId: string | null;
  labelError: string | null;
  pod: {
    receiverName?: string | null;
    relation?: string | null;
    deliveredAt: string;
    otpVerified?: boolean;
  } | null;
  rtoInitiatedAt: string | null;
  rtoDeliveredAt: string | null;
  cancelReason: string | null;
  zone: string | null;
  tatDays: number | null;
  version: number;
  packages: ShipmentPackage[];
  items: ShipmentItemRow[];
  charges: {
    freightPaise: number;
    codFeePaise: number;
    fuelPaise: number;
    gstPaise: number;
    rtoPaise: number;
    totalPaise: number;
    rateCardVersionId: string | null;
    zone: string | null;
    chargeableWeightG: number;
  };
  documents: ShipmentDocument[];
  events: TrackingEvent[];
  history: {
    fromStatus: ShipmentStatus | null;
    toStatus: ShipmentStatus;
    action: string;
    source: string;
    note: string | null;
    changedBy: string | null;
    changedAt: string;
  }[];
  notifications: NotificationRow[];
  actions: ShipmentAction[];
  order: { id: string; orderNo: string; status: string; channel: string; customerName: string };
  courier: { accountId: string; label: string; provider: string; providerName: string };
  trackingUrl: string | null;
}

export interface PackageInput {
  lengthMm: number;
  widthMm: number;
  heightMm: number;
  declaredWeightG: number;
  contents?: string;
}

export interface CreateShipmentInput {
  orderId: string;
  courierAccountId: string;
  mode: string;
  packages: PackageInput[];
  items?: { orderLineId: string; qty: number }[];
  generateLabel?: boolean;
}

export type ShipmentBulkAction =
  | 'generate_labels'
  | 'print_labels'
  | 'add_to_manifest'
  | 'request_pickup'
  | 'cancel'
  | 'refresh_tracking';

export interface ShipmentBulkResult {
  results: { id: string; ok: boolean; error?: string }[];
  fileId?: string | null;
}

export type ManifestStatus = 'open' | 'closed' | 'picked_up' | 'partial';

export interface ManifestRow {
  id: string;
  manifestNo: string;
  locationId: string;
  locationName: string | null;
  courierAccountId: string;
  courierLabel: string | null;
  pickupDate: string;
  status: ManifestStatus;
  shipmentCount: number;
  closedAt: string | null;
  closedBy: string | null;
  pickupId: string | null;
  documentFileId: string | null;
  overdue: boolean;
}

export interface ManifestDetail extends ManifestRow {
  shipments: ShipmentListItem[];
}

export type PickupStatus =
  'requested' | 'scheduled' | 'completed' | 'partial' | 'missed' | 'failed' | 'cancelled';

export interface PickupRow {
  id: string;
  locationId: string;
  locationName: string | null;
  courierAccountId: string;
  courierLabel: string | null;
  pickupDate: string;
  slot: string | null;
  expectedCount: number;
  pickedCount: number;
  courierPickupId: string | null;
  status: PickupStatus;
  requestedAt: string;
  completedAt: string | null;
  failureReason: string | null;
}

export interface ListPage<T> {
  items: T[];
  nextCursor: string | null;
  total: number;
  facets: { tabs?: Record<string, number> } & Record<string, unknown>;
}

export interface TrackingPageSettings {
  slug: string;
  brandName: string;
  logoUrl: string | null;
  primaryColor: string;
  supportEmail: string | null;
  supportPhone: string | null;
  helpUrl: string | null;
  notifyWhatsapp: boolean;
  notifyEmail: boolean;
  notifySms: boolean;
  stuckAfterHours: number;
}

export interface PublicTracking {
  brand: {
    name: string;
    logoUrl: string | null;
    primaryColor: string;
    supportEmail: string | null;
    supportPhone: string | null;
    helpUrl: string | null;
  };
  shipment: {
    awb: string;
    orderNo: string;
    courierName: string;
    status: ShipmentStatus;
    statusLabel: string;
    steps: { key: string; label: string; done: boolean; at: string | null }[];
    expectedDeliveryDate: string | null;
    deliveredAt: string | null;
    destinationCity: string | null;
    events: { at: string; status: string; location: string | null }[];
  };
}

export interface ShippingDashboard {
  range: { from: string; to: string };
  totals: {
    shipments: number;
    pickupPending: number;
    inTransit: number;
    outForDelivery: number;
    delivered: number;
    ndr: number;
    rto: number;
    lostDamaged: number;
    cancelled: number;
    codPaise: number;
    prepaidCount: number;
    codCount: number;
  };
  rates: {
    deliveredPct: number;
    rtoPct: number;
    ndrPct: number;
    firstAttemptDeliveryPct: number;
    onTimeDeliveryPct: number;
    avgDeliveryDays: number;
    pickupSlaPct: number;
  };
  daily: {
    date: string;
    created: number;
    pickedUp: number;
    delivered: number;
    ndr: number;
    rto: number;
  }[];
  byCourier: {
    courierAccountId: string;
    courierLabel: string;
    shipments: number;
    delivered: number;
    deliveredPct: number;
    rtoPct: number;
    ndrPct: number;
    firstAttemptPct: number;
    onTimePct: number;
    avgDeliveryDays: number;
    inTransit: number;
    stuck: number;
  }[];
  byZone: {
    zone: string;
    shipments: number;
    deliveredPct: number;
    rtoPct: number;
    avgDeliveryDays: number;
  }[];
  byState: { state: string; shipments: number; deliveredPct: number; rtoPct: number }[];
  byPaymentMode: { paymentMode: string; shipments: number; deliveredPct: number; rtoPct: number }[];
  ndrReasons: { reason: string; count: number }[];
  pickupAging: { bucket: string; count: number }[];
  exceptions: {
    stuck: number;
    delayed: number;
    labelFailures: number;
    pickupsMissed: number;
    overdueManifests: number;
  };
  ordersFunnel: {
    received: number;
    confirmed: number;
    allocated: number;
    packed: number;
    shipped: number;
    delivered: number;
  };
}
