import type { ShipmentStatus } from '@oms/oms-domain';
import type { RawCourierScan } from '../../shipping/adapters/courier-adapter';
import { NDR_REASONS, NdrReason } from '../status-maps/ndr-reasons';
import { mapScan } from '../status-maps';

/**
 * Courier scan simulator (development only). Produces the scans a real courier would send to bring
 * a shipment to a status: Delhivery NSL codes for Delhivery accounts, `SBX:` codes otherwise, with
 * hub names on the lane and plausible gaps between scans.
 */

export const SIMULATABLE: readonly ShipmentStatus[] = [
  'label_generated',
  'picked_up',
  'in_transit',
  'out_for_delivery',
  'delivered',
  'ndr',
  'rto_initiated',
  'rto_in_transit',
  'rto_delivered',
  'lost',
  'damaged',
  'cancelled',
];

const NDR_CODE: Partial<Record<NdrReason, string>> = {
  customer_unavailable: 'UD:EOD-74',
  refused: 'UD:EOD-11',
  future_delivery: 'UD:EOD-69',
  address_issue: 'UD:EOD-15',
  cod_not_ready: 'UD:EOD-6',
  customer_not_contactable: 'UD:EOD-43',
  otp_not_provided: 'UD:EOD-86',
  entry_restricted: 'UD:EOD-104',
};

const NDR_TEXT: Partial<Record<NdrReason, string>> = {
  customer_unavailable: 'Consignee unavailable',
  refused: 'Consignee refused to accept',
  future_delivery: 'Customer asked for future delivery',
  address_issue: 'Incomplete or incorrect address',
  cod_not_ready: 'Cash not ready',
  customer_not_contactable: 'Consignee not reachable on phone',
  otp_not_provided: 'OTP not provided',
  entry_restricted: 'Entry restricted',
};

const HUBS: Record<string, string> = {
  delhi: 'Delhi_Bamnoli_GW',
  'new delhi': 'Delhi_Bamnoli_GW',
  gurgaon: 'Gurgaon_Tauru_HB',
  gurugram: 'Gurgaon_Tauru_HB',
  noida: 'Noida_Sector67_D',
  mumbai: 'Mumbai_Bhiwandi_HB',
  thane: 'Mumbai_Bhiwandi_HB',
  pune: 'Pune_Chakan_HB',
  bengaluru: 'Bengaluru_Nelamangala_H',
  bangalore: 'Bengaluru_Nelamangala_H',
  hyderabad: 'Hyderabad_Shamshabad_HB',
  chennai: 'Chennai_Hub_Poonamallee',
  kolkata: 'Kolkata_Dankuni_HB',
  ahmedabad: 'Ahmedabad_Changodar_HB',
  jaipur: 'Jaipur_Hub_Bagru',
  lucknow: 'Lucknow_Chinhat_H',
  chandigarh: 'Chandigarh_Zirakpur_HB',
};

const GATEWAYS = [
  'Delhi_Bamnoli_GW',
  'Mumbai_Bhiwandi_HB',
  'Bengaluru_Nelamangala_H',
  'Kolkata_Dankuni_HB',
];

function hub(city: string | null | undefined): string {
  const key = (city ?? '').trim().toLowerCase();
  return HUBS[key] ?? `${(city ?? 'Local').replace(/\s+/g, '')}_Hub`;
}

interface Step {
  code: string;
  text: string;
  location: string;
  /** Hours after the previous step. */
  gapH: number;
}

export interface ScriptInput {
  awb: string;
  provider: string;
  to: ShipmentStatus;
  current: ShipmentStatus;
  originCity: string | null;
  destinationCity: string | null;
  destinationState?: string | null;
  start: Date;
  now?: Date;
  ndrReason?: NdrReason;
  receiverName?: string | null;
  /** Deterministic randomness for tests. */
  random?: () => number;
}

