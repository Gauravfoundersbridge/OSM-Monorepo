import { PdfService } from './pdf.service';
import { documentPdf, PrintDocument, printedText, receiptPdf, statementPdf } from './pdf-layouts';

const invoice: PrintDocument = {
  title: 'TAX INVOICE',
  number: 'INV/26-27/00001',
  date: '2026-12-01',
  facts: [
    ['Due date', '31 Dec 2026'],
    ['Terms', 'Net 30'],
  ],
  seller: {
    name: 'Glow Labs',
    legalName: 'Glow Labs Private Limited',
    gstin: '27AAACG1234K1ZT',
    address: { line1: '12 MG Road', city: 'Pune', pincode: '411001' },
    stateCode: '27',
  },
  buyer: {
    name: 'Nykaa Retail',
    gstin: '07AAPFU0939F1ZX',
    address: { line1: 'Plot 4', city: 'New Delhi', stateCode: '07' },
  },
  placeOfSupply: 'Delhi (07)',
  reverseCharge: false,
  lines: [
    {
      no: 1,
      description: 'Face Serum',
      hsnSac: '33049910',
      quantity: 10,
      unit: 'pcs',
      ratePaise: 5_000_00,
      discountPaise: 0,
      taxablePaise: 50_000_00,
      rateBp: 1800,
      cgstPaise: 0,
      sgstPaise: 0,
      igstPaise: 9_000_00,
      cessPaise: 0,
      amountPaise: 59_000_00,
    },
  ],
  totals: {
    subtotalPaise: 50_000_00,
    discountPaise: 0,
    taxablePaise: 50_000_00,
    cgstPaise: 0,
    sgstPaise: 0,
    igstPaise: 9_000_00,
    cessPaise: 0,
    roundOffPaise: 0,
    totalPaise: 59_000_00,
    after: [['Balance due', 59_000_00]],
  },
};

describe('tax invoice layout (CGST Rule 46)', () => {
  const text = printedText(documentPdf(invoice)).join('\n');

  it.each([
    ['supplier name and address', 'Glow Labs Private Limited'],
    ['supplier address', '12 MG Road'],
    ['supplier GSTIN', 'GSTIN: 27AAACG1234K1ZT'],
    ['serial number', '# INV/26-27/00001'],
    ['date', 'Date: 01 Dec 2026'],
    ['recipient name', 'Nykaa Retail'],
    ['recipient GSTIN', 'GSTIN: 07AAPFU0939F1ZX'],
    ['recipient state', 'Delhi (07)'],
    ['place of supply', 'Place of supply'],
    ['HSN', '33049910'],
    ['quantity and unit', '10 pcs'],
    ['taxable value', '50,000.00'],
    ['rate of tax', '18%'],
    ['IGST amount', '9,000.00'],
    ['reverse charge', 'Reverse charge'],
    ['total in words', 'Indian Rupee Fifty Nine Thousand Only'],
    ['signature', 'Authorised Signatory'],
  ])('prints the %s', (_what, expected) => expect(text).toContain(expected));

  it('shows CGST and SGST columns for a sale within the state, IGST otherwise', () => {
    const intra = documentPdf({
      ...invoice,
      lines: [{ ...invoice.lines[0], igstPaise: 0, cgstPaise: 4_500_00, sgstPaise: 4_500_00 }],
      totals: { ...invoice.totals, igstPaise: 0, cgstPaise: 4_500_00, sgstPaise: 4_500_00 },
    });
    const t = printedText(intra);
    expect(t).toContain('CGST');
    expect(t).toContain('SGST');
    expect(t).not.toContain('IGST');
  });
});

describe('rendering', () => {
  const pdf = new PdfService();

  it('makes real PDF bytes for an invoice, a receipt and a statement', async () => {
    const seller = invoice.seller;
    const buyer = invoice.buyer;
    for (const definition of [
      documentPdf({ ...invoice, watermark: 'DRAFT', notes: 'Thank you <script>' }),
      receiptPdf({
        seller,
        buyer,
        number: 'RCPT/26-27/00001',
        date: '2026-12-05',
        mode: 'UPI',
        reference: 'UTR1',
        amountPaise: 59_000_00,
        tdsPaise: 0,
        bankChargesPaise: 0,
        applied: [
          { invoiceNo: 'INV/26-27/00001', invoiceDate: '2026-12-01', amountPaise: 59_000_00 },
        ],
        unusedPaise: 0,
      }),
      statementPdf({
        seller,
        buyer,
        from: '2026-12-01',
        to: '2026-12-31',
        openingPaise: 0,
        rows: [
          {
            date: '2026-12-01',
            type: 'Invoice',
            number: 'INV/26-27/00001',
            detail: '',
            debitPaise: 59_000_00,
            creditPaise: 0,
            balancePaise: 59_000_00,
          },
        ],
        closingPaise: 59_000_00,
        invoicedPaise: 59_000_00,
        receivedPaise: 0,
        ageing: [['Current', 59_000_00]],
      }),
    ]) {
      const bytes = await pdf.render(definition);
      expect(bytes.subarray(0, 5).toString()).toBe('%PDF-');
      expect(bytes.length).toBeGreaterThan(3000);
    }
  });

  it('never reads local files or web addresses from a document', async () => {
    await expect(pdf.render({ content: [{ image: '/etc/passwd' }] })).rejects.toThrow(
      /denied by resource access policy/,
    );
    await expect(
      pdf.render({ content: [{ image: 'https://example.com/x.png' }] }),
    ).rejects.toThrow();
  });
});
