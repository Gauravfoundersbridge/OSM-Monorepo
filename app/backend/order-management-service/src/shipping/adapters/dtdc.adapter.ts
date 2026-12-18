import type { CourierAccount } from '../../couriers/courier-account.entity';
import {
  AdapterAddress,
  AdapterContext,
  CourierAdapter,
  CourierApiError,
  CreateShipmentRequest,
  CreateShipmentResult,
  PickupRequest,
  RawCourierScan,
} from './courier-adapter';
import { CourierHttp, istToIso, rupees } from './http';

/**
 * DTDC adapter (Build Spec 1 §13; design note 09). Booking runs on DTDC's Shipsy-based "softdata"
 * API (`ctx.baseUrl`, demo `https://demodashboardapi.shipsy.in`) with the `api-key` header set to
 * the account's access token. Tracking runs on DTDC's tracking host (`ctx.urls.dtdc_tracking`,
 * `https://blktracksvc.dtdc.com/dtdc-api`). Endpoints, from DTDC's API documentation; confirm each
 * on the brand's staging account before go-live:
 *
 * - Book:   `POST /api/customer/integration/consignment/softdata` (`{ consignments: [...] }`),
 *           answers `data[0].reference_number` (the AWB) or `data[0].success=false` + `message`.
 * - Label:  `GET  /api/customer/integration/consignment/shippinglabel/stream?reference_number=…`
 *           (PDF). The label is DTDC's own (spec §13): it is returned as `courierLabelPdf`.
 * - Cancel: `POST /api/customer/integration/consignment/cancel` (`{ AWBNo: [...], customerCode }`).
 * - Track:  `POST {dtdc_tracking}/rest/JSONCnTrk/getTrackDetails` (`{ trkType: 'cnno', strcnno,
 *           addtnlDtl: 'Y' }`) with `X-Access-Token`. Tracking is pull only (no push webhook).
 *
 * Uncertain, confirm on staging: the `service_type_id` values enabled on the contract (we send
 * `B2C PRIORITY` for express, `B2C SMART EXPRESS` for air, `GROUND EXPRESS` for surface); the
 * reverse flag (`consignment_type: 'reverse'`); the label code (`SHIP_LABEL_4X6`); and the tracking
 * token. DTDC's tracking host usually issues its own token from a tracking username / password
 * (`GET /api/dtdc/authenticate`); we use optional `trackingUsername` / `trackingPassword`
 * credentials for that, and fall back to the access token when they are absent.
 *
 * Scan codes are emitted as `DTDC:<strCode>` (e.g. `DTDC:OUTDLV`) and mapped by
 * `tracking/status-maps/dtdc.ts`. DTDC has no NDR API (email desk, design note 09), so
 * `submitNdrAction` is not implemented.
 */
export interface DtdcCredentials {
  accessToken: string;
  customerCode: string;
  trackingUsername?: string;
  trackingPassword?: string;
}

const SERVICE_TYPES: Record<string, string> = {
  express: 'B2C PRIORITY',
  air: 'B2C SMART EXPRESS',
  surface: 'GROUND EXPRESS',
};

function address(a: AdapterAddress) {
  return {
    name: a.name,
    phone: a.phone,
    alternate_phone: '',
    email: a.email ?? '',
    address_line_1: a.line1,
    address_line_2: a.line2 ?? '',
    pincode: a.pincode,
    city: a.city,
    state: a.state,
  };
}

/** DTDC track date `ddmmyyyy` + time `hhmm` (IST) → ISO. */
export function dtdcTime(date: string | null | undefined, time?: string | null): string {
  const d = (date ?? '').trim();
  const day = /^\d{8}$/.test(d) ? `${d.slice(0, 2)}-${d.slice(2, 4)}-${d.slice(4)}` : d;
  const t = (time ?? '').trim().replace(/^(\d{1,2})(\d{2})(\d{2})?$/, '$1:$2');
  return istToIso(day ? (/^\d{1,2}:\d{2}/.test(t) ? `${day} ${t}` : day) : null);
}

export class DtdcAdapter implements CourierAdapter {
  readonly provider = 'dtdc';
  private readonly api: CourierHttp;
  private readonly tracking: CourierHttp;
  private readonly credentials: DtdcCredentials;
  private trackingToken: string | null = null;

  constructor(ctx: AdapterContext) {
    this.api = new CourierHttp({ name: 'DTDC', baseUrl: ctx.baseUrl, http: ctx.http });
    this.tracking = new CourierHttp({
      name: 'DTDC tracking',
      baseUrl: ctx.urls.dtdc_tracking ?? 'https://blktracksvc.dtdc.com/dtdc-api',
      http: ctx.http,
    });
    const c = ctx.credentials;
    this.credentials = {
      accessToken: c.accessToken,
      customerCode: c.customerCode,
      trackingUsername: c.trackingUsername,
      trackingPassword: c.trackingPassword,
    };
  }

