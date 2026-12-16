/**
 * Minimal RFC 4180 CSV parser: comma separator, double-quoted fields with "" escapes,
 * quoted line breaks, CRLF or LF row endings, optional UTF-8 BOM. Fully blank rows are dropped
 * but each kept row remembers its 1-based line number in the file for error reports.
 */
export interface CsvRow {
  line: number;
  cells: string[];
}

export function parseCsv(text: string): CsvRow[] {
  const input = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows: CsvRow[] = [];
  let cells: string[] = [];
  let field = '';
  let quoted = false;
  let line = 1;
  let rowStart = 1;

  const endRow = () => {
    cells.push(field);
    if (cells.some((cell) => cell.trim() !== '')) rows.push({ line: rowStart, cells });
    cells = [];
    field = '';
  };

  for (let i = 0; i < input.length; i++) {
    const char = input[i];
    if (quoted) {
      if (char === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else {
        if (char === '\n') line++;
        field += char;
      }
    } else if (char === '"' && field === '') quoted = true;
    else if (char === ',') {
      cells.push(field);
      field = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && input[i + 1] === '\n') i++;
      endRow();
      line++;
      rowStart = line;
    } else field += char;
  }
  if (quoted) throw new SyntaxError(`Unclosed quote in row starting at line ${rowStart}`);
  if (field !== '' || cells.length > 0) endRow();
  return rows;
}

/**
 * One CSV output row (CRLF ending). Fields with commas, quotes or line breaks are quoted; text
 * a spreadsheet would run as a formula (=, +, @, or - not followed by a number) gets a ' prefix.
 */
export function formatCsvRow(cells: (string | number | null | undefined)[]): string {
  return (
    cells
      .map((cell) => {
        let text = cell === null || cell === undefined ? '' : String(cell);
        if (/^[=+@\t\r]/.test(text) || /^-(?![\d.])/.test(text)) text = `'${text}`;
        return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
      })
      .join(',') + '\r\n'
  );
}
