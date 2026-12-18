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
import { CallOptions, CourierHttp, istToIso, rupees } from './http';

/**
 * Shiprocket aggregator adapter (Build Spec 1 §13; design note 09). Base URL
 * `https://apiv2.shiprocket.in/v1/external`. Endpoints used (confirm each on the brand's
 * Shiprocket account before go-live; Shiprocket's API docs were not reachable when this was
 * written, so field names follow their published examples):
 *
 * - `POST /auth/login` {email, password} → `token` (valid ~10 days; cached per email, refreshed one
 *   day early, and re-fetched once when a call is rejected with 401/403).
 * - `POST /orders/create/adhoc` (forward) or `POST /orders/create/return` (reverse pickup)
 *   → `order_id`, `shipment_id`.
 * - `POST /courier/assign/awb` {shipment_id, courier_id?, is_return?} → `response.data.awb_code`,
 *   `courier_name`. `courier_id` is the child account's `aggregatorCourierId` (Shiprocket
 *   `courier_company_id`); without it Shiprocket assigns its recommended courier.
 * - `POST /courier/generate/label` {shipment_id: [id]} → `label_url` (downloaded as the courier label).
 * - `POST /orders/cancel/shipment/awbs` {awbs: [awb]}.
 * - `POST /courier/generate/pickup` and `POST /manifests/generate` {shipment_id: [ids]}.
 * - `GET /courier/track/awb/{awb}` → `tracking_data`.
 * - `POST /ndr/{awb}/action` {action: 're-attempt' | 'return', comments, deferred_date?}.
 *
 * Shipment ids: manifest and pickup take Shiprocket shipment ids, while the platform only hands
 * the adapter AWBs. `createManifest` resolves each AWB through the tracking API
 * (`tracking_data.shipment_track[0].shipment_id`), then books the pickup and generates the
 * manifest for those shipments in one go. `requestPickup` (which carries no AWBs) therefore only
 * acknowledges the pickup that the manifest step booked.
 *
 * Scan codes: `SR:<Shiprocket shipment status id>` (`tracking/status-maps/shiprocket.ts`); a
 * scan without an id (`sr-status: NA`) is emitted as `SR:NA` and maps by its text.
 */

type Json = Record<string, unknown>;

const TOKEN_TTL_MS = 10 * 24 * 60 * 60 * 1000;
const REFRESH_EARLY_MS = 24 * 60 * 60 * 1000;
const TRACK_CONCURRENCY = 5;

/** Login tokens by API user email (module-level so every adapter instance shares them). */
const tokens = new Map<string, { token: string; expiresAt: number }>();

/** Clears the token cache (tests). */
export function clearShiprocketTokens(): void {
  tokens.clear();
}

const str = (v: unknown): string | null =>
  v === undefined || v === null || v === '' ? null : String(v);

function splitName(name: string): { first: string; last: string } {
  const parts = name.trim().split(/\s+/);
  return { first: parts[0] ?? name, last: parts.slice(1).join(' ') };
}

/** `2026-12-11` or ISO → Shiprocket's `YYYY-MM-DD HH:mm` (IST); `now` when there is no invoice date. */
function orderDate(value: string | null, now: Date): string {
  const parsed = value ? new Date(value.length === 10 ? `${value}T00:00:00+05:30` : value) : now;
  const date = Number.isNaN(parsed.getTime()) ? now : parsed;
  const ist = new Date(date.getTime() + 330 * 60_000);
  return ist.toISOString().slice(0, 16).replace('T', ' ');
}

/** Shiprocket's webhook stamps time as `dd mm yyyy hh:mm:ss`; tracking uses `yyyy-mm-dd hh:mm:ss`. */
export function shiprocketTime(value: string | null | undefined): string {
  const v = (value ?? '').trim();
  const spaced = v.match(/^(\d{2}) (\d{2}) (\d{4})(.*)$/);
  return istToIso(spaced ? `${spaced[1]}-${spaced[2]}-${spaced[3]}${spaced[4]}` : v);
}

