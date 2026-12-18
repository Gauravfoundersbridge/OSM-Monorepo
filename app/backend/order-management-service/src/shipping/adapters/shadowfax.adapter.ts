import type { CourierAccount } from '../../couriers/courier-account.entity';
import {
  AdapterAddress,
  AdapterContext,
  CourierAdapter,
  CourierApiError,
  CreateShipmentRequest,
  CreateShipmentResult,
  NdrActionInput,
  NdrActionResult,
  PickupRequest,
  RawCourierScan,
} from './courier-adapter';
import { CourierHttp, istToIso, rupees } from './http';

/**
 * Shadowfax adapter (Build Spec 1 §13; design note 09). Auth: `Authorization: Token <token>` on
 * `ctx.baseUrl` (staging `https://dale.staging.shadowfax.in`). Endpoints, from Shadowfax's client
 * API documentation; confirm each on the brand's staging account before go-live:
 *
 * - Forward: `POST /api/v3/clients/orders/` (marketplace order), answers `data.awb_number`.
 * - Reverse: `POST /api/v3/clients/requests` (reverse pickup), answers `awb_number`.
 * - Label:   `GET  /api/v3/clients/orders/label/?awb_numbers=…&format=pdf` (best effort; the
 *            platform label prints when it is missing).
 * - Cancel:  `POST /api/v3/clients/orders/cancel/` (`{ awb_number, cancel_remarks }`).
 * - Track:   `GET  /api/v3/clients/orders/<awb>/track/`.
 * - NDR:     `POST /api/v3/clients/orders/ndr/` (`{ awb_number, action, … }`).
 * - Push:    Shadowfax posts one status event per call (`{ awb_number, status_id, … }`).
 *
 * Standard vs hyperlocal: Shadowfax runs both on the order API. We send `order_type: 'marketplace'`
 * (standard) unless the request mode is `express`, which goes as `hyperlocal`. Hyperlocal slot
 * booking is out of scope for P8 (design note 09); if Shadowfax needs a separate hyperlocal store
 * endpoint or store code on this account, express orders must be routed there.
 *
 * Uncertain, confirm on staging: the `order_type` values; the label path; whether reverse AWBs
 * cancel through the same cancel endpoint (Shadowfax documents `/api/v3/clients/requests/cancel/`
 * for some accounts); the NDR action names (`reattempt`, `update_details`, `rto`) and field names
 * (`reattempt_date`, `customer_details`); and the webhook timestamp field (`event_timestamp`, else
 * `created` / `timestamp`).
 *
 * Scan codes are emitted as `SFX:<status_id>` (e.g. `SFX:ofd`, `SFX:nc`) and mapped by
 * `tracking/status-maps/shadowfax.ts`.
 */
export interface ShadowfaxCredentials {
  token: string;
}

function party(a: AdapterAddress) {
  return {
    name: a.name,
    contact: a.phone,
    email: a.email ?? '',
    address_line_1: a.line1,
    address_line_2: a.line2 ?? '',
    city: a.city,
    state: a.state,
    pincode: a.pincode,
  };
}

const unsupported = (message: string): NdrActionResult => ({
  supported: false,
  accepted: false,
  reference: null,
  message,
  raw: {},
});

/** Shadowfax answers `{ message: 'Failure', errors }` on refusals; returns the reason or null. */
function failure(res: Record<string, unknown>): string | null {
  const errors = res.errors ?? res.error;
  const failed =
    /fail/i.test(String(res.message ?? '')) ||
    res.success === false ||
    (typeof res.responseCode === 'number' && res.responseCode >= 400) ||
    (!!errors && (typeof errors !== 'string' || errors.trim() !== ''));
  if (!failed) return null;
  const text =
    typeof errors === 'string'
      ? errors
      : errors
        ? JSON.stringify(errors)
        : String(res.responseMsg ?? res.message ?? '');
  return text || 'no reason given';
}

export class ShadowfaxAdapter implements CourierAdapter {
  readonly provider = 'shadowfax';
  private readonly api: CourierHttp;
  private readonly credentials: ShadowfaxCredentials;

  constructor(ctx: AdapterContext) {
    this.api = new CourierHttp({ name: 'Shadowfax', baseUrl: ctx.baseUrl, http: ctx.http });
    this.credentials = { token: ctx.credentials.token };
  }

