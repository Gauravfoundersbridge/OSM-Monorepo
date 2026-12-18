import { ndrBucket } from './tracking-ingest.service';

describe('ndrBucket', () => {
  it('keeps a reason that is already one of our buckets (ClickPost)', () => {
    expect(ndrBucket('customer_unavailable', 'refused')).toBe('customer_unavailable');
  });
  it('uses the status map bucket when the courier sends its raw reason', () => {
    expect(ndrBucket('011 Consignee not available', 'customer_unavailable')).toBe(
      'customer_unavailable',
    );
  });
  it('falls back to other for an unmapped raw reason, and null without any', () => {
    expect(ndrBucket('XYZ strange', null)).toBe('other');
    expect(ndrBucket(null, null)).toBeNull();
  });
});
