import { code128Modules } from './code128';

/**
 * Minimal PDF 1.4 writer (no dependency): pages of text, lines, filled rectangles and Code 128
 * barcodes with the two standard Helvetica fonts. Enough for 4×6 labels and A4 manifests.
 * Text is limited to printable ASCII (₹ becomes "Rs.").
 */
export class PdfPage {
  private readonly ops: string[] = [];

  constructor(
    readonly width: number,
    readonly height: number,
  ) {}

  /** `y` is measured from the top of the page (easier layout); converted to PDF space here. */
  text(x: number, y: number, value: string, size = 9, bold = false): this {
    const font = bold ? 'F2' : 'F1';
    this.ops.push(
      `BT /${font} ${num(size)} Tf ${num(x)} ${num(this.height - y - size)} Td (${escapePdf(value)}) Tj ET`,
    );
    return this;
  }

  /** Text clipped to roughly `maxWidth` points (Helvetica average glyph ~0.5 em). */
  textFit(x: number, y: number, value: string, maxWidth: number, size = 9, bold = false): this {
    const maxChars = Math.max(1, Math.floor(maxWidth / (size * (bold ? 0.56 : 0.5))));
    const clean = ascii(value);
    return this.text(
      x,
      y,
      clean.length > maxChars ? `${clean.slice(0, maxChars - 1)}~` : clean,
      size,
      bold,
    );
  }

  /** Word-wrapped text; returns the y below the last line. */
  wrap(x: number, y: number, value: string, maxWidth: number, size = 9, maxLines = 4): number {
    const maxChars = Math.max(1, Math.floor(maxWidth / (size * 0.5)));
    const words = ascii(value).split(/\s+/).filter(Boolean);
    const lines: string[] = [];
    let line = '';
    for (const word of words) {
      const next = line ? `${line} ${word}` : word;
      if (next.length > maxChars && line) {
        lines.push(line);
        line = word;
      } else line = next;
    }
    if (line) lines.push(line);
    lines.slice(0, maxLines).forEach((l, i) => this.text(x, y + i * (size + 2), l, size));
    return y + Math.min(lines.length, maxLines) * (size + 2);
  }

  line(x1: number, y1: number, x2: number, y2: number, width = 0.8): this {
    this.ops.push(
      `${num(width)} w ${num(x1)} ${num(this.height - y1)} m ${num(x2)} ${num(this.height - y2)} l S`,
    );
    return this;
  }

  rect(x: number, y: number, w: number, h: number, fill = false, width = 0.8): this {
    const op = fill ? 'f' : 'S';
    this.ops.push(
      `${num(width)} w ${num(x)} ${num(this.height - y - h)} ${num(w)} ${num(h)} re ${op}`,
    );
    return this;
  }

  /** Filled black box with white text (COD banner). */
  banner(x: number, y: number, w: number, h: number, value: string, size = 12): this {
    this.rect(x, y, w, h, true);
    this.ops.push('1 g');
    this.text(x + 6, y + (h - size) / 2, value, size, true);
    this.ops.push('0 g');
    return this;
  }

  /** Code 128 barcode of `value` scaled to `width` × `height`. */
  barcode(x: number, y: number, value: string, width: number, height: number): this {
    const modules = code128Modules(value);
    const total = modules.reduce((a, b) => a + b, 0);
    const unit = width / total;
    let cursor = x;
    modules.forEach((m, i) => {
      if (i % 2 === 0) this.rect(cursor, y, m * unit, height, true, 0);
      cursor += m * unit;
    });
    return this;
  }

  content(): string {
    return this.ops.join('\n');
  }
}

export function buildPdf(pages: PdfPage[]): Buffer {
  if (!pages.length) throw new Error('A PDF needs at least one page.');
  const objects: string[] = [];
  // 1 catalog, 2 pages, 3 font regular, 4 font bold, then per page: page + content.
  const pageIds = pages.map((_, i) => 5 + i * 2);
  objects[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objects[2] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pages.length} >>`;
  objects[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
  objects[4] =
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>';
  pages.forEach((page, i) => {
    const pageId = pageIds[i];
    const stream = page.content();
    objects[pageId] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${num(page.width)} ${num(page.height)}] ` +
      `/Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${pageId + 1} 0 R >>`;
    objects[pageId + 1] =
      `<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`;
  });

  let body = '%PDF-1.4\n%\xE2\xE3\xCF\xD3\n';
  const offsets: number[] = [];
  for (let id = 1; id < objects.length; id++) {
    offsets[id] = Buffer.byteLength(body, 'latin1');
    body += `${id} 0 obj\n${objects[id]}\nendobj\n`;
  }
  const xrefAt = Buffer.byteLength(body, 'latin1');
  body += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
  for (let id = 1; id < objects.length; id++)
    body += `${String(offsets[id]).padStart(10, '0')} 00000 n \n`;
  body += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`;
  return Buffer.from(body, 'latin1');
}

function num(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(2);
}

/** Printable ASCII only; rupee sign spelled out. */
export function ascii(value: string): string {
  return value
    .replace(/₹/g, 'Rs.')
    .normalize('NFKD')
    .replace(/[^\x20-\x7E]/g, '');
}

function escapePdf(value: string): string {
  return ascii(value).replace(/[\\()]/g, (c) => `\\${c}`);
}
