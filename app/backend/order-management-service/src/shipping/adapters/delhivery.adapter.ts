import type { CourierAccount } from '../../couriers/courier-account.entity';
import {
  AwbPool,
  CourierAdapter,
  CourierApiError,
  NdrActionInput,
  NdrActionResult,
  CreateShipmentRequest,
  CreateShipmentResult,
  PickupRequest,
  RawCourierScan,
} from './courier-adapter';

/**
 * Delhivery B2C adapter (Build Spec 1 §13): label/manifestation (`/api/cmu/create.json`),
 * cancellation (`/api/p/edit`), pickup request (`/fm/request/new/`), tracking
 * (`/api/v1/packages/json/`) and the push webhook. Auth: `Authorization: Token <apiToken>`.
 *
 * Scan code convention for tracking ingestion: `code = "<ScanType>:<StatusCode>"` when Delhivery
 * sends a status code (e.g. `UD:X-PPOM`, `UD:EOD-74`, `DL:EOD-38`, `RT:RT-101`), else
 * `"<ScanType>:<Status>"` (e.g. `UD:Manifested`, `DL:Delivered`). ScanType UD = forward
 * undelivered/in progress, PP = pickup pending, DL = delivered/dispatched terminal, RT = return.
 */
export interface DelhiveryCredentials {
  apiToken: string;
  clientName?: string;
}

type Fetch = typeof fetch;

const money = (paise: number) => Number((paise / 100).toFixed(2));

export class DelhiveryAdapter implements CourierAdapter {
  readonly provider = 'delhivery';

  constructor(
    private readonly baseUrl: string,
    private readonly credentials: DelhiveryCredentials,
    private readonly http: Fetch = fetch,
    /** Pre-fetched waybills (design note 09); without it Delhivery assigns one at create. */
    private readonly awbPool: AwbPool | null = null,
  ) {}

  /** How many waybills one pre-fetch asks for. */
  static readonly PREFETCH = 50;

  /**
   * Bulk waybill pre-fetch (`GET /waybill/api/bulk/json/?count=N`, §13 note "waybill pre-fetch in
   * bulk"). Delhivery answers a comma-separated list (sometimes JSON-quoted).
   */
  static parseWaybills(res: unknown): string[] {
    const text = typeof res === 'string' ? res : JSON.stringify(res);
    return text
      .replace(/["\[\]{}]/g, '')
      .split(/[,\s]+/)
      .map((w) => w.trim())
      .filter((w) => /^\d{8,20}$/.test(w));
  }

  private async nextWaybill(): Promise<string> {
    if (!this.awbPool) return '';
    const pooled = await this.awbPool.take('default');
    if (pooled) return pooled;
    const res = await this.call(`/waybill/api/bulk/json/?count=${DelhiveryAdapter.PREFETCH}`, {
      method: 'GET',
    }).catch(() => null);
    const fetched = res ? DelhiveryAdapter.parseWaybills(res.waybills ?? res) : [];
    if (!fetched.length) return '';
    const [first, ...rest] = fetched;
    await this.awbPool.add('default', rest);
    return first;
  }

  /** The JSON payload Delhivery expects inside `data=` (exported for tests). */
  static createPayload(req: CreateShipmentRequest, waybill = ''): Record<string, unknown> {
    const totalWeight = req.packages.reduce((s, p) => s + p.weightG, 0);
    const first = req.packages[0];
    return {
      shipments: [
        {
          name: req.receiver.name,
          add: [req.receiver.line1, req.receiver.line2].filter(Boolean).join(', '),
          pin: req.receiver.pincode,
          city: req.receiver.city,
          state: req.receiver.state,
          country: req.receiver.country || 'India',
          phone: req.receiver.phone,
          order: req.shipmentNo,
          payment_mode: req.reverse ? 'Pickup' : req.paymentMode === 'cod' ? 'COD' : 'Prepaid',
          return_pin: req.returnAddress.pincode,
          return_city: req.returnAddress.city,
          return_phone: req.returnAddress.phone,
          return_add: req.returnAddress.line1,
          return_state: req.returnAddress.state,
          return_country: req.returnAddress.country || 'India',
          products_desc: req.lines
            .map((l) => `${l.title} x${l.qty}`)
            .join(', ')
            .slice(0, 250),
          hsn_code: req.lines
            .map((l) => l.hsn)
            .filter(Boolean)
            .join(','),
          cod_amount: req.paymentMode === 'cod' ? money(req.codAmountPaise) : 0,
          order_date: req.invoiceDate,
          total_amount: money(req.declaredValuePaise),
          seller_add: req.sender.line1,
          seller_name: req.sender.name,
          seller_inv: req.invoiceNo ?? '',
          seller_gst_tin: req.sender.gstin ?? '',
          quantity: req.lines.reduce((s, l) => s + l.qty, 0),
          waybill,
          ...(req.ewaybillNo ? { ewbn: req.ewaybillNo } : {}),
          shipment_length: first ? first.lengthMm / 10 : undefined,
          shipment_width: first ? first.widthMm / 10 : undefined,
          shipment_height: first ? first.heightMm / 10 : undefined,
          weight: totalWeight,
          shipping_mode: req.mode === 'express' ? 'Express' : 'Surface',
          address_type: 'home',
        },
      ],
      pickup_location: { name: req.pickupLocationName },
    };
  }

  async createShipment(
    _account: CourierAccount,
    req: CreateShipmentRequest,
  ): Promise<CreateShipmentResult> {
    const payload = DelhiveryAdapter.createPayload(req, await this.nextWaybill());
    const body = `format=json&data=${encodeURIComponent(JSON.stringify(payload))}`;
    const res = await this.call('/api/cmu/create.json', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    });
    const pkg = (res.packages as Record<string, unknown>[] | undefined)?.[0];
    if (!pkg || pkg.status !== 'Success' || !pkg.waybill) {
      const remarks = (pkg?.remarks as string[] | undefined)?.join('; ') || String(res.rmk ?? '');
      throw new CourierApiError(`Delhivery refused the shipment: ${remarks || 'no reason given'}`);
    }
    return {
      awb: String(pkg.waybill),
      routingCode: (pkg.sort_code as string | undefined) ?? null,
      subCourier: null,
      courierLabelPdf: null,
      expectedDeliveryDate: null,
      raw: res,
    };
  }

  async cancelShipment(_account: CourierAccount, awb: string): Promise<void> {
    const res = await this.call('/api/p/edit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ waybill: awb, cancellation: 'true' }),
    });
    if (res.status === false || res.error)
      throw new CourierApiError(
        `Delhivery could not cancel ${awb}: ${String(res.remark ?? res.error)}`,
      );
  }

