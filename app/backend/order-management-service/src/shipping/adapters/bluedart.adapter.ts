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
import { CourierHttp, istToIso, rupees, xmlValue, xmlValues } from './http';

/**
 * Bluedart adapter (Build Spec 1 §13; design note 09) over the Bluedart API gateway
 * (`ctx.baseUrl`, sandbox `https://apigateway-sandbox.bluedart.com`). Endpoints, from Bluedart's
 * public API gateway documentation; confirm each on the brand's staging account before go-live:
 *
 * - Token:   `GET  /in/transportation/token/v1/login` with headers `ClientID` and `clientSecret`,
 *            answers `{ JWTToken }`. Every other call sends the token in the `JWTToken` header.
 * - Waybill: `POST /in/transportation/waybill/v1/GenerateWayBill` (`{ Request, Profile }`),
 *            answers `GenerateWayBillResult.AWBNo` (forward and reverse pickup).
 * - Cancel:  `POST /in/transportation/waybill/v1/CancelWaybill`.
 * - Pickup:  `POST /in/transportation/pickup/v1/RegisterPickup`.
 * - Track:   `GET  /in/transportation/tracking/v1/shipment?handler=tnt&action=custawbquery…`
 *            (XML answer, parsed with `xmlValues`).
 * - Push:    Bluedart posts `{ statustracking: [{ Shipment: { WaybillNo, Scans: { ScanDetail } } }] }`
 *            to our webhook; `parseWebhook` reads it.
 *
 * Uncertain, confirm on staging: whether the gateway client id / secret differ from the login id /
 * licence key (we read optional `apiClientId` / `apiClientSecret` and fall back to them); the
 * remarks field name (`Services.SpecialInstruction`); the reverse pickup flag (`IsReversePickup`);
 * the sub-product codes (`C` COD, `P` prepaid); and the scan-date format in push payloads (we accept
 * `dd-MMM-yyyy`, `dd-mm-yyyy` and `yyyy-mm-dd`).
 *
 * Scan codes are emitted as `BD:<ScanType>-<ScanCode>` (e.g. `BD:UD-002`, `BD:DL-000`) and mapped
 * by `tracking/status-maps/bluedart.ts`. Bluedart has no NDR API (email desk, design note 09), so
 * `submitNdrAction` is not implemented.
 */
export interface BluedartCredentials {
  loginId: string;
  licenseKey: string;
  areaCode: string;
  customerCode: string;
  productCode?: string;
  /** API gateway client id / secret, when Bluedart issues them apart from the login id. */
  apiClientId?: string;
  apiClientSecret?: string;
}

/** Bluedart's limit per address line, and the number of lines it takes. */
export const BLUEDART_LINE_LENGTH = 30;
export const BLUEDART_ADDRESS_LINES = 3;

export interface BluedartAddressSplit {
  lines: string[];
  /** True when the address did not fit and the last line was cut. */
  truncated: boolean;
  /** The text cut from the last line (empty when nothing was cut). */
  overflow: string;
}

/**
 * Wraps an address into Bluedart's lines (30 characters, 3 lines) on word boundaries. Words longer
 * than a line are split. When the address needs more lines, the rest goes into the last line, which
 * is cut at the limit; `truncated` and `overflow` report what was cut, so the payload can carry
 * the full address in its remarks instead of losing it silently.
 */
