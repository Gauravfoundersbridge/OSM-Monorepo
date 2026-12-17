import { rupees, toCsv } from '../../documents/csv';
import { Cell, ReportColumn, ReportResult, ReportRow } from '../report-model';
import { XlsxCell, xlsx } from './xlsx';

/**
 * One report, three files (Spec 3 §16 "export (PDF, Excel, CSV)"), all from the same
 * ReportResult the screen shows: title, company, period, then the table. Amounts go out
 * as rupees (numbers in CSV and Excel, Indian grouping in the PDF).
 */

export const EXPORT_FORMATS = ['csv', 'xlsx', 'pdf'] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

export const CONTENT_TYPES: Record<ExportFormat, string> = {
  csv: 'text/csv; charset=utf-8',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pdf: 'application/pdf',
};

const BOLD = new Set(['section', 'subtotal', 'total', 'grand_total']);
const isBold = (row: ReportRow) => BOLD.has(row.style);
const isBlankSection = (row: ReportRow, columns: ReportColumn[]) =>
  row.style === 'section' && columns.slice(1).every((c) => !row.cells[c.key]);

export function fileName(result: ReportResult, format: ExportFormat): string {
  const safe = (text: string) =>
    text
      .replace(/[^A-Za-z0-9 _.-]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  return `${safe(result.title)} - ${safe(result.entityName)} - ${safe(result.subtitle)}.${format}`.slice(
    0,
    180,
  );
}

function plain(column: ReportColumn, value: Cell): string | number | null {
  if (value === null || value === undefined || value === '') return null;
  if (column.kind === 'money' && typeof value === 'number') return rupees(value);
  return value;
}

export function reportCsv(result: ReportResult): string {
  const headers = result.columns.map((c) => c.label);
  const rows = result.rows.map((row) =>
    result.columns.map((c, i) => {
      // Indent with spaces, defusing the label itself (Excel may still read "  =…" as a formula).
      if (i === 0)
        return `${'  '.repeat(row.level)}${/^[=+\-@]/.test(row.label) ? `'${row.label}` : row.label}`;
      if (isBlankSection(row, result.columns)) return null;
      return plain(c, row.cells[c.key]);
    }),
  );
  return toCsv(headers, rows);
}

export function reportXlsx(result: ReportResult): Buffer {
  const title: XlsxCell[][] = [
    [{ value: result.title }],
    [{ value: result.entityName }],
    [{ value: result.subtitle }],
    [],
  ];
  const header: XlsxCell[] = result.columns.map((c) => ({ value: c.label, bold: true }));
  const body: XlsxCell[][] = result.rows.map((row) =>
    result.columns.map((c, i): XlsxCell => {
      if (i === 0) return { value: row.label, bold: isBold(row), indent: row.level };
      if (isBlankSection(row, result.columns)) return { value: null };
      const value = plain(c, row.cells[c.key]);
      const format =
        c.kind === 'money'
          ? 'number'
          : c.kind === 'percent'
            ? 'percent'
            : c.kind === 'number'
              ? 'integer'
              : 'text';
      return { value, format, bold: isBold(row) };
    }),
  );
  const notes: XlsxCell[][] = [
    [],
    ...result.checks.map((c) => [{ value: `${c.ok ? '✓' : '✗'} ${c.label}: ${c.detail}` }]),
    [
      {
        value: `Accrual basis. Generated ${result.generatedAt.slice(0, 16).replace('T', ' ')} UTC from posted entries.`,
      },
    ],
  ];
  return xlsx({
    name: result.title,
    rows: [...title, header, ...body, ...notes],
    widths: result.columns.map((c, i) => (i === 0 ? 48 : c.kind === 'money' ? 18 : 14)),
    frozenRows: title.length + 1,
    titleRows: [0],
  });
}

const inr = (paise: number) => {
  const text = (Math.abs(paise) / 100).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return paise < 0 ? `-${text}` : text;
};

function pdfText(column: ReportColumn, value: Cell): string {
  if (value === null || value === undefined || value === '') return '';
  if (column.kind === 'money' && typeof value === 'number') return inr(value);
  if (column.kind === 'percent' && typeof value === 'number') return `${value.toFixed(1)}%`;
  return String(value);
}

/** A pdfmake document definition (rendered by PdfService). */
export function reportPdfDefinition(result: ReportResult): Record<string, unknown> {
  const wide = result.columns.length > 5;
  const header = result.columns.map((c, i) => ({
    text: c.label,
    bold: true,
    alignment: i === 0 ? 'left' : 'right',
    fillColor: '#f2f2f0',
  }));
  const body = result.rows.map((row) =>
    result.columns.map((c, i) => ({
      text:
        i === 0
          ? row.label
          : isBlankSection(row, result.columns)
            ? ''
            : pdfText(c, row.cells[c.key]),
      bold: isBold(row),
      alignment: i === 0 ? 'left' : 'right',
      margin: i === 0 ? [row.level * 8, 0, 0, 0] : [0, 0, 0, 0],
      fontSize: row.style === 'grand_total' ? 9.5 : 8.5,
    })),
  );
  return {
    pageSize: 'A4',
    pageOrientation: wide ? 'landscape' : 'portrait',
    pageMargins: [32, 40, 32, 40],
    info: { title: `${result.title} - ${result.entityName}` },
    content: [
      { text: result.entityName, fontSize: 9, color: '#555555' },
      { text: result.title, fontSize: 15, bold: true, margin: [0, 2, 0, 2] },
      {
        text: `${result.subtitle} · Accrual basis`,
        fontSize: 9,
        color: '#555555',
        margin: [0, 0, 0, 10],
      },
      {
        table: {
          headerRows: 1,
          widths: result.columns.map((_, i) => (i === 0 ? '*' : 'auto')),
          body: [header, ...body],
        },
        layout: {
          hLineWidth: (i: number, node: { table: { body: unknown[] } }) =>
            i === 0 || i === 1 || i === node.table.body.length ? 0.6 : 0.2,
          vLineWidth: () => 0,
          hLineColor: () => '#cccccc',
          paddingTop: () => 2.5,
          paddingBottom: () => 2.5,
        },
      },
      ...result.checks.map((c) => ({
        text: `${c.ok ? 'Tied' : 'Not tied'}: ${c.label} — ${c.detail}`,
        fontSize: 7.5,
        color: c.ok ? '#2e6b3a' : '#a32d2d',
        margin: [0, 6, 0, 0],
      })),
    ],
    footer: (page: number, pages: number) => ({
      text: `${result.title} · ${result.entityName} · page ${page} of ${pages}`,
      fontSize: 7,
      color: '#888888',
      alignment: 'center',
      margin: [0, 10, 0, 0],
    }),
  };
}
