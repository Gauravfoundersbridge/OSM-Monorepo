import { previewTotals } from './totals';

describe('previewTotals', () => {
  it('matches the server formula', () => {
    const totals = previewTotals(
      [
        {
          sku: 'TSHIRT',
          name: 'T-shirt',
          quantity: 2,
          unitPrice: 499.5,
          discountAmount: 99,
          taxRate: 12,
        },
        { sku: 'CAP', name: 'Cap', quantity: 1, unitPrice: 250, taxRate: 18 },
      ],
      60,
      10,
    );
    expect(totals).toEqual({
      subtotal: 1249,
      discount: 109,
      tax: 153,
      shipping: 60,
      total: 1353,
      lineTotals: [1008, 295],
    });
  });

  it('treats blank or invalid numbers as zero', () => {
    expect(previewTotals([{ sku: 'A', name: 'A', quantity: NaN, unitPrice: NaN }]).total).toBe(0);
  });
});