export function splitBluedartAddress(
  parts: string | (string | null | undefined)[],
  maxLength = BLUEDART_LINE_LENGTH,
  maxLines = BLUEDART_ADDRESS_LINES,
): BluedartAddressSplit {
  const text = (Array.isArray(parts) ? parts : [parts])
    .map((p) => (p ?? '').replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join(', ');
  const words = text.split(' ').filter(Boolean);
  const wrapped: string[] = [];
  let current = '';
  for (let word of words) {
    while (word.length > maxLength) {
      if (current) {
        wrapped.push(current);
        current = '';
      }
      wrapped.push(word.slice(0, maxLength));
      word = word.slice(maxLength);
    }
    if (!word) continue;
    if (!current) current = word;
    else if (current.length + 1 + word.length <= maxLength) current = `${current} ${word}`;
    else {
      wrapped.push(current);
      current = word;
    }
  }
  if (current) wrapped.push(current);
  if (wrapped.length <= maxLines) return { lines: wrapped, truncated: false, overflow: '' };
  // Cut the last line at a word boundary when one fits, else at the limit.
  const rest = wrapped.slice(maxLines - 1).join(' ');
  const space = rest[maxLength] === ' ' ? maxLength : rest.lastIndexOf(' ', maxLength);
  const cut = space > 0 ? space : maxLength;
  return {
    lines: [...wrapped.slice(0, maxLines - 1), rest.slice(0, cut).trim()],
    truncated: true,
    overflow: rest.slice(cut).trim(),
  };
}

/** WCF date Bluedart expects (`/Date(<epoch ms>)/`). */
export const bluedartDate = (date: Date) => `/Date(${date.getTime()})/`;

const MONTHS: Record<string, string> = {
  JAN: '01',
  FEB: '02',
  MAR: '03',
  APR: '04',
  MAY: '05',
  JUN: '06',
  JUL: '07',
  AUG: '08',
  SEP: '09',
  OCT: '10',
  NOV: '11',
  DEC: '12',
};

/** Bluedart scan date (`18-Dec-2026`, `18-12-2026` or `2026-12-18`) + time (`1015` or `10:15`), IST → ISO. */
export function bluedartTime(date: string | null | undefined, time?: string | null): string {
  if (!date) return istToIso(null);
  const d = date.trim();
  const named = d.match(/^(\d{1,2})[-\s/]([A-Za-z]{3})[A-Za-z]*[-\s/](\d{4})$/);
  const day = named
    ? `${named[1].padStart(2, '0')}-${MONTHS[named[2].toUpperCase()] ?? '01'}-${named[3]}`
    : d.replace(/^(\d{4})-(\d{2})-(\d{2}).*$/, '$3-$2-$1');
  const t = (time ?? '').trim().replace(/^(\d{1,2})(\d{2})$/, '$1:$2');
  return istToIso(/^\d{1,2}:\d{2}/.test(t) ? `${day} ${t}` : day);
}

/** A Bluedart date as the IST calendar day (`yyyy-mm-dd`). */
const isoDay = (value: string | null | undefined) =>
  value
    ? new Date(Date.parse(bluedartTime(value)) + 330 * 60_000).toISOString().slice(0, 10)
    : null;

function addressBlock(address: AdapterAddress) {
  const split = splitBluedartAddress([address.line1, address.line2, address.city]);
  return { split, lines: [0, 1, 2].map((i) => split.lines[i] ?? '') };
}

export class BluedartAdapter implements CourierAdapter {
  readonly provider = 'bluedart';
  private readonly api: CourierHttp;
  private readonly credentials: BluedartCredentials;
  private token: { value: string; expiresAt: number } | null = null;

  constructor(ctx: AdapterContext) {
    this.api = new CourierHttp({ name: 'Bluedart', baseUrl: ctx.baseUrl, http: ctx.http });
    const c = ctx.credentials;
    this.credentials = {
      loginId: c.loginId,
      licenseKey: c.licenseKey,
      areaCode: c.areaCode,
      customerCode: c.customerCode,
      productCode: c.productCode,
      apiClientId: c.apiClientId,
      apiClientSecret: c.apiClientSecret,
    };
  }

  /** `Profile` block every waybill / pickup call carries. */
  static profile(creds: BluedartCredentials) {
    return { LoginID: creds.loginId, LicenceKey: creds.licenseKey, Api_type: 'S' };
  }

  /**
   * GenerateWayBill body (exported for tests). Forward: shipper = our location, consignee = the
   * customer. Reverse pickup: shipper = the customer (pickup point), consignee and return address
   * = our location, `IsReversePickup` set. Weights in kg, dimensions in cm, money in rupees.
   */
  static createPayload(
    req: CreateShipmentRequest,
    creds: BluedartCredentials,
    now: Date = new Date(),
  ): Record<string, unknown> {
    const pickupFrom = req.reverse ? req.receiver : req.sender;
    const deliverTo = req.reverse ? req.returnAddress : req.receiver;
    const shipper = addressBlock(pickupFrom);
    const consignee = addressBlock(deliverTo);
    const back = addressBlock(req.returnAddress);
    const cut = [
      shipper.split.truncated ? `Pickup address: ${shipper.split.overflow}` : null,
      consignee.split.truncated ? `Delivery address: ${consignee.split.overflow}` : null,
      back.split.truncated ? `Return address: ${back.split.overflow}` : null,
    ].filter(Boolean);
    const cod = !req.reverse && req.paymentMode === 'cod';
    const totalWeightG = req.packages.reduce((s, p) => s + p.weightG, 0);
    return {
      Request: {
        Consignee: {
          ConsigneeName: deliverTo.name.slice(0, 30),
          ConsigneeAddress1: consignee.lines[0],
          ConsigneeAddress2: consignee.lines[1],
          ConsigneeAddress3: consignee.lines[2],
          ConsigneePincode: deliverTo.pincode,
          ConsigneeMobile: deliverTo.phone,
          ConsigneeTelephone: deliverTo.phone,
          ConsigneeEmailID: deliverTo.email ?? '',
          ConsigneeAttention: deliverTo.name.slice(0, 30),
          ConsigneeGSTNumber: deliverTo.gstin ?? '',
        },
        Returnadds: {
          ReturnAddress1: back.lines[0],
          ReturnAddress2: back.lines[1],
          ReturnAddress3: back.lines[2],
          ReturnPincode: req.returnAddress.pincode,
          ReturnContact: req.returnAddress.name.slice(0, 30),
          ReturnMobile: req.returnAddress.phone,
          ReturnEmailID: req.returnAddress.email ?? '',
        },
        Services: {
          ProductCode: creds.productCode || 'A',
          ProductType: 1,
          SubProductCode: cod ? 'C' : 'P',
          IsReversePickup: !!req.reverse,
          CreditReferenceNo: req.shipmentNo,
          InvoiceNo: req.invoiceNo ?? '',
          DeclaredValue: rupees(req.declaredValuePaise),
          CollectableAmount: cod ? rupees(req.codAmountPaise) : 0,
          ActualWeight: Number((totalWeightG / 1000).toFixed(3)),
          PieceCount: Math.max(req.packages.length, 1),
          PackType: '',
          PickupDate: bluedartDate(now),
          PickupTime: '1600',
          RegisterPickup: false,
          PDFOutputNotRequired: true,
          Dimensions: req.packages.map((p) => ({
            Length: p.lengthMm / 10,
            Breadth: p.widthMm / 10,
            Height: p.heightMm / 10,
            Count: 1,
          })),
          Commodity: {
            CommodityDetail1: req.lines
              .map((l) => `${l.title} x${l.qty}`)
              .join(', ')
              .slice(0, 30),
          },
          itemdtl: req.lines.map((l) => ({
            ItemID: l.sku,
            ItemName: l.title,
            Itemquantity: l.qty,
            ItemValue: rupees(l.unitPricePaise * l.qty),
            HSCode: l.hsn ?? '',
            InvoiceNumber: req.invoiceNo ?? '',
          })),
          SpecialInstruction: cut.length
            ? `Address shortened for Bluedart line limits. ${cut.join('. ')}`.slice(0, 250)
            : '',
        },
        Shipper: {
          CustomerCode: creds.customerCode,
          OriginArea: creds.areaCode,
          CustomerName: pickupFrom.name.slice(0, 30),
          CustomerAddress1: shipper.lines[0],
          CustomerAddress2: shipper.lines[1],
          CustomerAddress3: shipper.lines[2],
          CustomerPincode: pickupFrom.pincode,
          CustomerMobile: pickupFrom.phone,
          CustomerTelephone: pickupFrom.phone,
          CustomerEmailID: pickupFrom.email ?? '',
          CustomerGSTNumber: req.sender.gstin ?? '',
          Sender: req.sender.name.slice(0, 30),
          VendorCode: '',
          IsToPayCustomer: false,
        },
      },
      Profile: BluedartAdapter.profile(creds),
    };
  }

  /** RegisterPickup body (exported for tests). Bluedart uses the address on the customer code. */
  static pickupPayload(req: PickupRequest, creds: BluedartCredentials): Record<string, unknown> {
    const time = req.slot?.match(/(\d{1,2}):(\d{2})/);
    return {
      request: {
        AreaCode: creds.areaCode,
        CustomerCode: creds.customerCode,
        CustomerName: req.pickupLocationName.slice(0, 30),
        ProductCode: creds.productCode || 'A',
        NumberofPieces: req.expectedCount,
        ShipmentPickupDate: bluedartDate(new Date(`${req.pickupDate}T00:00:00+05:30`)),
        ShipmentPickupTime: time ? `${time[1].padStart(2, '0')}${time[2]}` : '1600',
        IsReversePickup: false,
        Remark: `Pickup for ${req.pickupLocationName}`,
      },
      profile: BluedartAdapter.profile(creds),
    };
  }

  async createShipment(
    _account: CourierAccount,
    req: CreateShipmentRequest,
  ): Promise<CreateShipmentResult> {
    const payload = BluedartAdapter.createPayload(req, this.credentials);
    const res = await this.authed('/in/transportation/waybill/v1/GenerateWayBill', payload).catch(
      (error: unknown) => {
        throw refusal(error, 'Bluedart refused the shipment');
      },
    );
    const result = (res.GenerateWayBillResult ?? res) as Record<string, unknown>;
    if (result.IsError === true || !result.AWBNo)
      throw new CourierApiError(
        `Bluedart refused the shipment: ${statusText(result) || 'no reason given'}`,
      );
    const area = [result.DestinationArea, result.DestinationLocation].filter(Boolean).join('/');
    return {
      awb: String(result.AWBNo),
      routingCode: area || null,
      subCourier: null,
      courierLabelPdf: null,
      expectedDeliveryDate: null,
      raw: res,
    };
  }

  async cancelShipment(_account: CourierAccount, awb: string): Promise<void> {
    const res = await this.authed('/in/transportation/waybill/v1/CancelWaybill', {
      Request: { AWBNo: awb },
      Profile: BluedartAdapter.profile(this.credentials),
    }).catch((error: unknown) => {
      throw refusal(error, `Bluedart could not cancel ${awb}`);
    });
    const result = (res.CancelWaybillResult ?? res) as Record<string, unknown>;
    if (result.IsError === true)
      throw new CourierApiError(
        `Bluedart could not cancel ${awb}: ${statusText(result) || 'no reason given'}`,
      );
  }

  /** Bluedart manifests at waybill generation; there is no separate manifest call. */
  async createManifest(): Promise<{ courierManifestId: string | null }> {
    return { courierManifestId: null };
  }

  async requestPickup(
    _account: CourierAccount,
    req: PickupRequest,
  ): Promise<{ courierPickupId: string; status: 'requested' | 'scheduled' }> {
    const res = await this.authed(
      '/in/transportation/pickup/v1/RegisterPickup',
      BluedartAdapter.pickupPayload(req, this.credentials),
    ).catch((error: unknown) => {
      throw refusal(error, 'Bluedart pickup request failed');
    });
    const result = (res.RegisterPickupResult ?? res) as Record<string, unknown>;
    if (result.IsError === true || !result.TokenNumber)
      throw new CourierApiError(
        `Bluedart pickup request failed: ${statusText(result) || 'no pickup number given'}`,
      );
    return { courierPickupId: String(result.TokenNumber), status: 'scheduled' };
  }

  async track(_account: CourierAccount, awbs: string[]): Promise<RawCourierScan[]> {
    const out: RawCourierScan[] = [];
    for (let i = 0; i < awbs.length; i += 25) {
      const xml = await this.withToken((token) =>
        this.api.call<string>('/in/transportation/tracking/v1/shipment', {
          headers: { JWTToken: token, Accept: 'application/xml' },
          expect: 'text',
          query: {
            handler: 'tnt',
            action: 'custawbquery',
            loginid: this.credentials.loginId,
            awb: 'awb',
            numbers: awbs.slice(i, i + 25).join(','),
            format: 'xml',
            lickey: this.credentials.licenseKey,
            verno: 1,
            scan: 1,
          },
        }),
      );
      out.push(...parseBluedartTracking(xml));
    }
    return out.sort((a, b) => a.at.localeCompare(b.at));
  }

  parseWebhook(body: unknown): RawCourierScan[] {
    return parseBluedartPush(body);
  }

  private async authed(path: string, body: unknown): Promise<Record<string, unknown>> {
    return this.withToken((token) =>
      this.api.call(path, { method: 'POST', headers: { JWTToken: token }, body }),
    );
  }

  /** Runs a call with a gateway token; a rejected cached token is refreshed once. */
  private async withToken<T>(fn: (token: string) => Promise<T>): Promise<T> {
    const cached = this.token && this.token.expiresAt > Date.now() ? this.token.value : null;
    try {
      return await fn(cached ?? (await this.login()));
    } catch (error) {
      if (!cached || !/rejected the credentials/.test((error as Error).message)) throw error;
      this.token = null;
      return fn(await this.login());
    }
  }

  private async login(): Promise<string> {
    const res = await this.api.call('/in/transportation/token/v1/login', {
      headers: {
        ClientID: this.credentials.apiClientId || this.credentials.loginId,
        clientSecret: this.credentials.apiClientSecret || this.credentials.licenseKey,
      },
    });
    const value = typeof res.JWTToken === 'string' ? res.JWTToken : null;
    if (!value)
      throw new CourierApiError(
        'Bluedart did not issue an API token; check the login ID and licence key.',
      );
    this.token = { value, expiresAt: jwtExpiry(value) };
    return value;
  }
}

/** Token expiry from the JWT `exp` claim (1 minute early), else one hour. */
function jwtExpiry(token: string): number {
  try {
    const claims = JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString()) as {
      exp?: number;
    };
    if (claims.exp) return claims.exp * 1000 - 60_000;
  } catch {
    // Not a readable JWT; fall through.
  }
  return Date.now() + 60 * 60 * 1000;
}