/** Full forward journey to `to`, in Delhivery codes. */
function journey(input: ScriptInput, rnd: () => number): Step[] {
  const origin = hub(input.originCity);
  const dest = hub(input.destinationCity);
  const via = GATEWAYS[Math.floor(rnd() * GATEWAYS.length)];
  // Lanes differ: metro-to-metro is quick, long or remote lanes take days longer.
  const lane = 0.6 + rnd() * 2.2;
  const reason =
    input.ndrReason && NDR_CODE[input.ndrReason]
      ? input.ndrReason
      : (Object.keys(NDR_CODE) as NdrReason[])[Math.floor(rnd() * Object.keys(NDR_CODE).length)];
  const destCity = input.destinationCity ?? 'Destination';
  const steps: Step[] = [
    { code: 'UD:X-UCI', text: 'Manifested – Manifest uploaded', location: origin, gapH: 0.2 },
  ];
  const pickup: Step[] = [
    {
      code: 'PP:FMPUR-101',
      text: 'Pickup scheduled – Pickup request created',
      location: origin,
      gapH: 2,
    },
    {
      code: 'UD:X-PPOM',
      text: 'In Transit – Shipment picked up',
      location: origin,
      gapH: 4 + rnd() * 8,
    },
  ];
  const transit: Step[] = [
    {
      code: 'UD:X-PIOM',
      text: 'In Transit – Shipment received at origin centre',
      location: origin,
      gapH: 2 + rnd() * 3,
    },
    {
      code: 'UD:X-DLL2F',
      text: 'In Transit – Bag added to trip',
      location: origin,
      gapH: 3 + rnd() * 4,
    },
  ];
  if (via !== origin && via !== dest)
    transit.push({
      code: 'UD:X-ILL2F',
      text: 'In Transit – Trip arrived at hub',
      location: via,
      gapH: (10 + rnd() * 14) * lane,
    });
  transit.push(
    {
      code: 'UD:X-ILL1F',
      text: 'In Transit – Trip departed from hub',
      location: via !== dest ? via : origin,
      gapH: 3 + rnd() * 5,
    },
    {
      code: 'UD:X-IBD3F',
      text: 'In Transit – Shipment received at destination centre',
      location: dest,
      gapH: (10 + rnd() * 20) * lane,
    },
  );
  const ofd: Step = {
    code: 'UD:X-DDD3FD',
    text: 'Dispatched – Out for delivery',
    location: `${destCity}_DC`,
    gapH: 8 + rnd() * 6,
  };
  const ndr: Step = {
    code: NDR_CODE[reason]!,
    text: `Pending – ${NDR_TEXT[reason]}`,
    location: `${destCity}_DC`,
    gapH: 4 + rnd() * 4,
  };
  const delivered: Step = {
    code: 'DL:EOD-38',
    text: 'Delivered – Delivered to consignee',
    location: `${destCity}_DC`,
    gapH: 2 + rnd() * 5,
  };
  const rto: Step[] = [
    {
      code: 'RT:RT-108',
      text: 'RTO – RTO after maximum attempts',
      location: `${destCity}_DC`,
      gapH: 20,
    },
  ];
  const rtoTransit: Step[] = [
    {
      code: 'RT:X-RTPOM',
      text: 'RTO – In transit to origin',
      location: dest,
      gapH: 10 + rnd() * 10,
    },
    {
      code: 'RT:X-RIBD3F',
      text: 'RTO – Received at origin centre',
      location: origin,
      gapH: 24 + rnd() * 24,
    },
  ];
  const rtoDelivered: Step = {
    code: 'DL:RT-110',
    text: 'RTO – Delivered to seller',
    location: origin,
    gapH: 10 + rnd() * 10,
  };

  switch (input.to) {
    case 'label_generated':
      return steps;
    case 'cancelled':
      return [
        ...steps,
        { code: 'CN:CN-101', text: 'Canceled – Shipment cancelled', location: origin, gapH: 1 },
      ];
    case 'picked_up':
      return [...steps, ...pickup];
    case 'in_transit':
      return [...steps, ...pickup, ...transit];
    case 'out_for_delivery':
      return [...steps, ...pickup, ...transit, ofd];
    case 'delivered':
      return [...steps, ...pickup, ...transit, ofd, delivered];
    case 'ndr':
      return [...steps, ...pickup, ...transit, ofd, ndr];
    case 'lost':
      return [
        ...steps,
        ...pickup,
        ...transit.slice(0, 2),
        { code: 'LT:LT-100', text: 'Lost – Shipment lost', location: via, gapH: 72 },
      ];
    case 'damaged':
      return [
        ...steps,
        ...pickup,
        ...transit.slice(0, 2),
        { code: 'UD:ST-114', text: 'Damaged – Shipment damaged', location: via, gapH: 12 },
      ];
    case 'rto_initiated':
      return [
        ...steps,
        ...pickup,
        ...transit,
        ofd,
        ndr,
        { ...ofd, gapH: 18 },
        { ...ndr, gapH: 5 },
        ...rto,
      ];
    case 'rto_in_transit':
      return [
        ...steps,
        ...pickup,
        ...transit,
        ofd,
        ndr,
        { ...ofd, gapH: 18 },
        { ...ndr, gapH: 5 },
        ...rto,
        ...rtoTransit,
      ];
    case 'rto_delivered':
      return [
        ...steps,
        ...pickup,
        ...transit,
        ofd,
        ndr,
        { ...ofd, gapH: 18 },
        { ...ndr, gapH: 5 },
        ...rto,
        ...rtoTransit,
        rtoDelivered,
      ];
    default:
      return steps;
  }
}