function parcel(req: CreateShipmentRequest) {
  const first = req.packages[0];
  const weightG = req.packages.reduce((s, p) => s + p.weightG, 0);
  return {
    length: first ? Math.max(1, Math.round(first.lengthMm / 10)) : 10,
    breadth: first ? Math.max(1, Math.round(first.widthMm / 10)) : 10,
    height: first ? Math.max(1, Math.round(first.heightMm / 10)) : 10,
    weight: Number(Math.max(weightG / 1000, 0.05).toFixed(3)),
  };
}

function orderItems(req: CreateShipmentRequest) {
  return req.lines.map((l) => ({
    name: l.title,
    sku: l.sku,
    units: l.qty,
    selling_price: rupees(l.unitPricePaise),
    discount: 0,
    tax: 0,
    ...(l.hsn ? { hsn: l.hsn } : {}),
  }));
}

/** The child account's Shiprocket `courier_company_id`, or null to let Shiprocket recommend. */
export function shiprocketCourierId(account: CourierAccount): number | null {
  if (!account.parentAccountId || !account.aggregatorCourierId) return null;
  const id = Number(account.aggregatorCourierId);
  return Number.isFinite(id) ? id : null;
}

export class ShiprocketAdapter implements CourierAdapter {
  readonly provider = 'shiprocket';
  private readonly client: CourierHttp;

  constructor(private readonly ctx: AdapterContext) {
    this.client = new CourierHttp({ name: 'Shiprocket', baseUrl: ctx.baseUrl, http: ctx.http });
  }

  /** `POST /orders/create/adhoc` body for a forward shipment (exported for tests). */
  static adhocOrderPayload(req: CreateShipmentRequest, now = new Date()): Json {
    const r = req.receiver;
    const name = splitName(r.name);
    return {
      order_id: req.shipmentNo,
      order_date: orderDate(req.invoiceDate, now),
      pickup_location: req.pickupLocationName,
      comment: `Order ${req.orderNo}`,
      billing_customer_name: name.first,
      billing_last_name: name.last,
      billing_address: r.line1,
      billing_address_2: r.line2 ?? '',
      billing_city: r.city,
      billing_pincode: r.pincode,
      billing_state: r.state,
      billing_country: r.country || 'India',
      billing_email: r.email ?? '',
      billing_phone: r.phone,
      shipping_is_billing: true,
      order_items: orderItems(req),
      payment_method: req.paymentMode === 'cod' ? 'COD' : 'Prepaid',
      shipping_charges: 0,
      total_discount: 0,
      sub_total: rupees(req.paymentMode === 'cod' ? req.codAmountPaise : req.declaredValuePaise),
      ...(req.invoiceNo ? { invoice_number: req.invoiceNo } : {}),
      ...parcel(req),
    };
  }

  /**
   * `POST /orders/create/return` body (reverse pickup): Shiprocket picks up from `receiver` (the
   * customer) and ships to `returnAddress` (our warehouse). Returns are always prepaid.
   */
  static returnOrderPayload(req: CreateShipmentRequest, now = new Date()): Json {
    const c = req.receiver;
    const w = req.returnAddress;
    const cName = splitName(c.name);
    const wName = splitName(w.name);
    return {
      order_id: req.shipmentNo,
      order_date: orderDate(req.invoiceDate, now),
      pickup_customer_name: cName.first,
      pickup_last_name: cName.last,
      pickup_address: c.line1,
      pickup_address_2: c.line2 ?? '',
      pickup_city: c.city,
      pickup_state: c.state,
      pickup_country: c.country || 'India',
      pickup_pincode: c.pincode,
      pickup_email: c.email ?? '',
      pickup_phone: c.phone,
      shipping_customer_name: wName.first,
      shipping_last_name: wName.last,
      shipping_address: w.line1,
      shipping_address_2: w.line2 ?? '',
      shipping_city: w.city,
      shipping_state: w.state,
      shipping_country: w.country || 'India',
      shipping_pincode: w.pincode,
      shipping_email: w.email ?? '',
      shipping_phone: w.phone,
      order_items: orderItems(req),
      payment_method: 'Prepaid',
      total_discount: 0,
      sub_total: rupees(req.declaredValuePaise),
      ...parcel(req),
    };
  }