/** `Status[].StatusInformation` texts from a Bluedart result. */
function statusText(result: Record<string, unknown>): string {
  const status = result.Status as { StatusInformation?: string }[] | undefined;
  return (Array.isArray(status) ? status : [])
    .map((s) => s.StatusInformation)
    .filter(Boolean)
    .join('; ');
}

/** HTTP 4xx answers carry `error-response[].Status[].StatusInformation`; surface those texts. */
function refusal(error: unknown, prefix: string): unknown {
  if (!(error instanceof CourierApiError) || error.retryable) return error;
  const reasons = [...error.message.matchAll(/"StatusInformation"\s*:\s*"([^"]+)"/g)].map(
    (m) => m[1],
  );
  return reasons.length ? new CourierApiError(`${prefix}: ${reasons.join('; ')}`) : error;
}

function scanCode(type: string | null | undefined, code: string | null | undefined): string {
  const t = (type ?? '').trim().toUpperCase();
  const c = (code ?? '').trim() || 'UNKNOWN';
  return `BD:${t ? `${t}-${c}` : c}`;
}

interface BluedartScan {
  ScanType?: string;
  ScanCode?: string;
  Scan?: string;
  ScanDate?: string;
  ScanTime?: string;
  ScannedLocation?: string;
  Comments?: string;
}

