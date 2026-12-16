import { CODE128_PATTERNS, code128Modules, code128Values } from './code128';
import { LabelData, labelPdf, labelsPdf, labelZpl, manifestPdf, rupees } from './label';
import { buildPdf, PdfPage } from './pdf';

const address = {
  name: 'Asha Rao',
  phone: '9876543210',
  line1: '12 MG Road (2nd floor)',
  city: 'Mumbai',
  state: 'Maharashtra',
  pincode: '400053',
};

const label: LabelData = {
  awb: '1490123456789',
  orderNo: 'ORD-1001',
  shipmentNo: 'SHP-100001',
  courierName: 'Delhivery',
  mode: 'surface',
  routingCode: 'MUM/NSZ',
  paymentMode: 'cod',
  codAmountPaise: 150000,
  declaredValuePaise: 150000,
  invoiceNo: 'INV-ORD-1001',
  invoiceDate: '2026-12-11',
  weightG: 1200,
  dimensionsCm: '20x15x10',
  packageCount: 1,
  shipTo: address,
  shipFrom: { ...address, name: 'Bengaluru main warehouse', gstin: '29ABCDE1234F1Z5' },
  returnTo: { ...address, name: 'Bengaluru main warehouse' },
  lines: [{ sku: 'TSHIRT-M', title: 'Cotton tee ₹ edition', qty: 2 }],
  createdAt: new Date('2026-12-11T10:00:00Z'),
};

/** Every xref entry must point at "<n> 0 obj". */
function expectValidXref(pdf: Buffer) {
  const text = pdf.toString('latin1');
  expect(text.startsWith('%PDF-1.4')).toBe(true);
  expect(text.trimEnd().endsWith('%%EOF')).toBe(true);
  const startxref = Number(text.match(/startxref\n(\d+)/)?.[1]);
  expect(text.slice(startxref, startxref + 4)).toBe('xref');
  const entries = [...text.slice(startxref).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) =>
    Number(m[1]),
  );
  expect(entries.length).toBeGreaterThan(4);
  entries.forEach((offset, i) =>
    expect(text.slice(offset).startsWith(`${i + 1} 0 obj`)).toBe(true),
  );
}

describe('Code 128', () => {
  it('has 106 symbol patterns of 11 modules each', () => {
    expect(CODE128_PATTERNS).toHaveLength(106);
    for (const p of CODE128_PATTERNS) expect([...p].reduce((s, c) => s + Number(c), 0)).toBe(11);
  });

  it('encodes set B with the weighted checksum', () => {
    // start B 104, "A"=33, "B"=34; (104 + 33×1 + 34×2) mod 103 = 102
    expect(code128Values('AB')).toEqual([104, 33, 34, 102]);
  });

  it('uses set C for even-length digit strings', () => {
    // start C 105, 12, 34; (105 + 12 + 68) mod 103 = 82
    expect(code128Values('1234')).toEqual([105, 12, 34, 82]);
  });

  it('starts with a bar and ends with the stop pattern', () => {
    const modules = code128Modules('1490123456789');
    expect(modules.slice(-7)).toEqual([2, 3, 3, 1, 1, 1, 2]);
    expect(modules.length % 2).toBe(1);
  });

  it('refuses characters outside printable ASCII', () => {
    expect(() => code128Values('₹')).toThrow();
  });
});

describe('labels', () => {
  it('renders a valid one-page 4×6 PDF', () => {
    const pdf = labelPdf(label);
    expectValidXref(pdf);
    const text = pdf.toString('latin1');
    expect(text).toContain('/MediaBox [0 0 288 432]');
    expect(text).toContain('/Count 1');
    expect(text).toContain('COD  COLLECT Rs. 1,500.00');
    expect(text).toContain('MUM/NSZ');
    expect(text).toContain('12 MG Road \\(2nd floor\\)');
    expect([...text].every((c) => c.charCodeAt(0) <= 0xff)).toBe(true);
  });

  it('merges labels into one PDF, a page each', () => {
    const pdf = labelsPdf([
      label,
      { ...label, awb: '1490000000001', paymentMode: 'prepaid', codAmountPaise: 0 },
    ]);
    expectValidXref(pdf);
    expect(pdf.toString('latin1')).toContain('/Count 2');
    expect(pdf.toString('latin1')).toContain('PREPAID  DO NOT COLLECT CASH');
  });

  it('renders ZPL with both barcodes', () => {
    const zpl = labelZpl(label);
    expect(zpl.startsWith('^XA')).toBe(true);
    expect(zpl.endsWith('^XZ')).toBe(true);
    expect(zpl).toContain('^BCN,150,Y,N,N^FD1490123456789^FS');
    expect(zpl).toContain('^FDORD-1001^FS');
    expect(zpl).toContain('COD COLLECT Rs. 1,500.00');
  });

  it('formats rupees with Indian grouping', () => {
    expect(rupees(12345678900)).toBe('Rs. 12,34,56,789.00');
    expect(rupees(5)).toBe('Rs. 0.05');
  });

  it('renders a multi-page manifest PDF', () => {
    const rows = Array.from({ length: 40 }, (_, i) => ({
      awb: `14900000000${String(i).padStart(2, '0')}`,
      orderNo: `ORD-${i}`,
      destination: 'Mumbai 400053',
      paymentMode: i % 2 ? 'cod' : 'prepaid',
      codAmountPaise: 10000,
      weightG: 500,
      packages: 1,
    }));
    const pdf = manifestPdf({
      manifestNo: 'MF-5001',
      courierName: 'Delhivery',
      locationName: 'Bengaluru main warehouse',
      locationAddress: 'Plot 4, Bengaluru 560100',
      pickupDate: '2026-12-11',
      closedAt: new Date(),
      rows,
    });
    expectValidXref(pdf);
    expect(pdf.toString('latin1')).toContain('/Count 2');
    expect(pdf.toString('latin1')).toContain('Shipments: 40');
  });

  it('refuses an empty document', () => {
    expect(() => buildPdf([])).toThrow();
    expect(buildPdf([new PdfPage(100, 100)]).length).toBeGreaterThan(100);
  });
});
