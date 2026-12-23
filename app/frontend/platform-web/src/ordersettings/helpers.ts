import { BoxPreset } from './types';

/** "Some reason" → "some_reason" for new catalogue codes. */
export const toCode = (label: string): string =>
  label
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);

/** Volumetric weight in grams for a box: L × W × H in cm ÷ divisor, in kg → g. */
export function volumetricGrams(
  box: Pick<BoxPreset, 'lengthMm' | 'widthMm' | 'heightMm'>,
  divisor: number,
): number {
  if (!divisor) return 0;
  return Math.round(
    ((box.lengthMm / 10) * (box.widthMm / 10) * (box.heightMm / 10) * 1000) / divisor,
  );
}
