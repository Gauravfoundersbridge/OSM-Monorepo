import { awaitingConfirmation, featureText, humanKey, marginPercent, riskTone } from './helpers';

describe('risk helpers', () => {
  it('maps the backend band to the list chip tone', () => {
    expect(riskTone('low', 10)).toBe('low');
    expect(riskTone('medium', 50)).toBe('mid');
    expect(riskTone('high', 90)).toBe('high');
  });

  it('falls back to default thresholds when no band is stored', () => {
    expect(riskTone(null, null)).toBe('none');
    expect(riskTone(null, 39)).toBe('low');
    expect(riskTone(null, 40)).toBe('mid');
    expect(riskTone(undefined, 70)).toBe('high');
  });

  it('computes the margin percentage of the net price', () => {
    expect(marginPercent(25_000, 100_000)).toBe(25);
    expect(marginPercent(-1_234, 10_000)).toBe(-12.3);
    expect(marginPercent(100, 0)).toBeNull();
  });

  it('knows which confirmation states the desk can act on', () => {
    expect(awaitingConfirmation('awaiting_customer')).toBe(true);
    expect(awaitingConfirmation('desk_call')).toBe(true);
    expect(awaitingConfirmation('confirmed')).toBe(false);
    expect(awaitingConfirmation(null)).toBe(false);
  });

  it('formats feature values and keys', () => {
    expect(featureText(true)).toBe('Yes');
    expect(featureText(0.456)).toBe('0.46');
    expect(featureText(null)).toBe('—');
    expect(humanKey('pincodeRtoRate')).toBe('Pincode rto rate');
    expect(humanKey('is_new_customer')).toBe('Is new customer');
  });
});