  /**
   * Forward order body (exported for tests): pickup = our location, customer = the receiver,
   * RTS (return to seller) = our return address. Weights in grams, dimensions in cm, money in
   * rupees. `order_type` is `hyperlocal` for express, `marketplace` (standard) otherwise.
   */
  static createPayload(req: CreateShipmentRequest): Record<string, unknown> {
    const cod = req.paymentMode === 'cod';
    const weight = req.packages.reduce((s, p) => s + p.weightG, 0);
    const volumetric = req.packages.reduce(
      (s, p) => s + (p.lengthMm * p.widthMm * p.heightMm) / 1000 / 5000,
      0,
    );
    const first = req.packages[0];
    return {
      order_type: req.mode === 'express' ? 'hyperlocal' : 'marketplace',
      order_details: {
        client_order_id: req.shipmentNo,
        actual_weight: weight,
        volumetric_weight: Math.round(volumetric * 1000),
        product_value: rupees(req.declaredValuePaise),
        payment_mode: cod ? 'COD' : 'Prepaid',
        cod_amount: cod ? rupees(req.codAmountPaise) : 0,
        total_amount: rupees(req.declaredValuePaise),
        order_date: req.invoiceDate ?? '',
        length: first ? first.lengthMm / 10 : undefined,
        breadth: first ? first.widthMm / 10 : undefined,
        height: first ? first.heightMm / 10 : undefined,
        package_count: Math.max(req.packages.length, 1),
        eway_bill: '',
      },
      customer_details: party(req.receiver),
      pickup_details: { ...party(req.sender), unique_code: req.pickupLocationName },
      rts_details: { ...party(req.returnAddress), unique_code: req.pickupLocationName },
      product_details: req.lines.map((l) => ({
        sku_id: l.sku,
        sku_name: l.title,
        quantity: l.qty,
        price: rupees(l.unitPricePaise),
        hsn_code: l.hsn ?? '',
        invoice_no: req.invoiceNo ?? '',
        seller_details: {
          seller_name: req.sender.name,
          seller_address: [req.sender.line1, req.sender.line2].filter(Boolean).join(', '),
          seller_state: req.sender.state,
          gstin_number: req.sender.gstin ?? '',
        },
      })),
    };
  }

  /**
   * Reverse pickup body (exported for tests): Shadowfax picks up from the customer (`req.receiver`,
   * `address_attributes`) and delivers to our location (`req.returnAddress`, `seller_attributes`).
   */
  static reversePayload(req: CreateShipmentRequest): Record<string, unknown> {
    const c = req.receiver;
    const w = req.returnAddress;
    return {
      client_order_number: req.shipmentNo,
      client_request_id: req.shipmentNo,
      total_amount: rupees(req.declaredValuePaise),
      price: rupees(req.declaredValuePaise),
      eway_bill: '',
      weight: req.packages.reduce((s, p) => s + p.weightG, 0),
      address_attributes: {
        name: c.name,
        phone_number: c.phone,
        sms_contact: c.phone,
        alternate_contact: '',
        address_line: [c.line1, c.line2].filter(Boolean).join(', '),
        city: c.city,
        state: c.state,
        pincode: c.pincode,
        country: c.country || 'India',
      },
      seller_attributes: {
        name: w.name,
        phone: w.phone,
        address_line: [w.line1, w.line2].filter(Boolean).join(', '),
        city: w.city,
        state: w.state,
        pincode: w.pincode,
        unique_code: req.pickupLocationName,
      },
      skus_attributes: req.lines.map((l) => ({
        client_sku_id: l.sku,
        name: l.title,
        quantity: l.qty,
        price: rupees(l.unitPricePaise),
        hsn_code: l.hsn ?? '',
        invoice_id: req.invoiceNo ?? '',
        qc_required: false,
      })),
    };
  }

  /**
   * NDR action body (exported for tests), or null when Shadowfax cannot take the action by API:
   * re-attempt (optionally on a date), address / phone update, and RTO.
   */
  static ndrPayload(input: NdrActionInput): Record<string, unknown> | null {
    const base = { awb_number: input.awb, remarks: input.instructions ?? '' };
    switch (input.action) {
      case 'reattempt':
        return {
          ...base,
          action: 'reattempt',
          ...(input.date ? { reattempt_date: input.date } : {}),
        };
      case 'rto':
        return { ...base, action: 'rto' };
      case 'update_address': {
        const a = input.address;
        if (!a?.line1 || !a.pincode) return null;
        return {
          ...base,
          action: 'update_details',
          ...(input.date ? { reattempt_date: input.date } : {}),
          customer_details: {
            ...(a.name ? { name: a.name } : {}),
            ...(a.phone ? { contact: a.phone } : {}),
            address_line_1: a.line1,
            address_line_2: a.line2 ?? '',
            ...(a.city ? { city: a.city } : {}),
            ...(a.state ? { state: a.state } : {}),
            pincode: a.pincode,
          },
        };
      }
      default:
        return null;
    }
  }

