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
import { CourierHttp, formBody, istToIso, rupees } from './http';

/**
 * Ecom Express adapter (Build Spec 1 §13; design note 09). Auth: `username` and `password` sent
 * as form fields on every call (form-encoded bodies, `json_input` carries the JSON payload).
 *
 * Endpoints (base `courierBaseUrls.ecom_express`, staging `https://clbeta.ecomexpress.in`), all to
 * be confirmed on the brand's staging account:
 * - `POST /apiv2/fetch_awb/`             AWB range: `count`, `type` = PPD | COD | REV → `awb[]`
 * - `POST /apiv2/manifest_awb/`          forward manifest, `json_input` = `[shipment]`
 *                                        → `shipments[].success / reason`
 * - `POST /apiv2/manifest_awb_rev_v2/`   reverse pickup (REV), `json_input` =
 *                                        `{ ECOMEXPRESS-OBJECTS: { SHIPMENT } }`
 * - `POST /apiv2/cancel_awb/`            `awbs` (comma separated)
 * - `POST /apiv2/ndr_resolutions/`       `json_input` = `[{ awb, instruction: RAD | RTO, … }]`
 * - `GET  <ecom_express_tracking>`        `track_me/api/mawbd/?awb=…&username=…&password=…`,
 *                                        answers XML with `<field name="…">` elements
 * - webhook push: one JSON status event per call
 *
 * AWBs come from a pre-fetched pool per product (PPD, COD, REV): `ctx.awbPool` first, else one
 * `fetch_awb` of 50 whose rest goes back into the pool. Ecom manifests per AWB at creation, so
 * `createManifest` makes no call; Ecom raises the pickup from manifested AWBs, so `requestPickup`
 * makes no call either. Ecom does not return a label PDF (we print the platform label).
 *
 * Scan codes: `ECOM:<reason_code_number>` (e.g. `ECOM:006`, `ECOM:999`, `ECOM:221`); movement
 * scans on the return leg of an RTO shipment are `ECOM:RT-<code>` (e.g. `ECOM:RT-999`).
 */

export type EcomPool = 'PPD' | 'COD' | 'REV';

export const ECOM_AWB_BATCH = 50;

/** Codes that lock a shipment for return; later movement scans belong to the RTO leg. */
const RTO_LOCK_CODES = new Set(['127', '128']);
/** Movement codes that mean "RTO …" once the shipment is on its return leg. */
const MOVEMENT_CODES = new Set(['002', '003', '004', '005', '006', '999']);

const NOT_SUPPORTED: NdrActionResult = {
  supported: false,
  accepted: false,
  reference: null,
  message: null,
  raw: {},
};

const kg = (grams: number) => Number((grams / 1000).toFixed(3));
const cm = (mm: number | undefined) => (mm ? Number((mm / 10).toFixed(1)) : 0);

export class EcomExpressAdapter implements CourierAdapter {
  readonly provider = 'ecom_express';
  private readonly client: CourierHttp;

  constructor(private readonly ctx: AdapterContext) {
    this.client = new CourierHttp({ name: 'Ecom Express', baseUrl: ctx.baseUrl, http: ctx.http });
  }

  /** AWB pool (and Ecom product) for a request. */
  static poolFor(req: Pick<CreateShipmentRequest, 'reverse' | 'paymentMode'>): EcomPool {
    if (req.reverse) return 'REV';
    return req.paymentMode === 'cod' ? 'COD' : 'PPD';
  }

  private static common(req: CreateShipmentRequest) {
    const weight = req.packages.reduce((s, p) => s + p.weightG, 0);
    const first = req.packages[0];
    const length = cm(first?.lengthMm);
    const breadth = cm(first?.widthMm);
    const height = cm(first?.heightMm);
    return {
      PIECES: Math.max(1, req.packages.length),
      DECLARED_VALUE: rupees(req.declaredValuePaise),
      ACTUAL_WEIGHT: kg(weight),
      VOLUMETRIC_WEIGHT: Number(((length * breadth * height) / 5000).toFixed(3)),
      LENGTH: length,
      BREADTH: breadth,
      HEIGHT: height,
      ITEM_DESCRIPTION: req.lines
        .map((l) => `${l.title} x${l.qty}`)
        .join(', ')
        .slice(0, 200),
      DG_SHIPMENT: 'false',
      ADDITIONAL_INFORMATION: {
        INVOICE_NUMBER: req.invoiceNo ?? '',
        INVOICE_DATE: req.invoiceDate ?? '',
        SELLER_GSTIN: req.sender.gstin ?? '',
        GST_HSN: req.lines
          .map((l) => l.hsn)
          .filter(Boolean)
          .join(','),
        ORDER_NUMBER: req.orderNo,
      },
    };
  }