  /**
   * Softdata booking body (exported for tests). Forward: origin = our location, destination = the
   * customer. Reverse pickup: origin = the customer (pickup point), destination = our location.
   * Weights in kg, dimensions in cm, money in rupees.
   */
  static createPayload(req: CreateShipmentRequest, customerCode: string): Record<string, unknown> {
    const origin = req.reverse ? req.receiver : req.sender;
    const destination = req.reverse ? req.returnAddress : req.receiver;
    const cod = !req.reverse && req.paymentMode === 'cod';
    const kg = (g: number) => Number((g / 1000).toFixed(3));
    const first = req.packages[0];
    const description = req.lines
      .map((l) => `${l.title} x${l.qty}`)
      .join(', ')
      .slice(0, 100);
    return {
      consignments: [
        {
          customer_code: customerCode,
          service_type_id: SERVICE_TYPES[req.mode] ?? SERVICE_TYPES.surface,
          load_type: 'NON-DOCUMENT',
          consignment_type: req.reverse ? 'reverse' : 'forward',
          description,
          dimension_unit: 'cm',
          length: first ? first.lengthMm / 10 : undefined,
          width: first ? first.widthMm / 10 : undefined,
          height: first ? first.heightMm / 10 : undefined,
          weight_unit: 'kg',
          weight: kg(req.packages.reduce((s, p) => s + p.weightG, 0)),
          declared_value: rupees(req.declaredValuePaise),
          num_pieces: Math.max(req.packages.length, 1),
          customer_reference_number: req.shipmentNo,
          reference_number: '',
          cod_collection_mode: cod ? 'cash' : '',
          cod_amount: cod ? rupees(req.codAmountPaise) : 0,
          invoice_number: req.invoiceNo ?? '',
          invoice_date: req.invoiceDate ?? '',
          is_risk_surcharge_applicable: false,
          origin_details: address(origin),
          destination_details: address(destination),
          return_details: address(req.returnAddress),
          pieces_detail: req.packages.map((p, i) => ({
            description: i === 0 ? description : `${description} (box ${p.packageNo})`,
            declared_value: i === 0 ? rupees(req.declaredValuePaise) : 0,
            weight: kg(p.weightG),
            length: p.lengthMm / 10,
            width: p.widthMm / 10,
            height: p.heightMm / 10,
          })),
          items: req.lines.map((l) => ({
            sku: l.sku,
            description: l.title,
            quantity: l.qty,
            hsn_code: l.hsn ?? '',
            value: rupees(l.unitPricePaise * l.qty),
          })),
        },
      ],
    };
  }

  async createShipment(
    _account: CourierAccount,
    req: CreateShipmentRequest,
  ): Promise<CreateShipmentResult> {
    const res = await this.api.call('/api/customer/integration/consignment/softdata', {
      method: 'POST',
      headers: this.headers(),
      body: DtdcAdapter.createPayload(req, this.credentials.customerCode),
    });
    const item = (res.data as Record<string, unknown>[] | undefined)?.[0];
    if (!item || item.success === false || !item.reference_number) {
      const reason = item?.message ?? item?.reason ?? res.message ?? res.error;
      throw new CourierApiError(
        `DTDC refused the shipment: ${reason ? String(reason) : 'no reason given'}`,
      );
    }
    const awb = String(item.reference_number);
    // The booking already exists: a label failure must not fail it (the label can be fetched
    // again, and the platform label prints meanwhile).
    let courierLabelPdf: Buffer | null = null;
    let labelError: string | null = null;
    try {
      courierLabelPdf = await this.label(awb);
    } catch (error) {
      labelError = (error as Error).message;
    }
    return {
      awb,
      routingCode: (item.destination_hub_code as string | undefined) ?? null,
      subCourier: null,
      courierLabelPdf,
      expectedDeliveryDate: null,
      raw: labelError ? { ...res, labelError } : res,
    };
  }

  /** DTDC's 4x6 label PDF for an AWB. */
  async label(awb: string): Promise<Buffer> {
    const pdf = await this.api.call<Buffer>(
      '/api/customer/integration/consignment/shippinglabel/stream',
      {
        headers: this.headers(),
        expect: 'binary',
        query: { reference_number: awb, label_code: 'SHIP_LABEL_4X6', label_format: 'pdf' },
      },
    );
    if (!pdf.length || pdf.subarray(0, 4).toString() !== '%PDF')
      throw new CourierApiError(`DTDC did not send a PDF label for ${awb}`);
    return pdf;
  }

  async cancelShipment(_account: CourierAccount, awb: string): Promise<void> {
    const res = await this.api.call('/api/customer/integration/consignment/cancel', {
      method: 'POST',
      headers: this.headers(),
      body: { AWBNo: [awb], customerCode: this.credentials.customerCode },
    });
    const failure = (res.failures as Record<string, unknown>[] | undefined)?.[0];
    if (res.success === false || failure)
      throw new CourierApiError(
        `DTDC could not cancel ${awb}: ${String(failure?.message ?? failure?.reason ?? res.message ?? 'no reason given')}`,
      );
  }

