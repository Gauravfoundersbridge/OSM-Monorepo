import { createHash } from 'node:crypto';
import { GstTreatment } from '../tax/gst-calculator';

/**
 * E-invoice (IRP schema 1.1) and e-way bill (EWB bulk JSON) — pure, no database
 * (Spec 3 §8.1 "E-invoices", "E-way bills", §11 "E-invoice", "E-way bill").
 *
 * Books builds and checks the JSON before anything is sent, so the common IRP failures
 * (invalid HSN, pincode and state mismatch, buyer GSTIN) are caught with fix guidance.
 */

export interface PartyDetails {
  gstin: string | null;
  legalName: string;
  tradeName?: string | null;
  line1?: string | null;
  line2?: string | null;
  city?: string | null;
  pincode?: string | null;
  /** GST state code; 96 outside India. */
  stateCode: string | null;
}

export interface DocLine {
  description: string;
  hsnSac: string | null;
  isService: boolean;
  quantity: number;
  unit: string | null;
  unitPricePaise: number;
  discountPaise: number;
  taxablePaise: number;
  rateBp: number;
  igstPaise: number;
  cgstPaise: number;
  sgstPaise: number;
  cessPaise: number;
}

export interface EDocument {
  kind: 'invoice' | 'credit_note';
  number: string;
  date: string;
  treatment: GstTreatment;
  reverseCharge: boolean;
  placeOfSupply: string;
  seller: PartyDetails;
  buyer: PartyDetails;
  /** Where the goods go, when not the buyer's address. */
  shipTo?: PartyDetails | null;
  lines: DocLine[];
  roundOffPaise: number;
  totalPaise: number;
  /** Credit notes: the invoice corrected. */
  original?: { number: string; date: string } | null;
}

export interface EIssue {
  code: string;
  message: string;
  /** What to fix, in plain words. */
  guidance: string;
}

const r2 = (paise: number) => Math.round(paise) / 100;
/** 2026-11-07 → 07/11/2026 (the IRP and EWB date format). */
export const slashDate = (iso: string) => iso.split('-').reverse().join('/');
const pin = (p: string | null | undefined) => (p && /^\d{6}$/.test(p) ? Number(p) : 999999);

const SUP_TYPE: Record<GstTreatment, string> = {
  b2b: 'B2B',
  b2c: 'B2C',
  sez_with_payment: 'SEZWP',
  sez_without_payment: 'SEZWOP',
  export_with_payment: 'EXPWP',
  export_under_lut: 'EXPWOP',
  deemed_export: 'DEXP',
};

/** UQC codes the IRP accepts (subset); anything else goes as OTH. */
const UNITS: Record<string, string> = {
  pcs: 'PCS',
  pc: 'PCS',
  nos: 'NOS',
  no: 'NOS',
  kg: 'KGS',
  kgs: 'KGS',
  g: 'GMS',
  gms: 'GMS',
  l: 'LTR',
  ltr: 'LTR',
  ml: 'MLT',
  box: 'BOX',
  pack: 'PAC',
  set: 'SET',
  pair: 'PRS',
  dozen: 'DOZ',
  bottle: 'BTL',
  unit: 'UNT',
};
const unitCode = (u: string | null, service: boolean) =>
  service ? 'OTH' : (UNITS[(u ?? '').trim().toLowerCase()] ?? 'OTH');