  /** Delhivery manifests at label creation (`create.json`); no separate manifest call exists. */
  async createManifest(): Promise<{ courierManifestId: string | null }> {
    return { courierManifestId: null };
  }

  async requestPickup(
    _account: CourierAccount,
    req: PickupRequest,
  ): Promise<{ courierPickupId: string; status: 'requested' | 'scheduled' }> {
    const res = await this.call('/fm/request/new/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pickup_time: slotStart(req.slot),
        pickup_date: req.pickupDate,
        pickup_location: req.pickupLocationName,
        expected_package_count: req.expectedCount,
      }),
    });
    const id = res.pickup_id ?? res.pickupId;
    if (!id)
      throw new CourierApiError(
        `Delhivery pickup request failed: ${JSON.stringify(res.pr_exist ?? res.error ?? res)}`,
      );
    return { courierPickupId: String(id), status: 'scheduled' };
  }

  async track(_account: CourierAccount, awbs: string[]): Promise<RawCourierScan[]> {
    if (!awbs.length) return [];
    const res = await this.call(
      `/api/v1/packages/json/?waybill=${encodeURIComponent(awbs.join(','))}`,
      {
        method: 'GET',
      },
    );
    return parseDelhiveryTracking(res);
  }

  parseWebhook(body: unknown): RawCourierScan[] {
    return parseDelhiveryPush(body);
  }

  /**
   * Delhivery NDR API (`POST /api/p/update`, public docs): `RE-ATTEMPT`, `DEFER_DLV` with
   * `deferred_date`, `EDIT_DETAILS` with name / address / phone. RTO is not an NDR action at
   * Delhivery (raised with the account manager), so it is reported unsupported → desk email.
   */
  async submitNdrAction(_account: CourierAccount, input: NdrActionInput): Promise<NdrActionResult> {
    if (input.action === 'rto')
      return { supported: false, accepted: false, reference: null, message: null, raw: {} };
    const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const item: Record<string, unknown> = { waybill: input.awb };
    if (input.action === 'update_address' && input.address) {
      item.act = 'EDIT_DETAILS';
      item.action_data = {
        ...(input.address.name ? { name: input.address.name } : {}),
        add: [input.address.line1, input.address.line2, input.address.city, input.address.state]
          .filter(Boolean)
          .join(', '),
        ...(input.address.phone ? { phone: input.address.phone } : {}),
      };
    } else if (input.date && input.date > tomorrow) {
      item.act = 'DEFER_DLV';
      item.action_data = { deferred_date: input.date };
    } else item.act = 'RE-ATTEMPT';
    const res = await this.call('/api/p/update', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ data: [item] }),
    });
    const reference =
      (typeof res.request_id === 'string' && res.request_id) ||
      (typeof res.upl === 'string' && res.upl) ||
      null;
    const failed = res.status === false || res.success === false || !!res.error;
    return {
      supported: true,
      accepted: !failed,
      reference,
      message: failed ? String(res.error ?? res.remark ?? 'rejected') : null,
      raw: res,
    };
  }

  private async call(path: string, init: RequestInit): Promise<Record<string, unknown>> {
    let response: Response;
    try {
      response = await this.http(`${this.baseUrl.replace(/\/$/, '')}${path}`, {
        ...init,
        headers: {
          Accept: 'application/json',
          Authorization: `Token ${this.credentials.apiToken}`,
          ...(init.headers as Record<string, string>),
        },
        signal: AbortSignal.timeout(15_000),
      });
    } catch (error) {
      throw new CourierApiError(`Delhivery is not reachable: ${(error as Error).message}`, true);
    }
    const text = await response.text();
    if (response.status === 401 || response.status === 403)
      throw new CourierApiError(
        'Delhivery rejected the API token; update the courier credentials.',
      );
    if (!response.ok)
      throw new CourierApiError(
        `Delhivery answered HTTP ${response.status}: ${text.slice(0, 200)}`,
        response.status >= 500,
      );
    try {
      return JSON.parse(text) as Record<string, unknown>;
    } catch {
      throw new CourierApiError(`Delhivery sent an unreadable answer: ${text.slice(0, 200)}`);
    }
  }
}

