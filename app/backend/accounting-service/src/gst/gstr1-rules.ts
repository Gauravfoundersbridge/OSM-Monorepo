import { GstTreatment, TaxKind } from '../tax/gst-calculator';

/**
 * GSTR-1 from posted sales documents — pure, no database (Spec 3 §8.1 "GSTR-1", §11).
 *
 * Sections follow the return's tables; the JSON follows the GST offline tool's schema
 * (keys `b2b`, `b2cl`, `b2cs`, `exp`, `cdnr`, `cdnur`, `nil`, `hsn`, `doc_issue`). Amounts in
 * the JSON are rupees with two decimals, dates dd-mm-yyyy, the period MMYYYY. Before the first
 * real filing, upload the JSON in the offline tool once to confirm the schema version.
 */

export interface Gstr1Line {
  hsnSac: string | null;
  description: string | null;
  isService: boolean;
  quantity: number;
  unit: string | null;
  kind: TaxKind;
  rateBp: number;
  taxablePaise: number;
  igstPaise: number;
  cgstPaise: number;
  sgstPaise: number;
  cessPaise: number;
}

export interface Gstr1Document {
  id: string;
  kind: 'invoice' | 'credit_note';
  number: string;
  date: string;
  status: 'posted' | 'void';
  treatment: GstTreatment;
  reverseCharge: boolean;
  placeOfSupply: string;
  counterpartyGstin: string | null;
  counterpartyName: string;
  supplyType: 'intra' | 'inter';
  /** Table the calculator gave the document (4A, 5A, 7…). */
  gstr1Table: string | null;
  totalPaise: number;
  /** Credit notes: the invoice corrected, when linked. */
  original?: { number: string; date: string; gstr1Table: string | null } | null;
  lines: Gstr1Line[];
}

export interface Gstr1Input {
  gstin: string;
  /** Own state code (first two digits of the GSTIN). */
  stateCode: string;
  /** Last month of the return period, "2026-11". */
  period: string;
  /** HSN digits the turnover requires (4 or 6). */
  hsnDigits: number;
  documents: Gstr1Document[];
}

export type Gstr1SectionKey =
  | 'b2b' // 4A, 4B, 6B, 6C
  | 'b2cl' // 5A
  | 'b2cs' // 7
  | 'exp' // 6A
  | 'cdnr' // 9B registered
  | 'cdnur' // 9B unregistered (B2C large, exports)
  | 'nil' // 8
  | 'hsn' // 12
  | 'docs'; // 13

export const GSTR1_SECTIONS: ReadonlyArray<{ key: Gstr1SectionKey; table: string; label: string }> =
  [
    { key: 'b2b', table: '4A, 4B, 6B, 6C', label: 'B2B, SEZ, deemed exports' },
    { key: 'b2cl', table: '5A', label: 'B2C large (inter-state)' },
    { key: 'b2cs', table: '7', label: 'B2C others, by state and rate' },
    { key: 'exp', table: '6A', label: 'Exports' },
    { key: 'cdnr', table: '9B', label: 'Credit notes to registered buyers' },
    { key: 'cdnur', table: '9B', label: 'Credit notes to unregistered buyers' },
    { key: 'nil', table: '8', label: 'Nil rated, exempt, non-GST' },
    { key: 'hsn', table: '12', label: 'HSN summary' },
    { key: 'docs', table: '13', label: 'Documents issued' },
  ];

export interface Gstr1Totals {
  count: number;
  taxablePaise: number;
  igstPaise: number;
  cgstPaise: number;
  sgstPaise: number;
  cessPaise: number;
}

export interface Gstr1SectionResult {
  key: Gstr1SectionKey;
  table: string;
  label: string;
  /** Screen rows: one per document (or per state and rate in table 7, per HSN in 12). */
  rows: Array<Record<string, unknown>>;
  documentIds: string[];
  totals: Gstr1Totals;
}

export interface Gstr1Issue {
  level: 'error' | 'warning';
  code: string;
  message: string;
  documentId?: string;
  documentNo?: string;
}

