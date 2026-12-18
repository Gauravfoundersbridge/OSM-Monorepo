import type { CourierAccount } from '../../couriers/courier-account.entity';
import {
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
 * Xpressbees adapter (Build Spec 1 §13; design note 09). Auth: `Authorization: Bearer <token>`
 * with the account's B2C token; the B2B token is used for heavy shipments (total package weight
 * over 20 kg, or an account with the `heavy` service).
 *
 * Endpoints (Xpressbees shipping API, base `courierBaseUrls.xpressbees` =
 * `https://shipment.xbees.in/api`), all to be confirmed on the brand's staging account:
 * - `POST /shipments2`              create shipment → `data.awb_number`, `data.label` (PDF URL)
 * - `POST /shipments2/cancel`       cancel by `{ awb }`
 * - `POST /shipments2/manifest`     manifest by `{ awbs: [] }` → manifest PDF URL
 * - `GET  /shipments2/track/:awb`   tracking history, one AWB per call
 * - `POST /ndr/create`              NDR actions `re-attempt`, `change_address`, `rto`
 *   (`rto` is not in every version of the public docs; confirm it is enabled for the account)
 * - webhook push: one status event per call (`awb_number`, `status_code`, `event_time`, …)
 *
 * Pickups: Xpressbees raises the pickup itself from manifested shipments (`request_auto_pickup`),
 * so `requestPickup` makes no call and returns a pseudo id.
 *
 * Scan codes: `XB:<status_code>` (e.g. `XB:IT`, `XB:RT-DL`); an exception (NDR) scan with a
 * reason code is `XB:EX:<ndr_reason_code>` (e.g. `XB:EX:CNA`). Times are IST without an offset.
 */

/** Heavy shipments go on the B2B token (Xpressbees B2B starts at 20 kg). */
export const XPRESSBEES_B2B_MIN_WEIGHT_G = 20_000;

interface XpressbeesEvent {
  awb_number?: string | number;
  awb?: string | number;
  status?: string;
  status_code?: string;
  ndr_reason_code?: string;
  ndr_reason?: string;
  message?: string;
  location?: string;
  event_time?: string;
  edd?: string;
  received_by?: string;
  [key: string]: unknown;
}

const NOT_SUPPORTED: NdrActionResult = {
  supported: false,
  accepted: false,
  reference: null,
  message: null,
  raw: {},
};

export class XpressbeesAdapter implements CourierAdapter {
  readonly provider = 'xpressbees';
  private readonly client: CourierHttp;

  constructor(private readonly ctx: AdapterContext) {
    this.client = new CourierHttp({ name: 'Xpressbees', baseUrl: ctx.baseUrl, http: ctx.http });
  }

  /** True when the shipment must go on the B2B token. */
  static isHeavy(req: CreateShipmentRequest, account?: Pick<CourierAccount, 'services'>): boolean {
    const weight = req.packages.reduce((s, p) => s + p.weightG, 0);
    return weight > XPRESSBEES_B2B_MIN_WEIGHT_G || !!account?.services?.includes('heavy');
  }

  /**
   * The `POST /shipments2` body (exported for tests). Forward: `pickup` is our location and
   * `consignee` the customer. Reverse (`payment_type: reverse`, the RVP product): `pickup` is the
   * customer and `consignee` our return location. Weight in grams, dimensions in cm, money in ₹.
   */
  static createPayload(req: CreateShipmentRequest): Record<string, unknown> {
    const weight = req.packages.reduce((s, p) => s + p.weightG, 0);
    const first = req.packages[0];
    const from = req.reverse ? req.receiver : req.sender;
    const to = req.reverse ? req.returnAddress : req.receiver;
    const cod = !req.reverse && req.paymentMode === 'cod';
    return {
      order_number: req.shipmentNo,
      unique_order_number: 'yes',
      payment_type: req.reverse ? 'reverse' : cod ? 'cod' : 'prepaid',
      order_amount: rupees(req.declaredValuePaise),
      discount: 0,
      shipping_charges: 0,
      cod_charges: 0,
      collectable_amount: cod ? rupees(req.codAmountPaise) : 0,
      package_weight: weight,
      package_length: first ? first.lengthMm / 10 : undefined,
      package_breadth: first ? first.widthMm / 10 : undefined,
      package_height: first ? first.heightMm / 10 : undefined,
      request_auto_pickup: 'yes',
      invoice_number: req.invoiceNo ?? undefined,
      invoice_date: req.invoiceDate ?? undefined,
      consignee: {
        name: to.name,
        address: to.line1,
        address_2: to.line2 ?? '',
        city: to.city,
        state: to.state,
        pincode: to.pincode,
        phone: to.phone,
      },
      pickup: {
        warehouse_name: req.reverse ? `RVP-${req.shipmentNo}` : req.pickupLocationName,
        name: from.name,
        address: from.line1,
        address_2: from.line2 ?? '',
        city: from.city,
        state: from.state,
        pincode: from.pincode,
        phone: from.phone,
        gst_number: from.gstin ?? undefined,
      },
      order_items: req.lines.map((l) => ({
        name: l.title,
        qty: l.qty,
        price: rupees(l.unitPricePaise),
        sku: l.sku,
        hsn: l.hsn ?? undefined,
      })),
    };
  }

