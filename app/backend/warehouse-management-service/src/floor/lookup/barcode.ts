/**
 * Barcode reading for the floor (P6-BE-05, task.md §11 "Barcode formats"). Pure functions:
 * GS1-128 / GS1 DataMatrix element strings (AIs 01 GTIN, 10 batch, 17 expiry, 21 serial),
 * EAN-13, UPC-A, EAN-8, GTIN-14, and everything else (Code 128, QR) as plain text.
 */

/** ASCII 29, the GS1 group separator ("FNC1") a scanner sends between variable-length AIs. */
const GS = '\u001d';

export interface Gs1Data {
  gtin?: string;
  batch?: string;
  /** ISO date (YYYY-MM-DD); a GS1 day of 00 means the last day of that month. */
  expiry?: string;
  serial?: string;
}

export interface ReadBarcode {
  /** What the scanner sent, without symbology prefix or surrounding spaces. */
  raw: string;
  symbology: 'gs1' | 'ean13' | 'upca' | 'ean8' | 'gtin14' | 'text';
  gs1?: Gs1Data;
  /**
   * Values to look the code up by, most specific first: the raw text plus every GTIN length
   * the same product may have been registered under (14, 13, 12 digits).
   */
  candidates: string[];
}

/** GS1 mod-10 check digit for the digits before it. */
export function gs1CheckDigit(body: string): number {
  let sum = 0;
  for (let i = 0; i < body.length; i++) {
    const digit = Number(body[body.length - 1 - i]);
    sum += i % 2 === 0 ? digit * 3 : digit;
  }
  return (10 - (sum % 10)) % 10;
}

export function isValidGtin(code: string): boolean {
  return (
    /^(\d{8}|\d{12}|\d{13}|\d{14})$/.test(code) &&
    gs1CheckDigit(code.slice(0, -1)) === Number(code.slice(-1))
  );
}

/** GS1 YYMMDD → ISO date. Years 00–49 are 2000s, 50–99 1900s (GS1 sliding window, simplified). */
export function gs1Date(yymmdd: string): string | undefined {
  if (!/^\d{6}$/.test(yymmdd)) return undefined;
  const yy = Number(yymmdd.slice(0, 2));
  const mm = Number(yymmdd.slice(2, 4));
  let dd = Number(yymmdd.slice(4, 6));
  if (mm < 1 || mm > 12) return undefined;
  const year = yy < 50 ? 2000 + yy : 1900 + yy;
  const lastDay = new Date(Date.UTC(year, mm, 0)).getUTCDate();
  if (dd === 0) dd = lastDay;
  if (dd > lastDay) return undefined;
  return `${year}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
}

/** Fixed-length AIs we read; others are skipped by their known length or up to the next GS. */
const FIXED: Record<string, number> = {
  '00': 18,
  '01': 14,
  '02': 14,
  '11': 6,
  '13': 6,
  '15': 6,
  '17': 6,
};
const VARIABLE = new Set(['10', '21', '22', '240', '241', '30', '37']);

/**
 * Reads a GS1 element string, either human-readable "(01)…(17)…" or raw with GS separators.
 * Returns undefined when the text is not GS1.
 */
export function parseGs1(input: string): Gs1Data | undefined {
  const text = input.trim();
  const out: Gs1Data = {};
  const put = (ai: string, value: string): void => {
    if (ai === '01' || ai === '02') out.gtin = value;
    else if (ai === '10') out.batch = value;
    else if (ai === '17') out.expiry = gs1Date(value);
    else if (ai === '21') out.serial = value;
  };

  if (text.startsWith('(')) {
    const re = /\((\d{2,4})\)([^(]*)/g;
    let match: RegExpExecArray | null;
    let seen = 0;
    while ((match = re.exec(text))) {
      put(match[1], match[2]);
      seen++;
    }
    return seen && (out.gtin || out.batch || out.serial) ? out : undefined;
  }

  // Raw form must start with a known AI and be longer than a bare GTIN-14.
  if (!/^(0[012]|1[0-7]|2[01])/.test(text) || text.length <= 16) return undefined;
  let i = 0;
  let seen = 0;
  while (i < text.length) {
    if (text[i] === GS) {
      i++;
      continue;
    }
    const ai2 = text.slice(i, i + 2);
    const ai3 = text.slice(i, i + 3);
    if (FIXED[ai2] !== undefined) {
      const value = text.slice(i + 2, i + 2 + FIXED[ai2]);
      if (value.length !== FIXED[ai2] || !/^\d+$/.test(value)) return undefined;
      put(ai2, value);
      i += 2 + FIXED[ai2];
    } else if (VARIABLE.has(ai2) || VARIABLE.has(ai3)) {
      const ai = VARIABLE.has(ai3) ? ai3 : ai2;
      const end = text.indexOf(GS, i + ai.length);
      const value = text.slice(
        i + ai.length,
        end === -1 ? undefined : Math.min(end, i + ai.length + 30),
      );
      put(ai, value);
      i = end === -1 ? text.length : end + 1;
    } else return seen ? out : undefined;
    seen++;
  }
  return out.gtin || out.batch || out.serial ? out : undefined;
}

/** Every length a GTIN may have been stored under (14, 13, 12 and 8 digits). */
export function gtinForms(gtin: string): string[] {
  if (!/^\d{8,14}$/.test(gtin)) return [gtin];
  const g14 = gtin.padStart(14, '0');
  const forms = [g14, g14.slice(1), g14.slice(2)];
  if (g14.startsWith('000000')) forms.push(g14.slice(6));
  return forms;
}

/** Reads what a scanner sent. Symbology prefixes such as "]C1", "]d2", "]Q3" are dropped. */
export function readBarcode(input: string): ReadBarcode {
  let raw = input.replace(/[\r\n]+$/, '').trim();
  let gs1Prefix = false;
  if (/^\][A-Za-z][0-9]/.test(raw)) {
    gs1Prefix = /^\](C1|d2|Q3|e0)/.test(raw);
    raw = raw.slice(3);
  }
  const gs1 = parseGs1(raw) ?? (gs1Prefix ? parseGs1(raw) : undefined);
  if (gs1) {
    const candidates = [...new Set([...(gs1.gtin ? gtinForms(gs1.gtin) : []), raw])];
    return { raw, symbology: 'gs1', gs1, candidates };
  }
  if (isValidGtin(raw)) {
    const symbology =
      raw.length === 13
        ? 'ean13'
        : raw.length === 12
          ? 'upca'
          : raw.length === 8
            ? 'ean8'
            : 'gtin14';
    return { raw, symbology, candidates: [...new Set([raw, ...gtinForms(raw)])] };
  }
  return {
    raw,
    symbology: 'text',
    candidates: [raw, raw.toUpperCase()].filter((v, i, a) => a.indexOf(v) === i),
  };
}
