import { mergeSection } from './api';
import { toCode, volumetricGrams } from './helpers';
import { PHASE9_DEFAULTS } from './types';

describe('order settings helpers', () => {
  it('deep-merges a partly stored section over the defaults', () => {
    const merged = mergeSection(PHASE9_DEFAULTS.confirmationAndRisk, {
      bands: { high: 80 },
      rules: { phoneInvalid: { weight: 30 } },
    });
    expect(merged.bands).toEqual({ medium: 40, high: 80 });
    expect(merged.rules.phoneInvalid).toEqual({ enabled: true, weight: 30 });
    expect(merged.rules.codHighValue).toEqual(
      PHASE9_DEFAULTS.confirmationAndRisk.rules.codHighValue,
    );
  });

  it('replaces arrays instead of merging them', () => {
    const merged = mergeSection(PHASE9_DEFAULTS.holds, {
      reasons: [{ code: 'x', label: 'X', autoRelease: 'none' }],
    });
    expect(merged.reasons).toHaveLength(1);
    expect(merged.autoHoldOnFraudFlag).toBe(true);
  });

  it('keeps defaults when nothing is stored', () => {
    expect(mergeSection(PHASE9_DEFAULTS.packaging, undefined)).toEqual(PHASE9_DEFAULTS.packaging);
  });

  it('makes catalogue codes from labels', () => {
    expect(toCode('  Address needs a fix! ')).toBe('address_needs_a_fix');
    expect(toCode('***')).toBe('');
  });

  it('computes volumetric grams from millimetres', () => {
    // 30 × 20 × 10 cm = 6000 cm³ ÷ 5000 = 1.2 kg
    expect(volumetricGrams({ lengthMm: 300, widthMm: 200, heightMm: 100 }, 5000)).toBe(1200);
    expect(volumetricGrams({ lengthMm: 300, widthMm: 200, heightMm: 100 }, 0)).toBe(0);
  });
});