  /** The `POST /ndr/create` body (exported for tests); null when Xpressbees cannot do it. */
  static ndrPayload(input: NdrActionInput): Record<string, unknown>[] | null {
    if (input.action === 'rto') return [{ awb: input.awb, action: 'rto', action_data: {} }];
    if (input.action === 'update_address') {
      if (!input.address) return null;
      return [
        {
          awb: input.awb,
          action: 'change_address',
          action_data: {
            ...(input.address.name ? { name: input.address.name } : {}),
            address_1: input.address.line1,
            address_2: [input.address.line2, input.address.city, input.address.state]
              .filter(Boolean)
              .join(', '),
            ...(input.address.phone ? { phone: input.address.phone } : {}),
          },
        },
      ];
    }
    const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    return [
      {
        awb: input.awb,
        action: 're-attempt',
        action_data: {
          re_attempt_date: input.date || tomorrow,
          ...(input.instructions ? { remarks: input.instructions } : {}),
        },
      },
    ];
  }

  async createShipment(
    account: CourierAccount,
    req: CreateShipmentRequest,
  ): Promise<CreateShipmentResult> {
    const heavy = XpressbeesAdapter.isHeavy(req, account ?? this.ctx.account);
    const res = await this.call('/shipments2', XpressbeesAdapter.createPayload(req), heavy);
    const data = (res.data ?? {}) as Record<string, unknown>;
    if (res.status === false || !data.awb_number)
      throw new CourierApiError(
        `Xpressbees refused the shipment: ${String(res.message ?? data.message ?? 'no reason given')}`,
      );
    return {
      awb: String(data.awb_number),
      routingCode: (data.sort_code as string | undefined) ?? null,
      subCourier: (data.courier_name as string | undefined) ?? null,
      courierLabelPdf: await this.label(data.label),
      expectedDeliveryDate: null,
      raw: res,
    };
  }

  async cancelShipment(_account: CourierAccount, awb: string): Promise<void> {
    const res = await this.call('/shipments2/cancel', { awb });
    if (res.status === false)
      throw new CourierApiError(
        `Xpressbees could not cancel ${awb}: ${String(res.message ?? 'no reason given')}`,
      );
  }

  async createManifest(
    _account: CourierAccount,
    input: { manifestNo: string; pickupLocationName: string; awbs: string[] },
  ): Promise<{ courierManifestId: string | null }> {
    const res = await this.call('/shipments2/manifest', { awbs: input.awbs });
    if (res.status === false)
      throw new CourierApiError(
        `Xpressbees could not create the manifest: ${String(res.message ?? 'no reason given')}`,
      );
    return { courierManifestId: typeof res.data === 'string' ? res.data : null };
  }

  /** Xpressbees schedules the pickup itself from manifested shipments; nothing to call. */
  async requestPickup(
    _account: CourierAccount,
    req: PickupRequest,
  ): Promise<{ courierPickupId: string; status: 'requested' | 'scheduled' }> {
    return {
      courierPickupId: `XB-AUTO-${req.pickupLocationName}-${req.pickupDate}`,
      status: 'scheduled',
    };
  }

  async track(_account: CourierAccount, awbs: string[]): Promise<RawCourierScan[]> {
    const out: RawCourierScan[] = [];
    for (const awb of awbs) {
      const res = await this.client.call(`/shipments2/track/${encodeURIComponent(awb)}`, {
        headers: this.auth(false),
      });
      out.push(...parseXpressbeesTracking(res));
    }
    return out.sort((a, b) => a.at.localeCompare(b.at));
  }

