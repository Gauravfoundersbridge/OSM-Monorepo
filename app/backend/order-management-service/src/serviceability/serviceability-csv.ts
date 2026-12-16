import { parseCsv } from '../orders/import/csv';
import { SHIPPING_MODES, ShippingMode } from './entities/serviceability.entity';

/** Courier serviceability files run to tens of thousands of pincodes; above this, split the file. */
export const MAX_SERVICEABILITY_ROWS = 50_000;

export const SERVICEABILITY_COLUMNS = [
  'pincode',
  'mode',
  'cod',
  'prepaid',
  'reverse',
  'tat_days',
] as const;
const REQUIRED_COLUMNS = ['pincode', 'mode', 'cod', 'prepaid'] as const;

const PINCODE = /^[1-9][0-9]{5}$/;
const TRUE = new Set(['yes', 'y', 'true', '1']);
const FALSE = new Set(['no', 'n', 'false', '0']);

export interface ServiceabilityCsvRow {
  line: number;
  pincode: string;
  mode: ShippingMode;
  cod: boolean;
  prepaid: boolean;
  reverse: boolean;
  tatDays: number | null;
}

export interface CsvRowError {
  row: number;
  field?: string;
  message: string;
}

/** yes / no / Y / N / true / false / 1 / 0 (any case). Undefined when not recognised. */
export function parseYesNo(raw: string | undefined): boolean | undefined {
  const value = (raw ?? '').trim().toLowerCase();
  if (TRUE.has(value)) return true;
  if (FALSE.has(value)) return false;
  return undefined;
}

/**
 * Reads a serviceability file `pincode,mode,cod,prepaid,reverse,tat_days` (header row, any column
 * order, any case). `reverse` defaults to no and `tat_days` to blank. Bad rows are reported and
 * skipped; a later row for the same (pincode, mode) replaces an earlier one. `allowedModes`
 * limits modes to what the account offers (empty = every mode).
 */
export function parseServiceabilityCsv(
  text: string,
  allowedModes: string[] = [],
): { rows: ServiceabilityCsvRow[]; errors: CsvRowError[]; tooManyRows: boolean } {
  const errors: CsvRowError[] = [];
  let records;
  try {
    records = parseCsv(text);
  } catch (error) {
    return {
      rows: [],
      errors: [{ row: 0, message: (error as Error).message }],
      tooManyRows: false,
    };
  }
  const [header, ...body] = records;
  if (!header)
    return { rows: [], errors: [{ row: 0, message: 'The file is empty.' }], tooManyRows: false };
  if (body.length > MAX_SERVICEABILITY_ROWS) return { rows: [], errors: [], tooManyRows: true };

  const columns = header.cells.map((c) => c.trim().toLowerCase().replace(/\s+/g, '_'));
  const missing = REQUIRED_COLUMNS.filter((c) => !columns.includes(c));
  if (missing.length)
    return {
      rows: [],
      errors: [
        {
          row: header.line,
          message: `Missing column${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}. Expected ${SERVICEABILITY_COLUMNS.join(',')}.`,
        },
      ],
      tooManyRows: false,
    };
  const at = (name: string) => columns.indexOf(name);
  const modes = allowedModes.length ? allowedModes : [...SHIPPING_MODES];

  const byKey = new Map<string, ServiceabilityCsvRow>();
  for (const record of body) {
    const cell = (name: string) => {
      const index = at(name);
      return index < 0 ? '' : (record.cells[index] ?? '').trim();
    };
    const rowErrors: CsvRowError[] = [];
    const fail = (field: string, message: string) =>
      rowErrors.push({ row: record.line, field, message });

    const pincode = cell('pincode').replace(/\s+/g, '');
    if (!PINCODE.test(pincode)) fail('pincode', `"${pincode}" is not a 6-digit pincode.`);
    const mode = cell('mode').toLowerCase();
    if (!(SHIPPING_MODES as readonly string[]).includes(mode))
      fail('mode', `Mode "${mode}" is not one of ${SHIPPING_MODES.join(', ')}.`);
    else if (!modes.includes(mode)) fail('mode', `This courier account does not offer ${mode}.`);
    const flag = (name: string, fallback?: boolean) => {
      const raw = cell(name);
      if (raw === '' && fallback !== undefined) return fallback;
      const value = parseYesNo(raw);
      if (value === undefined) fail(name, `${name} must be yes or no (got "${raw}").`);
      return value ?? false;
    };
    const cod = flag('cod');
    const prepaid = flag('prepaid');
    const reverse = flag('reverse', false);
    const tatRaw = cell('tat_days');
    let tatDays: number | null = null;
    if (tatRaw !== '') {
      tatDays = Number(tatRaw);
      if (!Number.isInteger(tatDays) || tatDays < 0 || tatDays > 60) {
        fail('tat_days', `tat_days must be a whole number of days from 0 to 60 (got "${tatRaw}").`);
        tatDays = null;
      }
    }
    if (rowErrors.length) {
      errors.push(...rowErrors);
      continue;
    }
    byKey.set(`${pincode}|${mode}`, {
      line: record.line,
      pincode,
      mode: mode as ShippingMode,
      cod,
      prepaid,
      reverse,
      tatDays,
    });
  }
  return { rows: [...byKey.values()], errors, tooManyRows: false };
}