  /**
   * One shipment in the forward `manifest_awb` `json_input` (exported for tests). Product PPD or
   * COD; weight in kg, dimensions in cm, money in ₹. Pickup is our location, return our return
   * address. `ADDITIONAL_INFORMATION` field names follow Ecom's e-way bill fields (confirm).
   */
  static createPayload(req: CreateShipmentRequest, awb: string): Record<string, unknown> {
    const cod = req.paymentMode === 'cod';
    const r = req.receiver;
    const s = req.sender;
    const ret = req.returnAddress;
    return {
      AWB_NUMBER: awb,
      ORDER_NUMBER: req.shipmentNo,
      PRODUCT: cod ? 'COD' : 'PPD',
      CONSIGNEE: r.name,
      CONSIGNEE_ADDRESS1: r.line1,
      CONSIGNEE_ADDRESS2: r.line2 ?? '',
      CONSIGNEE_ADDRESS3: '',
      DESTINATION_CITY: r.city,
      PINCODE: r.pincode,
      STATE: r.state,
      MOBILE: r.phone,
      TELEPHONE: r.phone,
      COLLECTABLE_VALUE: cod ? rupees(req.codAmountPaise) : 0,
      ...EcomExpressAdapter.common(req),
      PICKUP_NAME: s.name,
      PICKUP_ADDRESS_LINE1: s.line1,
      PICKUP_ADDRESS_LINE2: s.line2 ?? '',
      PICKUP_PINCODE: s.pincode,
      PICKUP_PHONE: s.phone,
      PICKUP_MOBILE: s.phone,
      RETURN_NAME: ret.name,
      RETURN_ADDRESS_LINE1: ret.line1,
      RETURN_ADDRESS_LINE2: ret.line2 ?? '',
      RETURN_PINCODE: ret.pincode,
      RETURN_PHONE: ret.phone,
      RETURN_MOBILE: ret.phone,
    };
  }

  /**
   * The reverse pickup `manifest_awb_rev_v2` `json_input` (exported for tests): product REV, the
   * customer (`receiver`) is the REVPICKUP point and our return location the DROP point.
   */
  static reversePayload(req: CreateShipmentRequest, awb: string): Record<string, unknown> {
    const c = req.receiver;
    const d = req.returnAddress;
    return {
      'ECOMEXPRESS-OBJECTS': {
        SHIPMENT: {
          AWB_NUMBER: awb,
          ORDER_NUMBER: req.shipmentNo,
          PRODUCT: 'REV',
          REVPICKUP_NAME: c.name,
          REVPICKUP_ADDRESS1: c.line1,
          REVPICKUP_ADDRESS2: c.line2 ?? '',
          REVPICKUP_ADDRESS3: '',
          REVPICKUP_CITY: c.city,
          REVPICKUP_PINCODE: c.pincode,
          REVPICKUP_STATE: c.state,
          REVPICKUP_MOBILE: c.phone,
          REVPICKUP_TELEPHONE: c.phone,
          COLLECTABLE_VALUE: 0,
          ...EcomExpressAdapter.common(req),
          VENDOR_ID: '',
          DROP_NAME: d.name,
          DROP_ADDRESS_LINE1: d.line1,
          DROP_ADDRESS_LINE2: d.line2 ?? '',
          DROP_PINCODE: d.pincode,
          DROP_MOBILE: d.phone,
          DROP_PHONE: d.phone,
          EXTRA_INFORMATION: req.orderNo,
        },
      },
    };
  }

