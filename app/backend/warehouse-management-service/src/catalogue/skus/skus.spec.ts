import { trackingChanges } from './skus';

describe('trackingChanges (SKU edit)', () => {
  const plain = { isBatchTracked: false, isExpiryTracked: false, isSerialCaptured: false };

  it('reports nothing when tracking flags are unchanged or omitted', () => {
    expect(trackingChanges(plain, {})).toEqual([]);
    expect(trackingChanges(plain, { isBatchTracked: false })).toEqual([]);
  });

  it('reports each flag that changes', () => {
    expect(trackingChanges(plain, { isSerialCaptured: true })).toEqual(['isSerialCaptured']);
    expect(trackingChanges({ ...plain, isBatchTracked: true }, { isBatchTracked: false })).toEqual([
      'isBatchTracked',
    ]);
  });

  it('treats expiry tracking as turning batch tracking on too', () => {
    expect(trackingChanges(plain, { isExpiryTracked: true })).toEqual([
      'isBatchTracked',
      'isExpiryTracked',
    ]);
    const both = { ...plain, isBatchTracked: true, isExpiryTracked: true };
    // Batch can't be switched off while expiry stays on: no effective change.
    expect(trackingChanges(both, { isBatchTracked: false })).toEqual([]);
  });
});
