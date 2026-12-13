import {
  DEFAULT_SLAB_STEP_G,
  DEFAULT_VOLUMETRIC_DIVISOR,
  volumetricWeightG,
} from '../shipping/rate';

/** Box dimensions in centimetres. */
export interface BoxDimsCm {
  lengthCm: number;
  widthCm: number;
  heightCm: number;
}

/**
 * Chargeable weight in grams (Build Spec 1 §10): max(actual, volumetric) rounded up to the slab.
 * Volumetric = L × W × H (cm) ÷ divisor (5000 default; per courier). Without dimensions the actual
 * (declared) weight is used. `slabG` 0 or missing → 500 g slabs.
 */
export function chargeableWeightG(
  actualG: number,
  dims?: BoxDimsCm | null,
  divisor = DEFAULT_VOLUMETRIC_DIVISOR,
  slabG = DEFAULT_SLAB_STEP_G,
): number {
  const actual = Math.max(0, Math.ceil(actualG || 0));
  const volumetric = dims
    ? volumetricWeightG(dims.lengthCm, dims.widthCm, dims.heightCm, divisor)
    : 0;
  const weight = Math.max(actual, volumetric);
  const step = slabG > 0 ? slabG : DEFAULT_SLAB_STEP_G;
  if (weight === 0) return step;
  return Math.ceil(weight / step) * step;
}

/**
 * Declared weight before packing (§10): sum of SKU weights × quantity plus box tare. Lines without
 * a known weight count as `fallbackLineG` each unit, so the total is never zero.
 */
export function declaredWeightG(
  lines: { qty: number; weightG: number | null | undefined }[],
  tareG = 0,
  fallbackLineG = 500,
): number {
  return (
    lines.reduce((sum, line) => sum + Math.max(0, line.qty) * (line.weightG || fallbackLineG), 0) +
    Math.max(0, tareG)
  );
}