  /** Softdata booking is the manifest at DTDC; no separate manifest call exists. */
  async createManifest(): Promise<{ courierManifestId: string | null }> {
    return { courierManifestId: null };
  }

  /**
   * DTDC has no pickup API for this account type: pickups are arranged with the servicing branch
   * (daily pickup or a call to the branch). We record the pickup as scheduled with our own
   * reference; the operations team confirms it with the branch.
   */
  async requestPickup(
    _account: CourierAccount,
    req: PickupRequest,
  ): Promise<{ courierPickupId: string; status: 'requested' | 'scheduled' }> {
    return {
      courierPickupId: `DTDC-BRANCH-${req.pickupDate}-${req.pickupLocationName}`,
      status: 'scheduled',
    };
  }

  async track(_account: CourierAccount, awbs: string[]): Promise<RawCourierScan[]> {
    const out: RawCourierScan[] = [];
    for (const awb of awbs) {
      const res = await this.tracking.call('/rest/JSONCnTrk/getTrackDetails', {
        method: 'POST',
        idempotent: true,
        headers: { 'X-Access-Token': await this.trackToken() },
        body: { trkType: 'cnno', strcnno: awb, addtnlDtl: 'Y' },
      });
      out.push(...parseDtdcTracking(res, awb));
    }
    return out.sort((a, b) => a.at.localeCompare(b.at));
  }

  /** DTDC does not push tracking events (pull only, spec §13); `track` polls instead. */
  parseWebhook(): RawCourierScan[] {
    return [];
  }

  private headers(): Record<string, string> {
    return { 'api-key': this.credentials.accessToken };
  }

  private async trackToken(): Promise<string> {
    const { trackingUsername: username, trackingPassword: password } = this.credentials;
    if (!username || !password) return this.credentials.accessToken;
    if (this.trackingToken) return this.trackingToken;
    const token = await this.tracking.call<string>('/api/dtdc/authenticate', {
      expect: 'text',
      query: { username, password },
    });
    if (!token.trim())
      throw new CourierApiError('DTDC tracking did not issue a token; check the tracking login.');
    this.trackingToken = token.trim().replace(/^"|"$/g, '');
    return this.trackingToken;
  }
}

interface DtdcTrackDetail {
  strCode?: string;
  strAction?: string;
  strManifestNo?: string;
  strOrigin?: string;
  strDestination?: string;
  strActionDate?: string;
  strActionTime?: string;
  sTrRemarks?: string;
  strRemarks?: string;
}

/**
 * Track-details answer → scans (oldest first): `{ statusFlag, trackHeader: { strShipmentNo,
 * strExpectedDeliveryDate, … }, trackDetails: [{ strCode, strAction, strOrigin, strActionDate,
 * strActionTime, sTrRemarks }] }`. A failed lookup (`statusFlag: false`) for an unknown AWB yields
 * no scans; any other failure is raised in plain language.
 */
export function parseDtdcTracking(res: Record<string, unknown>, awbHint = ''): RawCourierScan[] {
  if (res.statusFlag === false) {
    const details = (res.errorDetails as { value?: string }[] | undefined) ?? [];
    const message =
      details
        .map((d) => d.value)
        .filter(Boolean)
        .join('; ') || String(res.status ?? '');
    if (/invalid|not found|no record/i.test(message)) return [];
    throw new CourierApiError(`DTDC tracking failed: ${message || 'no reason given'}`);
  }
  const header = (res.trackHeader ?? {}) as Record<string, string | undefined>;
  const awb = header.strShipmentNo || awbHint;
  const eddRaw = header.strExpectedDeliveryDate;
  const edd =
    eddRaw && /^\d{8}$/.test(eddRaw.trim())
      ? `${eddRaw.slice(4, 8)}-${eddRaw.slice(2, 4)}-${eddRaw.slice(0, 2)}`
      : null;
  const out: RawCourierScan[] = [];
  for (const d of (res.trackDetails as DtdcTrackDetail[] | undefined) ?? []) {
    const code = (d.strCode ?? '').trim().toUpperCase() || 'UNKNOWN';
    const remarks = (d.sTrRemarks ?? d.strRemarks ?? '').trim();
    const delivered = code === 'DLV';
    out.push({
      awb,
      code: `DTDC:${code}`,
      text: [d.strAction, remarks].filter(Boolean).join(' - '),
      location: d.strOrigin?.trim() || null,
      at: dtdcTime(d.strActionDate, d.strActionTime),
      ndrReason: code === 'NONDLV' ? remarks || code : null,
      expectedDeliveryDate: edd,
      pod: delivered && header.strRecieverName ? { receiverName: header.strRecieverName } : null,
      raw: d as Record<string, unknown>,
    });
  }
  return out.sort((a, b) => a.at.localeCompare(b.at));
}