function slotStart(slot: string | null): string {
  const match = slot?.match(/(\d{1,2}):(\d{2})/);
  return match ? `${match[1].padStart(2, '0')}:${match[2]}:00` : '14:00:00';
}

interface DelhiveryScanDetail {
  Scan?: string;
  ScanType?: string;
  ScanDateTime?: string;
  StatusDateTime?: string;
  ScannedLocation?: string;
  Instructions?: string;
  StatusCode?: string;
  NSLCode?: string;
}

function scanCode(
  type: string | undefined,
  statusCode: string | undefined,
  status: string | undefined,
): string {
  return `${type ?? 'UD'}:${statusCode || status || 'UNKNOWN'}`;
}

function toIso(value: string | undefined): string {
  if (!value) return new Date().toISOString();
  // Delhivery sends IST without offset, e.g. 2026-12-11T14:03:22.000 or 2026-12-11 14:03:22.
  const normal = value.replace(' ', 'T');
  return /[zZ]|[+-]\d{2}:?\d{2}$/.test(normal)
    ? new Date(normal).toISOString()
    : new Date(`${normal}+05:30`).toISOString();
}

/** Tracking API answer → scans (oldest first), one per `Scans[].ScanDetail`. */
export function parseDelhiveryTracking(res: Record<string, unknown>): RawCourierScan[] {
  const out: RawCourierScan[] = [];
  for (const entry of (res.ShipmentData as { Shipment?: Record<string, unknown> }[] | undefined) ??
    []) {
    const s = entry.Shipment;
    if (!s) continue;
    const awb = String(s.AWB ?? '');
    const edd =
      (s.ExpectedDeliveryDate as string | undefined) ??
      (s.PromisedDeliveryDate as string | undefined) ??
      null;
    for (const scan of (s.Scans as { ScanDetail?: DelhiveryScanDetail }[] | undefined) ?? []) {
      const d = scan.ScanDetail;
      if (!d) continue;
      out.push({
        awb,
        code: scanCode(d.ScanType, d.StatusCode, d.Scan),
        text: [d.Scan, d.Instructions].filter(Boolean).join(' - '),
        location: d.ScannedLocation ?? null,
        at: toIso(d.ScanDateTime ?? d.StatusDateTime),
        ndrReason: d.ScanType === 'UD' && d.StatusCode?.startsWith('EOD') ? d.StatusCode : null,
        expectedDeliveryDate: edd ? toIso(edd).slice(0, 10) : null,
        raw: d as Record<string, unknown>,
      });
    }
  }
  return out.sort((a, b) => a.at.localeCompare(b.at));
}

/** Delhivery push webhook: `{ Shipment: { AWB, Status: { Status, StatusType, StatusDateTime, StatusLocation, Instructions }, NSLCode } }`. */
export function parseDelhiveryPush(body: unknown): RawCourierScan[] {
  const shipments = Array.isArray(body) ? body : [body];
  const out: RawCourierScan[] = [];
  for (const item of shipments as Record<string, unknown>[]) {
    const s = (item?.Shipment ?? item) as Record<string, unknown> | undefined;
    const status = s?.Status as Record<string, string> | undefined;
    if (!s?.AWB || !status) continue;
    const code = status.StatusCode ?? (s.NSLCode as string | undefined);
    const isPod = status.StatusType === 'DL' && /deliver/i.test(status.Status ?? '');
    out.push({
      awb: String(s.AWB),
      code: scanCode(status.StatusType, code, status.Status),
      text: [status.Status, status.Instructions].filter(Boolean).join(' - '),
      location: status.StatusLocation ?? null,
      at: toIso(status.StatusDateTime),
      ndrReason: status.StatusType === 'UD' && code?.startsWith('EOD') ? code : null,
      expectedDeliveryDate: (s.EDD as string | undefined)
        ? toIso(s.EDD as string).slice(0, 10)
        : null,
      pod: isPod ? { receiverName: (s.ReceivedBy as string | undefined) ?? null } : null,
      raw: item,
    });
  }
  return out;
}
