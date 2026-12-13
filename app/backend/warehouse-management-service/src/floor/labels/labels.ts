import { code128Widths } from '../../setup/bins/code128';

/**
 * Label rendering (P6-BE-06): ZPL for thermal printers (sent by the print agent to
 * printer:9100) and PDF for the browser print dialog. No library: ZPL is text, and the PDF is
 * a small hand-written document (Helvetica text + filled rectangles for Code 128 bars).
 */

export const LABEL_KINDS = ['bin', 'sku', 'putaway', 'tote'] as const;
export type LabelKind = (typeof LABEL_KINDS)[number];

/** One label: a big title, up to three text lines, and the value printed as Code 128. */
export interface LabelContent {
  title: string;
  lines: string[];
  barcode: string;
  /** Template variables, for organisation ZPL templates (`{{name}}`). */
  vars: Record<string, string>;
}

/** Built-in ZPL per kind (203 dpi, 4 × 2 in). An organisation template replaces it. */
export const DEFAULT_ZPL: Record<LabelKind, string> = {
  bin: '^XA^CI28^FO40,30^A0N,50,50^FD{{title}}^FS^FO40,95^BCN,90,N,N,N^FD{{barcode}}^FS^FO40,200^A0N,26,26^FD{{line1}}^FS^XZ',
  sku: '^XA^CI28^FO30,20^A0N,36,36^FD{{title}}^FS^FO30,62^A0N,24,24^FD{{line1}}^FS^FO30,92^BCN,80,N,N,N^FD{{barcode}}^FS^FO30,185^A0N,24,24^FD{{line2}}^FS^XZ',
  putaway:
    '^XA^CI28^FO30,20^A0N,34,34^FD{{title}}^FS^FO30,60^A0N,24,24^FD{{line1}}^FS^FO30,92^A0N,24,24^FD{{line2}}^FS^FO30,125^BCN,70,N,N,N^FD{{barcode}}^FS^FO30,205^A0N,24,24^FD{{line3}}^FS^XZ',
  tote: '^XA^CI28^FO40,30^A0N,60,60^FD{{title}}^FS^FO40,105^BCN,100,N,N,N^FD{{barcode}}^FS^XZ',
};

/** ZPL field data must not contain the command prefixes ^ and ~. */
export function zplSafe(value: string): string {
  return value.replace(/[\^~]/g, ' ');
}

export function renderZpl(labels: LabelContent[], kind: LabelKind, template?: string): string {
  const body = template ?? DEFAULT_ZPL[kind];
  return labels
    .map((label) => {
      const vars: Record<string, string> = {
        ...label.vars,
        title: label.title,
        barcode: label.barcode,
        line1: label.lines[0] ?? '',
        line2: label.lines[1] ?? '',
        line3: label.lines[2] ?? '',
      };
      return body.replace(/\{\{(\w+)\}\}/g, (_, key: string) => zplSafe(vars[key] ?? ''));
    })
    .join('\n');
}

// ---------------------------------------------------------------- PDF
/** PDF strings: escape \ ( ) and keep to Latin-1 (Helvetica's WinAnsi set). */
function pdfText(value: string): string {
  return value.replace(/[^\x20-\x7e\xa0-\xff]/g, '?').replace(/[\\()]/g, (c) => `\\${c}`);
}

/** Page content for one label of `width` × `height` points. */
function labelStream(label: LabelContent, width: number, height: number): string {
  const ops: string[] = ['0 g'];
  const text = (x: number, y: number, size: number, value: string, bold = false): void => {
    ops.push(`BT /${bold ? 'F2' : 'F1'} ${size} Tf ${x} ${y} Td (${pdfText(value)}) Tj ET`);
  };
  text(14, height - 30, 20, label.title.slice(0, 28), true);
  label.lines
    .slice(0, 3)
    .forEach((line, i) => text(14, height - 48 - i * 12, 9, line.slice(0, 60)));
  // Code 128 across the lower half, quiet zone of 10 modules each side.
  const widths = code128Widths(label.barcode);
  const modules = widths.reduce((sum, w) => sum + w, 0) + 20;
  const unit = Math.min(1.2, (width - 28) / modules);
  let x = 14 + 10 * unit;
  const barHeight = Math.max(24, height * 0.3);
  widths.forEach((w, i) => {
    if (i % 2 === 0)
      ops.push(`${x.toFixed(2)} 18 ${(w * unit).toFixed(2)} ${barHeight.toFixed(1)} re f`);
    x += w * unit;
  });
  text(14, 6, 8, label.barcode);
  return ops.join('\n');
}

/**
 * A PDF with one page per label. Default page 100 × 50 mm (283 × 142 pt), the bin and
 * put-away label size used by the web labels.
 */
export function renderPdf(labels: LabelContent[], width = 283, height = 142): Buffer {
  const objects: string[] = [];
  const add = (body: string): number => objects.push(body);
  const catalog = add(''); // filled below
  const pages = add('');
  const regular = add(
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
  );
  const bold = add(
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
  );
  const kids: number[] = [];
  for (const label of labels) {
    const stream = labelStream(label, width, height);
    const content = add(
      `<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`,
    );
    kids.push(
      add(
        `<< /Type /Page /Parent ${pages} 0 R /MediaBox [0 0 ${width} ${height}] ` +
          `/Resources << /Font << /F1 ${regular} 0 R /F2 ${bold} 0 R >> >> /Contents ${content} 0 R >>`,
      ),
    );
  }
  objects[catalog - 1] = `<< /Type /Catalog /Pages ${pages} 0 R >>`;
  objects[pages - 1] =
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
