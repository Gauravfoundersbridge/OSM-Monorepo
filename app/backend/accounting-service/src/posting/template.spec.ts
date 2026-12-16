import {
  evaluate,
  EventEnvelope,
  indiaDate,
  matches,
  PostingTemplate,
  templateProblems,
} from './template';

const event = (
  data: Record<string, unknown>,
  occurred_at = '2026-11-30T20:15:00Z',
): EventEnvelope => ({
  id: '0192f7a0-0000-7000-8000-000000000001',
  type: 'recon.settlement.matched',
  entity_id: '0192f7a0-0000-7000-8000-0000000000e1',
  occurred_at,
  aggregate: { kind: 'settlement', id: 'AMZ-SET-42' },
  data,
});

/** Spec 3 §9 recon.settlement.matched (marketplace), simplified. */
const settlement: PostingTemplate = {
  narration: '{{data.platform}} settlement {{data.settlement_id}}',
  sourceId: 'data.settlement_id',
  lines: [
    { account: 'bank_clearing', side: 'debit', amount: 'data.net_payout_paise' },
    {
      foreach: 'data.fees',
      account: 'marketplace_fee.{{item.fee_type}}',
      side: 'debit',
      amount: 'item.amount_paise',
      dimensions: { fee_type: '{{item.fee_type}}' },
    },
    { account: 'input_gst.igst', side: 'debit', amount: 'data.gst_on_fees_paise' },
    { account: 'tcs_receivable_gst', side: 'debit', amount: 'data.tcs_paise', optional: true },
    { account: 'fee_trueup', side: 'debit', amount: 'data.trueup_paise', optional: true },
    {
      account: 'marketplace_receivable.{{data.platform}}',
      side: 'credit',
      amount: 'data.gross_paise',
      subLedger: { kind: 'settlement', id: 'data.settlement_id' },
    },
  ],
};

describe('posting template', () => {
  it('builds a balanced settlement journal with one line per fee type', () => {
    const result = evaluate(
      settlement,
      event({
        platform: 'Amazon',
        settlement_id: 'AMZ-SET-42',
        gross_paise: 100000,
        net_payout_paise: 80000,
        fees: [
          { fee_type: 'commission', amount_paise: 12000 },
          { fee_type: 'fixed_fee', amount_paise: 3000 },
        ],
        gst_on_fees_paise: 2700,
        tcs_paise: 1000,
        trueup_paise: 1300,
      }),
    );
    expect(result.narration).toBe('Amazon settlement AMZ-SET-42');
    expect(result.sourceId).toBe('AMZ-SET-42');
    expect(result.journalDate).toBe('2026-12-01'); // 20:15 UTC is 01:45 IST next day
    expect(result.lines.map((l) => [l.accountRef, l.debitPaise, l.creditPaise])).toEqual([
      ['bank_clearing', 80000, 0],
      ['marketplace_fee.commission', 12000, 0],
      ['marketplace_fee.fixed_fee', 3000, 0],
      ['input_gst.igst', 2700, 0],
      ['tcs_receivable_gst', 1000, 0],
      ['fee_trueup', 1300, 0],
      ['marketplace_receivable.amazon', 0, 100000],
    ]);
    expect(result.lines[1].dimensions).toEqual({ fee_type: 'commission' });
    expect(result.lines[6]).toMatchObject({
      subLedgerKind: 'settlement',
      subLedgerId: 'AMZ-SET-42',
    });
  });

  it('moves a negative amount to the other side and drops zero lines', () => {
    const result = evaluate(
      settlement,
      event({
        platform: 'flipkart',
        settlement_id: 'S1',
        gross_paise: 50000,
        net_payout_paise: 50500,
        fees: [],
        gst_on_fees_paise: 0,
        trueup_paise: -500,
      }),
    );
    expect(result.lines.map((l) => [l.accountRef, l.debitPaise, l.creditPaise])).toEqual([
      ['bank_clearing', 50500, 0],
      ['fee_trueup', 0, 500],
      ['marketplace_receivable.flipkart', 0, 50000],
    ]);
  });

  it('sums several paths and subtracts paths starting with a minus', () => {
    const t: PostingTemplate = {
      lines: [
        { account: 'cogs', side: 'debit', amount: ['data.a', 'data.b', '-data.c'] },
        { account: 'inventory', side: 'credit', amount: 'data.total' },
      ],
    };
    const result = evaluate(t, event({ a: 100, b: '50', c: 30, total: 120 }));
    expect(result.lines[0].debitPaise).toBe(120);
  });

  it('refuses fractional or missing amounts instead of guessing', () => {
    const t: PostingTemplate = {
      lines: [
        { account: 'bank', side: 'debit', amount: 'data.x' },
        { account: 'sales_revenue', side: 'credit', amount: 'data.x' },
      ],
    };
    expect(() => evaluate(t, event({ x: 10.5 }))).toThrow('whole paise');
    expect(() => evaluate(t, event({}))).toThrow('missing');
  });

  it('refuses an account name with a missing placeholder', () => {
    const t: PostingTemplate = {
      lines: [
        { account: 'gateway_receivable.{{data.gateway}}', side: 'debit', amount: 'data.x' },
        { account: 'sales_revenue', side: 'credit', amount: 'data.x' },
      ],
    };
    expect(() => evaluate(t, event({ x: 1 }))).toThrow('"data.gateway" is missing');
  });

  it('uses the template date path, or an override for replay into the next open period', () => {
    const t: PostingTemplate = { date: 'data.invoice_date', lines: settlement.lines.slice(0, 1) };
    expect(
      evaluate(t, event({ invoice_date: '2026-10-31', net_payout_paise: 1 })).journalDate,
    ).toBe('2026-10-31');
    expect(
      evaluate(t, event({ invoice_date: '2026-10-31', net_payout_paise: 1 }), '2026-12-01')
        .journalDate,
    ).toBe('2026-12-01');
  });

  it('matches conditions by value, list, inequality and presence', () => {
    const e = event({ channel_kind: 'website', payment_mode: 'cod', gateway: null });
    expect(matches({ 'data.channel_kind': 'website' }, e)).toBe(true);
    expect(matches({ 'data.payment_mode': { in: ['prepaid'] } }, e)).toBe(false);
    expect(matches({ 'data.payment_mode': { ne: 'prepaid' } }, e)).toBe(true);
    expect(matches({ 'data.gateway': { exists: false } }, e)).toBe(true);
    expect(matches({}, e)).toBe(true);
  });

  it('converts instants to India business dates', () => {
    expect(indiaDate('2027-03-31T18:29:59Z')).toBe('2027-03-31');
    expect(indiaDate('2027-03-31T18:30:00Z')).toBe('2027-04-01');
  });

  it('validates rule structure before saving', () => {
    expect(templateProblems(settlement, {})).toEqual([]);
    expect(
      templateProblems({ lines: [{ account: 'x', side: 'debit', amount: 'data.a' }] }, {}),
    ).toEqual(['template.lines must be a list of at least two lines']);
    expect(
      templateProblems(
        {
          lines: [
            { account: 'a', side: 'debit', amount: 'data.a + 1' },
            { account: 'b', side: 'debit', amount: 'data.a' },
          ],
        },
        [],
      ),
    ).toEqual([
      'lines[0].amount must be a path or list of paths',
      'template needs at least one debit and one credit line',
      'conditions must be an object of path: value',
    ]);
  });
});
