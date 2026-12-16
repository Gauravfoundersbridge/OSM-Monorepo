import { ascii, buildPdf, PdfPage } from './pdf';

/**
 * Uniform platform shipping label, 4 × 6 inch (Build Spec 1 §6.4): routing code, AWB barcode,
 * order barcode, ship-to, ship-from, COD amount, invoice number, SKU lines, return address.
 * Rendered as PDF and as ZPL (203 dpi thermal printers).
 */
export interface LabelAddress {
  name: string;
  phone?: string | null;
  line1: string;
  line2?: string | null;
  city: string;
  state: string;
  pincode: string;
  gstin?: string | null;
}

export interface LabelData {
  awb: string;
  orderNo: string;
  shipmentNo: string;
  courierName: string;
  mode: string;
  routingCode: string | null;
  paymentMode: string;
  codAmountPaise: number;
  declaredValuePaise: number;
  invoiceNo: string | null;
  invoiceDate: string | null;
  weightG: number;
  dimensionsCm: string | null;
  packageCount: number;
  shipTo: LabelAddress;
  shipFrom: LabelAddress;
  returnTo: LabelAddress;
  lines: { sku: string; title: string; qty: number }[];
  createdAt: Date;
}

const W = 288; // 4 in
const H = 432; // 6 in
const M = 10;

export function rupees(paise: number): string {
  const value = (paise / 100).toFixed(2);
  const [whole, frac] = value.split('.');
  const last3 = whole.slice(-3);
  const rest = whole.slice(0, -3);
  const grouped = rest ? `${rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',')},${last3}` : last3;
  return `Rs. ${grouped}.${frac}`;
}

const isCod = (d: LabelData) => d.paymentMode === 'cod' && d.codAmountPaise > 0;

export function renderLabelPage(d: LabelData): PdfPage {
  const p = new PdfPage(W, H);
  p.rect(M / 2, M / 2, W - M, H - M);

  // Header: courier, mode, routing code.
  p.textFit(M, M, d.courierName, 150, 13, true);
  p.text(M, M + 16, `${d.mode.toUpperCase()} | ${d.packageCount} PKG`, 8);
  if (d.routingCode) p.textFit(W - 110, M, d.routingCode, 100, 15, true);
  p.line(M / 2, 40, W - M / 2, 40);

  // AWB barcode.
  p.barcode(M + 14, 46, d.awb, W - 2 * M - 28, 48);
  p.text(W / 2 - d.awb.length * 3.6, 98, d.awb, 12, true);
  p.line(M / 2, 116, W - M / 2, 116);

  // Ship to.
  p.text(M, 121, 'SHIP TO', 7, true);
  p.textFit(M, 131, d.shipTo.name, W - 2 * M, 11, true);
  let y = p.wrap(
    M,
    145,
    [d.shipTo.line1, d.shipTo.line2].filter(Boolean).join(', '),
    W - 2 * M,
    9,
    3,
  );
  p.text(M, y, `${d.shipTo.city}, ${d.shipTo.state}`, 9);
  p.text(M, y + 11, `PIN ${d.shipTo.pincode}`, 12, true);
  if (d.shipTo.phone) p.text(W - 110, y + 12, `Ph ${d.shipTo.phone}`, 9);
  y += 30;
  p.line(M / 2, y, W - M / 2, y);

  // Payment banner.
  if (isCod(d)) p.banner(M, y + 5, W - 2 * M, 22, `COD  COLLECT ${rupees(d.codAmountPaise)}`, 13);
  else {
    p.rect(M, y + 5, W - 2 * M, 22);
    p.text(M + 6, y + 10, 'PREPAID  DO NOT COLLECT CASH', 12, true);
  }
  y += 32;

  // Order facts.
  p.text(M, y, `Order ${d.orderNo}`, 9, true);
  p.text(W / 2, y, `Shipment ${d.shipmentNo}`, 8);
  p.text(
    M,
    y + 11,
    `Invoice ${d.invoiceNo ?? '-'}${d.invoiceDate ? ` dt ${d.invoiceDate}` : ''}`,
    8,
  );
  p.text(W / 2, y + 11, `Value ${rupees(d.declaredValuePaise)}`, 8);
  p.text(
    M,
    y + 21,
    `Wt ${(d.weightG / 1000).toFixed(2)} kg${d.dimensionsCm ? `  ${d.dimensionsCm} cm` : ''}`,
    8,
  );
  y += 34;
  p.line(M / 2, y, W - M / 2, y);

  // SKU lines (up to 4).
  p.text(M, y + 3, 'SKU', 7, true);
  p.text(M + 70, y + 3, 'ITEM', 7, true);
  p.text(W - 30, y + 3, 'QTY', 7, true);
  const shown = d.lines.slice(0, 4);
  shown.forEach((l, i) => {
    const ly = y + 13 + i * 10;
    p.textFit(M, ly, l.sku, 65, 7);
    p.textFit(M + 70, ly, l.title, W - 120, 7);
    p.text(W - 26, ly, String(l.qty), 7);
  });
  if (d.lines.length > shown.length)
    p.text(M + 70, y + 13 + 4 * 10, `+${d.lines.length - shown.length} more`, 7);
  y += 62;
  p.line(M / 2, y, W - M / 2, y);

  // Order barcode.
  p.barcode(M + 40, y + 4, d.orderNo, W - 2 * M - 80, 26);
  y += 34;
  p.line(M / 2, y, W - M / 2, y);

  // Ship from / return address.
  p.text(M, y + 3, 'SHIP FROM / RETURN TO', 6, true);
  p.textFit(M, y + 12, d.returnTo.name, W - 2 * M, 7, true);
  p.textFit(
    M,
    y + 21,
    `${d.returnTo.line1}, ${d.returnTo.city}, ${d.returnTo.state} ${d.returnTo.pincode}`,
    W - 2 * M,
    7,
  );
  if (d.shipFrom.gstin) p.text(M, y + 30, `GSTIN ${d.shipFrom.gstin}`, 7);
  return p;
}

