import {
  foreignSettlementLines,
  isRate,
  normaliseRate,
  revalue,
  settle,
  toBase,
  toForeign,
} from './fx-rules';

describe('foreign currency rules', () => {
  it('converts with exact decimal rates, rounding half away from zero', () => {
    expect(toBase(100000, '83.25')).toBe(8325000); // $1,000.00 → ₹83,250.00
    expect(toBase(1234, '83.2512')).toBe(102732); // $12.34 × 83.2512 = 1027.319808 → ₹1,027.32
    expect(toBase(1, '0.5')).toBe(1); // 0.5 paise rounds up
    expect(toBase(-1, '0.5')).toBe(-1);
    expect(toForeign(8325000, '83.25')).toBe(100000);
    expect(normaliseRate('83.25')).toBe('83.25000000');
    expect(isRate('83.2512')).toBe(true);
    expect(isRate('0')).toBe(false);
    expect(isRate('83.123456789')).toBe(false);
    expect(isRate('-1')).toBe(false);
  });

  it('settles a full payment: realised gain is received minus carried', () => {
    // Invoice $1,000 at 83.00 carries ₹83,000; paid when the dollar is 84.10.
    const open = [{ id: 'inv', balancePaise: 8300000, fcBalancePaise: 100000, rate: '83' }];
    const r = settle(open, [{ id: 'inv', fcPaise: 100000 }], toBase(100000, '84.10'));
    expect(r.problems).toEqual([]);
    expect(r.parts).toEqual([
      { id: 'inv', fcPaise: 100000, carriedPaise: 8300000, paidPaise: 8410000 },
    ]);
    expect(r.gainPaise).toBe(110000); // ₹1,100 gain
  });

  it('settles part of an invoice at its own rate, and several invoices with the rounding on the last', () => {
    const open = [
      { id: 'a', balancePaise: 8300000, fcBalancePaise: 100000, rate: '83' },
      { id: 'b', balancePaise: 4150050, fcBalancePaise: 50000, rate: '83.001' },
    ];
    const part = settle(open, [{ id: 'a', fcPaise: 33333 }], 2700000);
    expect(part.parts[0].carriedPaise).toBe(2766639); // 333.33 × 83 = 27,666.39
    expect(part.gainPaise).toBe(2700000 - 2766639); // a loss
    const both = settle(
      open,
      [
        { id: 'a', fcPaise: 100000 },
        { id: 'b', fcPaise: 50000 },
      ],
      12500001,
    );
    expect(both.parts.map((p) => p.paidPaise)).toEqual([8333334, 4166667]);
    expect(both.parts.reduce((t, p) => t + p.paidPaise, 0)).toBe(12500001);
    expect(both.carriedPaise).toBe(8300000 + 4150050);
  });

  it('refuses more than is owed, unknown documents and zero amounts', () => {
    const open = [{ id: 'a', balancePaise: 100, fcBalancePaise: 10, rate: '10' }];
    expect(settle(open, [{ id: 'a', fcPaise: 11 }], 110).problems).toHaveLength(1);
    expect(settle(open, [{ id: 'x', fcPaise: 1 }], 10).problems).toEqual([
      'Document x is not open for this party',
    ]);
    expect(settle(open, [{ id: 'a', fcPaise: 0 }], 0).problems).toEqual([
      'Each amount must be above zero',
    ]);
  });

  it('revalues an open balance at the closing rate', () => {
    expect(revalue({ id: 'a', balancePaise: 8300000, fcBalancePaise: 100000 }, '84')).toEqual({
      revaluedPaise: 8400000,
      differencePaise: 100000,
    });
  });

  it('builds balanced receipt and payment journals with the FX line on the right side', () => {
    const parts = [{ id: 'inv', fcPaise: 100000, carriedPaise: 8300000, paidPaise: 8410000 }];
    const receipt = foreignSettlementLines({
      direction: 'receipt',
      partyId: 'c',
      moneyAccountId: 'bank',
      openItemAccountId: 'ar',
      fxAccountId: 'fx',
      bankChargesAccountId: 'charges',
      amountPaise: 8410000,
      bankChargesPaise: 50000,
      parts,
      subLedgerKind: 'invoice',
    });
    expect(receipt.lines.map((l) => [l.accountId, l.debitPaise, l.creditPaise])).toEqual([
      ['bank', 8360000, 0],
      ['charges', 50000, 0],
      ['ar', 0, 8300000],
      ['fx', 0, 110000],
    ]);
    expect(receipt.gainPaise).toBe(110000);
    // A bill of $1,000 carried at 83.00, paid at 84.10: ₹1,100 more paid = loss.
    const payment = foreignSettlementLines({
      direction: 'payment',
      partyId: 'v',
      moneyAccountId: 'bank',
      openItemAccountId: 'ap',
      fxAccountId: 'fx',
      bankChargesAccountId: null,
      amountPaise: 8410000,
      bankChargesPaise: 0,
      parts,
      subLedgerKind: 'bill',
    });
    expect(payment.lines.map((l) => [l.accountId, l.debitPaise, l.creditPaise])).toEqual([
      ['bank', 0, 8410000],
      ['ap', 8300000, 0],
      ['fx', 110000, 0],
    ]);
    expect(payment.gainPaise).toBe(-110000);
    for (const r of [receipt, payment]) {
      const d = r.lines.reduce((t, l) => t + l.debitPaise, 0);
      const c = r.lines.reduce((t, l) => t + l.creditPaise, 0);
      expect(d).toBe(c);
    }
  });
});