  /** `POST /courier/assign/awb` body: a child account pins its courier; else Shiprocket picks. */
  static assignAwbPayload(
    account: CourierAccount,
    shipmentId: number | string,
    reverse = false,
  ): Json {
    const courierId = shiprocketCourierId(account);
    return {
      shipment_id: shipmentId,
      ...(courierId !== null ? { courier_id: courierId } : {}),
      ...(reverse ? { is_return: 1 } : {}),
    };
  }

  /** `POST /ndr/{awb}/action` body, or null when Shiprocket has no API for the action. */
  static ndrPayload(input: NdrActionInput): Json | null {
    if (input.action === 'update_address') return null;
    if (input.action === 'rto')
      return { action: 'return', comments: input.instructions || 'Return to origin requested' };
    return {
      action: 're-attempt',
      comments: input.instructions || 'Please re-attempt delivery',
      ...(input.date ? { deferred_date: input.date } : {}),
    };
  }

  async createShipment(
    account: CourierAccount,
    req: CreateShipmentRequest,
  ): Promise<CreateShipmentResult> {
    const order = req.reverse
      ? await this.authed('/orders/create/return', {
          body: ShiprocketAdapter.returnOrderPayload(req),
        })
      : await this.authed('/orders/create/adhoc', {
          body: ShiprocketAdapter.adhocOrderPayload(req),
        });
    const shipmentId = order.shipment_id;
    if (!shipmentId)
      throw new CourierApiError(
        `Shiprocket did not create the order: ${String(order.message ?? 'no reason given')}`,
      );

    const assign = await this.authed('/courier/assign/awb', {
      body: ShiprocketAdapter.assignAwbPayload(account, shipmentId as number, !!req.reverse),
    });
    const data = ((assign.response as Json | undefined)?.data ?? {}) as Json;
    const awb = str(data.awb_code);
    if (assign.awb_assign_status !== 1 || !awb)
      throw new CourierApiError(
        `Shiprocket could not assign an AWB: ${String(data.awb_assign_error ?? assign.message ?? 'no reason given')}`,
      );

    let labelUrl: string | null = null;
    let courierLabelPdf: Buffer | null = null;
    try {
      const label = await this.authed('/courier/generate/label', {
        body: { shipment_id: [shipmentId] },
      });
      labelUrl = str(label.label_url);
      if (labelUrl)
        courierLabelPdf = await this.client.call<Buffer>(labelUrl, { expect: 'binary' });
    } catch {
      // The AWB is assigned; the platform label still prints. The label can be fetched later.
    }

    return {
      awb,
      routingCode: str(data.routing_code),
      subCourier: str(data.courier_name),
      courierLabelPdf,
      expectedDeliveryDate: null,
      raw: {
        order_id: order.order_id,
        shipment_id: shipmentId,
        courier_company_id: data.courier_company_id ?? null,
        courier_name: data.courier_name ?? null,
        label_url: labelUrl,
        pickup_scheduled_date: data.pickup_scheduled_date ?? null,
      },
    };
  }

  async cancelShipment(_account: CourierAccount, awb: string): Promise<void> {
    const res = await this.authed('/orders/cancel/shipment/awbs', { body: { awbs: [awb] } });
    const code = Number(res.status_code ?? 200);
    if (code >= 400)
      throw new CourierApiError(
        `Shiprocket could not cancel ${awb}: ${String(res.message ?? code)}`,
      );
  }