/** IRP schema 1.1 JSON of an invoice or credit note. */
export function buildIrpPayload(doc: EDocument): Record<string, unknown> {
  const exporting = doc.treatment.startsWith('export');
  const party = (p: PartyDetails, buyer: boolean) => ({
    Gstin: p.gstin ?? 'URP',
    LglNm: p.legalName,
    ...(p.tradeName ? { TrdNm: p.tradeName } : {}),
    ...(buyer ? { Pos: doc.placeOfSupply } : {}),
    Addr1: p.line1 || p.city || p.legalName,
    ...(p.line2 ? { Addr2: p.line2 } : {}),
    Loc: p.city || '-',
    Pin: buyer && exporting ? 999999 : pin(p.pincode),
    Stcd: buyer && exporting ? '96' : (p.stateCode ?? doc.placeOfSupply),
  });
  const items = doc.lines.map((l, i) => {
    const total = l.taxablePaise + l.discountPaise;
    return {
      SlNo: String(i + 1),
      PrdDesc: l.description.slice(0, 300),
      IsServc: l.isService ? 'Y' : 'N',
      HsnCd: l.hsnSac ?? '',
      Qty: l.quantity,
      Unit: unitCode(l.unit, l.isService),
      UnitPrice: r2(l.unitPricePaise),
      TotAmt: r2(total),
      Discount: r2(l.discountPaise),
      AssAmt: r2(l.taxablePaise),
      GstRt: l.rateBp / 100,
      IgstAmt: r2(l.igstPaise),
      CgstAmt: r2(l.cgstPaise),
      SgstAmt: r2(l.sgstPaise),
      CesRt: 0,
      CesAmt: r2(l.cessPaise),
      CesNonAdvlAmt: 0,
      TotItemVal: r2(l.taxablePaise + l.igstPaise + l.cgstPaise + l.sgstPaise + l.cessPaise),
    };
  });
  const sum = (pick: (l: DocLine) => number) => doc.lines.reduce((t, l) => t + pick(l), 0);
  const payload: Record<string, unknown> = {
    Version: '1.1',
    TranDtls: {
      TaxSch: 'GST',
      SupTyp: SUP_TYPE[doc.treatment],
      RegRev: doc.reverseCharge ? 'Y' : 'N',
      IgstOnIntra: 'N',
    },
    DocDtls: {
      Typ: doc.kind === 'invoice' ? 'INV' : 'CRN',
      No: doc.number,
      Dt: slashDate(doc.date),
    },
    SellerDtls: party(doc.seller, false),
    BuyerDtls: party(doc.buyer, true),
    ItemList: items,
    ValDtls: {
      AssVal: r2(sum((l) => l.taxablePaise)),
      CgstVal: r2(sum((l) => l.cgstPaise)),
      SgstVal: r2(sum((l) => l.sgstPaise)),
      IgstVal: r2(sum((l) => l.igstPaise)),
      CesVal: r2(sum((l) => l.cessPaise)),
      RndOffAmt: r2(doc.roundOffPaise),
      TotInvVal: r2(doc.totalPaise),
    },
  };
  if (doc.shipTo) payload.ShipDtls = party(doc.shipTo, false);
  if (doc.original)
    payload.RefDtls = {
      PrecDocDtls: [{ InvNo: doc.original.number, InvDt: slashDate(doc.original.date) }],
    };
  if (exporting) payload.ExpDtls = { CntCode: 'XX' };
  return payload;
}

/**
 * First two digits of a PIN code → GST state codes it can belong to (India Post circles).
 * Only clear mismatches are flagged; unknown prefixes are not checked.
 */
const PIN_STATES: Array<[number, number, string[]]> = [
  [11, 11, ['07']],
  [12, 13, ['06']],
  [14, 15, ['03', '04']],
  [16, 16, ['03', '04']],
  [17, 17, ['02']],
  [18, 19, ['01', '38']],
  [20, 28, ['09', '05']],
  [30, 34, ['08']],
  [36, 39, ['24', '25', '26']],
  [40, 44, ['27', '30', '25', '26']],
  [45, 48, ['23']],
  [49, 49, ['22']],
  [50, 53, ['36', '37']],
  [56, 59, ['29']],
  [60, 64, ['33', '34']],
  [67, 69, ['32', '31', '34']],
  [70, 74, ['19', '35', '11']],
  [75, 77, ['21']],
  [78, 78, ['18']],
  [79, 79, ['12', '13', '14', '15', '16', '17', '18']],
  [80, 85, ['10', '20']],
];
export function pincodeMatchesState(pincode: string, stateCode: string): boolean | null {
  if (!/^\d{6}$/.test(pincode)) return null;
  const p = Number(pincode.slice(0, 2));
  const row = PIN_STATES.find(([from, to]) => p >= from && p <= to);
  return row ? row[2].includes(stateCode) : null;
}

