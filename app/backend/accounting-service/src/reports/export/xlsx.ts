import { zip } from './zip';

/**
 * Writes a one-sheet Excel workbook (Office Open XML) from rows of cells. Supports what
 * report exports need: text, numbers with a rupee number format, percentages, bold
 * rows, indented labels, column widths and frozen header rows. Text is written as
 * inline strings, never formulas, so a name like "=cmd" stays text.
 */

export type XlsxValue = string | number | null;

export interface XlsxCell {
  value: XlsxValue;
  /** number: 2-decimal amount; percent: a number already in percent (12.5 → 12.5%). */
  format?: 'text' | 'number' | 'percent' | 'integer';
  bold?: boolean;
  indent?: number;
}

export interface XlsxSheet {
  name: string;
  rows: XlsxCell[][];
  widths?: number[];
  /** Rows kept on screen while scrolling (title and header). */
  frozenRows?: number;
  /** Row indexes (0-based) shown in a larger bold font. */
  titleRows?: number[];
}

// eslint-disable-next-line no-control-regex
const INVALID_XML = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;
export function xmlText(value: string): string {
  return value
    .replace(INVALID_XML, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function columnName(index: number): string {
  let n = index + 1;
  let name = '';
  while (n > 0) {
    const r = (n - 1) % 26;
    name = String.fromCharCode(65 + r) + name;
    n = Math.floor((n - 1) / 26);
  }
  return name;
}

const FORMATS = ['text', 'number', 'percent', 'integer'] as const;
const MAX_INDENT = 6;

/** Style index for a cell: 4 formats × bold × indent 0..6, plus a title style at the end. */
function styleIndex(cell: XlsxCell): number {
  const format = FORMATS.indexOf(cell.format ?? 'text');
  const indent = Math.min(Math.max(cell.indent ?? 0, 0), MAX_INDENT);
  return 1 + ((format * 2 + (cell.bold ? 1 : 0)) * (MAX_INDENT + 1) + indent);
}
const TITLE_STYLE = 1 + FORMATS.length * 2 * (MAX_INDENT + 1);

function stylesXml(): string {
  const xfs: string[] = ['<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'];
  const numFmt = { text: 0, number: 164, percent: 165, integer: 3 };
  for (const format of FORMATS)
    for (const bold of [false, true])
      for (let indent = 0; indent <= MAX_INDENT; indent++) {
        const id = numFmt[format];
        const align = indent ? `<alignment indent="${indent}"/>` : '';
        xfs.push(
          `<xf numFmtId="${id}" fontId="${bold ? 1 : 0}" fillId="0" borderId="0" xfId="0"${id ? ' applyNumberFormat="1"' : ''}${bold ? ' applyFont="1"' : ''}${align ? ' applyAlignment="1">' + align + '</xf>' : '/>'}`,
        );
      }
  xfs.push('<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>');
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    '<numFmts count="2"><numFmt numFmtId="164" formatCode="#,##0.00;[Red]\\-#,##0.00"/>' +
    '<numFmt numFmtId="165" formatCode="0.0&quot;%&quot;"/></numFmts>' +
    '<fonts count="3"><font><sz val="10"/><name val="Arial"/></font>' +
    '<font><b/><sz val="10"/><name val="Arial"/></font>' +
    '<font><b/><sz val="13"/><name val="Arial"/></font></fonts>' +
    '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
    '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    `<cellXfs count="${xfs.length}">${xfs.join('')}</cellXfs>` +
    '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
    '</styleSheet>'
  );
}

function sheetXml(sheet: XlsxSheet): string {
  const titles = new Set(sheet.titleRows ?? []);
  const rows = sheet.rows
    .map((row, r) => {
      const cells = row
        .map((cell, c) => {
          if (cell.value === null || cell.value === '') return '';
          const ref = `${columnName(c)}${r + 1}`;
          const s = titles.has(r) && c === 0 ? TITLE_STYLE : styleIndex(cell);
          if (typeof cell.value === 'number' && Number.isFinite(cell.value))
            return `<c r="${ref}" s="${s}"><v>${cell.value}</v></c>`;
          return `<c r="${ref}" s="${s}" t="inlineStr"><is><t xml:space="preserve">${xmlText(String(cell.value))}</t></is></c>`;
        })
        .join('');
      return `<row r="${r + 1}">${cells}</row>`;
    })
    .join('');
  const cols = sheet.widths?.length
    ? `<cols>${sheet.widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>`
    : '';
  const frozen = sheet.frozenRows
    ? `<sheetViews><sheetView workbookViewId="0"><pane ySplit="${sheet.frozenRows}" topLeftCell="A${sheet.frozenRows + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`
    : '<sheetViews><sheetView workbookViewId="0"/></sheetViews>';
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    `${frozen}${cols}<sheetData>${rows}</sheetData></worksheet>`
  );
}

/** Sheet names: at most 31 characters, none of : \ / ? * [ ]. */
export function sheetName(name: string): string {
  return (name.replace(/[:\\/?*[\]]/g, ' ').trim() || 'Report').slice(0, 31);
}

export function xlsx(sheet: XlsxSheet): Buffer {
  const name = xmlText(sheetName(sheet.name));
  return zip([
    {
      name: '[Content_Types].xml',
      data:
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
        '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
        '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
        '</Types>',
    },
    {
      name: '_rels/.rels',
      data:
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
        '</Relationships>',
    },
    {
      name: 'xl/workbook.xml',
      data:
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
        `<sheets><sheet name="${name}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      data:
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
        '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
        '</Relationships>',
    },
    { name: 'xl/styles.xml', data: stylesXml() },
    { name: 'xl/worksheets/sheet1.xml', data: sheetXml(sheet) },
  ]);
}