function toScan(
  awb: string,
  d: BluedartScan,
  extra: { edd: string | null; pod: RawCourierScan['pod']; raw: Record<string, unknown> },
): RawCourierScan {
  const code = scanCode(d.ScanType, d.ScanCode);
  const delivered = /^BD:DL-/.test(code);
  const ndr = (d.ScanType ?? '').toUpperCase() === 'UD' && isNdrCode(d.ScanCode);
  return {
    awb,
    code,
    text: [d.Scan, d.Comments].filter(Boolean).join(' - '),
    location: d.ScannedLocation?.trim() || null,
    at: bluedartTime(d.ScanDate, d.ScanTime),
    ndrReason: ndr ? `${d.ScanCode}${d.Scan ? ` ${d.Scan}` : ''}` : null,
    expectedDeliveryDate: extra.edd,
    pod: delivered ? extra.pod : null,
    raw: extra.raw,
  };
}

/** Bluedart undelivered-reason scan codes (status map `UD-011` … `UD-037`). */
const NDR_CODES = new Set([
  '011',
  '012',
  '013',
  '016',
  '017',
  '019',
  '021',
  '023',
  '025',
  '027',
  '029',
  '031',
  '033',
  '035',
  '037',
]);
const isNdrCode = (code: string | undefined) => !!code && NDR_CODES.has(code.trim());

