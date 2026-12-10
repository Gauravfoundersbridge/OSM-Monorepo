import {
  addDays,
  allowedActions,
  displayStatus,
  invoicedState,
  linesToInvoice,
} from './sales-document-rules';

const L = (quantity: number, invoicedQuantity: number, id = 'l1', lineNo = 1) => ({
  id,
  lineNo,
  quantity,
  invoicedQuantity,
});

describe('invoicedState and displayStatus', () => {
  it('reads progress from the lines', () => {
    expect(invoicedState([L(10, 0)])).toBe('none');
    expect(invoicedState([L(10, 6), L(2, 0)])).toBe('part');
    expect(invoicedState([L(10, 10), L(2, 2)])).toBe('all');
  });

  it('estimates expire after their validity while sent', () => {
    const est = { kind: 'estimate' as const, status: 'sent' as const, expiryDate: '2026-12-01' };
    expect(displayStatus(est, [], '2026-12-02')).toBe('expired');
    expect(displayStatus(est, [], '2026-12-01')).toBe('sent');
    expect(displayStatus({ ...est, status: 'accepted' }, [], '2026-12-31')).toBe('accepted');
  });

  it('orders and challans show confirmed / delivered, then partly and fully invoiced', () => {
    const so = { kind: 'sales_order' as const, status: 'open' as const, expiryDate: null };
    expect(displayStatus(so, [L(10, 0)], '2026-12-10')).toBe('confirmed');
    expect(displayStatus(so, [L(10, 4)], '2026-12-10')).toBe('partially_invoiced');
    expect(displayStatus(so, [L(10, 10)], '2026-12-10')).toBe('invoiced');
    expect(displayStatus({ ...so, status: 'closed' }, [L(10, 4)], '2026-12-10')).toBe('closed');
    const dc = { kind: 'challan' as const, status: 'open' as const, expiryDate: null };
    expect(displayStatus(dc, [L(5, 0)], '2026-12-10')).toBe('delivered');
    expect(displayStatus({ ...dc, status: 'returned' }, [L(5, 0)], '2026-12-10')).toBe('returned');
  });
});

describe('allowedActions', () => {
  it('drafts are edited, deleted and issued', () => {
    expect(allowedActions({ kind: 'challan', status: 'draft' }, [L(1, 0)], false)).toEqual([
      'edit',
      'delete',
      'issue',
    ]);
  });

  it('an estimate converts once accepted or sent; a converted one is final', () => {
    expect(allowedActions({ kind: 'estimate', status: 'sent' }, [], false)).toEqual([
      'edit',
      'accept',
      'decline',
      'convert_to_invoice',
      'convert_to_sales_order',
    ]);
    expect(allowedActions({ kind: 'estimate', status: 'converted' }, [], true)).toEqual([]);
  });

  it('an order with invoices can no longer be edited or cancelled', () => {
    expect(allowedActions({ kind: 'sales_order', status: 'open' }, [L(10, 0)], false)).toEqual([
      'edit',
      'convert_to_invoice',
      'close',
      'cancel',
    ]);
    expect(allowedActions({ kind: 'sales_order', status: 'open' }, [L(10, 4)], true)).toEqual([
      'convert_to_invoice',
      'close',
    ]);
    expect(allowedActions({ kind: 'sales_order', status: 'open' }, [L(10, 10)], true)).toEqual([]);
    expect(allowedActions({ kind: 'sales_order', status: 'closed' }, [L(10, 4)], true)).toEqual([
      'reopen',
    ]);
  });

  it('a challan can be marked returned until fully invoiced', () => {
    expect(allowedActions({ kind: 'challan', status: 'open' }, [L(5, 0)], false)).toContain(
      'mark_returned',
    );
    expect(allowedActions({ kind: 'challan', status: 'open' }, [L(5, 5)], true)).toEqual([]);
  });
});

describe('linesToInvoice', () => {
  const lines = [L(10, 4, 'a', 1), L(2, 2, 'b', 2), L(1.5, 0, 'c', 3)];

  it('everything left when nothing is asked', () => {
    expect(linesToInvoice(lines, undefined)).toEqual({
      lines: [
        { lineId: 'a', quantity: 6 },
        { lineId: 'c', quantity: 1.5 },
      ],
      problems: [],
    });
    expect(linesToInvoice([L(1, 1)], []).problems).toEqual([
      'Everything on this document is already invoiced',
    ]);
  });

  it('checks each requested quantity against what is left', () => {
    expect(
      linesToInvoice(lines, [
        { lineId: 'a', quantity: 7 },
        { lineId: 'b', quantity: 1 },
        { lineId: 'x', quantity: 1 },
        { lineId: 'c', quantity: 0 },
        { lineId: 'c', quantity: 1 },
      ]).problems,
    ).toEqual([
      'Line 1: only 6 left to invoice, not 7',
      'Line 2: only 0 left to invoice, not 1',
      'Line x is not on this document',
      'Line 3: quantity must be above 0',
      'Line 3 is listed twice',
    ]);
  });
});

describe('addDays', () => {
  it('crosses month and year ends', () => {
    expect(addDays('2026-12-25', 15)).toBe('2027-01-09');
    expect(addDays('2028-02-20', 10)).toBe('2028-03-01');
  });
});
