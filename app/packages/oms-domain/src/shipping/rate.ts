/**
 * Rate calculator (Build Spec 1 §8.5 rate cards, §10 chargeable weight / expected
 * shipping cost; rules in docs/order-management/04-phase-2 §2). Money in integer paise,
 * weight in integer grams, dimensions in cm, percentages as percent (18 = 18%).
 */

export interface RateSlab {
  mode: string;
  zone: string;
  slabFromG: number;
  slabToG: number;
  chargePaise: number;
  additionalPerG?: number | null;
  additionalChargePaise?: number | null;
  tatDays?: number | null;
}

export interface RateCardTerms {
  volumetricDivisor: number;
  minChargeableG: number;
  fuelSurchargePct: number;
  codFeeFixedPaise: number;
  codFeePct: number;
  codFeeRule: 'higher' | 'fixed' | 'pct';
  rtoRule: 'same' | 'half' | 'fixed';
  rtoFixedPaise: number;
  reversePickupPaise: number;
  gstPct: number;
  slabs: RateSlab[];
}

export interface RateRequest {
  zone: string;
  mode: string;
  deadWeightG: number;
  lengthCm?: number;
  widthCm?: number;
  heightCm?: number;
  paymentMode: 'cod' | 'prepaid' | string;
  codAmountPaise?: number;
}

export type RateQuote =
  | {
      ok: true;
      chargeableWeightG: number;
      volumetricWeightG: number;
      freightPaise: number;
      fuelPaise: number;
      codFeePaise: number;
      gstPaise: number;
      totalPaise: number;
      rtoPaise: number;
      reversePaise: number;
      tatDays: number | null;
      /** Forward-charge breakdown; the paise add up to `totalPaise`. */
      lines: { label: string; paise: number }[];
    }
  | { ok: false; reason: string };

export const DEFAULT_VOLUMETRIC_DIVISOR = 5000;
export const DEFAULT_SLAB_STEP_G = 500;

/** Strip binary float noise (e.g. 2.4999999999 → 2.5) before rounding. */
function clean(x: number): number {
  return Number(x.toFixed(6));
}

/** Round half up to an integer (amounts here are never negative). */
export function roundHalfUp(x: number): number {
  return Math.floor(clean(x) + 0.5);
}

/** pct % of an amount in paise, rounded half up. */
export function percentOf(paise: number, pct: number): number {
  if (!pct) return 0;
  return roundHalfUp((paise * pct) / 100);
}

/** Volumetric weight in grams = ceil(L × W × H ÷ divisor × 1000) (§10; divisor 5000 default). */
export function volumetricWeightG(l: number, w: number, h: number, divisor: number): number {
  const d = divisor > 0 ? divisor : DEFAULT_VOLUMETRIC_DIVISOR;
  if (!(l > 0 && w > 0 && h > 0)) return 0;
  return Math.ceil(clean((l * w * h * 1000) / d));
}

const norm = (s: string) =>
  String(s ?? '')
    .trim()
    .toLowerCase();

function slabsFor(slabs: RateSlab[], zone: string, mode: string): RateSlab[] {
  return slabs
    .filter((s) => norm(s.zone) === norm(zone) && norm(s.mode) === norm(mode))
    .sort((a, b) => a.slabFromG - b.slabFromG || a.slabToG - b.slabToG);
}

function formatKg(grams: number): string {
  return `${Number((grams / 1000).toFixed(3))} kg`;
}

function formatPct(pct: number): string {
  return `${Number(pct.toFixed(4))}%`;
}

function isNonNegative(n: unknown): n is number {
  return typeof n === 'number' && Number.isFinite(n) && n >= 0;
}

