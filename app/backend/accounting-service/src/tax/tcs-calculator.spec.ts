import { computeGstTcs, computeTcs206C1H, Tcs206C1HInput } from './tcs-calculator';

const tcs = (extra: Partial<Tcs206C1HInput>) =>
  computeTcs206C1H({
    date: '2024-12-01',
    receiptPaise: 10_00_000_00,
    yearReceiptsPaise: 45_00_000_00,
    sellerTurnoverAbove10Cr: true,
    buyerDeducts194Q: false,
    buyerHasPan: true,
    ...extra,
  });

describe('TCS under s.206C(1H)', () => {
  it('0.1% on receipts above ₹50 lakh from one buyer in the year', () => {
    expect(tcs({})).toMatchObject({ applicable: true, basePaise: 5_00_000_00, tcsPaise: 500_00 });
    expect(tcs({ buyerHasPan: false }).tcsPaise).toBe(5_000_00);
    expect(tcs({ date: '2021-03-01' }).rateBp).toBe(7.5);
  });

  it('not when turnover is small, the buyer deducts 194Q, within the limit, or from Apr 2025', () => {
    expect(tcs({ sellerTurnoverAbove10Cr: false }).applicable).toBe(false);
    expect(tcs({ buyerDeducts194Q: true }).applicable).toBe(false);
    expect(tcs({ yearReceiptsPaise: 0 }).applicable).toBe(false);
    expect(tcs({ date: '2025-04-01' }).notes[0]).toMatch(/omitted/);
  });
});

describe('Marketplace GST TCS (s.52)', () => {
  it('0.5% now: halves within the state, IGST across', () => {
    expect(computeGstTcs('2026-12-09', 1_00_000_00, 'intra')).toEqual({
      rateBp: 50,
      cgstPaise: 25_000,
      sgstPaise: 25_000,
      igstPaise: 0,
      totalPaise: 50_000,
    });
    expect(computeGstTcs('2024-01-01', 1_00_000_00, 'inter').igstPaise).toBe(1_00_000);
  });
});