export function labelPdf(d: LabelData): Buffer {
  return buildPdf([renderLabelPage(d)]);
}

/** One merged PDF, one label per page (bulk print). */
export function labelsPdf(labels: LabelData[]): Buffer {
  return buildPdf(labels.map(renderLabelPage));
}

const zplText = (v: string) => ascii(v).replace(/[\^~]/g, ' ');

/** ZPL II for a 4×6 thermal label at 203 dpi (812 × 1218 dots). */
export function labelZpl(d: LabelData): string {
  const out: string[] = ['^XA', '^CI28', '^PW812', '^LL1218', '^LH0,0'];
  const t = (x: number, y: number, size: number, v: string) =>
    out.push(`^FO${x},${y}^A0N,${size},${size}^FD${zplText(v)}^FS`);
  t(30, 30, 44, d.courierName);
  t(30, 80, 26, `${d.mode.toUpperCase()} | ${d.packageCount} PKG`);
  if (d.routingCode) t(520, 30, 50, d.routingCode);
  out.push('^FO30,120^GB752,2,2^FS');
  out.push(`^FO80,140^BY3^BCN,150,Y,N,N^FD${zplText(d.awb)}^FS`);
  out.push('^FO30,340^GB752,2,2^FS');
  t(30, 355, 22, 'SHIP TO');
  t(30, 385, 34, d.shipTo.name);
  t(30, 425, 26, [d.shipTo.line1, d.shipTo.line2].filter(Boolean).join(', ').slice(0, 55));
  t(30, 460, 26, `${d.shipTo.city}, ${d.shipTo.state}`);
  t(30, 495, 40, `PIN ${d.shipTo.pincode}`);
  out.push('^FO30,550^GB752,2,2^FS');
  if (isCod(d)) {
    out.push('^FO30,565^GB752,70,70^FS');
    out.push(`^FO50,580^A0N,44,44^FR^FDCOD COLLECT ${zplText(rupees(d.codAmountPaise))}^FS`);
  } else t(50, 580, 44, 'PREPAID - DO NOT COLLECT CASH');
  t(30, 660, 28, `Order ${d.orderNo}   Shipment ${d.shipmentNo}`);
  t(30, 695, 24, `Invoice ${d.invoiceNo ?? '-'}   Value ${rupees(d.declaredValuePaise)}`);
  t(30, 725, 24, `Weight ${(d.weightG / 1000).toFixed(2)} kg`);
  out.push('^FO30,760^GB752,2,2^FS');
  d.lines
    .slice(0, 4)
    .forEach((l, i) => t(30, 775 + i * 32, 24, `${l.sku}  x${l.qty}  ${l.title}`.slice(0, 60)));
  out.push('^FO30,910^GB752,2,2^FS');
  out.push(`^FO150,925^BY2^BCN,80,Y,N,N^FD${zplText(d.orderNo)}^FS`);
  out.push('^FO30,1050^GB752,2,2^FS');
  t(30, 1065, 20, 'SHIP FROM / RETURN TO');
  t(30, 1090, 22, d.returnTo.name);
  t(30, 1118, 20, `${d.returnTo.line1}, ${d.returnTo.city} ${d.returnTo.pincode}`.slice(0, 70));
  if (d.shipFrom.gstin) t(30, 1146, 20, `GSTIN ${d.shipFrom.gstin}`);
  out.push('^XZ');
  return out.join('\n');
}