export function calculateRate(terms: RateCardTerms, request: RateRequest): RateQuote {
  const { zone, mode } = request;

  // --- inputs -----------------------------------------------------------------------
  if (!isNonNegative(request.deadWeightG)) {
    return { ok: false, reason: 'Weight must be a number of grams, 0 or more.' };
  }
  const dims = [request.lengthCm, request.widthCm, request.heightCm];
  const given = dims.filter((d) => d !== undefined && d !== null);
  if (given.some((d) => !isNonNegative(d))) {
    return {
      ok: false,
      reason: 'Length, width and height must be numbers of centimetres, 0 or more.',
    };
  }
  if (given.length > 0 && given.length < 3) {
    return { ok: false, reason: 'Give length, width and height together, or none of them.' };
  }
  const volumetric =
    given.length === 3
      ? volumetricWeightG(
          request.lengthCm!,
          request.widthCm!,
          request.heightCm!,
          terms.volumetricDivisor,
        )
      : 0;
  const isCod = norm(request.paymentMode) === 'cod';
  const codAmount = request.codAmountPaise ?? 0;
  if (isCod && !isNonNegative(codAmount)) {
    return { ok: false, reason: 'COD amount must be 0 or more.' };
  }

  const rows = slabsFor(terms.slabs ?? [], zone, mode);
  if (rows.length === 0) {
    return { ok: false, reason: `This rate card has no rates for zone ${zone} by ${mode}.` };
  }

  // --- chargeable weight (§10) ---------------------------------------------------------
  const rawWeight = Math.ceil(Math.max(request.deadWeightG, volumetric, terms.minChargeableG || 0));
  if (rawWeight <= 0) {
    return { ok: false, reason: 'Weight must be more than 0 g.' };
  }

  const last = rows[rows.length - 1]!;
  let chargeable: number;
  let freight: number;
  let slab: RateSlab;

  if (rawWeight > last.slabToG) {
    // Above the last slab: last charge + each additional step.
    const step = last.additionalPerG ?? 0;
    const stepCharge = last.additionalChargePaise ?? 0;
    if (!(step > 0) || !(stepCharge >= 0) || last.additionalChargePaise == null) {
      return {
        ok: false,
        reason: `${formatKg(rawWeight)} is above the last slab (${formatKg(last.slabToG)}) for zone ${zone} by ${mode}, and the card has no additional-weight charge.`,
      };
    }
    const steps = Math.ceil((rawWeight - last.slabToG) / step);
    chargeable = last.slabToG + steps * step;
    freight = last.chargePaise + steps * stepCharge;
    slab = last;
  } else {
    // Weights below the first slab are charged as the first slab.
    const hit =
      rawWeight < rows[0]!.slabFromG
        ? rows[0]
        : rows.find((s) => rawWeight >= s.slabFromG && rawWeight <= s.slabToG);
    if (!hit) {
      return {
        ok: false,
        reason: `No slab covers ${rawWeight} g for zone ${zone} by ${mode}; the rate card has a gap.`,
      };
    }
    // Round up to the slab step (the slab's additionalPerG, default 500 g), never past the slab end.
    const step =
      hit.additionalPerG && hit.additionalPerG > 0 ? hit.additionalPerG : DEFAULT_SLAB_STEP_G;
    chargeable = Math.min(Math.ceil(rawWeight / step) * step, Math.max(hit.slabToG, rawWeight));
    freight = hit.chargePaise;
    slab = hit;
  }

  // --- charges -------------------------------------------------------------------------
  let codFee = 0;
  if (isCod) {
    const pctFee = percentOf(codAmount, terms.codFeePct);
    const fixed = terms.codFeeFixedPaise || 0;
    codFee =
      terms.codFeeRule === 'fixed'
        ? fixed
        : terms.codFeeRule === 'pct'
          ? pctFee
          : Math.max(fixed, pctFee);
  }
  const fuel = percentOf(freight, terms.fuelSurchargePct);
  const gst = percentOf(freight + fuel + codFee, terms.gstPct);
  const total = freight + fuel + codFee + gst;

  // RTO (separate item): same = freight + fuel + GST on it (no COD fee); half = half that; fixed = fixed + GST.
  const rtoBase = freight + fuel;
  const rtoSame = rtoBase + percentOf(rtoBase, terms.gstPct);
  const rtoFixed = terms.rtoFixedPaise || 0;
  const rto =
    terms.rtoRule === 'half'
      ? roundHalfUp(rtoSame / 2)
      : terms.rtoRule === 'fixed'
        ? rtoFixed + percentOf(rtoFixed, terms.gstPct)
        : rtoSame;

  const reverseBase = terms.reversePickupPaise || 0;
  const reverse = reverseBase > 0 ? reverseBase + percentOf(reverseBase, terms.gstPct) : 0;

  const tatDays = slab.tatDays ?? rows.find((s) => s.tatDays != null)?.tatDays ?? null;

  const lines: { label: string; paise: number }[] = [
    { label: `Freight (Zone ${zone}, ${formatKg(chargeable)})`, paise: freight },
  ];
  if (terms.fuelSurchargePct)
    lines.push({ label: `Fuel surcharge (${formatPct(terms.fuelSurchargePct)})`, paise: fuel });
  if (isCod) lines.push({ label: 'COD fee', paise: codFee });
  if (terms.gstPct) lines.push({ label: `GST (${formatPct(terms.gstPct)})`, paise: gst });

  return {
    ok: true,
    chargeableWeightG: chargeable,
    volumetricWeightG: volumetric,
    freightPaise: freight,
    fuelPaise: fuel,
    codFeePaise: codFee,
    gstPaise: gst,
    totalPaise: total,
    rtoPaise: rto,
    reversePaise: reverse,
    tatDays,
    lines,
  };
}