  /** One `ndr_resolutions` item (exported for tests); null when Ecom cannot do it. */
  static ndrPayload(input: NdrActionInput): Record<string, unknown> | null {
    if (input.action === 'rto')
      return {
        awb: input.awb,
        instruction: 'RTO',
        comments: input.instructions ?? 'Return to origin',
      };
    if (input.action === 'update_address' && !input.address) return null;
    const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const item: Record<string, unknown> = {
      awb: input.awb,
      instruction: 'RAD',
      comments: input.instructions ?? 'Re-attempt delivery',
      scheduled_delivery_date: input.date || tomorrow,
      scheduled_delivery_slot: '1',
    };
    if (input.action === 'update_address' && input.address) {
      // Ecom keeps the destination pincode (routing); a pincode change is passed as text only.
      item.consignee_address = {
        CA1: input.address.line1,
        CA2: input.address.line2 ?? '',
        CA3: [input.address.city, input.address.state].filter(Boolean).join(', '),
        CA4: input.address.pincode,
      };
      if (input.address.phone) item.mobile = input.address.phone;
    }
    return item;
  }

  async createShipment(
    _account: CourierAccount,
    req: CreateShipmentRequest,
  ): Promise<CreateShipmentResult> {
    const awb = await this.takeAwb(EcomExpressAdapter.poolFor(req));
    if (req.reverse) {
      const res = await this.post('/apiv2/manifest_awb_rev_v2/', {
        json_input: JSON.stringify(EcomExpressAdapter.reversePayload(req, awb)),
      });
      const objects = res['RESPONSE-OBJECTS'] as Record<string, unknown> | undefined;
      const wrapper = objects?.['AIRWAYBILL-OBJECTS'] as Record<string, unknown> | undefined;
      const bill = wrapper?.AIRWAYBILL as Record<string, unknown> | undefined;
      if (!bill || String(bill.success).toLowerCase() !== 'true') {
        const errors = bill?.error_list as Record<string, unknown> | undefined;
        throw new CourierApiError(
          `Ecom Express refused the reverse pickup: ${String(errors?.reason_comment ?? objects?.ERROR ?? 'no reason given')}`,
        );
      }
      return {
        awb: String(bill.airwaybill_number ?? awb),
        routingCode: null,
        subCourier: null,
        courierLabelPdf: null,
        expectedDeliveryDate: null,
        raw: res,
      };
    }
    const res = await this.post('/apiv2/manifest_awb/', {
      json_input: JSON.stringify([EcomExpressAdapter.createPayload(req, awb)]),
    });
    const shipment = (res.shipments as Record<string, unknown>[] | undefined)?.[0];
    if (!shipment || !(shipment.success === true || String(shipment.success) === 'True'))
      throw new CourierApiError(
        `Ecom Express refused the shipment: ${String(shipment?.reason || 'no reason given')}`,
      );
    return {
      awb: String(shipment.awb ?? awb),
      routingCode: null,
      subCourier: null,
      courierLabelPdf: null,
      expectedDeliveryDate: null,
      raw: res,
    };
  }

