import type { RateSlab } from '@oms/oms-domain';
import { COURIER_MODES } from '../couriers/providers';
import { CsvRow, parseCsv } from '../orders/import/csv';
import { looksLikeLegacyXls, looksLikeXlsx, readXlsx, writeXlsx } from '../common/xlsx/xlsx';

/**
 * Rate card slab upload (P2-05, Build Spec 1 §8.5 "upload from the courier's Excel"; CSV until
 * 11 Dec 2026, then Excel .xlsx too — first sheet, same columns). Columns (header row, any order, case-insensitive):
 * `mode, zone, slab_from_g, slab_to_g, charge, additional_per_g, additional_charge, tat_days`.
 * Charges are rupees in the file (₹ sign and thousands commas allowed) and become paise.
 */

export const RATE_CARD_CSV_COLUMNS = [
  'mode',
  'zone',
  'slab_from_g',
  'slab_to_g',
  'charge',
  'additional_per_g',
  'additional_charge',
  'tat_days',
] as const;
const REQUIRED = ['mode', 'zone', 'slab_from_g', 'slab_to_g', 'charge'];
export const MAX_RATE_CARD_ROWS = 2000;

export interface RateCardCsvError {
  /** 1-based line in the file; 0 for problems with the whole file. */
  row: number;
  field: string | null;
  message: string;
}

/** "₹1,234.5" → 123450 paise. Null for blank; NaN for anything that is not an amount. */
export function rupeesToPaise(raw: string): number | null {
  const text = raw.replace(/[₹,\s]/g, '').replace(/^rs\.?/i, '');
  if (text === '') return null;
  const match = /^(\d{1,9})(?:\.(\d{1,2}))?$/.exec(text);
  if (!match) return Number.NaN;
  return Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
}

function integer(raw: string): number | null {
  const text = raw.replace(/[,\s]/g, '');
  if (text === '') return null;
  return /^\d{1,9}$/.test(text) ? Number(text) : Number.NaN;
}

type ParsedRateCard = { slabs: RateSlab[]; errors: RateCardCsvError[] };

export function parseRateCardCsv(text: string): ParsedRateCard {
  let rows;
  try {
    rows = parseCsv(text);
  } catch (error) {
    return { slabs: [], errors: [{ row: 0, field: null, message: (error as Error).message }] };
  }
  return parseRateCardRows(rows);
}

/** CSV or Excel (.xlsx), detected from the bytes (the upload carries no reliable file name). */
export function parseRateCardFile(buffer: Buffer): ParsedRateCard {
  if (!looksLikeXlsx(buffer) && !looksLikeLegacyXls(buffer))
    return parseRateCardCsv(buffer.toString('utf8'));
  try {
    return parseRateCardRows(readXlsx(buffer));
  } catch (error) {
    return { slabs: [], errors: [{ row: 0, field: null, message: (error as Error).message }] };
  }
}

/** Example rows for the downloadable template (rupees, grams). */
export const RATE_CARD_TEMPLATE_ROWS: string[][] = [
  [...RATE_CARD_CSV_COLUMNS],
  ...(
    [
      ['A', '32', '28', '2'],
      ['B', '38', '32', '3'],
      ['C', '45', '40', '4'],
      ['D', '52', '46', '5'],
      ['E', '65', '58', '7'],
    ] as const
  ).map(([zone, charge, extra, tat]) => ['surface', zone, '0', '500', charge, '500', extra, tat]),
];

export function rateCardTemplateCsv(): string {
  return RATE_CARD_TEMPLATE_ROWS.map((row) => row.join(',')).join('\r\n') + '\r\n';
}

export function rateCardTemplateXlsx(): Buffer {
  return writeXlsx(RATE_CARD_TEMPLATE_ROWS, { sheetName: 'Rate card' });
}

export function parseRateCardRows(rows: CsvRow[]): ParsedRateCard {
  const errors: RateCardCsvError[] = [];
  const [header, ...data] = rows;
  if (!header)
    return { slabs: [], errors: [{ row: 0, field: null, message: 'The file is empty.' }] };
  const index = new Map(header.cells.map((c, i) => [c.trim().toLowerCase(), i]));
  const missing = REQUIRED.filter((c) => !index.has(c));
  if (missing.length)
    return {
      slabs: [],
      errors: [
        {
          row: header.line,
          field: null,
          message: `Missing column(s): ${missing.join(', ')}. Expected: ${RATE_CARD_CSV_COLUMNS.join(', ')}.`,
        },
      ],
    };
  if (data.length === 0)
    return { slabs: [], errors: [{ row: 0, field: null, message: 'The file has no slab rows.' }] };
  if (data.length > MAX_RATE_CARD_ROWS)
    return {
      slabs: [],
      errors: [{ row: 0, field: null, message: `Up to ${MAX_RATE_CARD_ROWS} rows per file.` }],
    };

  const slabs: RateSlab[] = [];
  for (const row of data) {
    const cell = (name: string) => {
      const i = index.get(name);
      return i === undefined ? '' : (row.cells[i] ?? '').trim();
    };
    const rowErrors: RateCardCsvError[] = [];
    const fail = (field: string, message: string) =>
      rowErrors.push({ row: row.line, field, message });

    const mode = cell('mode').toLowerCase();
    if (!(COURIER_MODES as readonly string[]).includes(mode))
      fail('mode', `Mode must be one of ${COURIER_MODES.join(', ')}.`);
    const zone = cell('zone');
    if (!/^[A-Za-z0-9_-]{1,32}$/.test(zone))
      fail('zone', 'Zone is required (letters, digits, dash or underscore).');
    const from = integer(cell('slab_from_g'));
    if (from === null || Number.isNaN(from)) fail('slab_from_g', 'Enter whole grams, e.g. 0.');
    const to = integer(cell('slab_to_g'));
    if (to === null || Number.isNaN(to) || to < 1)
      fail('slab_to_g', 'Enter whole grams above 0, e.g. 500.');
    const charge = rupeesToPaise(cell('charge'));
    if (charge === null || Number.isNaN(charge))
      fail('charge', 'Enter the charge in rupees, e.g. 45 or 45.50.');
    const additionalPerG = integer(cell('additional_per_g'));
    if (Number.isNaN(additionalPerG) || additionalPerG === 0)
      fail('additional_per_g', 'Enter whole grams above 0, e.g. 500, or leave blank.');
    const additionalCharge = rupeesToPaise(cell('additional_charge'));
    if (Number.isNaN(additionalCharge))
      fail('additional_charge', 'Enter the charge in rupees, e.g. 40, or leave blank.');
    if ((additionalPerG === null) !== (additionalCharge === null) && !rowErrors.length)
      fail(
        additionalPerG === null ? 'additional_per_g' : 'additional_charge',
        'Fill both additional_per_g and additional_charge, or neither.',
      );
    const tat = integer(cell('tat_days'));
    if (Number.isNaN(tat) || (tat !== null && tat > 60))
      fail('tat_days', 'Enter whole days (0–60) or leave blank.');

    if (rowErrors.length) {
      errors.push(...rowErrors);
      continue;
    }
    slabs.push({
      mode,
      zone,
      slabFromG: from as number,
      slabToG: to as number,
      chargePaise: charge as number,
      additionalPerG,
      additionalChargePaise: additionalCharge,
      tatDays: tat,
    });
  }
  return { slabs, errors };
}