/**
 * Problems in a slab grid, as plain sentences: bad bounds, overlaps, gaps, a first slab
 * that does not start at 0/1 g, a last slab with no additional-weight charge, and zones
 * that another mode has but this mode lacks. Shared boundaries (0–500, 500–1000) and
 * inclusive ones (0–500, 501–1000) are both fine.
 */
export function validateSlabs(slabs: RateSlab[]): string[] {
  const problems: string[] = [];
  const groups = new Map<string, RateSlab[]>();
  const zones = new Set<string>();
  const modes = new Map<string, Set<string>>();

  for (const s of slabs) {
    const zone = String(s.zone).trim();
    const mode = String(s.mode).trim();
    if (!zone || !mode) {
      problems.push('Every slab needs a mode and a zone.');
      continue;
    }
    zones.add(zone);
    if (!modes.has(mode)) modes.set(mode, new Set());
    modes.get(mode)!.add(zone);
    const key = `${mode}\u0000${zone}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(s);
  }

  for (const [key, rows] of groups) {
    const [mode, zone] = key.split('\u0000') as [string, string];
    const where = `${mode} zone ${zone}`;
    rows.sort((a, b) => a.slabFromG - b.slabFromG || a.slabToG - b.slabToG);
    rows.forEach((s) => {
      if (!isNonNegative(s.slabFromG) || !isNonNegative(s.slabToG) || s.slabToG <= s.slabFromG) {
        problems.push(`${where}: slab ${s.slabFromG}–${s.slabToG} g must end after it starts.`);
      }
      if (!isNonNegative(s.chargePaise)) {
        problems.push(`${where}: slab ${s.slabFromG}–${s.slabToG} g has no valid charge.`);
      }
    });
    const first = rows[0]!;
    if (first.slabFromG > 1) {
      problems.push(
        `${where}: first slab starts at ${first.slabFromG} g, so lighter parcels are charged as that slab.`,
      );
    }
    for (let i = 1; i < rows.length; i++) {
      const prev = rows[i - 1]!;
      const cur = rows[i]!;
      if (cur.slabFromG < prev.slabToG) {
        problems.push(
          `${where}: slabs ${prev.slabFromG}–${prev.slabToG} g and ${cur.slabFromG}–${cur.slabToG} g overlap.`,
        );
      } else if (cur.slabFromG > prev.slabToG + 1) {
        problems.push(`${where}: gap between ${prev.slabToG} g and ${cur.slabFromG} g.`);
      }
    }
    const last = rows[rows.length - 1]!;
    if (!(last.additionalPerG && last.additionalPerG > 0) || last.additionalChargePaise == null) {
      problems.push(
        `${where}: no additional-weight charge after ${last.slabToG} g, so heavier parcels cannot be priced.`,
      );
    }
  }

  for (const [mode, have] of modes) {
    const missing = [...zones].filter((z) => !have.has(z)).sort();
    if (missing.length > 0) {
      problems.push(
        `${mode}: no slabs for zone${missing.length > 1 ? 's' : ''} ${missing.join(', ')}.`,
      );
    }
  }
  return problems;
}