  /**
   * Resolves the AWBs to Shiprocket shipment ids (tracking API), books the pickup for them and
   * generates Shiprocket's manifest. A pickup that is already booked is not an error.
   */
  async createManifest(
    _account: CourierAccount,
    input: { manifestNo: string; pickupLocationName: string; awbs: string[] },
  ): Promise<{ courierManifestId: string | null }> {
    if (!input.awbs.length) return { courierManifestId: null };
    const ids = await this.shipmentIds(input.awbs);
    try {
      await this.authed('/courier/generate/pickup', { body: { shipment_id: ids } });
    } catch (error) {
      if (!(error instanceof CourierApiError) || !/already/i.test(error.message)) throw error;
    }
    const res = await this.authed('/manifests/generate', { body: { shipment_id: ids } });
    const url = str(res.manifest_url);
    if (!url)
      throw new CourierApiError(
        `Shiprocket did not generate the manifest: ${String(res.message ?? 'no reason given')}`,
      );
    return { courierManifestId: url };
  }

  /** Shiprocket books pickups per shipment, which `createManifest` already did. */
  async requestPickup(
    _account: CourierAccount,
    req: PickupRequest,
  ): Promise<{ courierPickupId: string; status: 'requested' | 'scheduled' }> {
    return {
      courierPickupId: `shiprocket:${req.pickupLocationName}:${req.pickupDate}`,
      status: 'scheduled',
    };
  }

  async track(_account: CourierAccount, awbs: string[]): Promise<RawCourierScan[]> {
    const results = await mapLimit(awbs, TRACK_CONCURRENCY, (awb) =>
      this.authed(`/courier/track/awb/${encodeURIComponent(awb)}`, { method: 'GET' }),
    );
    return results
      .flatMap((res, i) => parseShiprocketTracking(awbs[i], res))
      .sort((a, b) => a.at.localeCompare(b.at));
  }

  parseWebhook(body: unknown): RawCourierScan[] {
    return parseShiprocketWebhook(body);
  }

  async submitNdrAction(_account: CourierAccount, input: NdrActionInput): Promise<NdrActionResult> {
    const body = ShiprocketAdapter.ndrPayload(input);
    if (!body)
      return { supported: false, accepted: false, reference: null, message: null, raw: {} };
    const res = await this.authed(`/ndr/${encodeURIComponent(input.awb)}/action`, { body });
    const code = Number(res.status_code ?? 200);
    const failed = code >= 400 || res.status === false;
    return {
      supported: true,
      accepted: !failed,
      reference: null,
      message: failed ? String(res.message ?? 'rejected') : null,
      raw: res,
    };
  }

  private async shipmentIds(awbs: string[]): Promise<number[]> {
    const tracked = await mapLimit(awbs, TRACK_CONCURRENCY, (awb) =>
      this.authed(`/courier/track/awb/${encodeURIComponent(awb)}`, { method: 'GET' }),
    );
    return tracked.map((res, i) => {
      const data = (res.tracking_data ?? {}) as Json;
      const first = (data.shipment_track as Json[] | undefined)?.[0];
      const id = Number(first?.shipment_id);
      if (!Number.isFinite(id) || id <= 0)
        throw new CourierApiError(
          `Shiprocket does not know AWB ${awbs[i]}; it cannot be manifested.`,
        );
      return id;
    });
  }

  private async token(force = false): Promise<string> {
    const email = this.ctx.credentials.email;
    const password = this.ctx.credentials.password;
    if (!email || !password)
      throw new CourierApiError(
        'Shiprocket email and password are missing; update the courier account.',
      );
    const cached = tokens.get(email);
    if (!force && cached && cached.expiresAt > Date.now()) return cached.token;
    const res = await this.client.call<Json>('/auth/login', {
      body: { email, password },
      idempotent: true,
    });
    const token = str(res.token);
    if (!token)
      throw new CourierApiError('Shiprocket login did not return a token; check the API user.');
    tokens.set(email, { token, expiresAt: Date.now() + TOKEN_TTL_MS - REFRESH_EARLY_MS });
    return token;
  }