  async cancelShipment(_account: CourierAccount, awb: string): Promise<void> {
    const res = await this.client.call<unknown>('/apiv2/cancel_awb/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: formBody({ ...this.login(), awbs: awb }),
    });
    const first = (Array.isArray(res) ? res[0] : res) as Record<string, unknown> | undefined;
    if (!first || !(first.success === true || String(first.success) === 'True'))
      throw new CourierApiError(
        `Ecom Express could not cancel ${awb}: ${String(first?.reason ?? 'no reason given')}`,
      );
  }

  /** Ecom manifests each AWB at creation (`manifest_awb`); no separate manifest call exists. */
  async createManifest(): Promise<{ courierManifestId: string | null }> {
    return { courierManifestId: null };
  }

  /** Ecom raises pickups from manifested AWBs on the account's pickup route; nothing to call. */
  async requestPickup(
    _account: CourierAccount,
    req: PickupRequest,
  ): Promise<{ courierPickupId: string; status: 'requested' | 'scheduled' }> {
    return {
      courierPickupId: `ECOM-AUTO-${req.pickupLocationName}-${req.pickupDate}`,
      status: 'scheduled',
    };
  }

  async track(_account: CourierAccount, awbs: string[]): Promise<RawCourierScan[]> {
    if (!awbs.length) return [];
    const url = this.ctx.urls.ecom_express_tracking;
    if (!url) throw new CourierApiError('Ecom Express tracking URL is not configured.');
    const xml = await this.client.call<string>(url, {
      expect: 'text',
      query: { awb: awbs.join(','), ...this.login() },
    });
    return parseEcomTracking(xml);
  }

  parseWebhook(body: unknown): RawCourierScan[] {
    return parseEcomWebhook(body);
  }

  async submitNdrAction(_account: CourierAccount, input: NdrActionInput): Promise<NdrActionResult> {
    const item = EcomExpressAdapter.ndrPayload(input);
    if (!item) return NOT_SUPPORTED;
    const res = await this.client.call<unknown>('/apiv2/ndr_resolutions/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: formBody({ ...this.login(), json_input: JSON.stringify([item]) }),
    });
    const first = (Array.isArray(res) ? res[0] : res) as Record<string, unknown> | undefined;
    const ok = !!first && (first.success === true || String(first.success) === 'True');
    const errors = first?.error;
    return {
      supported: true,
      accepted: ok,
      reference: null,
      message: ok
        ? null
        : Array.isArray(errors) && errors.length
          ? errors.map(String).join('; ')
          : String(errors ?? first?.reason ?? 'rejected'),
      raw: (Array.isArray(res) ? { results: res } : res) as Record<string, unknown>,
    };
  }

  /** Takes a pooled AWB, or fetches a batch, keeps one and pools the rest. */
  private async takeAwb(pool: EcomPool): Promise<string> {
    const pooled = await this.ctx.awbPool.take(pool);
    if (pooled) return pooled;
    const res = await this.post('/apiv2/fetch_awb/', { count: ECOM_AWB_BATCH, type: pool });
    const awbs = ((res.awb as unknown[] | undefined) ?? []).map(String).filter(Boolean);
    if (String(res.success).toLowerCase() !== 'yes' || !awbs.length)
      throw new CourierApiError(
        `Ecom Express gave no ${pool} AWB numbers: ${String(res.error ?? res.reason ?? 'no reason given')}`,
      );
    const [awb, ...rest] = awbs;
    await this.ctx.awbPool.add(pool, rest);
    return awb;
  }

  private login(): { username: string; password: string } {
    const { username, password } = this.ctx.credentials;
    if (!username || !password)
      throw new CourierApiError(
        'Ecom Express username or password is missing; update the courier account.',
      );
    return { username, password };
  }

  private post(path: string, fields: Record<string, string | number>) {
    return this.client.call(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: formBody({ ...this.login(), ...fields }),
    });
  }
}

const MONTHS: Record<string, string> = {
  jan: '01',
  feb: '02',
  mar: '03',
  apr: '04',
  may: '05',
  jun: '06',
  jul: '07',
  aug: '08',
  sep: '09',
  oct: '10',
  nov: '11',
  dec: '12',
};

/** Ecom times: `11 Dec, 2026, 10:15`, `11-Dec-2026 10:15` or `2026-12-11 10:15:00` (IST). */
export function ecomTime(value: string | null | undefined): string {
  const m = value
    ?.trim()
    .match(
      /^(\d{1,2})[\s-]([A-Za-z]{3})[a-z]*,?[\s-](\d{4}),?\s*(?:(\d{1,2}):(\d{2})(?::(\d{2}))?)?/,
    );
  if (m && MONTHS[m[2].toLowerCase()]) {
    const time = m[4] ? ` ${m[4].padStart(2, '0')}:${m[5]}:${m[6] ?? '00'}` : '';
    return istToIso(`${m[1].padStart(2, '0')}-${MONTHS[m[2].toLowerCase()]}-${m[3]}${time}`);
  }
  return istToIso(value);
}

/** A calendar date (`YYYY-MM-DD`) from any Ecom date, without shifting it to UTC. */
export function ecomDate(value: string | null | undefined): string | null {
  if (!value?.trim()) return null;
  const v = value.trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(v)) return v.slice(0, 10);
  const iso = ecomTime(v);
  return new Date(new Date(iso).getTime() + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

/** `<field name="x">value</field>` values of one XML object (nested objects removed first). */
function fields(xml: string): Record<string, string> {
  const out: Record<string, string> = {};
  const re = /<field\b[^>]*\bname="([^"]+)"[^>]*>([\s\S]*?)<\/field>/gi;
  for (let m = re.exec(xml); m; m = re.exec(xml))
    if (!(m[1] in out))
      out[m[1]] = m[2]
        .replace(/<!\[CDATA\[|\]\]>/g, '')
        .replace(/&amp;/g, '&')
        .trim();
  return out;
}

