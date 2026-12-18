import type { CourierAccount } from '../../couriers/courier-account.entity';
import type { CourierMode } from '../../couriers/providers';

/**
 * Courier adapter contract (Build Spec 1 §6.4, §13). One implementation per provider; the sandbox
 * implementation answers like the courier API when an account has no credentials or
 * `COURIER_SANDBOX=true`, so labels, manifests, pickups and tracking work in development.
 */

export interface AdapterAddress {
  name: string;
  phone: string;
  email?: string | null;
  line1: string;
  line2?: string;
  city: string;
  state: string;
  pincode: string;
  country: string;
  gstin?: string | null;
}

export interface AdapterPackage {
  packageNo: number;
  lengthMm: number;
  widthMm: number;
  heightMm: number;
  weightG: number;
}

export interface AdapterLine {
  sku: string;
  title: string;
  qty: number;
  hsn?: string | null;
  unitPricePaise: number;
}

export interface CreateShipmentRequest {
  shipmentNo: string;
  orderNo: string;
  mode: CourierMode;
  paymentMode: 'cod' | 'prepaid';
  codAmountPaise: number;
  declaredValuePaise: number;
  invoiceNo: string | null;
  invoiceDate: string | null;
  pickupLocationName: string;
  sender: AdapterAddress;
  receiver: AdapterAddress;
  returnAddress: AdapterAddress;
  /**
   * Reverse pickup (ClickPost order type RVP; returns, design note 08): the courier picks up from
   * `receiver` (the customer) and delivers to `returnAddress` (our location).
   */
  reverse?: boolean;
  packages: AdapterPackage[];
  lines: AdapterLine[];
}

export interface CreateShipmentResult {
  awb: string;
  routingCode: string | null;
  subCourier: string | null;
  /** Courier's own label, when it returns one (we print the platform label otherwise). */
  courierLabelPdf?: Buffer | null;
  expectedDeliveryDate?: string | null;
  raw: Record<string, unknown>;
}

export interface PickupRequest {
  pickupLocationName: string;
  pickupDate: string;
  slot: string | null;
  expectedCount: number;
}

/** One courier scan, before mapping to our status (tracking ingestion maps it). */
export interface RawCourierScan {
  awb: string;
  /** Courier status code, e.g. Delhivery `X-PPOM` / `UD` / `DL` (scan type + status code). */
  code: string;
  text: string;
  location: string | null;
  at: string;
  ndrReason?: string | null;
  expectedDeliveryDate?: string | null;
  pod?: { receiverName?: string | null; relation?: string | null; otpVerified?: boolean } | null;
  raw: Record<string, unknown>;
}

export class CourierApiError extends Error {
  constructor(
    message: string,
    readonly retryable = false,
  ) {
    super(message);
    this.name = 'CourierApiError';
  }
}

/** NDR action pushed to the courier (Build Spec 1 §7.1, §13 NDR column; design note 07). */
export interface NdrActionInput {
  awb: string;
  action: 'reattempt' | 'update_address' | 'rto';
  /** Re-attempt date `YYYY-MM-DD` (deferred delivery when after tomorrow). */
  date?: string | null;
  instructions?: string | null;
  address?: {
    name?: string | null;
    line1: string;
    line2?: string | null;
    city?: string | null;
    state?: string | null;
    pincode: string;
    phone?: string | null;
  } | null;
}

export interface NdrActionResult {
  /** False when the courier has no API for this action (fall back to the NDR desk email). */
  supported: boolean;
  accepted: boolean;
  reference: string | null;
  message: string | null;
  raw: Record<string, unknown>;
}

export interface CourierAdapter {
  readonly provider: string;
  createShipment(
    account: CourierAccount,
    req: CreateShipmentRequest,
  ): Promise<CreateShipmentResult>;
  cancelShipment(account: CourierAccount, awb: string): Promise<void>;
  createManifest(
    account: CourierAccount,
    input: { manifestNo: string; pickupLocationName: string; awbs: string[] },
  ): Promise<{ courierManifestId: string | null }>;
  requestPickup(
    account: CourierAccount,
    req: PickupRequest,
  ): Promise<{ courierPickupId: string; status: 'requested' | 'scheduled' }>;
  track(account: CourierAccount, awbs: string[]): Promise<RawCourierScan[]>;
  /** Parses a webhook body into scans (Delhivery pushes one shipment per call). */
  parseWebhook(body: unknown): RawCourierScan[];
  /** NDR action API, where the courier has one (§7.1). Absent = desk email fallback. */
  submitNdrAction?(account: CourierAccount, input: NdrActionInput): Promise<NdrActionResult>;
}