  parseWebhook(body: unknown): RawCourierScan[] {
    return parseXpressbeesWebhook(body);
  }

  async submitNdrAction(_account: CourierAccount, input: NdrActionInput): Promise<NdrActionResult> {
    const payload = XpressbeesAdapter.ndrPayload(input);
    if (!payload) return NOT_SUPPORTED;
    const res = await this.client.call<unknown>('/ndr/create', {
      method: 'POST',
      body: payload,
      headers: this.auth(false),
    });
    const first = (Array.isArray(res) ? res[0] : res) as Record<string, unknown> | undefined;
    const failed = !first || first.status === false || first.success === false;
    return {
      supported: true,
      accepted: !failed,
      reference: (first?.reference_id as string | undefined) ?? (first?.id as string) ?? null,
      message: failed ? String(first?.message ?? 'rejected') : null,
      raw: (Array.isArray(res) ? { results: res } : res) as Record<string, unknown>,
    };
  }

  private auth(heavy: boolean): Record<string, string> {
    const token = heavy ? this.ctx.credentials.b2bToken : this.ctx.credentials.b2cToken;
    if (!token)
      throw new CourierApiError(
        heavy
          ? 'Xpressbees B2B token is missing; add it on the courier account to ship over 20 kg.'
          : 'Xpressbees B2C token is missing; update the courier account.',
      );
    return { Authorization: `Bearer ${token}` };
  }

  private call(path: string, body: unknown, heavy = false): Promise<Record<string, unknown>> {
    return this.client.call(path, { method: 'POST', body, headers: this.auth(heavy) });
  }

  /** Downloads the label PDF when Xpressbees returns a URL (no auth: it is a signed link). */
  private async label(url: unknown): Promise<Buffer | null> {
    if (typeof url !== 'string' || !/^https?:\/\//.test(url)) return null;
    try {
      return await this.client.call<Buffer>(url, { expect: 'binary' });
    } catch {
      return null; // The platform label is printed instead; the URL stays in `raw`.
    }
  }
}

function eventScan(awb: string, e: XpressbeesEvent, edd: string | null): RawCourierScan {
  const status = (e.status_code ?? e.status ?? 'UNKNOWN').toString().trim().toUpperCase();
  const reason = e.ndr_reason_code?.trim() || null;
  const isNdr = status === 'EX' || status === 'UD';
  const code = isNdr && reason ? `XB:${status}:${reason.toUpperCase()}` : `XB:${status}`;
  const isPod = status === 'DL' || status === 'DLVD';
  return {
    awb,
    code,
    text: [e.message ?? e.status, isNdr ? e.ndr_reason : null].filter(Boolean).join(' - '),
    location: e.location ?? null,
    at: istToIso(e.event_time),
    ndrReason: isNdr ? (reason ?? e.ndr_reason ?? e.message ?? null) : null,
    expectedDeliveryDate: edd ? edd.slice(0, 10) : null,
    pod: isPod ? { receiverName: e.received_by ?? null } : null,
    raw: e as Record<string, unknown>,
  };
}

/** `GET /shipments2/track/:awb` answer → scans: `{ status, data: { awb_number, edd, history[] } }`. */
export function parseXpressbeesTracking(res: Record<string, unknown>): RawCourierScan[] {
  const data = res.data as Record<string, unknown> | undefined;
  if (!data) return [];
  const awb = String(data.awb_number ?? '');
  const edd = (data.edd as string | undefined) ?? null;
  const history = (data.history as XpressbeesEvent[] | undefined) ?? [];
  return history.map((e) => eventScan(awb, e, edd)).sort((a, b) => a.at.localeCompare(b.at));
}

/** Xpressbees push webhook: one event (or an array of events) per call. */
export function parseXpressbeesWebhook(body: unknown): RawCourierScan[] {
  const items = (Array.isArray(body) ? body : [body]) as XpressbeesEvent[];
  const out: RawCourierScan[] = [];
  for (const e of items) {
    const awb = e?.awb_number ?? e?.awb;
    if (!awb || !(e.status_code ?? e.status)) continue;
    out.push(eventScan(String(awb), e, (e.edd as string | undefined) ?? null));
  }
  return out;
}
