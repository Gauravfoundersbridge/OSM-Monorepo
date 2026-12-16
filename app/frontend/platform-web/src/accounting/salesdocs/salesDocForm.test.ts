import { blankRow } from '../invoices/invoiceForm';
import {
  convertLines,
  leftToInvoice,
  recurringFormFrom,
  recurringInput,
  salesDocFormFrom,
  salesDocInput,
  scheduleLabel,
} from './salesDocForm';
import { RecurringInvoiceView, SalesDocLine } from './salesDocTypes';

const row = { ...blankRow(), itemId: 'i1', quantity: '10', price: '5000', taxCode: 'GST18' };

describe('salesDocInput', () => {
  const form = { ...salesDocFormFrom(null, '2026-12-01', 'c1'), rows: [row] };

  it('an estimate sends its valid-until date', () => {
    const { input, problems } = salesDocInput('estimate', { ...form, secondDate: '2026-12-16' });
    expect(problems).toEqual([]);
    expect(input).toMatchObject({
      customerId: 'c1',
      documentDate: '2026-12-01',
      expiryDate: '2026-12-16',
      lines: [{ itemId: 'i1', quantity: 10, unitPricePaise: 5_000_00, taxCode: 'GST18' }],
    });
    expect(input).not.toHaveProperty('expectedDate');
  });

  it('a challan needs its type; dates must not go backwards', () => {
    expect(salesDocInput('challan', { ...form, secondDate: '2026-11-30' }).problems).toEqual([
      'Choose the challan type',
      'Expected return is before the delivery challan date',
    ]);
    const ok = salesDocInput('challan', { ...form, challanType: 'job_work' });
    expect(ok.input).toMatchObject({ challanType: 'job_work', expectedDate: null });
  });

  it('a sales order sends the expected shipment date', () => {
    expect(salesDocInput('sales_order', { ...form, secondDate: '2026-12-20' }).input).toMatchObject(
      { expectedDate: '2026-12-20' },
    );
  });
});

describe('convert dialog', () => {
  const line = (id: string, quantity: number, invoicedQuantity: number, lineNo = 1) =>
    ({ id, lineNo, quantity, invoicedQuantity }) as SalesDocLine;

  it('works out what is left', () => {
    expect(leftToInvoice(line('a', 10, 6))).toBe(4);
    expect(leftToInvoice(line('a', 1.5, 0.25))).toBe(1.25);
  });

  it('takes the typed quantities, blank meaning not now', () => {
    const lines = [line('a', 10, 6, 1), line('b', 2, 0, 2)];
    expect(convertLines(lines, { a: '3', b: '' })).toEqual({
      lines: [{ lineId: 'a', quantity: 3 }],
      problems: [],
    });
    expect(convertLines(lines, { a: '5', b: 'x' }).problems).toEqual([
      'Line 1: only 4 left to invoice',
      'Line 2: quantity must be a number',
    ]);
    expect(convertLines(lines, {}).problems).toEqual(['Enter a quantity to invoice']);
  });
});

describe('recurring invoice form', () => {
  it('builds the schedule and checks it', () => {
    const form = {
      ...recurringFormFrom(null, '2026-12-01'),
      name: 'Retainer',
      customerId: 'c1',
      every: '2',
      action: 'post' as const,
      rows: [{ ...row, quantity: '1' }],
    };
    expect(recurringInput(form).input).toMatchObject({
      name: 'Retainer',
      frequency: 'monthly',
      every: 2,
      startDate: '2026-12-01',
      endDate: null,
      action: 'post',
    });
    expect(
      recurringInput({ ...form, name: ' ', every: '0', endDate: '2026-11-01' }).problems,
    ).toEqual([
      'Enter a name for the schedule',
      'Repeat every must be a whole number from 1 to 36',
      'The end date is before the start date',
    ]);
  });

  it('a saved schedule comes back into the form', () => {
    const saved = {
      name: 'Rent',
      customerId: 'c1',
      frequency: 'quarterly',
      every: 1,
      startDate: '2026-04-01',
      endDate: null,
      action: 'draft',
      paymentTermsDays: 15,
      referenceNo: null,
      overallDiscountPaise: 0,
      customerNotes: null,
      terms: null,
      lines: [{ description: 'Rent', quantity: 1, unitPricePaise: 50_000_00, taxCode: 'GST18' }],
    } as unknown as RecurringInvoiceView;
    const form = recurringFormFrom(saved, '2026-12-01');
    expect(form).toMatchObject({ frequency: 'quarterly', termsDays: '15', every: '1' });
    expect(form.rows[0]).toMatchObject({ description: 'Rent', price: '50000', taxCode: 'GST18' });
    expect(scheduleLabel('quarterly', 1)).toBe('Every quarter');
    expect(scheduleLabel('weekly', 2)).toBe('Every 2 weeks');
  });
});