/** The checks the IRP would fail, with what to fix. */
export function validateEDocument(doc: EDocument, hsnDigits: number): EIssue[] {
  const out: EIssue[] = [];
  const add = (code: string, message: string, guidance: string) =>
    out.push({ code, message, guidance });
  const exporting = doc.treatment.startsWith('export');
  if (doc.treatment === 'b2c')
    add(
      'einv.b2c',
      'B2C invoices do not get an IRN',
      'Only B2B, SEZ, export and deemed-export documents need an e-invoice.',
    );
  if (!doc.seller.gstin)
    add(
      'einv.seller_gstin',
      'Your GSTIN is missing',
      'Choose the GST registration on the document.',
    );
  if (!exporting && !doc.buyer.gstin)
    add(
      'einv.buyer_gstin',
      'Buyer GSTIN missing',
      "Add the buyer's GSTIN on the customer, then edit the document.",
    );
  if (doc.buyer.gstin && doc.buyer.gstin === doc.seller.gstin)
    add(
      'einv.same_gstin',
      'Buyer GSTIN is your own GSTIN',
      'A sale to your own GSTIN is not an invoice; check the customer.',
    );
  for (const [who, p] of [
    ['Seller', doc.seller],
    ['Buyer', doc.buyer],
  ] as const) {
    if (who === 'Buyer' && exporting) continue;
    if (!p.pincode || !/^\d{6}$/.test(p.pincode))
      add(
        `einv.${who.toLowerCase()}_pincode`,
        `${who} PIN code missing or not 6 digits`,
        `Enter the ${who === 'Seller' ? 'registration' : "customer's billing"} address PIN code.`,
      );
    else if (p.stateCode && pincodeMatchesState(p.pincode, p.stateCode) === false)
      add(
        `einv.${who.toLowerCase()}_pin_state`,
        `${who} PIN ${p.pincode} does not belong to state ${p.stateCode}`,
        `Correct the PIN code or the state on the ${who === 'Seller' ? 'GST registration' : 'customer'} address — the IRP rejects a PIN outside the state.`,
      );
    if (!p.line1 && !p.city)
      add(
        `einv.${who.toLowerCase()}_address`,
        `${who} address missing`,
        `Add at least the first address line and city.`,
      );
  }
  doc.lines.forEach((l, i) => {
    const n = i + 1;
    if (!l.hsnSac || !/^(\d{4}|\d{6}|\d{8})$/.test(l.hsnSac))
      add(
        'einv.hsn',
        `Line ${n}: HSN/SAC ${l.hsnSac ?? 'missing'} is not valid`,
        'Use the 4, 6 or 8-digit HSN (goods) or SAC (services, starting 99) from the item.',
      );
    else if (l.hsnSac.length < hsnDigits)
      add(
        'einv.hsn_digits',
        `Line ${n}: HSN ${l.hsnSac} is shorter than ${hsnDigits} digits`,
        `Your turnover needs at least ${hsnDigits}-digit HSN codes.`,
      );
    else if (l.isService && !l.hsnSac.startsWith('99'))
      add(
        'einv.sac',
        `Line ${n}: service code ${l.hsnSac} does not start with 99`,
        'Services use SAC codes (99xxxx); mark the item as goods if it is not a service.',
      );
    if (l.taxablePaise <= 0)
      add(
        'einv.value',
        `Line ${n}: taxable value must be more than zero`,
        'Remove zero lines before generating the IRN.',
      );
  });
  return out;
}

/** IRN as the IRP computes it: SHA-256 of GSTIN, financial year, document type and number. */
export function irnFor(
  sellerGstin: string,
  fy: string,
  docType: 'INV' | 'CRN',
  docNo: string,
): string {
  return createHash('sha256')
    .update(`${sellerGstin}${fy}${docType}${docNo}`.toUpperCase())
    .digest('hex');
}

