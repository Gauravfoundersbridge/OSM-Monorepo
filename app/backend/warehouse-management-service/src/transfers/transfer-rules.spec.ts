import {
  approvalNeeded,
  challanNo,
  ewayBillNeeded,
  expectedArrival,
  isOverdue,
  spreadReceipt,
  statusAfterReceipt,
} from './transfer-rules';

describe('transfer rules (P9-BE-03)', () => {
  it('needs approval above the threshold and an e-way bill above ₹50,000', () => {
    expect(approvalNeeded(5_000_000, 5_000_000)).toBe(false);
    expect(approvalNeeded(5_000_001, 5_000_000)).toBe(true);
    expect(ewayBillNeeded(4_999_999)).toBe(false);
    expect(ewayBillNeeded(5_000_001)).toBe(true);
    expect(challanNo(1001, 'BLR-WH1')).toBe('DC-BLR-WH1-1001');
  });

  it('alerts in transit beyond expected days + 3', () => {
    const sent = new Date('2026-12-01T10:00:00Z');
    expect(expectedArrival(sent, 3)).toBe('2026-12-04');
    expect(isOverdue(sent, 3, new Date('2026-12-07T09:00:00Z'))).toBe(false);
    expect(isOverdue(sent, 3, new Date('2026-12-07T11:00:00Z'))).toBe(true);
    expect(isOverdue(null, 3)).toBe(false);
  });

  it('closes on an exact receipt and spreads a receipt over batches', () => {
    expect(statusAfterReceipt(50, 50)).toBe('closed');
    expect(statusAfterReceipt(50, 48)).toBe('received');
    const picks = [
      { id: 'p1', batchId: 'x', open: 30 },
      { id: 'p2', batchId: 'y', open: 20 },
    ];
    expect(spreadReceipt(picks, 'y', 25)).toEqual({
      take: [
        { id: 'p2', qty: 20 },
        { id: 'p1', qty: 5 },
      ],
      excess: 0,
    });
    expect(spreadReceipt(picks, null, 55).excess).toBe(5);
  });
});
