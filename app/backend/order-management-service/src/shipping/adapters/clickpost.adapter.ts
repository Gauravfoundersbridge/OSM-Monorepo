import type { CourierAccount } from '../../couriers/courier-account.entity';
import type { NdrReason } from '../../tracking/status-maps/ndr-reasons';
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
 * ClickPost aggregator adapter (Build Spec 1 §13; design note 09). Base URL
 * `https://www.clickpost.in`; every call carries `username` and `key` as query parameters.
 * Endpoints (confirm each on the brand's ClickPost account before go-live):
 *
 * - `POST /api/v3/create-order/` {pickup_info, drop_info, shipment_details, additional} →
 *   `result.waybill`, `result.label`, `result.courier_partner_id`, `result.courier_name`
 *   (docs.clickpost.ai "Order Creation for India only v3"). Reverse pickup sends
 *   `shipment_details.delivery_type = 'RVP'` with `additional.rvp_reason`.
 * - `GET /api/v1/cancel-order/?waybill&cp_id&account_code` (docs: GET, both ids required).
 * - `GET /api/v2/track-order/?waybill=a,b&cp_id` — up to 10 waybills per call (docs say GET; the
 *   docs host is `api.clickpost.in`, we use the configured base URL).
 * - NDR: `POST /api/v2/ndr-update/` with `[{waybill, cp_id, account_code, ndr_action, ...}]`.
 *   NOT verified: ClickPost's NDR action page was unreachable; the docs only confirm that
 *   re-attempt and RTO are supported. Confirm path and fields with ClickPost before go-live.
 * - Manifest and pickup: ClickPost books the pickup with the partner courier when the order is
 *   created, so `createManifest` / `requestPickup` are acknowledged without a call.
 *
 * Child accounts: `aggregatorCourierId` holds `<cp_id>:<account_code>` (e.g. `4:Delhivery
 * Surface`), ClickPost's courier partner id and the account code configured in ClickPost. The
 * aggregator account itself lets ClickPost's allocation pick; cancel and track then need the
 * shipment's `cp_id`, which the adapter cannot see (see the report / TRACKER note).
 *
 * Scan codes: `CP:<clickpost_status_code>`, mapped by `mapGeneric` in `tracking/status-maps`.
 */

type Json = Record<string, unknown>;

const TRACK_BATCH = 10;

/** ClickPost unified status codes (docs.clickpost.ai "Tracking status codes"). */
export const CLICKPOST_STATUS_NAMES: Record<number, string> = {
  0: 'NoStatusExist',
  1: 'OrderPlaced',
  2: 'PickupPending',
  3: 'PickupFailed',
  4: 'PickedUp',
  5: 'InTransit',
  6: 'OutForDelivery',
  7: 'NotServiceable',
  8: 'Delivered',
  9: 'FailedDelivery',
  10: 'Cancelled',
  11: 'RTO-Requested',
  12: 'RTO-Marked',
  13: 'RTO-OutForDelivery',
  14: 'RTO-Delivered',
  15: 'RTO-Failed',
  16: 'Lost',
  17: 'Damaged',
  18: 'ShipmentDelayed',
  19: 'ContactCustomerCare',
  20: 'ShipmentHeld',
  21: 'RTO-InTransit',
  23: 'Expired',
  25: 'OutForPickup',
  26: 'RTO-ContactCustomerCare',
  27: 'RTO-ShipmentDelay',
  28: 'AwbRegistered',
  30: 'ExchangePickup',
  31: 'ExchangeInTransit',
  32: 'ExchangeDelivered',
  48: 'PartialDelivered',
  1004: 'DestinationHubIn',
  1005: 'OriginCityIn',
  1006: 'OriginCityOut',
};

/** ClickPost NDR status / bucket codes (docs.clickpost.ai "NDR status codes") → our buckets. */
export const CLICKPOST_NDR_REASONS: Record<number, NdrReason> = {
  1: 'customer_unavailable',
  2: 'refused',
  3: 'future_delivery',
  4: 'fake_attempt_suspected',
  5: 'customer_not_contactable',
  6: 'address_issue',
  7: 'cod_not_ready',
  8: 'out_of_delivery_area',
  9: 'cancelled_by_customer',
  10: 'self_collect',
  11: 'other',
  12: 'open_delivery_requested',
  13: 'courier_issue',
  14: 'cancelled_by_customer',
  15: 'otp_not_provided',
  16: 'future_delivery',
  17: 'weather_or_disruption',
};

const str = (v: unknown): string | null =>
  v === undefined || v === null || v === '' ? null : String(v);

/** `<cp_id>:<account_code>` from a child account; nulls for the aggregator account itself. */
export function clickpostPartner(account: CourierAccount): {
  cpId: number | null;
  accountCode: string | null;
} {
  const raw = account.parentAccountId ? account.aggregatorCourierId : null;
  if (!raw) return { cpId: null, accountCode: null };
  const at = raw.indexOf(':');
  const id = Number(at < 0 ? raw : raw.slice(0, at));
  return {
    cpId: Number.isFinite(id) ? id : null,
    accountCode: at < 0 ? null : raw.slice(at + 1).trim() || null,
  };
}

const oneLine = (a: { line1: string; line2?: string | null }) =>
  [a.line1, a.line2].filter(Boolean).join(', ');

function ndrReasonOf(code: unknown): NdrReason | null {
  const n = Number(code);
  return Number.isFinite(n) ? (CLICKPOST_NDR_REASONS[n] ?? null) : null;
}

export class ClickPostAdapter implements CourierAdapter {
  readonly provider = 'clickpost';
  private readonly client: CourierHttp;

  constructor(private readonly ctx: AdapterContext) {
    this.client = new CourierHttp({ name: 'ClickPost', baseUrl: ctx.baseUrl, http: ctx.http });
  }

  /** `POST /api/v3/create-order/` body (exported for tests). */
  static createPayload(account: CourierAccount, req: CreateShipmentRequest): Json {
    const from = req.reverse ? req.receiver : req.sender;
    const to = req.reverse ? req.returnAddress : req.receiver;
    const back = req.reverse ? req.receiver : req.returnAddress;
    const first = req.packages[0];
    const partner = clickpostPartner(account);
    const cod = !req.reverse && req.paymentMode === 'cod';
    return {
      pickup_info: {
        pickup_name: from.name,
        pickup_phone: from.phone,
        pickup_email: from.email ?? '',
        pickup_address: oneLine(from),
        pickup_city: from.city,
        pickup_state: from.state,
        pickup_pincode: from.pincode,
        pickup_country: from.country || 'IN',
        ...(req.reverse ? {} : { tin: req.sender.gstin ?? '' }),
      },
      drop_info: {
        drop_name: to.name,
        drop_phone: to.phone,
        drop_email: to.email ?? '',
        drop_address: oneLine(to),
        drop_city: to.city,
        drop_state: to.state,
        drop_pincode: to.pincode,
        drop_country: to.country || 'IN',
      },
      shipment_details: {
        order_id: req.shipmentNo,
        reference_number: req.shipmentNo,
        order_type: cod ? 'COD' : 'PREPAID',
        delivery_type: req.reverse ? 'RVP' : 'FORWARD',
        cod_value: cod ? rupees(req.codAmountPaise) : 0,
        invoice_value: rupees(req.declaredValuePaise),
        invoice_number: req.invoiceNo ?? req.shipmentNo,
        ...(req.invoiceDate ? { invoice_date: req.invoiceDate } : {}),
        length: first ? Math.max(1, Math.round(first.lengthMm / 10)) : 10,
        breadth: first ? Math.max(1, Math.round(first.widthMm / 10)) : 10,
        height: first ? Math.max(1, Math.round(first.heightMm / 10)) : 10,
        weight: req.packages.reduce((s, p) => s + p.weightG, 0),
        items: req.lines.map((l) => ({
          sku: l.sku,
          description: l.title,
          quantity: l.qty,
          price: rupees(l.unitPricePaise),
          ...(l.hsn ? { additional: { hsn: l.hsn } } : {}),
        })),
        ...(partner.cpId !== null ? { courier_partner: partner.cpId } : {}),
        ...(partner.accountCode ? { account_code: partner.accountCode } : {}),
      },
      additional: {
        label: true,
        async: false,
        ...(req.invoiceDate ? { order_date: req.invoiceDate } : {}),
        ...(req.reverse ? { rvp_reason: 'Customer return' } : {}),
        return_info: {
          name: back.name,
          phone: back.phone,
          address: oneLine(back),
          city: back.city,
          state: back.state,
          pincode: back.pincode,
          country: back.country || 'IN',
        },
      },
    };
  }

  /** NDR update body (unverified, see file comment), or null when unsupported. */
  static ndrPayload(account: CourierAccount, input: NdrActionInput): Json[] | null {
    const partner = clickpostPartner(account);
    const base = {
      waybill: input.awb,
      ...(partner.cpId !== null ? { cp_id: partner.cpId } : {}),
      ...(partner.accountCode ? { account_code: partner.accountCode } : {}),
      remarks: input.instructions ?? '',
    };
    if (input.action === 'rto') return [{ ...base, ndr_action: 'RTO' }];
    if (input.action === 'update_address') {
      const a = input.address;
      if (!a) return null;
      return [
        {
          ...base,
          ndr_action: 'CHANGE_ADDRESS',
          ...(input.date ? { reattempt_date: input.date } : {}),
          address: [a.line1, a.line2, a.city, a.state].filter(Boolean).join(', '),
          pincode: a.pincode,
          ...(a.name ? { name: a.name } : {}),
          ...(a.phone ? { phone: a.phone } : {}),
        },
      ];
    }
    return [
      { ...base, ndr_action: 'RE_ATTEMPT', ...(input.date ? { reattempt_date: input.date } : {}) },
    ];
  }

  async createShipment(
    account: CourierAccount,
    req: CreateShipmentRequest,
  ): Promise<CreateShipmentResult> {
    const res = await this.client.call<Json>('/api/v3/create-order/', {
      query: this.auth(),
      body: ClickPostAdapter.createPayload(account, req),
    });
    const meta = (res.meta ?? {}) as Json;
    const result = (res.result ?? {}) as Json;
    const awb = str(result.waybill);
    if (meta.success === false || !awb)
      throw new CourierApiError(
        `ClickPost refused the shipment: ${String(meta.message ?? 'no reason given')}`,
      );
    const labelUrl = str(result.label);
    let courierLabelPdf: Buffer | null = null;
    if (labelUrl)
      courierLabelPdf = await this.client
        .call<Buffer>(labelUrl, { expect: 'binary' })
        .catch(() => null);
    return {
      awb,
      routingCode: str(result.sort_code),
      subCourier: str(result.courier_name),
      courierLabelPdf,
      expectedDeliveryDate: null,
      raw: {
        cp_id: result.courier_partner_id ?? null,
        courier_name: result.courier_name ?? null,
        account_code: result.account_code ?? null,
        order_id: res.order_id ?? null,
        tracking_id: res.tracking_id ?? null,
        label_url: labelUrl,
      },
    };
  }

  async cancelShipment(account: CourierAccount, awb: string): Promise<void> {
    const partner = clickpostPartner(account);
    if (partner.cpId === null)
      throw new CourierApiError(
        `ClickPost needs the courier partner to cancel ${awb}; cancel it in the ClickPost dashboard.`,
      );
    const res = await this.client.call<Json>('/api/v1/cancel-order/', {
      query: {
        ...this.auth(),
        waybill: awb,
        cp_id: partner.cpId,
        account_code: partner.accountCode ?? undefined,
      },
    });
    const meta = (res.meta ?? {}) as Json;
    if (meta.success === false)
      throw new CourierApiError(
        `ClickPost could not cancel ${awb}: ${String(meta.message ?? 'rejected')}`,
      );
  }

  /** ClickPost manifests with the partner courier itself; nothing to call. */
  async createManifest(): Promise<{ courierManifestId: string | null }> {
    return { courierManifestId: null };
  }

  /** ClickPost books the pickup at order creation (`pickup_time`); acknowledged without a call. */
  async requestPickup(
    _account: CourierAccount,
    req: PickupRequest,
  ): Promise<{ courierPickupId: string; status: 'requested' | 'scheduled' }> {
    return {
      courierPickupId: `clickpost:${req.pickupLocationName}:${req.pickupDate}`,
      status: 'scheduled',
    };
  }

  async track(account: CourierAccount, awbs: string[]): Promise<RawCourierScan[]> {
    const partner = clickpostPartner(account);
    const out: RawCourierScan[] = [];
    for (let i = 0; i < awbs.length; i += TRACK_BATCH) {
      const batch = awbs.slice(i, i + TRACK_BATCH);
      const res = await this.client.call<Json>('/api/v2/track-order/', {
        query: {
          ...this.auth(),
          waybill: batch.join(','),
          cp_id: partner.cpId ?? undefined,
        },
      });
      out.push(...parseClickPostTracking(res));
    }
    return out.sort((a, b) => a.at.localeCompare(b.at));
  }

  parseWebhook(body: unknown): RawCourierScan[] {
    return parseClickPostWebhook(body);
  }

  async submitNdrAction(account: CourierAccount, input: NdrActionInput): Promise<NdrActionResult> {
    const body = ClickPostAdapter.ndrPayload(account, input);
    if (!body)
      return { supported: false, accepted: false, reference: null, message: null, raw: {} };
    const res = await this.client.call<Json>('/api/v2/ndr-update/', { query: this.auth(), body });
    const meta = (res.meta ?? {}) as Json;
    const item = (res.result as Json[] | undefined)?.[0];
    const failed = meta.success === false || item?.success === false;
    return {
      supported: true,
      accepted: !failed,
      reference: str(item?.request_id),
      message: failed ? String(item?.message ?? meta.message ?? 'rejected') : null,
      raw: res,
    };
  }

  private auth(): Record<string, string> {
    const { username, apiKey } = this.ctx.credentials;
    if (!username || !apiKey)
      throw new CourierApiError(
        'ClickPost username and API key are missing; update the courier account.',
      );
    return { username, key: apiKey };
  }
}

interface ClickPostStatus {
  clickpost_status_code?: number | string;
  clickpost_status_description?: string;
  status?: string;
  location?: string;
  timestamp?: string;
  remark?: string;
}

function toScan(
  awb: string,
  s: ClickPostStatus,
  extra: { ndrCode?: unknown; edd?: string | null; raw: Json },
): RawCourierScan {
  const code = Number(s.clickpost_status_code);
  const text = [s.status ?? s.clickpost_status_description, s.remark].filter(Boolean).join(' - ');
  return {
    awb,
    code: `CP:${Number.isFinite(code) ? code : 0}`,
    text,
    location: s.location ?? null,
    at: istToIso(s.timestamp),
    ndrReason: code === 9 ? ndrReasonOf(extra.ndrCode) : null,
    expectedDeliveryDate: extra.edd ?? null,
    pod: code === 8 ? { receiverName: null } : null,
    raw: extra.raw,
  };
}

/** `GET /api/v2/track-order/` answer → scans for every valid waybill. */
export function parseClickPostTracking(res: Json): RawCourierScan[] {
  const out: RawCourierScan[] = [];
  for (const [awb, entry] of Object.entries((res.result ?? {}) as Record<string, Json | null>)) {
    if (!entry || entry.valid === false) continue;
    const additional = (entry.additional ?? {}) as Json;
    const ndr = (additional.ndr ?? {}) as Json;
    const edd = (additional.edd ?? {}) as Json;
    const eddDate = str(edd.exact_sla ?? edd.max_sla ?? additional.courier_partner_edd);
    const scans = (entry.scans as ClickPostStatus[] | undefined) ?? [];
    const latestNdr = [...scans].reverse().find((s) => Number(s.clickpost_status_code) === 9);
    for (const s of scans)
      out.push(
        toScan(awb, s, {
          ndrCode: s === latestNdr ? ndr.ndr_bucket_code : undefined,
          edd: eddDate ? eddDate.slice(0, 10) : null,
          raw: s as Json,
        }),
      );
  }
  return out.sort((a, b) => a.at.localeCompare(b.at));
}

/**
 * ClickPost status push. The docs show the status fields flat on the body
 * (`{waybill, cp_id, clickpost_status_code, status, timestamp, location, remark, additional}`);
 * a nested `status: {...}` object is accepted too.
 */
export function parseClickPostWebhook(body: unknown): RawCourierScan[] {
  const items = (Array.isArray(body) ? body : [body]) as Json[];
  const out: RawCourierScan[] = [];
  for (const b of items) {
    const awb = str(b?.waybill);
    if (!awb) continue;
    const status = (b.status && typeof b.status === 'object' ? b.status : b) as ClickPostStatus;
    if (status.clickpost_status_code === undefined) continue;
    const additional = (b.additional ?? {}) as Json;
    const edd = str(additional.courier_partner_edd);
    out.push(
      toScan(awb, status, {
        ndrCode: additional.ndr_status_code,
        edd: edd ? edd.slice(0, 10) : null,
        raw: b,
      }),
    );
  }
  return out;
}
