import { buildPdf, PdfPage } from '../shipping/labels/pdf';
import type { InvoiceParty } from './invoice.entities';

/**
 * A4 tax invoice (Build Spec 1 §6.6): seller with GSTIN, invoice no and date, buyer and ship-to,
 * place of supply, HSN lines with the GST split, totals with round-off, amount in words, terms and
 * signatory. Uses the platform's dependency-free PDF writer (same as labels and manifests).
 */
export interface InvoicePdfLine {
  lineNo: number;
  sku: string;
  title: string;
  hsnCode: string | null;
  qty: number;
  unitPricePaise: number;
  discountPaise: number;
  taxablePaise: number;
  taxRate: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  totalPaise: number;
}

export interface InvoicePdfData {
  entityName: string;
  seller: InvoiceParty;
  buyer: InvoiceParty;
  shipTo: InvoiceParty;
  invoiceNo: string;
  invoiceDate: string;
  orderNo: string;
  placeOfSupplyState: string;
  placeOfSupplyCode: string | null;
  supplyType: 'intra' | 'inter';
  isB2b: boolean;
  lines: InvoicePdfLine[];
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  roundOffPaise: number;
  totalPaise: number;
  terms: string;
  signatory: string;
}

const A4_W = 595;
const A4_H = 842;
const M = 36;
const ROWS_PER_PAGE = 22;

export const money = (paise: number) => {
  const sign = paise < 0 ? '-' : '';
  const abs = Math.abs(paise);
  const rupees = Math.floor(abs / 100).toLocaleString('en-IN');
  return `${sign}${rupees}.${String(abs % 100).padStart(2, '0')}`;
};

const ONES = [
  '',
  'One',
  'Two',
  'Three',
  'Four',
  'Five',
  'Six',
  'Seven',
  'Eight',
  'Nine',
  'Ten',
  'Eleven',
  'Twelve',
  'Thirteen',
  'Fourteen',
  'Fifteen',
  'Sixteen',
  'Seventeen',
  'Eighteen',
  'Nineteen',
];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function belowThousand(n: number): string {
  const parts: string[] = [];
  if (n >= 100) {
    parts.push(`${ONES[Math.floor(n / 100)]} Hundred`);
    n %= 100;
  }
  if (n >= 20) {
    parts.push(TENS[Math.floor(n / 10)] + (n % 10 ? ` ${ONES[n % 10]}` : ''));
  } else if (n > 0) parts.push(ONES[n]);
  return parts.join(' ');
}

/** Indian numbering: 1,23,45,678 → "One Crore Twenty Three Lakh Forty Five Thousand Six Hundred Seventy Eight". */
export function rupeesInWords(paise: number): string {
  let n = Math.floor(Math.abs(paise) / 100);
  if (n === 0) return 'Rupees Zero Only';
  const parts: string[] = [];
  const crore = Math.floor(n / 1_00_00_000);
  n %= 1_00_00_000;
  const lakh = Math.floor(n / 1_00_000);
  n %= 1_00_000;
  const thousand = Math.floor(n / 1000);
  n %= 1000;
  if (crore) parts.push(`${belowThousand(crore)} Crore`);
  if (lakh) parts.push(`${belowThousand(lakh)} Lakh`);
  if (thousand) parts.push(`${belowThousand(thousand)} Thousand`);
  if (n) parts.push(belowThousand(n));
  return `Rupees ${parts.join(' ')} Only`;
}

function party(p: PdfPage, x: number, y: number, title: string, a: InvoiceParty, w: number) {
  p.text(x, y, title, 8, true);
  p.textFit(x, y + 12, a.name || '-', w, 10, true);
  let yy = y + 26;
  const lines = [
    a.line1,
    a.line2,
    [a.city, a.state, a.pincode].filter(Boolean).join(', '),
    a.phone ? `Phone: ${a.phone}` : null,
    a.gstin ? `GSTIN: ${a.gstin}` : null,
  ].filter((v): v is string => !!v && !!v.trim());
  for (const l of lines) {
    p.textFit(x, yy, l, w, 8);
    yy += 11;
  }
  return yy;
}