/** Tracking API XML → scans (oldest first). One `<Shipment WaybillNo="…">` per AWB. */
export function parseBluedartTracking(xml: string): RawCourierScan[] {
  const out: RawCourierScan[] = [];
  const shipments = [...xml.matchAll(/<Shipment\b([^>]*)>([\s\S]*?)<\/Shipment>/gi)];
  if (!shipments.length) {
    const error = xmlValue(xml, 'Error') ?? xmlValue(xml, 'StatusType');
    if (error && /invalid|not authori|error/i.test(error))
      throw new CourierApiError(`Bluedart tracking failed: ${error}`);
    return out;
  }
  for (const [, attrs, body] of shipments) {
    const awb = attrs.match(/WaybillNo="([^"]*)"/i)?.[1] ?? xmlValue(body, 'WaybillNo') ?? '';
    const edd = isoDay(
      xmlValue(body, 'ExpectedDeliveryDate') ?? xmlValue(body, 'ExpectedDelivery'),
    );
    const receivedBy = xmlValue(body, 'ReceivedBy');
    const pod = receivedBy
      ? { receiverName: receivedBy, relation: xmlValue(body, 'Relation') }
      : null;
    for (const detail of xmlValues(body, 'ScanDetail')) {
      const d: BluedartScan = {
        ScanType: xmlValue(detail, 'ScanType') ?? undefined,
        ScanCode: xmlValue(detail, 'ScanCode') ?? undefined,
        Scan: xmlValue(detail, 'Scan') ?? undefined,
        ScanDate: xmlValue(detail, 'ScanDate') ?? undefined,
        ScanTime: xmlValue(detail, 'ScanTime') ?? undefined,
        ScannedLocation: xmlValue(detail, 'ScannedLocation') ?? undefined,
      };
      out.push(toScan(awb, d, { edd, pod, raw: { ...d, WaybillNo: awb } }));
    }
  }
  return out.sort((a, b) => a.at.localeCompare(b.at));
}

