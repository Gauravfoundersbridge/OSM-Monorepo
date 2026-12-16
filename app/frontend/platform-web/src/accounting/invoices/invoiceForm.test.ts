import { describe, expect, it } from 'vitest';
import { Item } from '../contacts/contactTypes';
import {
  blankRow,
  dueDateFrom,
  invoiceFormFrom,
  invoiceInput,
  rowWithItem,
  spreadDiscount,
  treatmentFor,
} from './invoiceForm';

const serum = {
  id: 'i1',
  itemType: 'goods',
  name: 'Face Serum',
  salesDescription: null,
  hsnSac: '33049910',
  unit: 'pcs',
  salesPricePaise: 49900,
  taxCode: 'GST18',
  salesAccountId: 'a4000',
} as unknown as Item;

describe('invoice form', () => {
  it('fills a line from the item', () => {
    expect(rowWithItem(blankRow(), serum)).toMatchObject({
      itemId: 'i1',
      description: 'Face Serum',
      hsnSac: '33049910',
      unit: 'pcs',
      price: '499',
      taxCode: 'GST18',
      accountId: 'a4000',
      isService: false,
    });
  });

  it('builds the input in paise and the GST preview after both discounts', () => {
    const form = {
      ...invoiceFormFrom(null, '2026-12-10'),
      customerId: 'c1',
      referenceNo: ' PO-7 ',
      termsDays: '30',
      dueDate: '2027-01-09',
      overallDiscount: '100',
      rows: [
        { ...rowWithItem(blankRow(), serum), quantity: '100', discount: '49' },
        {
          ...blankRow(),
          description: 'Shipping',
          price: '50',
          taxCode: 'GST18',
          isService: true,
          hsnSac: '996812',
        },
        blankRow(),
      ],
    };
    const { input, preview, problems } = invoiceInput(form);
    expect(problems).toEqual([]);
    expect(input).toMatchObject({
      customerId: 'c1',
      referenceNo: 'PO-7',
      paymentTermsDays: 30,
      overallDiscountPaise: 10000,
      lines: [
        {
          itemId: 'i1',
          quantity: 100,
          unitPricePaise: 49900,
          discountPaise: 4900,
          taxCode: 'GST18',
          accountId: 'a4000',
        },
        {
          description: 'Shipping',
          quantity: 1,
          unitPricePaise: 5000,
          taxCode: 'GST18',
          isService: true,
        },
      ],
    });
    expect(preview.map((l) => l.taxableValuePaise)).toEqual([4985100 - 9990, 5000 - 10]);
  });

  it('lists every problem with its line number', () => {
    const { problems } = invoiceInput({
      ...invoiceFormFrom(null, '2026-12-10'),
      dueDate: '2026-12-01',
      overallDiscount: 'x',
      rows: [
        { ...blankRow(), description: 'A', quantity: '0', price: '1.234' },
        { ...blankRow(), price: '10', discount: '20', taxCode: 'GST5' },
      ],
    });
    expect(problems).toEqual([
      'Choose a customer',
      'Due date is before the invoice date',
      'Line 1: quantity must be above 0 (up to 4 decimals)',
      'Line 1: rate must be rupees with up to 2 decimals',
      'Line 1: choose a GST rate',
      'Line 2: choose an item or type a description',
      'Line 2: discount is more than the line value',
      'Overall discount must be rupees with up to 2 decimals',
    ]);
  });

  it('due date, treatment and discount spread match the service', () => {
    expect([dueDateFrom('2026-12-10', '30'), dueDateFrom('2026-12-10', '')]).toEqual([
      '2027-01-09',
      '2026-12-10',
    ]);
    expect([
      treatmentFor('registered', false),
      treatmentFor('consumer', false),
      treatmentFor('overseas', true),
      treatmentFor('overseas', false),
    ]).toEqual(['b2b', 'b2c', 'export_under_lut', 'export_with_payment']);
    expect(spreadDiscount([3333, 3333, 3334], 1000)).toEqual([333, 333, 334]);
  });
});
