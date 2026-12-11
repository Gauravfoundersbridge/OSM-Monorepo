import {
  applyMapping,
  mappingProblems,
  normaliseDate,
  readImportTable,
  suggestMapping,
  toRowErrors,
} from './import-mapping';
import { ORDER_CSV_COLUMNS, ORDER_CSV_TEMPLATE } from './order-csv';

describe('suggestMapping', () => {
  it('maps the template columns to themselves', () => {
    const { columns } = readImportTable('t.csv', Buffer.from(ORDER_CSV_TEMPLATE));
    const mapping = suggestMapping(columns);
    for (const column of ORDER_CSV_COLUMNS) expect(mapping[column]).toBe(column);
  });

  it('recognises Shopify export headers', () => {
    const mapping = suggestMapping([
      'Name',
      'Email',
      'Created at',
      'Payment Method',
      'Shipping',
      'Discount Amount',
      'Lineitem quantity',
      'Lineitem name',
      'Lineitem price',
      'Lineitem sku',
      'Lineitem discount',
      'Shipping Name',
      'Shipping Address1',
      'Shipping Address2',
      'Shipping City',
      'Shipping Zip',
      'Shipping Province Name',
      'Shipping Phone',
      'Notes',
      'Id',
    ]);
    expect(mapping).toMatchObject({
      order_number: 'Name',
      channel_order_id: 'Id',
      order_date: 'Created at',
      payment_mode: 'Payment Method',
      customer_name: 'Shipping Name',
      customer_phone: 'Shipping Phone',
      customer_email: 'Email',
      address_line1: 'Shipping Address1',
      pincode: 'Shipping Zip',
      state: 'Shipping Province Name',
      sku: 'Lineitem sku',
      item_name: 'Lineitem name',
      quantity: 'Lineitem quantity',
      unit_price: 'Lineitem price',
      shipping_amount: 'Shipping',
      order_discount: 'Discount Amount',
      line_discount: 'Lineitem discount',
    });
  });

  it('recognises Amazon and Unicommerce headers and never reuses a column', () => {
    const amazon = suggestMapping([
      'amazon-order-id',
      'purchase-date',
      'buyer-email',
      'sku',
      'product-name',
      'quantity-purchased',
      'item-price',
      'recipient-name',
      'ship-address-1',
      'ship-city',
      'ship-state',
      'ship-postal-code',
      'ship-phone-number',
    ]);
    expect(amazon).toMatchObject({
      order_number: 'amazon-order-id',
      sku: 'sku',
      quantity: 'quantity-purchased',
      pincode: 'ship-postal-code',
      customer_phone: 'ship-phone-number',
    });
    const uc = suggestMapping([
      'Display Order Code',
      'Item SKU Code',
      'Selling Price',
      'Shipping Address Pincode',
    ]);
    expect(uc).toEqual({
      order_number: 'Display Order Code',
      sku: 'Item SKU Code',
      unit_price: 'Selling Price',
      pincode: 'Shipping Address Pincode',
    });
    const columns = Object.values(amazon);
    expect(new Set(columns).size).toBe(columns.length);
  });
});

describe('mapping helpers', () => {
  it('lists unmapped required fields and columns missing from the file', () => {
    expect(mappingProblems({ order_number: 'Nope' }, ['Name'])).toEqual(
      expect.arrayContaining([
        'Column "Nope" mapped to order_number is not in the file',
        'Choose a column for sku',
      ]),
    );
  });

  it('normalises payment modes, dates and Shopify "#" order numbers', () => {
    const [row] = applyMapping(
      {
        columns: ['Name', 'Pay', 'When'],
        rows: [{ line: 2, cells: ['#1001', 'Cash on Delivery (COD)', '06/12/2026 14:05'] }],
      },
      { order_number: 'Name', payment_mode: 'Pay', order_date: 'When' },
    );
    expect(row.record).toEqual({
      order_number: '1001',
      payment_mode: 'cod',
      order_date: '2026-12-06T14:05:00+05:30',
    });
    expect(normaliseDate('2026-12-06 10:15:00 +0530')).toBe('2026-12-06T10:15:00+05:30');
  });

  it.each([
    ['Shopify Payments', 'prepaid'],
    ['Razorpay Secure (UPI, Cards, Wallets, NetBanking)', 'prepaid'],
    ['PhonePe', 'prepaid'],
    ['Cash on Delivery (COD)', 'cod'],
    ['COD', 'cod'],
    ['Net 30', 'credit'],
  ])('reads payment method "%s" as %s', (value, expected) => {
    const [row] = applyMapping(
      { columns: ['Pay'], rows: [{ line: 2, cells: [value] }] },
      { payment_mode: 'Pay' },
    );
    expect(row.record.payment_mode).toBe(expected);
  });

  it('pins item errors to their row and order errors to the first row', () => {
    expect(
      toRowErrors([4, 7], ['item 2: quantity must be a number', 'pincode must match']),
    ).toEqual([
      { row: 7, field: 'quantity', message: 'item 2: quantity must be a number' },
      { row: 4, field: 'pincode', message: 'pincode must match' },
    ]);
  });

  it('rejects unsupported file types', () => {
    expect(() => readImportTable('orders.pdf', Buffer.from(''))).toThrow(
      /Upload a \.csv or \.xlsx file/,
    );
    expect(() => readImportTable('orders.xlsx', Buffer.from('a,b'))).toThrow(/not a valid \.xlsx/);
  });
});