export function invoicePdf(d: InvoicePdfData): Buffer {
  const intra = d.supplyType === 'intra';
  const pages: PdfPage[] = [];
  const chunks: InvoicePdfLine[][] = [];
  for (let i = 0; i < Math.max(1, d.lines.length); i += ROWS_PER_PAGE)
    chunks.push(d.lines.slice(i, i + ROWS_PER_PAGE));

  // Column x positions.
  const cols = intra
    ? {
        no: M,
        item: M + 20,
        hsn: 230,
        qty: 280,
        rate: 305,
        disc: 355,
        taxable: 400,
        t1: 450,
        t2: 495,
        total: 540,
      }
    : {
        no: M,
        item: M + 20,
        hsn: 250,
        qty: 300,
        rate: 330,
        disc: 385,
        taxable: 435,
        t1: 490,
        t2: 0,
        total: 545,
      };

  chunks.forEach((rows, pageIndex) => {
    const p = new PdfPage(A4_W, A4_H);
    pages.push(p);
    const last = pageIndex === chunks.length - 1;

    p.text(M, M, 'TAX INVOICE', 16, true);
    p.text(
      A4_W - M - 150,
      M + 2,
      d.isB2b ? 'B2B - Original for recipient' : 'Original for recipient',
      8,
    );
    p.textFit(M, M + 24, d.entityName || d.seller.name, 300, 12, true);
    let y = M + 40;
    for (const l of [
      d.seller.line1,
      d.seller.line2,
      [d.seller.city, d.seller.state, d.seller.pincode].filter(Boolean).join(', '),
      `GSTIN: ${d.seller.gstin ?? '-'}`,
    ].filter((v): v is string => !!v && !!v.trim())) {
      p.textFit(M, y, l, 300, 8);
      y += 11;
    }

    const rx = A4_W - M - 190;
    p.text(rx, M + 24, `Invoice no: ${d.invoiceNo}`, 9, true);
    p.text(rx, M + 37, `Invoice date: ${d.invoiceDate}`, 9);
    p.text(rx, M + 50, `Order no: ${d.orderNo}`, 9);
    p.textFit(
      rx,
      M + 63,
      `Place of supply: ${d.placeOfSupplyState}${d.placeOfSupplyCode ? ` (${d.placeOfSupplyCode})` : ''}`,
      190,
      9,
    );
    p.text(rx, M + 76, `Page ${pageIndex + 1} of ${chunks.length}`, 8);

    y = Math.max(y, M + 92) + 6;
    p.line(M, y, A4_W - M, y);
    const half = (A4_W - 2 * M) / 2;
    const yb = party(p, M, y + 6, 'BILL TO', d.buyer, half - 10);
    const ys = party(p, M + half, y + 6, 'SHIP TO', d.shipTo, half - 10);
    y = Math.max(yb, ys) + 6;
    p.line(M, y, A4_W - M, y);

    // Table header.
    y += 6;
    const head = (x: number, label: string) => x && p.text(x, y + 2, label, 7, true);
    p.rect(M, y - 2, A4_W - 2 * M, 16);
    head(cols.no, '#');
    head(cols.item, 'Item');
    head(cols.hsn, 'HSN');
    head(cols.qty, 'Qty');
    head(cols.rate, 'Rate');
    head(cols.disc, 'Disc.');
    head(cols.taxable, 'Taxable');
    head(cols.t1, intra ? 'CGST' : 'IGST');
    if (intra) head(cols.t2, 'SGST');
    head(cols.total, 'Total');
    y += 18;

    for (const l of rows) {
      p.text(cols.no, y, String(l.lineNo), 7);
      p.textFit(cols.item, y, `${l.title} (${l.sku})`, cols.hsn - cols.item - 6, 7);
      p.text(cols.hsn, y, l.hsnCode ?? '-', 7);
      p.text(cols.qty, y, String(l.qty), 7);
      p.text(cols.rate, y, money(l.unitPricePaise), 7);
      p.text(cols.disc, y, money(l.discountPaise), 7);
      p.text(cols.taxable, y, money(l.taxablePaise), 7);
      p.text(cols.t1, y, `${money(intra ? l.cgstPaise : l.igstPaise)}`, 7);
      if (intra) p.text(cols.t2, y, money(l.sgstPaise), 7);
      p.text(cols.total - 8, y, money(l.totalPaise), 7);
      p.text(cols.t1, y + 8, `@${intra ? l.taxRate / 2 : l.taxRate}%`, 5);
      if (intra) p.text(cols.t2, y + 8, `@${l.taxRate / 2}%`, 5);
      y += 20;
    }
    p.line(M, y, A4_W - M, y);

    if (!last) {
      p.text(M, y + 8, 'Continued on next page', 8);
      return;
    }

    // Totals.
    y += 10;
    const tx = A4_W - M - 200;
    const row = (label: string, value: string, bold = false) => {
      p.text(tx, y, label, 9, bold);
      p.text(A4_W - M - 70, y, value, 9, bold);
      y += 14;
    };
    row('Taxable value', money(d.taxablePaise));
    if (intra) {
      row('CGST', money(d.cgstPaise));
      row('SGST', money(d.sgstPaise));
    } else row('IGST', money(d.igstPaise));
    row('Round off', money(d.roundOffPaise));
    row('Invoice total (Rs.)', money(d.totalPaise), true);

    y += 6;
    p.wrap(M, y, rupeesInWords(d.totalPaise), A4_W - 2 * M, 9, 2);
    y += 28;
    p.text(M, y, 'Terms', 8, true);
    p.wrap(M, y + 12, d.terms || '-', 320, 8, 5);
    p.text(A4_W - M - 180, y + 10, `For ${d.entityName || d.seller.name}`, 8, true);
    p.line(A4_W - M - 180, y + 60, A4_W - M, y + 60);
    p.text(A4_W - M - 180, y + 64, d.signatory || 'Authorised Signatory', 8);
    p.text(M, A4_H - M - 10, 'This is a computer generated invoice.', 7);
  });

  return buildPdf(pages);
}