  async createShipment(
    _account: CourierAccount,
    req: CreateShipmentRequest,
  ): Promise<CreateShipmentResult> {
    const res = req.reverse
      ? await this.call('/api/v3/clients/requests', ShadowfaxAdapter.reversePayload(req))
      : await this.call('/api/v3/clients/orders/', ShadowfaxAdapter.createPayload(req));
    const data = (res.data ?? res) as Record<string, unknown>;
    const reason = failure(res);
    if (reason || !data.awb_number)
      throw new CourierApiError(`Shadowfax refused the shipment: ${reason ?? 'no AWB returned'}`);
    const awb = String(data.awb_number);
    let courierLabelPdf: Buffer | null = null;
    let labelError: string | null = null;
    if (!req.reverse) {
      try {
        courierLabelPdf = await this.label(awb);
      } catch (error) {
        labelError = (error as Error).message;
      }
    }
    const edd = (data.promised_delivery_date ?? data.edd) as string | undefined;
    return {
      awb,
      routingCode: (data.sort_code as string | undefined) ?? null,
      subCourier: null,
      courierLabelPdf,
      expectedDeliveryDate: shadowfaxDay(edd),
      raw: labelError ? { ...res, labelError } : res,
    };
  }

  /** Shadowfax label PDF for one AWB. */
  async label(awb: string): Promise<Buffer> {
    const pdf = await this.api.call<Buffer>('/api/v3/clients/orders/label/', {
      headers: this.headers(),
      expect: 'binary',
      query: { awb_numbers: awb, format: 'pdf' },
    });
    if (!pdf.length || pdf.subarray(0, 4).toString() !== '%PDF')
      throw new CourierApiError(`Shadowfax did not send a PDF label for ${awb}`);
    return pdf;
  }

  async cancelShipment(_account: CourierAccount, awb: string): Promise<void> {
    const res = await this.call('/api/v3/clients/orders/cancel/', {
      awb_number: awb,
      cancel_remarks: 'Cancelled by seller',
    });
    const reason = failure(res);
    if (reason) throw new CourierApiError(`Shadowfax could not cancel ${awb}: ${reason}`);
  }

  /** Shadowfax has no manifest call; the order create registers the shipment. */
  async createManifest(): Promise<{ courierManifestId: string | null }> {
    return { courierManifestId: null };
  }

  /**
   * Shadowfax assigns a pickup rider from the order's `pickup_details` (registered pickup
   * location); there is no separate pickup request. Recorded as scheduled with our reference.
   */
  async requestPickup(
    _account: CourierAccount,
    req: PickupRequest,
  ): Promise<{ courierPickupId: string; status: 'requested' | 'scheduled' }> {
    return {
      courierPickupId: `SFX-AUTO-${req.pickupDate}-${req.pickupLocationName}`,
      status: 'scheduled',
    };
  }

  async track(_account: CourierAccount, awbs: string[]): Promise<RawCourierScan[]> {
    const out: RawCourierScan[] = [];
    for (const awb of awbs) {
      const res = await this.api.call(`/api/v3/clients/orders/${encodeURIComponent(awb)}/track/`, {
        headers: this.headers(),
      });
      out.push(...parseShadowfaxTracking(res, awb));
    }
    return out.sort((a, b) => a.at.localeCompare(b.at));
  }

  parseWebhook(body: unknown): RawCourierScan[] {
    return parseShadowfaxPush(body);
  }

  async submitNdrAction(_account: CourierAccount, input: NdrActionInput): Promise<NdrActionResult> {
    const payload = ShadowfaxAdapter.ndrPayload(input);
    if (!payload)
      return unsupported(
        input.action === 'update_address'
          ? 'Shadowfax needs the new address line and pincode to update an address.'
          : `Shadowfax does not take the NDR action "${String(input.action)}" by API.`,
      );
    const res = await this.call('/api/v3/clients/orders/ndr/', payload);
    const reason = failure(res);
    const data = (res.data ?? res) as Record<string, unknown>;
    const ref = data.request_id ?? data.ndr_id ?? data.id;
    return {
      supported: true,
      accepted: !reason,
      reference: ref === undefined || ref === null ? null : String(ref),
      message: reason,
      raw: res,
    };
  }