/** An IRN can be cancelled for 24 hours after it was generated, and not with a live e-way bill. */
export function canCancelIrn(ackDate: Date, now: Date, activeEwayBill: boolean): string | null {
  if (activeEwayBill) return 'Cancel the e-way bill first';
  if (now.getTime() - ackDate.getTime() > 24 * 3600 * 1000)
    return 'More than 24 hours since the IRN: issue a credit note instead';
  return null;
}

// ---------------------------------------------------------------- e-way bill

export type TransportMode = 'road' | 'rail' | 'air' | 'ship';
const MODE_CODE: Record<TransportMode, string> = { road: '1', rail: '2', air: '3', ship: '4' };

export interface EwayInput {
  documentKind: 'invoice' | 'challan';
  number: string;
  date: string;
  seller: PartyDetails;
  buyer: PartyDetails;
  shipTo?: PartyDetails | null;
  lines: DocLine[];
  totalPaise: number;
  distanceKm: number;
  transportMode: TransportMode;
  vehicleType: 'regular' | 'odc';
  vehicleNo?: string | null;
  transporterId?: string | null;
  transporterName?: string | null;
  transportDocNo?: string | null;
  transportDocDate?: string | null;
}

export const VEHICLE_NO = /^[A-Z]{2}[0-9]{1,2}[A-Z]{0,3}[0-9]{4}$|^TM[A-Z0-9]{6}$/;

export function validateEway(input: EwayInput): EIssue[] {
  const out: EIssue[] = [];
  const add = (code: string, message: string, guidance: string) =>
    out.push({ code, message, guidance });
  if (input.distanceKm < 0 || input.distanceKm > 4000)
    add(
      'ewb.distance',
      'Distance must be 0 to 4,000 km',
      'Enter the road distance between the PIN codes (0 lets the portal compute it).',
    );
  if (input.transportMode === 'road' && !input.vehicleNo && !input.transporterId)
    add(
      'ewb.part_b',
      'Vehicle number or transporter ID needed',
      'Give the vehicle number (Part B), or the transporter ID if they will add the vehicle.',
    );
  if (input.vehicleNo && !VEHICLE_NO.test(input.vehicleNo.replace(/[\s-]/g, '').toUpperCase()))
    add(
      'ewb.vehicle_no',
      `Vehicle number ${input.vehicleNo} is not valid`,
      'Write it as on the RC, e.g. MH12AB1234.',
    );
  if (input.transporterId && !/^[0-9A-Z]{15}$/.test(input.transporterId))
    add(
      'ewb.transporter_id',
      'Transporter ID must be 15 characters (GSTIN or TRANSIN)',
      "Copy it from the transporter's e-way bill enrolment.",
    );
  if (input.transportMode !== 'road' && !input.transportDocNo)
    add(
      'ewb.transport_doc',
      'Rail, air and ship need the transport document number',
      'Enter the RR, airway bill or bill of lading number and date.',
    );
  for (const [who, p] of [
    ['From', input.seller],
    ['To', input.shipTo ?? input.buyer],
  ] as const)
    if (!p.pincode || !/^\d{6}$/.test(p.pincode))
      add(
        `ewb.${who.toLowerCase()}_pincode`,
        `${who} PIN code missing`,
        'E-way bills need both PIN codes.',
      );
  input.lines.forEach((l, i) => {
    if (!l.hsnSac)
      add('ewb.hsn', `Line ${i + 1}: HSN missing`, 'Every goods line needs its HSN code.');
  });
  return out;
}

/** Days of validity: 1 per 200 km on regular cargo, 1 per 20 km over-dimensional (rule 138(10)). */
export function validityDays(distanceKm: number, vehicleType: 'regular' | 'odc'): number {
  const per = vehicleType === 'odc' ? 20 : 200;
  return Math.max(1, Math.ceil(Math.max(distanceKm, 1) / per));
}

/**
 * Valid until midnight (IST) of the last day; one day runs to midnight of the day after the
 * date of generation (rule 138(10) explanation).
 */
