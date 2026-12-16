import type { ActionAvailability, ShipmentStatus } from '@oms/oms-domain';
import type { ProofOfDelivery, Shipment, ShipToAddress } from './entities/shipment.entity';

/** Row of `GET /v1/shipments` (design note 05). */
export interface ShipmentListItem {
  id: string;
  shipmentNo: string;
  awb: string | null;
  orderId: string;
  orderNo: string | null;
  channel: string | null;
  courierAccountId: string;
  courierCode: string;
  courierLabel: string | null;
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
  lastEventAt: Date | null;
  statusChangedAt: Date;
  promisedDeliveryDate: string | null;
  expectedDeliveryDate: string | null;
  attempts: number;
  manifestId: string | null;
  manifestNo: string | null;
  expectedTotalPaise: number;
  isDelayed: boolean;
  isStuck: boolean;
  weightVarianceFlag: boolean;
  createdAt: Date;
  pickedUpAt: Date | null;
  deliveredAt: Date | null;
}

export interface ShipmentPackageView {
  id: string;
  packageNo: number;
  lengthMm: number;
  widthMm: number;
  heightMm: number;
  declaredWeightG: number;
  packedWeightG: number | null;
  volumetricWeightG: number;
  chargeableWeightG: number;
  contents: string | null;
  boxPresetId: string | null;
  photoFileIds: string[];
}

export interface ShipmentRecord extends ShipmentListItem {
  shipToAddress: ShipToAddress;
  routingCode: string | null;
  invoiceNo: string | null;
  invoiceDate: string | null;
  labelFileId: string | null;
  labelZplFileId: string | null;
  labelGeneratedAt: Date | null;
  labelError: string | null;
  pod: ProofOfDelivery | null;
  rtoInitiatedAt: Date | null;
  rtoDeliveredAt: Date | null;
  cancelReason: string | null;
  cancelledAt: Date | null;
  replacedByShipmentId: string | null;
  zone: string | null;
  tatDays: number | null;
  version: number;
  packages: ShipmentPackageView[];
  items: {
    id: string;
    orderLineId: string;
    sku: string;
    title: string;
    qty: number;
    packageId: string | null;
  }[];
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
  documents: { id: string; kind: string; filename: string; url: string }[];
  events: TrackingEventView[];
  history: {
    fromStatus: string | null;
    toStatus: string;
    action: string;
    source: string;
    note: string | null;
    reasonCode: string | null;
    changedBy: string | null;
    changedAt: Date;
  }[];
  notifications: NotificationView[];
  actions: ActionAvailability<string>[];
  order: {
    id: string;
    orderNo: string;
    status: string;
    channel: string;
    customerName: string;
  } | null;
  courier: { accountId: string; label: string | null; provider: string; providerName: string };
  trackingUrl: string | null;
}

export interface TrackingEventView {
  id: string;
  eventAt: Date;
  receivedAt: Date;
  courierStatusCode: string;
  courierStatusText: string | null;
  mappedStatus: string | null;
  clickpostStatusCode: number | null;
  ndrReason: string | null;
  location: string | null;
  source: string;
}

export interface NotificationView {
  id: string;
  trigger: string;
  channel: string;
  recipientMasked: string | null;
  template: string;
  status: string;
  skipReason: string | null;
  createdAt: Date;
  sentAt: Date | null;
}

export interface ListContext {
  orders: Map<string, { orderNo: string; channel: string }>;
  accounts: Map<string, string>;
  locations: Map<string, string>;
  manifests: Map<string, string>;
  packageCounts: Map<string, number>;
}

export function expectedTotal(s: Shipment): number {
  return s.expectedFreightPaise + s.expectedCodFeePaise + s.expectedFuelPaise + s.expectedGstPaise;
}

export function toListItem(s: Shipment, ctx: ListContext): ShipmentListItem {
  const order = ctx.orders.get(s.orderId);
  return {
    id: s.id,
    shipmentNo: s.shipmentNo,
    awb: s.awb,
    orderId: s.orderId,
    orderNo: order?.orderNo ?? null,
    channel: order?.channel ?? null,
    courierAccountId: s.courierAccountId,
    courierCode: s.courierCode,
    courierLabel: ctx.accounts.get(s.courierAccountId) ?? null,
    subCourier: s.subCourier,
    mode: s.mode,
    shipFromLocationId: s.shipFromLocationId,
    shipFromName: ctx.locations.get(s.shipFromLocationId) ?? null,
    destinationCity: s.destinationCity,
    destinationState: s.destinationState,
    destinationPincode: s.destinationPincode,
    packageCount: ctx.packageCounts.get(s.id) ?? 0,
    declaredWeightG: s.declaredWeightG,
    packedWeightG: s.packedWeightG,
    chargeableWeightG: s.chargeableWeightG,
    paymentMode: s.paymentMode,
    codAmountPaise: s.codAmountPaise,
    status: s.status,
    lastEventStatus: s.lastEventStatus,
    lastEventLocation: s.lastEventLocation,
    lastEventAt: s.lastEventAt,
    statusChangedAt: s.statusChangedAt,
    promisedDeliveryDate: s.promisedDeliveryDate,
    expectedDeliveryDate: s.expectedDeliveryDate,
    attempts: s.attempts,
    manifestId: s.manifestId,
    manifestNo: s.manifestId ? (ctx.manifests.get(s.manifestId) ?? null) : null,
    expectedTotalPaise: expectedTotal(s),
    isDelayed: s.isDelayed,
    isStuck: s.isStuck,
    weightVarianceFlag: s.weightVarianceFlag,
    createdAt: s.createdAt,
    pickedUpAt: s.pickedUpAt,
    deliveredAt: s.deliveredAt,
  };
}

/** Volumetric weight in grams: L × W × H (cm) / divisor, in kg → g (rounded up). */
export function volumetricWeightG(
  lengthMm: number,
  widthMm: number,
  heightMm: number,
  divisor: number,
): number {
  return Math.ceil(((lengthMm / 10) * (widthMm / 10) * (heightMm / 10) * 1000) / divisor);
}

/** True when packed weight differs from declared by more than 10 %. */
export function weightVariance(declaredG: number, packedG: number | null): boolean {
  if (!packedG || !declaredG) return false;
  return Math.abs(packedG - declaredG) / declaredG > 0.1;
}