const normalCode = (code: string) => (/^\d{1,2}$/.test(code) ? code.padStart(3, '0') : code);

/**
 * Tracking XML (`<ecomexpress-objects><object model="awb">…<field name="scans"><object
 * model="scan_stages">…`) → scans, oldest first. Movement scans after an RTO lock on an RTS
 * shipment become `ECOM:RT-<code>`; NDR scans keep the raw reason code in `ndrReason`.
 */
export function parseEcomTracking(xml: string): RawCourierScan[] {
  const out: RawCourierScan[] = [];
  const starts = [...xml.matchAll(/<object\b[^>]*model="awb"[^>]*>/gi)].map((m) => m.index ?? 0);
  starts.forEach((start, i) => {
    const block = xml.slice(start, starts[i + 1] ?? xml.length);
    const stageRe = /<object\b[^>]*model="scan_stages"[^>]*>([\s\S]*?)<\/object>/gi;
    const stages = [...block.matchAll(stageRe)].map((m) => fields(m[1]));
    const top = fields(block.replace(stageRe, ''));
    const awb = top.awb_number ?? '';
    if (!awb) return;
    const rts = top.rts_shipment === '1' || top.rts_shipment?.toLowerCase() === 'true';
    const edd = ecomDate(top.expected_date);
    const scans = stages
      .map((st) => ({ st, at: ecomTime(st.updated_on) }))
      .sort((a, b) => a.at.localeCompare(b.at));
    let returning = false;
    for (const { st, at } of scans) {
      const code = normalCode((st.reason_code_number || st.reason_code || 'UNKNOWN').trim());
      if (RTO_LOCK_CODES.has(code)) returning = true;
      const rtoLeg = rts && returning && MOVEMENT_CODES.has(code);
      const isNdr = /^[23]\d\d$/.test(code) && code !== '333';
      out.push({
        awb,
        code: `ECOM:${rtoLeg ? `RT-${code}` : code}`,
        text: st.status ?? '',
        location: st.location_city || st.city_name || st.location || null,
        at,
        ndrReason: isNdr ? code : null,
        expectedDeliveryDate: edd,
        pod: code === '999' && !rtoLeg ? { receiverName: top.receiver || null } : null,
        raw: { ...st, awb_number: awb },
      });
    }
  });
  return out.sort((a, b) => a.at.localeCompare(b.at));
}

/**
 * Ecom push webhook (one event, or an array): `{ awb, datetime, status, reason_code_number,
 * location, ref_awb, rts_shipment, … }`. Newer pushes carry `status_code` / `reason_code`.
 */
export function parseEcomWebhook(body: unknown): RawCourierScan[] {
  const items = (Array.isArray(body) ? body : [body]) as Record<string, unknown>[];
  const out: RawCourierScan[] = [];
  for (const e of items) {
    const awb = e?.awb ?? e?.awb_number;
    const raw = String(e?.reason_code_number ?? e?.reason_code ?? e?.status_code ?? '').trim();
    if (!awb || !raw) continue;
    const code = normalCode(raw.replace(/^-+/, '').split(/\s/)[0]);
    const rts = String(e.rts_shipment ?? '') === '1' || e.rts_shipment === true;
    const rtoLeg = rts && MOVEMENT_CODES.has(code);
    const isNdr = /^[23]\d\d$/.test(code) && code !== '333';
    out.push({
      awb: String(awb),
      code: `ECOM:${rtoLeg ? `RT-${code}` : code}`,
      text: [e.status, isNdr ? e.reason : null].filter(Boolean).map(String).join(' - '),
      location: (e.location as string | undefined) ?? (e.city as string | undefined) ?? null,
      at: ecomTime((e.datetime ?? e.updated_on) as string | undefined),
      ndrReason: isNdr ? code : null,
      expectedDeliveryDate: ecomDate(e.expected_date as string | undefined),
      pod:
        code === '999' && !rtoLeg
          ? { receiverName: (e.receiver as string | undefined) ?? null }
          : null,
      raw: e,
    });
  }
  return out;
}