export function validUntil(from: Date, distanceKm: number, vehicleType: 'regular' | 'odc'): Date {
  const ist = new Date(from.getTime() + 5.5 * 3600 * 1000);
  const day = Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate());
  const days = validityDays(distanceKm, vehicleType);
  // 23:59:59 IST of (generation date + days) = 18:29:59 UTC that day.
  return new Date(
    day + days * 86400 * 1000 + (23 * 3600 + 59 * 60 + 59) * 1000 - 5.5 * 3600 * 1000,
  );
}

/** Extension is allowed from 8 hours before to 8 hours after the expiry. */
export function canExtend(validUntilAt: Date, now: Date): string | null {
  const diff = now.getTime() - validUntilAt.getTime();
  if (diff < -8 * 3600 * 1000)
    return 'An e-way bill can be extended only in the 8 hours before or after it expires';
  if (diff > 8 * 3600 * 1000) return 'More than 8 hours after expiry: generate a new e-way bill';
  return null;
}

export function canCancelEway(ewbDate: Date, now: Date): string | null {
  return now.getTime() - ewbDate.getTime() > 24 * 3600 * 1000
    ? 'An e-way bill can be cancelled only within 24 hours'
    : null;
}

/** NIC bulk-generation JSON (one bill) for the e-way bill portal. */
export function buildEwayPayload(input: EwayInput): Record<string, unknown> {
  const to = input.shipTo ?? input.buyer;
  const sum = (pick: (l: DocLine) => number) => input.lines.reduce((t, l) => t + pick(l), 0);
  const inter = (input.seller.stateCode ?? '') !== (to.stateCode ?? '');
  return {
    version: '1.0.0621',
    billLists: [
      {
        userGstin: input.seller.gstin,
        supplyType: 'O',
        subSupplyType: input.documentKind === 'invoice' ? 1 : 8,
        docType: input.documentKind === 'invoice' ? 'INV' : 'CHL',
        docNo: input.number,
        docDate: slashDate(input.date),
        fromGstin: input.seller.gstin,
        fromTrdName: input.seller.legalName,
        fromAddr1: input.seller.line1 ?? '',
        fromPlace: input.seller.city ?? '',
        fromPincode: pin(input.seller.pincode),
        fromStateCode: Number(input.seller.stateCode),
        actFromStateCode: Number(input.seller.stateCode),
        toGstin: input.buyer.gstin ?? 'URP',
        toTrdName: input.buyer.legalName,
        toAddr1: to.line1 ?? '',
        toPlace: to.city ?? '',
        toPincode: pin(to.pincode),
        toStateCode: Number(input.buyer.stateCode ?? to.stateCode),
        actToStateCode: Number(to.stateCode),
        transactionType: input.shipTo ? 2 : 1,
        totalValue: r2(sum((l) => l.taxablePaise)),
        cgstValue: r2(sum((l) => l.cgstPaise)),
        sgstValue: r2(sum((l) => l.sgstPaise)),
        igstValue: r2(sum((l) => l.igstPaise)),
        cessValue: r2(sum((l) => l.cessPaise)),
        totInvValue: r2(input.totalPaise),
        transMode: MODE_CODE[input.transportMode],
        transDistance: String(input.distanceKm),
        transporterId: input.transporterId ?? '',
        transporterName: input.transporterName ?? '',
        transDocNo: input.transportDocNo ?? '',
        transDocDate: input.transportDocDate ? slashDate(input.transportDocDate) : '',
        vehicleNo: (input.vehicleNo ?? '').replace(/[\s-]/g, '').toUpperCase(),
        vehicleType: input.vehicleType === 'odc' ? 'O' : 'R',
        itemList: input.lines
          .filter((l) => !l.isService)
          .map((l, i) => ({
            itemNo: i + 1,
            productName: l.description.slice(0, 100),
            productDesc: l.description.slice(0, 100),
            hsnCode: Number(l.hsnSac ?? 0),
            quantity: l.quantity,
            qtyUnit: unitCode(l.unit, false),
            taxableAmount: r2(l.taxablePaise),
            cgstRate: inter ? 0 : l.rateBp / 200,
            sgstRate: inter ? 0 : l.rateBp / 200,
            igstRate: inter ? l.rateBp / 100 : 0,
            cessRate: 0,
          })),
      },
    ],
  };
}