  /** Calls Shiprocket with the cached token; logs in again once if the token is rejected. */
  private async authed(path: string, opts: CallOptions): Promise<Json> {
    const send = async (token: string) =>
      this.client.call<Json>(path, {
        ...opts,
        headers: { ...opts.headers, Authorization: `Bearer ${token}` },
      });
    const token = await this.token();
    try {
      return await send(token);
    } catch (error) {
      if (!(error instanceof CourierApiError) || !/rejected the credentials/.test(error.message))
        throw error;
      tokens.delete(this.ctx.credentials.email);
      return send(await this.token(true));
    }
  }
}

async function mapLimit<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

interface ShiprocketScan {
  date?: string;
  status?: string;
  activity?: string;
  location?: string;
  'sr-status'?: string | number;
  'sr-status-label'?: string;
}

function srCode(id: unknown): string {
  const v = str(id);
  return `SR:${v && v.toUpperCase() !== 'NA' ? v : 'NA'}`;
}

function scanText(s: ShiprocketScan): string {
  const label = s['sr-status-label'] && s['sr-status-label'] !== 'NA' ? s['sr-status-label'] : null;
  return [label, s.activity].filter(Boolean).join(' - ') || s.status || '';
}

function eddOf(value: unknown): string | null {
  const v = str(value);
  return v ? shiprocketTime(v).slice(0, 10) : null;
}

/** `GET /courier/track/awb/{awb}` answer → scans, one per `shipment_track_activities` entry. */
export function parseShiprocketTracking(awb: string, res: Json): RawCourierScan[] {
  const data = (res.tracking_data ?? {}) as Json;
  const track = (data.shipment_track as Json[] | undefined)?.[0];
  const edd = eddOf(data.etd ?? track?.edd);
  const realAwb = str(track?.awb_code) ?? awb;
  return ((data.shipment_track_activities as ShiprocketScan[] | null | undefined) ?? []).map(
    (s) => ({
      awb: realAwb,
      code: srCode(s['sr-status']),
      text: scanText(s),
      location: s.location ?? null,
      at: shiprocketTime(s.date),
      ndrReason: null,
      expectedDeliveryDate: edd,
      raw: s as Json,
    }),
  );
}

/**
 * Shiprocket webhook: `{awb, current_status, current_status_id, shipment_status,
 * shipment_status_id, current_timestamp, etd, scans: [...], courier_name}`. Emits every scan
 * (ingestion drops duplicates) plus the current status when no scan carries it.
 */
export function parseShiprocketWebhook(body: unknown): RawCourierScan[] {
  const items = (Array.isArray(body) ? body : [body]) as Json[];
  const out: RawCourierScan[] = [];
  for (const b of items) {
    const awb = str(b?.awb);
    if (!awb) continue;
    const edd = eddOf(b.etd);
    const scans = (b.scans as ShiprocketScan[] | undefined) ?? [];
    for (const s of scans)
      out.push({
        awb,
        code: srCode(s['sr-status']),
        text: scanText(s),
        location: s.location ?? null,
        at: shiprocketTime(s.date),
        ndrReason: null,
        expectedDeliveryDate: edd,
        raw: s as Json,
      });
    const currentId = str(b.shipment_status_id ?? b.current_status_id);
    if (currentId && !scans.some((s) => str(s['sr-status']) === currentId)) {
      const last = scans[scans.length - 1];
      out.push({
        awb,
        code: srCode(currentId),
        text: String(b.shipment_status ?? b.current_status ?? ''),
        location: last?.location ?? null,
        at: shiprocketTime(str(b.current_timestamp)),
        ndrReason: null,
        expectedDeliveryDate: edd,
        raw: { ...b, scans: undefined },
      });
    }
  }
  return out.sort((a, b) => a.at.localeCompare(b.at));
}