export interface Gstr1Result {
  sections: Gstr1SectionResult[];
  /** Output tax of the return (all tables but 12 and 13, credit notes net). */
  totals: Omit<Gstr1Totals, 'count'>;
  issues: Gstr1Issue[];
  json: Record<string, unknown>;
  documentIds: string[];
}

// ---------------------------------------------------------------- helpers

/** Paise → rupees with two decimals, as the portal JSON wants. */
export const rupees = (paise: number): number => Math.round(paise) / 100;
/** 2026-11-07 → 07-11-2026. */
export const portalDate = (iso: string): string => iso.split('-').reverse().join('-');
/** "2026-11" → "112026". */
export const portalPeriod = (period: string): string => period.slice(5, 7) + period.slice(0, 4);
const percent = (bp: number): number => bp / 100;

const REGISTERED: readonly GstTreatment[] = [
  'b2b',
  'sez_with_payment',
  'sez_without_payment',
  'deemed_export',
];
const isRegistered = (d: Gstr1Document) => REGISTERED.includes(d.treatment);
const isExport = (d: Gstr1Document) => d.treatment.startsWith('export');
const isGstLine = (l: Gstr1Line) => l.kind === 'gst';

/** Units → the portal's unit quantity codes (UQC). Unknown units are OTH. */
const UQC: Record<string, string> = {
  pcs: 'PCS',
  pc: 'PCS',
  piece: 'PCS',
  pieces: 'PCS',
  nos: 'NOS',
  no: 'NOS',
  unit: 'UNT',
  units: 'UNT',
  kg: 'KGS',
  kgs: 'KGS',
  g: 'GMS',
  gm: 'GMS',
  gms: 'GMS',
  l: 'LTR',
  ltr: 'LTR',
  litre: 'LTR',
  ml: 'MLT',
  box: 'BOX',
  boxes: 'BOX',
  pack: 'PAC',
  packs: 'PAC',
  pkt: 'PAC',
  set: 'SET',
  sets: 'SET',
  pair: 'PRS',
  pairs: 'PRS',
  dozen: 'DOZ',
  doz: 'DOZ',
  m: 'MTR',
  mtr: 'MTR',
  bottle: 'BTL',
  bottles: 'BTL',
};
export function uqcFor(unit: string | null, isService: boolean): string {
  if (isService) return 'NA';
  if (!unit) return 'OTH';
  return UQC[unit.trim().toLowerCase()] ?? (/^[A-Z]{3}$/.test(unit) ? unit : 'OTH');
}

function zero(): Gstr1Totals {
  return { count: 0, taxablePaise: 0, igstPaise: 0, cgstPaise: 0, sgstPaise: 0, cessPaise: 0 };
}
function addTo(
  t: Gstr1Totals,
  l: Pick<Gstr1Line, 'taxablePaise' | 'igstPaise' | 'cgstPaise' | 'sgstPaise' | 'cessPaise'>,
  sign = 1,
) {
  t.taxablePaise += sign * l.taxablePaise;
  t.igstPaise += sign * l.igstPaise;
  t.cgstPaise += sign * l.cgstPaise;
  t.sgstPaise += sign * l.sgstPaise;
  t.cessPaise += sign * l.cessPaise;
}

/** Lines of one document grouped by rate, as `itms` of the JSON. */
function itemsByRate(lines: Gstr1Line[], heads: 'all' | 'igst' = 'all') {
  const byRate = new Map<number, Gstr1Totals>();
  for (const l of lines) {
    const t = byRate.get(l.rateBp) ?? zero();
    addTo(t, l);
    byRate.set(l.rateBp, t);
  }
  return [...byRate.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([rateBp, t], i) => {
      const det: Record<string, number> = {
        rt: percent(rateBp),
        txval: rupees(t.taxablePaise),
        iamt: rupees(t.igstPaise),
      };
      if (heads === 'all') {
        det.camt = rupees(t.cgstPaise);
        det.samt = rupees(t.sgstPaise);
      }
      det.csamt = rupees(t.cessPaise);
      return heads === 'all' ? { num: i + 1, itm_det: det } : det;
    });
}

