import { InvoiceView } from '../invoices/invoiceTypes';
import { creditNoteFormFrom, creditNoteInput } from './creditNoteForm';

const invoice = {
  id: 'inv1',
  invoiceNo: 'INV/26-27/00002',
  invoiceDate: '2026-12-01',
  customerId: 'c1',
  overallDiscountPaise: 0,
  lines: [
    {
      itemId: 'i1',
      description: 'Face Serum',
      hsnSac: '33049910',
      isService: false,
      quantity: 10,
      unit: 'pcs',
      unitPricePaise: 5_000_00,
      discountPaise: 0,
      taxCode: 'GST18',
      accountId: 'a4000',
    },
  ],
} as unknown as InvoiceView;

describe('credit note form', () => {
  it('copies the invoice lines and sends no account (the reason decides it)', () => {
    const form = creditNoteFormFrom(null, invoice, '2026-12-06');
    expect(form).toMatchObject({ customerId: 'c1', invoiceId: 'inv1', reason: 'sales_return' });
    expect(form.rows[0]).toMatchObject({
      itemId: 'i1',
      quantity: '10',
      price: '5000',
      accountId: '',
    });
    const { input, preview, problems } = creditNoteInput(
      { ...form, rows: [{ ...form.rows[0], quantity: '4' }] },
      invoice,
    );
    expect(problems).toEqual([]);
    expect(input).toMatchObject({
      customerId: undefined,
      invoiceId: 'inv1',
      reason: 'sales_return',
      lines: [{ itemId: 'i1', quantity: 4, unitPricePaise: 5_000_00, accountId: undefined }],
    });
    expect(preview[0].taxableValuePaise).toBe(20_000_00);
  });

  it('refuses a date before the invoice and a form with no customer', () => {
    const form = creditNoteFormFrom(null, invoice, '2026-11-30');
    expect(creditNoteInput(form, invoice).problems).toEqual([
      'The credit note is dated before INV/26-27/00002',
    ]);
    const blank = creditNoteFormFrom(null, null, '2026-12-06');
    expect(creditNoteInput(blank, null).problems).toEqual([
      'Choose a customer or an invoice',
      'Add at least one line',
    ]);
  });
});