export interface ManifestDocumentData {
  manifestNo: string;
  courierName: string;
  locationName: string;
  locationAddress: string;
  pickupDate: string;
  closedAt: Date;
  rows: {
    awb: string;
    orderNo: string;
    destination: string;
    paymentMode: string;
    codAmountPaise: number;
    weightG: number;
    packages: number;
  }[];
}

/** A4 manifest handed to the courier at pickup: one row per AWB, totals, signature boxes. */
export function manifestPdf(d: ManifestDocumentData): Buffer {
  const PW = 595;
  const PH = 842;
  const perPage = 34;
  const pages: PdfPage[] = [];
  const chunks: ManifestDocumentData['rows'][] = [];
  for (let i = 0; i < Math.max(1, d.rows.length); i += perPage)
    chunks.push(d.rows.slice(i, i + perPage));
  const codTotal = d.rows.reduce((s, r) => s + (r.paymentMode === 'cod' ? r.codAmountPaise : 0), 0);
  chunks.forEach((rows, pageIndex) => {
    const p = new PdfPage(PW, PH);
    p.text(36, 30, `Manifest ${d.manifestNo}`, 18, true);
    p.text(36, 54, `${d.courierName}  |  Pickup ${d.pickupDate}  |  ${d.locationName}`, 10);
    p.textFit(36, 68, d.locationAddress, PW - 72, 9);
    p.text(PW - 140, 30, `Page ${pageIndex + 1} of ${chunks.length}`, 9);
    const cols = [36, 62, 190, 290, 420, 470, 530];
    const heads = ['#', 'AWB', 'Order', 'Destination', 'Payment', 'COD (Rs)', 'Wt kg'];
    let y = 92;
    p.rect(36, y - 4, PW - 72, 18, false);
    heads.forEach((h, i) => p.text(cols[i] + 2, y, h, 9, true));
    y += 18;
    rows.forEach((r, i) => {
      const n = pageIndex * perPage + i + 1;
      const cells = [
        String(n),
        r.awb,
        r.orderNo,
        r.destination,
        r.paymentMode.toUpperCase(),
        r.paymentMode === 'cod' ? (r.codAmountPaise / 100).toFixed(2) : '-',
        (r.weightG / 1000).toFixed(2),
      ];
      cells.forEach((c, ci) =>
        p.textFit(cols[ci] + 2, y, c, (cols[ci + 1] ?? PW - 36) - cols[ci] - 4, 8),
      );
      p.line(36, y + 13, PW - 36, y + 13, 0.3);
      y += 19;
    });
    if (pageIndex === chunks.length - 1) {
      y += 12;
      p.text(36, y, `Shipments: ${d.rows.length}`, 10, true);
      p.text(200, y, `COD to collect: ${rupees(codTotal)}`, 10, true);
      p.text(
        36,
        y + 14,
        `Closed ${d.closedAt.toISOString().replace('T', ' ').slice(0, 16)} UTC`,
        8,
      );
      y += 50;
      p.rect(36, y, 240, 60);
      p.rect(PW - 276, y, 240, 60);
      p.text(42, y + 46, 'Handed over by (name, signature)', 8);
      p.text(PW - 270, y + 46, 'Received by courier (name, signature)', 8);
    }
    pages.push(p);
  });
  return buildPdf(pages);
}