/** Generic (non-Delhivery) code for the same step. */
function genericCode(code: string, provider: string): string {
  if (provider === 'delhivery') return code;
  const status = mapScan('delhivery', code, null);
  if (status.status === 'ndr') return `SBX:NDR:${status.ndrReason ?? 'other'}`;
  return status.status ? `SBX:${status.status.toUpperCase()}` : 'SBX:INFO';
}

/**
 * Scans after the shipment's current point on the journey. Timestamps start at `start` and are
 * compressed so the last scan is never in the future.
 */
export function buildScanScript(input: ScriptInput): RawCourierScan[] {
  const rnd = input.random ?? Math.random;
  const steps = journey(input, rnd);
  // Skip the part of the journey the shipment has already done.
  const current =
    input.current === 'manifested' || input.current === 'created'
      ? 'label_generated'
      : input.current;
  let startIndex = 0;
  if (input.current !== 'created') {
    for (let i = 0; i < steps.length; i++) {
      if (mapScan('delhivery', steps[i].code, steps[i].text).status === current) startIndex = i + 1;
    }
  }
  // After a failed attempt the courier goes out again: resume from the last out-for-delivery scan.
  if (input.current === 'ndr' && startIndex === 0) {
    const ofd = steps
      .map((st) => mapScan('delhivery', st.code, st.text).status)
      .lastIndexOf('out_for_delivery');
    if (ofd >= 0) startIndex = ofd;
  }
  const remaining = steps.slice(startIndex);
  const now = input.now ?? new Date();
  const totalH = remaining.reduce((sum, s) => sum + s.gapH, 0);
  // Never start in the future (a label stamped ahead of the clock must not produce future scans).
  const startMs = Math.min(input.start.getTime(), now.getTime() - 60_000);
  const availableH = Math.max(0.01, (now.getTime() - startMs) / 3_600_000 - 0.02);
  const scale = totalH > availableH ? availableH / totalH : 1;
  let t = startMs;
  return remaining.map((step) => {
    t += step.gapH * scale * 3_600_000;
    const code = genericCode(step.code, input.provider);
    const mapped = mapScan(input.provider, code, step.text);
    const at = new Date(Math.round(t / 1000) * 1000).toISOString();
    return {
      awb: input.awb,
      code,
      text: step.text,
      location: step.location,
      at,
      ndrReason: mapped.ndrReason,
      pod:
        mapped.status === 'delivered'
          ? { receiverName: input.receiverName ?? 'Self', relation: 'self', otpVerified: true }
          : null,
      raw: { simulated: true, code, location: step.location, at },
    };
  });
}

export function isNdrReason(value: unknown): value is NdrReason {
  return typeof value === 'string' && (NDR_REASONS as readonly string[]).includes(value);
}