/**
 * Bluedart push JSON: `{ statustracking: [{ Shipment: { WaybillNo, ExpectedDeliveryDate,
 * Scans: { ScanDetail: [...] | {...}, DeliveryDetails: { ReceivedBy, Relation } } } }] }`.
 * Also accepts a bare `Shipment` or an array of them.
 */
export function parseBluedartPush(body: unknown): RawCourierScan[] {
  const root = body as Record<string, unknown> | unknown[] | null;
  const items = Array.isArray(root)
    ? root
    : Array.isArray(root?.statustracking)
      ? root.statustracking
      : [root];
  const out: RawCourierScan[] = [];
  for (const item of items as Record<string, unknown>[]) {
    const s = (item?.Shipment ?? item) as Record<string, unknown> | undefined;
    if (!s?.WaybillNo) continue;
    const scans = (s.Scans ?? {}) as Record<string, unknown>;
    const details = scans.ScanDetail;
    const list = (Array.isArray(details) ? details : details ? [details] : []) as BluedartScan[];
    const delivery = (scans.DeliveryDetails ?? s.DeliveryDetails) as
      Record<string, string> | undefined;
    const pod = delivery?.ReceivedBy
      ? { receiverName: delivery.ReceivedBy, relation: delivery.Relation ?? null }
      : null;
    const edd = isoDay(
      (s.DynamicExpectedDeliveryDate as string | undefined) ??
        (s.ExpectedDeliveryDate as string | undefined),
    );
    for (const d of list)
      out.push(
        toScan(String(s.WaybillNo), d, { edd, pod, raw: d as unknown as Record<string, unknown> }),
      );
  }
  return out.sort((a, b) => a.at.localeCompare(b.at));
}
