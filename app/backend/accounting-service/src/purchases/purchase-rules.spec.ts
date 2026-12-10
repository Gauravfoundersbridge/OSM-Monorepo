import { PostingLine } from '../invoices/invoice-rules';
import { computeGst } from '../tax/gst-calculator';
import {
  allocateLandedCost,
  bankFileRows,
  billDisplayStatus,
  billJournalLines,
  expenseJournalLines,
  matchProblems,
  matchReceipts,
  msmeDueDate,
  paymentMadeJournalLines,
  payableApplyJournalLines,
  payableUnapplyJournalLines,
  purchaseOrderDisplayStatus,
  purchaseTreatment,
  receiveJournalLines,
  vendorCreditJournalLines,
  vendorRefundJournalLines,
} from './purchase-rules';

const balanced = (lines: PostingLine[]) => {
  const dr = lines.reduce((a, l) => a + l.debitPaise, 0);
  const cr = lines.reduce((a, l) => a + l.creditPaise, 0);
  expect(dr).toBe(cr);
  return dr;
};

describe('purchase defaults', () => {
  it('treatment from the vendor: overseas services come under reverse charge', () => {
    expect(purchaseTreatment('registered')).toEqual({ treatment: 'b2b', reverseCharge: false });
    expect(purchaseTreatment('unregistered')).toEqual({ treatment: 'b2c', reverseCharge: false });
    expect(purchaseTreatment('sez')).toEqual({
      treatment: 'sez_with_payment',
      reverseCharge: false,
    });
    expect(purchaseTreatment('overseas')).toEqual({
      treatment: 'export_with_payment',
      reverseCharge: true,
    });
  });

  it('the tax engine gives IGST under reverse charge for an overseas service, IGST for SEZ', () => {
    const registration = {
      stateCode: '27',
      registrationType: 'regular' as const,
      aatoAbove5Cr: false,
      einvoiceFrom: null,
      roundOff: false,
      lutValidFrom: null,
      lutValidTo: null,
    };
    const rate = {
      code: 'GST18',
      kind: 'gst' as const,
      rateBp: 1800,
      cessBp: 0,
      cessPerUnitPaise: 0,
    };
    const imported = computeGst({
      date: '2026-12-01',
      direction: 'purchase',
      ...purchaseTreatment('overseas'),
      registration,
      placeOfSupply: '96',
      lines: [{ isService: true, hsnSac: '998314', taxableValuePaise: 10_000_00, rate }],
    });
    expect(imported.issues.filter((i) => i.level === 'error')).toEqual([]);
    expect(imported.totals).toMatchObject({
      igstPaise: 1_800_00,
      totalPaise: 10_000_00,
      itcPaise: 1_800_00,
    });
    expect(imported.postingLines.map((p) => p.systemKey).sort()).toEqual([
      'input_gst.rcm',
      'output_gst.rcm',
    ]);
    const sez = computeGst({
      date: '2026-12-01',
      direction: 'purchase',
      ...purchaseTreatment('sez'),
      registration,
      counterpartyGstin: null,
      placeOfSupply: '27',
      lines: [{ hsnSac: '33049910', taxableValuePaise: 1_000_00, rate }],
    });
    expect(sez.supplyType).toBe('inter');
  });

  it('MSME pay-by date: agreed terms up to 45 days, 15 when none; not for medium', () => {
    expect(msmeDueDate('2026-12-01', 'micro', null)).toBe('2026-12-16');
    expect(msmeDueDate('2026-12-01', 'small', 30)).toBe('2026-12-31');
    expect(msmeDueDate('2026-12-01', 'small', 60)).toBe('2027-01-15');
    expect(msmeDueDate('2026-12-01', 'medium', 60)).toBeNull();
    expect(msmeDueDate('2026-12-01', null, 60)).toBeNull();
  });

  it('bill status: open, partly paid, overdue, paid', () => {
    const b = (balance: number, due = '2026-12-31') => ({
      status: 'posted' as const,
      payablePaise: 100,
      balancePaise: balance,
      dueDate: due,
    });
    expect(billDisplayStatus(b(100), '2026-12-10')).toBe('open');
    expect(billDisplayStatus(b(40), '2026-12-10')).toBe('partially_paid');
    expect(billDisplayStatus(b(40, '2026-12-01'), '2026-12-10')).toBe('overdue');
    expect(billDisplayStatus(b(0, '2026-12-01'), '2026-12-10')).toBe('paid');
    expect(billDisplayStatus({ ...b(100), status: 'draft' }, '2026-12-10')).toBe('draft');
  });

  it('PO status: received before billed; billing wins once it starts', () => {
    const line = (ordered: number, received: number, billed: number, isGoods = true) => ({
      isGoods,
      ordered,
      received,
      billed,
    });
    expect(purchaseOrderDisplayStatus('issued', [line(10, 0, 0)])).toBe('issued');
    expect(purchaseOrderDisplayStatus('issued', [line(10, 4, 0)])).toBe('partially_received');
    expect(purchaseOrderDisplayStatus('issued', [line(10, 10, 0)])).toBe('received');
    expect(purchaseOrderDisplayStatus('issued', [line(10, 10, 4)])).toBe('partially_billed');
    expect(purchaseOrderDisplayStatus('issued', [line(10, 10, 10)])).toBe('billed');
    expect(purchaseOrderDisplayStatus('issued', [line(1, 0, 0, false)])).toBe('issued');
    expect(purchaseOrderDisplayStatus('closed', [line(10, 4, 0)])).toBe('closed');
  });
});

