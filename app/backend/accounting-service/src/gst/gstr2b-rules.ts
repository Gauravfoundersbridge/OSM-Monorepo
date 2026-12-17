import { Gstr2bDocType, Gstr2bMatch } from './gst-compliance.entities';

/**
 * GSTR-2B — pure, no database (Spec 3 §8.1 "GSTR-2B reconciliation").
 *
 * `parseGstr2b` reads the JSON downloaded from the GST portal (Returns → GSTR-2B → Download
 * JSON). `matchGstr2b` matches each vendor document to a posted bill or vendor credit by
 * vendor GSTIN plus invoice number (fuzzy on formatting) plus date plus amounts.
 */

export interface Gstr2bDoc {
  docType: Gstr2bDocType;
  supplierGstin: string;
  supplierName: string | null;
  supplierFiledOn: string | null;
  invoiceNo: string;
  invoiceDate: string;
  invoiceValuePaise: number;
  placeOfSupply: string | null;
  reverseCharge: boolean;
  taxablePaise: number;
  igstPaise: number;
  cgstPaise: number;
  sgstPaise: number;
  cessPaise: number;
  itcAvailable: boolean;
  itcReason: string | null;
  raw: Record<string, unknown>;
}

export interface Gstr2bParsed {
  gstin: string | null;
  /** "2026-11". */
  period: string | null;
  generatedOn: string | null;
  docs: Gstr2bDoc[];
  problems: string[];
}

const paise = (v: unknown): number => Math.round(Number(v ?? 0) * 100) || 0;
/** dd-mm-yyyy → yyyy-mm-dd; null when not a date. */
export function isoDate(v: unknown): string | null {
  const m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(String(v ?? '').trim());
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
}
/** "112026" → "2026-11". */
const periodOf = (v: unknown): string | null => {
  const m = /^(\d{2})(\d{4})$/.exec(String(v ?? ''));
  return m ? `${m[2]}-${m[1]}` : null;
};

type Json = Record<string, unknown>;
const list = (v: unknown): Json[] => (Array.isArray(v) ? (v as Json[]) : []);

export function parseGstr2b(content: string): Gstr2bParsed {
  const problems: string[] = [];
  let root: Json;
  try {
    root = JSON.parse(content) as Json;
  } catch {
    return {
      gstin: null,
      period: null,
      generatedOn: null,
      docs: [],
      problems: ['This is not a JSON file. Download GSTR-2B as JSON from the GST portal.'],
    };
  }
  const data = (root.data as Json) ?? root;
  const docdata = (data.docdata as Json) ?? null;
  if (!docdata)
    return {
      gstin: (data.gstin as string) ?? null,
      period: periodOf(data.rtnprd),
      generatedOn: isoDate(data.gendt),
      docs: [],
      problems: ['No documents found: is this a GSTR-2B JSON (it has a "docdata" part)?'],
    };

  const docs: Gstr2bDoc[] = [];
  const push = (supplier: Json, d: Json, docType: Gstr2bDocType, noKey: string) => {
    const invoiceNo = String(d[noKey] ?? '').trim();
    const invoiceDate = isoDate(d.dt);
    if (!invoiceNo || !invoiceDate) {
      problems.push(`${supplier.ctin}: a document without number or date was skipped`);
      return;
    }
    docs.push({
      docType,
      supplierGstin: String(supplier.ctin ?? '').toUpperCase(),
      supplierName: (supplier.trdnm as string) ?? null,
      supplierFiledOn: isoDate(supplier.supfildt),
      invoiceNo,
      invoiceDate,
      invoiceValuePaise: paise(d.val),
      placeOfSupply: (d.pos as string) ?? null,
      reverseCharge: d.rev === 'Y',
      taxablePaise: paise(d.txval),
      igstPaise: paise(d.igst),
      cgstPaise: paise(d.cgst),
      sgstPaise: paise(d.sgst),
      cessPaise: paise(d.cess),
      itcAvailable: d.itcavl !== 'N',
      itcReason: (d.rsn as string) || null,
      raw: d,
    });
  };
  for (const s of list(docdata.b2b)) for (const d of list(s.inv)) push(s, d, 'inv', 'inum');
  for (const s of list(docdata.cdnr))
    for (const d of list(s.nt)) push(s, d, d.typ === 'D' ? 'dn' : 'cn', 'ntnum');
  const skipped = ['b2ba', 'cdnra', 'isd', 'impg', 'impgsez'].filter(
    (k) => list(docdata[k]).length,
  );
  if (skipped.length)
    problems.push(
      `Not read yet: ${skipped.join(', ')} (amendments, ISD and imports) — check them on the portal`,
    );
  return {
    gstin: (data.gstin as string) ?? null,
    period: periodOf(data.rtnprd),
    generatedOn: isoDate(data.gendt),
    docs,
    problems,
  };
}

