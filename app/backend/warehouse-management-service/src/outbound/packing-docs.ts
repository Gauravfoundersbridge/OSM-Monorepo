import { LabelContent, renderPdf, zplSafe } from '../floor/labels/labels';

/**
 * Package documents (P8-BE-01, task.md §14 "package 1 of N"): the 4 × 6 courier label (ZPL for
 * the print agent, PDF for the browser) and the packing slip / invoice copy that goes in the
 * box. No customer address: the WMS holds none (task.md §12), OMS prints the address label
 * when it owns the courier integration. No library, like the P6 labels.
 */

export interface PackageLabelInput {
  awb: string;
  packageRef: string;
  orderId: string;
  orderNo: string | null;
  packageNo: number;
  packageCount: number;
  courierAccountId: string | null;
  weightG: number | null;
  dims: { lengthMm: number; widthMm: number; heightMm: number } | null;
  locationCode: string;
}

export function packageLabelZpl(p: PackageLabelInput): string {
  const s = (v: string) => zplSafe(v);
  return [
    '^XA^CI28',
    `^FO40,30^A0N,46,46^FD${s(p.courierAccountId ?? 'COURIER')}^FS`,
    `^FO40,90^A0N,34,34^FDPackage ${p.packageNo} of ${p.packageCount}^FS`,
    `^FO40,140^A0N,28,28^FDOrder ${s(p.orderNo ?? p.orderId)}^FS`,
    `^FO40,180^A0N,24,24^FD${s(p.packageRef)} / ${s(p.locationCode)}^FS`,
    `^FO40,215^A0N,24,24^FD${p.weightG ?? '-'} g${p.dims ? ` / ${p.dims.lengthMm}x${p.dims.widthMm}x${p.dims.heightMm} mm` : ''}^FS`,
    `^FO40,270^BY3^BCN,200,Y,N,N^FD${s(p.awb)}^FS`,
    '^XZ',
  ].join('');
}

/** One PDF label page, 4 × 6 in (288 × 432 pt). */
export function packageLabelPdf(p: PackageLabelInput): Buffer {
  const label: LabelContent = {
    title: `${p.courierAccountId ?? 'Courier'} ${p.packageNo}/${p.packageCount}`,
    lines: [
      `Order ${p.orderNo ?? p.orderId} - package ${p.packageNo} of ${p.packageCount}`,
      `${p.packageRef} / ${p.locationCode}`,
      `${p.weightG ?? '-'} g${p.dims ? `, ${p.dims.lengthMm}x${p.dims.widthMm}x${p.dims.heightMm} mm` : ''}`,
    ],
    barcode: p.awb,
    vars: {},
  };
  return renderPdf([label], 288, 432);
}

export interface SlipInput {
  packageRef: string;
  orderId: string;
  orderNo: string | null;
  awb: string;
  packageNo: number;
  packageCount: number;
  locationCode: string;
  items: { skuCode: string; skuName: string; batchNo: string | null; qty: number }[];
}

export function pdfText(value: string): string {
  return value.replace(/[^\x20-\x7e\xa0-\xff]/g, '?').replace(/[\\()]/g, (c) => `\\${c}`);
}

/** Packing slip / invoice copy: an A4 page of text lines (more pages when long). */
export function packingSlipPdf(s: SlipInput): Buffer {
  const lines: [number, string, boolean][] = [
    [16, 'Packing slip / invoice copy', true],
    [10, `Order ${s.orderNo ?? s.orderId}   AWB ${s.awb}`, false],
    [
      10,
      `Package ${s.packageNo} of ${s.packageCount}   ${s.packageRef}   from ${s.locationCode}`,
      false,
    ],
    [10, ' ', false],
    [10, 'Qty    SKU                  Item                                     Batch', true],
    ...s.items.map(
      (i) =>
        [
          10,
          `${String(i.qty).padEnd(6)} ${i.skuCode.padEnd(20).slice(0, 20)} ${i.skuName.padEnd(40).slice(0, 40)} ${i.batchNo ?? ''}`,
          false,
        ] as [number, string, boolean],
    ),
    [10, ' ', false],
    [9, 'The tax invoice is issued by the seller from the order system.', false],
  ];
  const perPage = 60;
  const pages: string[] = [];
  for (let i = 0; i < lines.length; i += perPage) {
    let y = 800;
    pages.push(
      lines
        .slice(i, i + perPage)
        .map(([size, text, bold]) => {
          const op = `BT /${bold ? 'F2' : 'F1'} ${size} Tf 40 ${y} Td (${pdfText(text)}) Tj ET`;
          y -= size + 4;
          return op;
        })
        .join('\n'),
    );
  }
  return assemblePdf(pages, 595, 842);
}

export function assemblePdf(streams: string[], width: number, height: number): Buffer {
  const objects: string[] = [];
  const add = (body: string): number => objects.push(body);
  const catalog = add('');
  const pagesObj = add('');
  const regular = add(
    '<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>',
  );
  const bold = add(
    '<< /Type /Font /Subtype /Type1 /BaseFont /Courier-Bold /Encoding /WinAnsiEncoding >>',
  );
  const kids = streams.map((stream) => {
    const content = add(
      `<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`,
    );
    return add(
      `<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 ${width} ${height}] ` +
        `/Resources << /Font << /F1 ${regular} 0 R /F2 ${bold} 0 R >> >> /Contents ${content} 0 R >>`,
    );
  });
  objects[catalog - 1] = `<< /Type /Catalog /Pages ${pagesObj} 0 R >>`;
  objects[pagesObj - 1] =
    `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`;
  let pdf = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n';
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(Buffer.byteLength(pdf, 'latin1'));
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  pdf += offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('');
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
}
