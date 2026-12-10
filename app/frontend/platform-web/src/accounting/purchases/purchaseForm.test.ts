import { describe, expect, it } from 'vitest';
import { Item } from '../contacts/contactTypes';
import {
  autoAllocateBills,
  billFormFrom,
  billInput,
  blankExpense,
  blankPaymentMade,
  blankPurchaseRow,
  expenseInput,
  matchDifferences,
  paymentMadeInput,
  percentToBp,
  purchaseLinesInput,
  purchaseTreatmentFor,
  rowWithPurchaseItem,
  vendorCreditFormFrom,
  vendorCreditStatus,
} from './purchaseForm';

const bottle = {
  id: 'i1',
  itemType: 'goods',
  name: 'Serum Bottle',
  hsnSac: '39233090',
  unit: 'pcs',
  taxCode: 'GST18',
  salesPricePaise: 50_00,
  purchasePricePaise: 20_00,
  purchaseAccountId: 'inv',
  purchaseDescription: 'Amber bottle 30 ml',
} as unknown as Item;

describe('purchase forms', () => {
  it('vendor treatment like the service: overseas services under reverse charge', () => {
    expect(purchaseTreatmentFor('registered')).toEqual({ treatment: 'b2b', reverseCharge: false });
    expect(purchaseTreatmentFor('overseas')).toEqual({
      treatment: 'export_with_payment',
      reverseCharge: true,
    });
    expect(purchaseTreatmentFor('sez').treatment).toBe('sez_with_payment');
  });

  it('an item fills the line with its purchase price, description and account', () => {
    const row = rowWithPurchaseItem(blankPurchaseRow(), bottle);
    expect(row).toMatchObject({
      price: '20',
      description: 'Amber bottle 30 ml',
      accountId: 'inv',
      taxCode: 'GST18',
    });
  });

  it('lines keep blocked credit and purchase links; blank rows are dropped', () => {
    const row = {
      ...rowWithPurchaseItem(blankPurchaseRow(), bottle),
      quantity: '600',
      itcBlocked: true,
      purchaseOrderLineId: 'pl1',
    };
    const out = purchaseLinesInput([row, blankPurchaseRow()], '', 'bill');
    expect(out.problems).toEqual([]);
    expect(out.lines).toEqual([
      expect.objectContaining({
        itemId: 'i1',
        quantity: 600,
        unitPricePaise: 20_00,
        itcBlocked: true,
        purchaseOrderLineId: 'pl1',
      }),
    ]);
    expect(out.lines[0]).not.toHaveProperty('sourceLineId');
    expect(out.preview[0]).toMatchObject({ taxableValuePaise: 12_000_00, itcBlocked: true });
  });

  it('bill input: vendor, bill number, dates; TDS default, none, or a section', () => {
    const form = {
      ...billFormFrom(null, '2026-12-10'),
      rows: [{ ...rowWithPurchaseItem(blankPurchaseRow(), bottle) }],
    };
    expect(billInput(form).problems).toEqual(['Choose a vendor', "Enter the vendor's bill number"]);
    const ok = billInput({ ...form, vendorId: 'v1', billNo: ' PK-91 ' });
    expect(ok.input).toMatchObject({ vendorId: 'v1', billNo: 'PK-91' });
    expect(ok.input).not.toHaveProperty('tdsSection');
    expect(
      billInput({ ...form, vendorId: 'v1', billNo: 'x', tdsSection: '-' }).input!.tdsSection,
    ).toBeNull();
    expect(
      billInput({ ...form, vendorId: 'v1', billNo: 'x', tdsSection: '194C' }).input!.tdsSection,
    ).toBe('194C');
    expect(
      billInput({
        ...form,
        vendorId: 'v1',
        billNo: 'x',
        billDate: '2026-12-10',
        dueDate: '2026-12-01',
      }).problems,
    ).toEqual(['Due date is before the bill date']);
  });

  it('match differences drop the closing hint', () => {
    expect(
      matchDifferences([
        'Line 1 (Bottle): price ₹21.00 differs',
        'Correct the bill, or post it accepting the differences (with a note)',
      ]),
    ).toEqual(['Line 1 (Bottle): price ₹21.00 differs']);
  });

  it('payment made: oldest due first; extra becomes an advance', () => {
    const bills = [
      {
        id: 'b2',
        billNo: 'PK-92',
        billDate: '2026-11-20',
        dueDate: '2026-12-20',
        balancePaise: 9_912_00,
      },
      {
        id: 'b1',
        billNo: 'PK-91',
        billDate: '2026-11-06',
        dueDate: '2026-12-06',
        balancePaise: 12_980_00,
      },
    ];
    expect(autoAllocateBills(bills, 15_000_00)).toEqual({ b1: 12_980_00, b2: 2_020_00 });
    const form = {
      ...blankPaymentMade('2026-12-10', 'v1'),
      paidThroughAccountId: 'bank',
      amount: '25000',
      bankCharges: '15',
      allocations: { b1: '12980', b2: '9912' },
    };
    const out = paymentMadeInput(form, bills);
    expect(out.problems).toEqual([]);
    expect(out.summary).toEqual({
      appliedPaise: 22_892_00,
      advancePaise: 2_108_00,
      totalOutPaise: 25_015_00,
    });
    expect(paymentMadeInput({ ...form, allocations: { b1: '13000' } }, bills).problems).toEqual([
      'Bill PK-91: more than its balance of ₹12,980.00',
    ]);
  });

  it('expense input: accounts, amount, HSN', () => {
    expect(expenseInput(blankExpense('2026-12-10')).problems).toEqual([
      'Choose the expense account',
      'Choose what it was paid through',
      'Enter the amount (before tax)',
    ]);
    const ok = expenseInput({
      ...blankExpense('2026-12-10'),
      expenseAccountId: 'e',
      paidThroughAccountId: 'card',
      amount: '1000',
      taxCode: 'GST18',
      itcBlocked: true,
    });
    expect(ok.input).toMatchObject({ amountPaise: 1_000_00, taxCode: 'GST18', itcBlocked: true });
  });

  it('a vendor credit from a bill leaves item lines to the service account (not GRNI)', () => {
    const bill = {
      id: 'b1',
      vendorId: 'v1',
      lines: [
        {
          itemId: 'i1',
          accountId: 'grni',
          quantity: 600,
          unitPricePaise: 21_00,
          discountPaise: 0,
          taxCode: 'GST18',
          isService: false,
          itcBlocked: false,
          purchaseOrderLineId: 'pl1',
        },
        {
          itemId: null,
          accountId: 'freight',
          quantity: 1,
          unitPricePaise: 500_00,
          discountPaise: 0,
          taxCode: 'GST18',
          isService: true,
          itcBlocked: false,
        },
      ],
    } as never;
    const form = vendorCreditFormFrom(null, bill, '2026-12-10');
    expect(form.billId).toBe('b1');
    expect(form.rows.map((r) => r.accountId)).toEqual(['', 'freight']);
    expect(form.rows[0].purchaseOrderLineId).toBeUndefined();
  });

  it('vendor credit status and tolerance percent', () => {
    expect(vendorCreditStatus({ status: 'posted', balancePaise: 0 })).toBe('closed');
    expect(vendorCreditStatus({ status: 'posted', balancePaise: 5 })).toBe('open');
    expect(percentToBp('2.5')).toBe(250);
    expect(percentToBp('60')).toBeNull();
    expect(percentToBp('abc')).toBeNull();
  });
});
