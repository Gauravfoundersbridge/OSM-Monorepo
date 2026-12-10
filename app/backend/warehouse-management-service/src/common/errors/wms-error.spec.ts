import { WmsError, wmsErrorCode } from './wms-error';

describe('WmsError', () => {
  it.each([
    ['DUPLICATE_CODE', 409],
    ['INSUFFICIENT_AVAILABLE', 409],
    ['VERSION_CONFLICT', 409],
    ['BIN_HAS_STOCK', 409],
    ['CAPACITY_EXCEEDED', 422],
    ['MIXED_SKU_NOT_ALLOWED', 422],
    ['BATCH_REQUIRED', 422],
    ['EXPIRY_REQUIRED', 422],
    ['BIN_BLOCKED', 422],
  ] as const)('%s maps to HTTP %i with the code first in the message', (code, status) => {
    const error = new WmsError(code, 'detail');
    expect(error.getStatus()).toBe(status);
    expect(error.message).toBe(`${code}: detail`);
    expect(wmsErrorCode(error.message)).toBe(code);
  });

  it('returns undefined for messages without a known code', () => {
    expect(wmsErrorCode('Something else: x')).toBeUndefined();
  });
});