function docTotals(d: Gstr1Document, lines = d.lines): Gstr1Totals {
  const t = zero();
  t.count = 1;
  for (const l of lines) addTo(t, l);
  return t;
}

function invType(d: Gstr1Document): string {
  switch (d.treatment) {
    case 'sez_with_payment':
      return 'SEWP';
    case 'sez_without_payment':
      return 'SEWOP';
    case 'deemed_export':
      return 'DE';
    default:
      return 'R';
  }
}

/** Number series of a document: "INV/26-27/00012" → "INV/26-27/". */
export function seriesOf(no: string): { prefix: string; n: number | null } {
  const m = /^(.*?)(\d+)$/.exec(no);
  return m ? { prefix: m[1], n: Number(m[2]) } : { prefix: no, n: null };
}

// ---------------------------------------------------------------- build

export function buildGstr1(input: Gstr1Input): Gstr1Result {
  const issues: Gstr1Issue[] = [];
  const issue = (level: Gstr1Issue['level'], code: string, message: string, d?: Gstr1Document) =>
    issues.push({ level, code, message, documentId: d?.id, documentNo: d?.number });

  const posted = input.documents.filter((d) => d.status === 'posted');
  const invoices = posted.filter((d) => d.kind === 'invoice');
  const credits = posted.filter((d) => d.kind === 'credit_note');

  // ---- validation (Spec 3: missing GSTIN, HSN digits, invalid place of supply) ----
  for (const d of posted) {
    if (isRegistered(d) && !d.counterpartyGstin)
      issue('error', 'gstr1.gstin_missing', `${d.number}: buyer GSTIN missing`, d);
    if (!isExport(d) && !/^(0[1-9]|[1-3][0-9])$/.test(d.placeOfSupply) && d.placeOfSupply !== '97')
      issue(
        'error',
        'gstr1.place_of_supply',
        `${d.number}: invalid place of supply ${d.placeOfSupply}`,
        d,
      );
    for (const l of d.lines) {
      if (!l.hsnSac && l.kind !== 'non_gst')
        issue(
          'warning',
          'gstr1.hsn_missing',
          `${d.number}: a line has no HSN/SAC (table 12 needs it)`,
          d,
        );
      else if (
        l.hsnSac &&
        l.hsnSac.length < input.hsnDigits &&
        (isRegistered(d) || input.hsnDigits > 4)
      )
        issue(
          'warning',
          'gstr1.hsn_digits',
          `${d.number}: HSN ${l.hsnSac} has fewer than ${input.hsnDigits} digits`,
          d,
        );
    }
  }

  const sections = new Map<Gstr1SectionKey, Gstr1SectionResult>(
    GSTR1_SECTIONS.map((s) => [s.key, { ...s, rows: [], documentIds: [], totals: zero() }]),
  );
  const section = (key: Gstr1SectionKey) => sections.get(key)!;
  const json: Record<string, unknown> = {
    gstin: input.gstin,
    fp: portalPeriod(input.period),
    version: 'GST3.2.1',
    hash: 'hash',
  };

  // Nil, exempt and non-GST lines of any non-export document go to table 8.
  const nil = new Map<string, { expt: number; nil: number; ngsup: number }>();
  const addNil = (d: Gstr1Document, l: Gstr1Line, sign: number) => {
    const key = `${d.supplyType === 'inter' ? 'INTR' : 'INTRA'}${isRegistered(d) ? 'B2B' : 'B2C'}`;
    const row = nil.get(key) ?? { expt: 0, nil: 0, ngsup: 0 };
    if (l.kind === 'exempt') row.expt += sign * l.taxablePaise;
    else if (l.kind === 'nil_rated') row.nil += sign * l.taxablePaise;
    else row.ngsup += sign * l.taxablePaise;
    nil.set(key, row);
    const s = section('nil');
    s.totals.taxablePaise += sign * l.taxablePaise;
    if (!s.documentIds.includes(d.id)) s.documentIds.push(d.id);
  };

  // ---- invoices ----
  const b2b = new Map<string, unknown[]>();
  const b2cl = new Map<string, unknown[]>();
  const b2cs = new Map<string, Gstr1Totals & { splyTy: string; pos: string; rateBp: number }>();
  const exp = new Map<string, unknown[]>();
  const addB2cs = (d: Gstr1Document, lines: Gstr1Line[], sign: number) => {
    for (const l of lines) {
      const splyTy = d.supplyType === 'inter' ? 'INTER' : 'INTRA';
      const key = `${splyTy}|${d.placeOfSupply}|${l.rateBp}`;
      const row = b2cs.get(key) ?? { ...zero(), splyTy, pos: d.placeOfSupply, rateBp: l.rateBp };
      addTo(row, l, sign);
      b2cs.set(key, row);
    }
    const s = section('b2cs');
    for (const l of lines) addTo(s.totals, l, sign);
    if (!s.documentIds.includes(d.id)) {
      s.documentIds.push(d.id);
      s.totals.count += 1;
    }
  };

  for (const d of invoices) {
    const taxed = d.lines.filter(isGstLine);
    for (const l of d.lines) if (!isGstLine(l) && !isExport(d)) addNil(d, l, 1);
    if (!taxed.length && !isExport(d)) continue;
    const t = docTotals(d, isExport(d) ? d.lines : taxed);
    const row = {
      id: d.id,
      number: d.number,
      date: d.date,
      party: d.counterpartyName,
      gstin: d.counterpartyGstin,
      placeOfSupply: d.placeOfSupply,
      reverseCharge: d.reverseCharge,
      valuePaise: d.totalPaise,
      ...t,
    };
    const inv = {
      inum: d.number,
      idt: portalDate(d.date),
      val: rupees(d.totalPaise),
      pos: d.placeOfSupply,
    };
    let key: Gstr1SectionKey;
    if (isExport(d)) {
      key = 'exp';
      const typ = d.treatment === 'export_with_payment' ? 'WPAY' : 'WOPAY';
      const list = exp.get(typ) ?? [];
      list.push({ inum: inv.inum, idt: inv.idt, val: inv.val, itms: itemsByRate(d.lines, 'igst') });
      exp.set(typ, list);
    } else if (isRegistered(d)) {
      key = 'b2b';
      const list = b2b.get(d.counterpartyGstin ?? '') ?? [];
      list.push({
        ...inv,
        rchrg: d.reverseCharge ? 'Y' : 'N',
        inv_typ: invType(d),
        itms: itemsByRate(taxed),
      });
      b2b.set(d.counterpartyGstin ?? '', list);
    } else if (d.gstr1Table === '5A') {
      key = 'b2cl';
      const list = b2cl.get(d.placeOfSupply) ?? [];
      list.push({
        inum: inv.inum,
        idt: inv.idt,
        val: inv.val,
        itms: itemsByRate(taxed, 'igst').map((det, i) => ({ num: i + 1, itm_det: det })),
      });
      b2cl.set(d.placeOfSupply, list);
    } else {
      addB2cs(d, taxed, 1);
      continue;
    }
    const s = section(key);
    s.rows.push(row);
    s.documentIds.push(d.id);
    s.totals.count += 1;
    addTo(s.totals, t);
  }

  // ---- credit notes ----
  const cdnr = new Map<string, unknown[]>();
  const cdnur: unknown[] = [];
  for (const d of credits) {
    const taxed = d.lines.filter(isGstLine);
    for (const l of d.lines) if (!isGstLine(l) && !isExport(d)) addNil(d, l, -1);
    if (!taxed.length && !isExport(d)) continue;
    const lines = isExport(d) ? d.lines : taxed;
    const t = docTotals(d, lines);
    const originalTable = d.original?.gstr1Table ?? d.gstr1Table;
    const note = {
      ntty: 'C',
      nt_num: d.number,
      nt_dt: portalDate(d.date),
      val: rupees(d.totalPaise),
    };
    let key: Gstr1SectionKey;
    if (isRegistered(d)) {
      key = 'cdnr';
      const list = cdnr.get(d.counterpartyGstin ?? '') ?? [];
      list.push({
        ...note,
        pos: d.placeOfSupply,
        rchrg: d.reverseCharge ? 'Y' : 'N',
        inv_typ: invType(d),
        itms: itemsByRate(lines),
      });
      cdnr.set(d.counterpartyGstin ?? '', list);
    } else if (isExport(d) || originalTable === '5A') {
      key = 'cdnur';
      const typ = isExport(d)
        ? d.treatment === 'export_with_payment'
          ? 'EXPWP'
          : 'EXPWOP'
        : 'B2CL';
      cdnur.push({
        typ,
        ...note,
        ...(typ === 'B2CL' ? { pos: d.placeOfSupply } : {}),
        itms: itemsByRate(lines, 'igst').map((det, i) => ({ num: i + 1, itm_det: det })),
      });
    } else {
      // Credit notes to small B2C buyers reduce table 7 itself (net of the month).
      addB2cs(d, taxed, -1);
      continue;
    }
    const s = section(key);
    s.rows.push({
      id: d.id,
      number: d.number,
      date: d.date,
      party: d.counterpartyName,
      gstin: d.counterpartyGstin,
      placeOfSupply: d.placeOfSupply,
      originalNo: d.original?.number ?? null,
      valuePaise: d.totalPaise,
      ...t,
    });
    s.documentIds.push(d.id);
    s.totals.count += 1;
    addTo(s.totals, t);
  }

  // ---- table 12: HSN summary, split B2B / B2C ----
  const hsn = {
    b2b: new Map<string, Record<string, unknown> & Gstr1Totals & { qty: number }>(),
    b2c: new Map<string, Record<string, unknown> & Gstr1Totals & { qty: number }>(),
  };
  for (const d of posted) {
    const sign = d.kind === 'credit_note' ? -1 : 1;
    const bucket = isRegistered(d) ? hsn.b2b : hsn.b2c;
    for (const l of d.lines) {
      const code = l.hsnSac ?? '';
      const uqc = uqcFor(l.unit, l.isService);
      const key = `${code}|${l.rateBp}|${uqc}`;
      const row = bucket.get(key) ?? {
        ...zero(),
        hsn: code,
        description: l.description ?? '',
        uqc,
        rateBp: l.rateBp,
        qty: 0,
      };
      addTo(row, l, sign);
      row.qty += sign * (l.isService ? 0 : l.quantity);
      bucket.set(key, row);
    }
  }
  const hsnJson = (rows: Iterable<Record<string, unknown> & Gstr1Totals & { qty: number }>) =>
    [...rows].map((r, i) => ({
      num: i + 1,
      hsn_sc: r.hsn,
      desc: String(r.description).slice(0, 30),
      uqc: r.uqc,
      qty: Math.round(r.qty * 100) / 100,
      rt: percent(r.rateBp as number),
      txval: rupees(r.taxablePaise),
      iamt: rupees(r.igstPaise),
      camt: rupees(r.cgstPaise),
      samt: rupees(r.sgstPaise),
      csamt: rupees(r.cessPaise),
    }));
  {
    const s = section('hsn');
    for (const [tab, rows] of [
      ['B2B', hsn.b2b],
      ['B2C', hsn.b2c],
    ] as const)
      for (const r of rows.values()) {
        s.rows.push({
          tab,
          hsn: r.hsn,
          description: r.description,
          uqc: r.uqc,
          quantity: Math.round(r.qty * 100) / 100,
          rateBp: r.rateBp,
          taxablePaise: r.taxablePaise,
          igstPaise: r.igstPaise,
          cgstPaise: r.cgstPaise,
          sgstPaise: r.sgstPaise,
          cessPaise: r.cessPaise,
        });
        addTo(s.totals, r);
        s.totals.count += 1;
      }
  }

  // ---- table 13: documents issued (every numbered document, void ones as cancelled) ----
  const docRows: Array<Record<string, unknown>> = [];
  const docJson: unknown[] = [];
  for (const [kind, docNum, docTyp] of [
    ['invoice', 1, 'Invoices for outward supply'],
    ['credit_note', 5, 'Credit Note'],
  ] as const) {
    const bySeries = new Map<string, Gstr1Document[]>();
    for (const d of input.documents.filter((x) => x.kind === kind)) {
      const { prefix } = seriesOf(d.number);
      bySeries.set(prefix, [...(bySeries.get(prefix) ?? []), d]);
    }
    const docs = [...bySeries.values()].map((list, i) => {
      const sorted = [...list].sort(
        (a, b) => (seriesOf(a.number).n ?? 0) - (seriesOf(b.number).n ?? 0),
      );
      const cancel = list.filter((d) => d.status === 'void').length;
      const row = {
        num: i + 1,
        from: sorted[0].number,
        to: sorted[sorted.length - 1].number,
        totnum: list.length,
        cancel,
        net_issue: list.length - cancel,
      };
      docRows.push({ type: docTyp, ...row });
      return row;
    });
    if (docs.length) docJson.push({ doc_num: docNum, doc_typ: docTyp, docs });
  }
  section('docs').rows.push(...docRows);
  section('docs').totals.count = input.documents.length;

  // ---- table 8 and 7 rows ----
  {
    const s = section('nil');
    for (const [splyTy, r] of nil.entries())
      s.rows.push({
        supplyType: splyTy,
        exemptPaise: r.expt,
        nilPaise: r.nil,
        nonGstPaise: r.ngsup,
      });
    s.totals.count = s.documentIds.length;
  }
  for (const r of b2cs.values())
    section('b2cs').rows.push({
      supplyType: r.splyTy,
      placeOfSupply: r.pos,
      rateBp: r.rateBp,
      taxablePaise: r.taxablePaise,
      igstPaise: r.igstPaise,
      cgstPaise: r.cgstPaise,
      sgstPaise: r.sgstPaise,
      cessPaise: r.cessPaise,
    });

  // ---- JSON ----
  if (b2b.size) json.b2b = [...b2b.entries()].map(([ctin, inv]) => ({ ctin, inv }));
  if (b2cl.size) json.b2cl = [...b2cl.entries()].map(([pos, inv]) => ({ pos, inv }));
  if (b2cs.size)
    json.b2cs = [...b2cs.values()].map((r) => ({
      sply_ty: r.splyTy,
      pos: r.pos,
      typ: 'OE',
      rt: percent(r.rateBp),
      txval: rupees(r.taxablePaise),
      iamt: rupees(r.igstPaise),
      camt: rupees(r.cgstPaise),
      samt: rupees(r.sgstPaise),
      csamt: rupees(r.cessPaise),
    }));
  if (exp.size) json.exp = [...exp.entries()].map(([exp_typ, inv]) => ({ exp_typ, inv }));
  if (cdnr.size) json.cdnr = [...cdnr.entries()].map(([ctin, nt]) => ({ ctin, nt }));
  if (cdnur.length) json.cdnur = cdnur;
  if (nil.size)
    json.nil = {
      inv: [...nil.entries()].map(([sply_ty, r]) => ({
        sply_ty,
        expt_amt: rupees(r.expt),
        nil_amt: rupees(r.nil),
        ngsup_amt: rupees(r.ngsup),
      })),
    };
  if (hsn.b2b.size || hsn.b2c.size)
    json.hsn = { hsn_b2b: hsnJson(hsn.b2b.values()), hsn_b2c: hsnJson(hsn.b2c.values()) };
  if (docJson.length) json.doc_issue = { doc_det: docJson };

  // Output tax of the return: every tax table, credit notes netted.
  const totals = zero();
  for (const key of ['b2b', 'b2cl', 'b2cs', 'exp', 'nil'] as const)
    addTo(totals, section(key).totals);
  for (const key of ['cdnr', 'cdnur'] as const) addTo(totals, section(key).totals, -1);
  const { count: _count, ...money } = totals; // eslint-disable-line @typescript-eslint/no-unused-vars

  return {
    sections: [...sections.values()],
    totals: money,
    issues,
    json,
    documentIds: input.documents.map((d) => d.id),
  };
}