/** "PRB/0118", "prb-118", "PRB 118" → "PRB118". */
export function normaliseDocNo(no: string): string {
  return no
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, ' ')
    .trim()
    .split(/\s+/)
    .map((part) => (/^\d+$/.test(part) ? String(Number(part)) : part))
    .join('')
    .replace(/(\D)0+(\d)/g, '$1$2');
}

export interface BookDoc {
  id: string;
  kind: 'bill' | 'vendor_credit';
  vendorGstin: string;
  vendorName: string;
  /** Vendor's own document number. */
  docNo: string;
  docDate: string;
  taxablePaise: number;
  igstPaise: number;
  cgstPaise: number;
  sgstPaise: number;
  cessPaise: number;
  itcPaise: number;
}

export interface MatchResult {
  status: Gstr2bMatch;
  bookId: string | null;
  bookKind: 'bill' | 'vendor_credit' | null;
  differences: string[];
}

const HEADS = ['taxable', 'igst', 'cgst', 'sgst', 'cess'] as const;
const label = { taxable: 'Taxable value', igst: 'IGST', cgst: 'CGST', sgst: 'SGST', cess: 'Cess' };
const inr = (p: number) => `₹${(p / 100).toFixed(2)}`;

/**
 * Matches 2B documents to books. Each book document is used once. Amounts within the
 * tolerance (₹1 by default, per head) count as equal.
 */
export function matchGstr2b(
  docs: Gstr2bDoc[],
  books: BookDoc[],
  tolerancePaise = 100,
): MatchResult[] {
  const used = new Set<string>();
  const kindFor = (d: Gstr2bDoc) =>
    d.docType === 'inv' || d.docType === 'dn' ? 'bill' : 'vendor_credit';
  const compare = (d: Gstr2bDoc, b: BookDoc): string[] => {
    const out: string[] = [];
    if (d.invoiceDate !== b.docDate) out.push(`Date: 2B ${d.invoiceDate}, books ${b.docDate}`);
    for (const h of HEADS) {
      const a = d[`${h}Paise`];
      const c = b[`${h}Paise`];
      if (Math.abs(a - c) > tolerancePaise) out.push(`${label[h]}: 2B ${inr(a)}, books ${inr(c)}`);
    }
    return out;
  };
  return docs.map((d) => {
    const pool = books.filter(
      (b) => !used.has(b.id) && b.kind === kindFor(d) && b.vendorGstin === d.supplierGstin,
    );
    const key = normaliseDocNo(d.invoiceNo);
    let hit = pool.find((b) => normaliseDocNo(b.docNo) === key);
    let differences: string[];
    if (hit) differences = compare(d, hit);
    else {
      // Same vendor, same date and amounts, a differently written number.
      hit = pool.find((b) => b.docDate === d.invoiceDate && compare(d, b).length === 0);
      differences = hit ? [`Number: 2B ${d.invoiceNo}, books ${hit.docNo}`] : [];
    }
    if (!hit) return { status: 'not_in_books', bookId: null, bookKind: null, differences: [] };
    used.add(hit.id);
    // A date or number written differently is still the same document.
    const material = differences.filter((x) => !x.startsWith('Date') && !x.startsWith('Number'));
    return {
      status: material.length ? 'mismatch' : 'matched',
      bookId: hit.id,
      bookKind: hit.kind,
      differences,
    };
  });
}