describe('three-way match', () => {
  const settings = { priceToleranceBp: 0, quantityToleranceBp: 0, requireReceipt: true };
  const line = (extra: object) => ({
    lineNo: 1,
    name: 'Face Serum',
    isGoods: true,
    ordered: 10,
    received: 6,
    billedBefore: 0,
    quantity: 6,
    poUnitPaise: 200_00,
    billUnitPaise: 200_00,
    ...extra,
  });

  it('matches when quantity is received and the price is the order price', () => {
    expect(matchProblems([line({})], settings)).toEqual([]);
  });

  it('flags billing beyond receipt, beyond the order, and a different price', () => {
    expect(matchProblems([line({ quantity: 8, billUnitPaise: 210_00 })], settings)).toEqual([
      'Line 1 (Face Serum): billing 8 in all, but only 6 received',
      "Line 1 (Face Serum): price ₹210.00 differs from the order's ₹200.00",
    ]);
    expect(matchProblems([line({ received: 12, quantity: 11 })], settings)).toEqual([
      'Line 1 (Face Serum): billing 11 in all, but the order is for 10',
    ]);
    expect(matchProblems([line({ received: 0, quantity: 1 })], settings)).toEqual([
      'Line 1 (Face Serum): nothing has been received yet',
    ]);
  });

  it('counts earlier bills, and tolerances allow small differences', () => {
    expect(matchProblems([line({ billedBefore: 4, quantity: 4 })], settings)).toEqual([
      'Line 1 (Face Serum): billing 8 in all, but only 6 received',
    ]);
    const loose = { priceToleranceBp: 500, quantityToleranceBp: 0, requireReceipt: true };
    expect(matchProblems([line({ billUnitPaise: 209_00 })], loose)).toEqual([]);
    expect(matchProblems([line({ billUnitPaise: 211_00 })], loose)).toHaveLength(1);
  });

  it('services are matched to the order only; receipt can be optional', () => {
    expect(matchProblems([line({ isGoods: false, received: 0 })], settings)).toEqual([]);
    expect(matchProblems([line({ received: 0 })], { ...settings, requireReceipt: false })).toEqual(
      [],
    );
  });

  it('takes received quantities oldest first at their cost', () => {
    const open = [
      {
        receiveLineId: 'b',
        receiveId: 'R2',
        receiveDate: '2026-12-05',
        receiveNo: 'PR/2',
        openQuantity: 5,
        unitCostPaise: 210_00,
      },
      {
        receiveLineId: 'a',
        receiveId: 'R1',
        receiveDate: '2026-12-01',
        receiveNo: 'PR/1',
        openQuantity: 3,
        unitCostPaise: 200_00,
      },
    ];
    expect(matchReceipts(open, 6)).toEqual({
      matches: [
        { receiveLineId: 'a', receiveId: 'R1', quantity: 3, valuePaise: 600_00 },
        { receiveLineId: 'b', receiveId: 'R2', quantity: 3, valuePaise: 630_00 },
      ],
      unmatched: 0,
    });
    expect(matchReceipts(open, 10).unmatched).toBe(2);
  });

  it('spreads landed cost by value, adding up exactly', () => {
    const parts = allocateLandedCost(100_00, [
      { receiveLineId: 'a', valuePaise: 1_000_00 },
      { receiveLineId: 'b', valuePaise: 2_000_00 },
    ]);
    expect(parts).toEqual([
      { receiveLineId: 'a', amountPaise: 33_33 },
      { receiveLineId: 'b', amountPaise: 66_67 },
    ]);
  });
});