  private headers(): Record<string, string> {
    return { Authorization: `Token ${this.credentials.token}` };
  }

  private call(path: string, body: unknown): Promise<Record<string, unknown>> {
    return this.api.call(path, { method: 'POST', headers: this.headers(), body });
  }
}

interface ShadowfaxEvent {
  awb_number?: string;
  status?: string;
  status_id?: string;
  event?: string;
  location?: string;
  current_location?: string;
  created?: string;
  event_timestamp?: string;
  timestamp?: string;
  remarks?: string;
  comments?: string;
  ndr_remarks?: string;
  received_by?: string;
  delivered_to?: string;
  receiver_relation?: string;
  otp_verified?: boolean;
  promised_delivery_date?: string;
}

const NDR_IDS = new Set([
  'cid',
  'nc',
  'na',
  'cna',
  'customer_refused',
  'cancelled_by_customer',
  'address_issue',
  'cod_not_ready',
  'otp_not_provided',
  'undelivered',
  'reopen_ndr',
]);

function toScan(awb: string, e: ShadowfaxEvent, edd: string | null): RawCourierScan {
  const id = (e.status_id ?? e.event ?? e.status ?? 'unknown').trim().toLowerCase();
  const remarks = (e.ndr_remarks ?? e.remarks ?? e.comments ?? '').trim();
  const receiver = e.received_by ?? e.delivered_to;
  return {
    awb,
    code: `SFX:${id}`,
    text: [e.status, remarks].filter(Boolean).join(' - '),
    location: (e.current_location ?? e.location)?.trim() || null,
    at: istToIso(e.event_timestamp ?? e.created ?? e.timestamp),
    ndrReason: NDR_IDS.has(id) ? (remarks ? `${id}: ${remarks}` : id) : null,
    expectedDeliveryDate: edd,
    pod:
      id === 'delivered' && (receiver || e.otp_verified !== undefined)
        ? {
            receiverName: receiver ?? null,
            relation: e.receiver_relation ?? null,
            ...(e.otp_verified !== undefined ? { otpVerified: e.otp_verified } : {}),
          }
        : null,
    raw: e as Record<string, unknown>,
  };
}

/**
 * Expected delivery day (`yyyy-mm-dd`, IST). A bare `yyyy-mm-dd` is kept as is: `istToIso` reads a
 * date-only ISO value as invalid and would return the current time.
 */
export function shadowfaxDay(value: string | undefined | null): string | null {
  if (!value) return null;
  const plain = value.trim().match(/^(\d{4}-\d{2}-\d{2})$/);
  if (plain) return plain[1];
  const at = Date.parse(istToIso(value));
  return new Date(at + 330 * 60_000).toISOString().slice(0, 10);
}

const eddOf = shadowfaxDay;

/**
 * Track answer → scans (oldest first): `{ message, order_details: { awb_number,
 * promised_delivery_date }, tracking_details: [{ status, status_id, location, created, remarks }] }`
 * (also accepted under `data`).
 */
export function parseShadowfaxTracking(
  res: Record<string, unknown>,
  awbHint = '',
): RawCourierScan[] {
  const reason = failure(res);
  if (reason) {
    if (/not found|invalid awb|does not exist/i.test(reason)) return [];
    throw new CourierApiError(`Shadowfax tracking failed: ${reason}`);
  }
  const data = (res.data ?? res) as Record<string, unknown>;
  const order = (data.order_details ?? {}) as Record<string, string | undefined>;
  const awb = order.awb_number ?? (data.awb_number as string | undefined) ?? awbHint;
  const edd = eddOf(order.promised_delivery_date ?? (data.promised_delivery_date as string));
  return ((data.tracking_details as ShadowfaxEvent[] | undefined) ?? [])
    .map((e) => toScan(awb, e, edd))
    .sort((a, b) => a.at.localeCompare(b.at));
}

/** Push webhook: one event (`{ awb_number, status_id, status, event_timestamp, … }`) or a list. */
export function parseShadowfaxPush(body: unknown): RawCourierScan[] {
  const events = (Array.isArray(body) ? body : [body]) as (ShadowfaxEvent | null)[];
  return events
    .filter((e): e is ShadowfaxEvent => !!e?.awb_number && !!(e.status_id ?? e.event ?? e.status))
    .map((e) => toScan(String(e.awb_number), e, eddOf(e.promised_delivery_date)));
}