describe('purchase journals', () => {
  it('bill: costs and input GST against payable and TDS', () => {
    const lines = billJournalLines({
      billId: 'B1',
      vendorId: 'V1',
      gstRegistrationId: 'G1',
      payableAccountId: 'AP',
      payablePaise: 1_16_000_00,
      tdsAccountId: 'TDS',
      tdsPaise: 2_000_00,
      tdsSection: '194J(b)',
      costs: [
        { accountId: 'FEES', amountPaise: 60_000_00, taxCode: 'GST18' },
        { accountId: 'FEES', amountPaise: 40_000_00, taxCode: 'GST18' },
      ],
      tax: [
        { accountId: 'ICGST', debitPaise: 9_000_00, creditPaise: 0, head: 'cgst' },
        { accountId: 'ISGST', debitPaise: 9_000_00, creditPaise: 0, head: 'sgst' },
      ],
    });
    expect(balanced(lines)).toBe(1_18_000_00);
    expect(lines.filter((l) => l.accountId === 'FEES')).toHaveLength(1);
    expect(lines.find((l) => l.accountId === 'AP')).toMatchObject({
      creditPaise: 1_16_000_00,
      subLedgerKind: 'bill',
      subLedgerId: 'B1',
      partyId: 'V1',
    });
    expect(lines.find((l) => l.accountId === 'TDS')).toMatchObject({
      creditPaise: 2_000_00,
      description: 'TDS 194J(b)',
    });
  });

  it('bill for received goods: clears GRNI, price difference to variance (either way)', () => {
    const lines = billJournalLines({
      billId: 'B1',
      vendorId: 'V1',
      gstRegistrationId: 'G1',
      payableAccountId: 'AP',
      payablePaise: 1_239_00,
      tdsAccountId: null,
      tdsPaise: 0,
      tdsSection: null,
      costs: [
        {
          accountId: 'GRNI',
          amountPaise: 1_000_00,
          subLedger: { kind: 'purchase_receive', id: 'R1' },
        },
        { accountId: 'PPV', amountPaise: 50_00 },
        { accountId: 'PPV', amountPaise: -0 },
      ],
      tax: [{ accountId: 'IIGST', debitPaise: 189_00, creditPaise: 0, head: 'igst' }],
    });
    expect(balanced(lines)).toBe(1_239_00);
    expect(lines.find((l) => l.accountId === 'GRNI')).toMatchObject({
      debitPaise: 1_000_00,
      subLedgerKind: 'purchase_receive',
      subLedgerId: 'R1',
    });
    const cheaper = billJournalLines({
      billId: 'B2',
      vendorId: 'V1',
      gstRegistrationId: 'G1',
      payableAccountId: 'AP',
      payablePaise: 950_00,
      tdsAccountId: null,
      tdsPaise: 0,
      tdsSection: null,
      costs: [
        {
          accountId: 'GRNI',
          amountPaise: 1_000_00,
          subLedger: { kind: 'purchase_receive', id: 'R1' },
        },
        { accountId: 'PPV', amountPaise: -50_00 },
      ],
      tax: [],
    });
    expect(balanced(cheaper)).toBe(1_000_00);
    expect(cheaper.find((l) => l.accountId === 'PPV')).toMatchObject({ creditPaise: 50_00 });
  });

  it('reverse charge bill: vendor gets only the value; we book GST both ways', () => {
    const lines = billJournalLines({
      billId: 'B1',
      vendorId: 'V1',
      gstRegistrationId: 'G1',
      payableAccountId: 'AP',
      payablePaise: 10_000_00,
      tdsAccountId: null,
      tdsPaise: 0,
      tdsSection: null,
      costs: [{ accountId: 'FREIGHT', amountPaise: 10_000_00, taxCode: 'GST5' }],
      tax: [
        { accountId: 'RCM_IN', debitPaise: 500_00, creditPaise: 0, head: 'igst' },
        { accountId: 'RCM_OUT', debitPaise: 0, creditPaise: 500_00, head: 'igst' },
      ],
    });
    expect(balanced(lines)).toBe(10_500_00);
    expect(lines.find((l) => l.accountId === 'AP')!.creditPaise).toBe(10_000_00);
  });

  it('vendor credit: Dr payable on the bill and as open credit; Cr cost and input GST', () => {
    const lines = vendorCreditJournalLines({
      vendorCreditId: 'VC1',
      vendorId: 'V1',
      gstRegistrationId: 'G1',
      payableAccountId: 'AP',
      totalPaise: 1_180_00,
      appliedToBill: { billId: 'B1', amountPaise: 1_000_00 },
      costs: [{ accountId: 'INV', amountPaise: 1_000_00, taxCode: 'GST18' }],
      tax: [{ accountId: 'IIGST', debitPaise: 180_00, creditPaise: 0, head: 'igst' }],
    });
    expect(balanced(lines)).toBe(1_180_00);
    expect(
      lines.filter((l) => l.accountId === 'AP').map((l) => [l.subLedgerKind, l.debitPaise]),
    ).toEqual([
      ['bill', 1_000_00],
      ['vendor_credit', 180_00],
    ]);
    expect(lines.find((l) => l.accountId === 'IIGST')).toMatchObject({ creditPaise: 180_00 });
  });

  it('payment made: bills, then advance, bank charges on top', () => {
    const lines = paymentMadeJournalLines({
      paymentId: 'P1',
      vendorId: 'V1',
      paidThroughAccountId: 'BANK',
      payableAccountFor: () => 'AP',
      advancesAccountId: 'ADV',
      bankChargesAccountId: 'CHG',
      amountPaise: 5_000_00,
      bankChargesPaise: 15_00,
      allocations: [{ billId: 'B1', amountPaise: 4_000_00 }],
    });
    expect(balanced(lines)).toBe(5_015_00);
    expect(lines.find((l) => l.accountId === 'ADV')).toMatchObject({
      debitPaise: 1_000_00,
      subLedgerKind: 'payment_made',
      subLedgerId: 'P1',
    });
    expect(lines.find((l) => l.accountId === 'BANK')!.creditPaise).toBe(5_015_00);
  });

  it('apply, undo and vendor refund move credit between open items', () => {
    const source = { kind: 'payment_made' as const, id: 'P1', accountId: 'ADV' };
    const apply = payableApplyJournalLines(source, 'V1', 'AP', {
      billId: 'B1',
      amountPaise: 700_00,
    });
    expect(balanced(apply)).toBe(700_00);
    expect(apply[0]).toMatchObject({ accountId: 'AP', debitPaise: 700_00, subLedgerId: 'B1' });
    const undo = payableUnapplyJournalLines(source, 'V1', 'AP', {
      billId: 'B1',
      amountPaise: 700_00,
    });
    expect(undo[0]).toMatchObject({ accountId: 'AP', creditPaise: 700_00 });
    const refund = vendorRefundJournalLines(source, 'V1', 'BANK', 300_00);
    expect(balanced(refund)).toBe(300_00);
    expect(refund[1]).toMatchObject({ accountId: 'ADV', creditPaise: 300_00, subLedgerId: 'P1' });
  });

  it('receive: Dr inventory, Cr GRNI as an open item of the receive', () => {
    const lines = receiveJournalLines({
      receiveId: 'R1',
      vendorId: 'V1',
      grniAccountId: 'GRNI',
      lines: [
        { accountId: 'INV', valuePaise: 600_00 },
        { accountId: 'INV', valuePaise: 400_00 },
      ],
    });
    expect(balanced(lines)).toBe(1_000_00);
    expect(lines).toHaveLength(2);
    expect(lines[1]).toMatchObject({ subLedgerKind: 'purchase_receive', subLedgerId: 'R1' });
  });

  it('expense: Dr expense and GST, Cr the account it was paid from', () => {
    const lines = expenseJournalLines({
      vendorId: null,
      gstRegistrationId: 'G1',
      expenseAccountId: 'RENT',
      paidThroughAccountId: 'CARD',
      amountPaise: 50_000_00,
      totalPaise: 59_000_00,
      taxCode: 'GST18',
      tax: [{ accountId: 'IIGST', debitPaise: 9_000_00, creditPaise: 0, head: 'igst' }],
    });
    expect(balanced(lines)).toBe(59_000_00);
  });
});

describe('bank file', () => {
  it('one row per vendor; RTGS from ₹2 lakh; missing bank details listed', () => {
    const file = bankFileRows('PRUN/26-27/00001', '2026-12-15', [
      {
        vendorName: 'Packaging Co',
        accountName: 'Packaging Co Pvt Ltd',
        accountNumber: '50100012345678',
        ifsc: 'HDFC0001234',
        email: 'ap@pack.example',
        amountPaise: 2_50_000_00,
        billNos: ['PK-91', 'PK-92'],
      },
      {
        vendorName: 'Courier One',
        accountName: null,
        accountNumber: null,
        ifsc: null,
        email: null,
        amountPaise: 12_000_00,
        billNos: ['C-7'],
      },
    ]);
    expect(file.rows[0]).toEqual([
      'RTGS',
      'Packaging Co Pvt Ltd',
      '50100012345678',
      'HDFC0001234',
      '250000.00',
      '2026-12-15',
      'PRUN/26-27/00001 PK-91 PK-92',
      'ap@pack.example',
    ]);
    expect(file.rows[1][0]).toBe('NEFT');
    expect(file.problems).toEqual([
      'Courier One has no bank account and IFSC: add them on the vendor',
    ]);
  });
});
