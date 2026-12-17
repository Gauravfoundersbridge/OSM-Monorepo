/**
 * The shape every report returns (Spec 3 §16 "the viewer renders from the definition"):
 * columns, rows with a level and a style, where each number leads (drill-down), checks
 * that tie the report to the ledger, and a plain-words explanation. The screens, CSV,
 * Excel and PDF are all made from this one shape.
 */

export type ColumnKind = 'text' | 'money' | 'percent' | 'date' | 'number';

export interface ReportColumn {
  key: string;
  label: string;
  kind: ColumnKind;
  /** The dates a money column covers (drill-downs open the ledger for them). */
  from?: string;
  to?: string;
}

export type RowStyle = 'section' | 'account' | 'subtotal' | 'total' | 'grand_total' | 'detail';

export type Drill =
  | { kind: 'ledger'; accountId: string }
  | { kind: 'document'; documentKind: string; id: string }
  | { kind: 'report'; code: string; params: Record<string, string> };

export type Cell = string | number | null;

export interface ReportRow {
  key: string;
  label: string;
  level: number;
  style: RowStyle;
  cells: Record<string, Cell>;
  drill?: Drill;
  /** How a total is made, shown by Explain ("Gross profit = income − cost of goods sold"). */
  formula?: string;
  accountCode?: string;
}

export interface ReportCheck {
  label: string;
  ok: boolean;
  detail: string;
}

export interface ReportResult {
  code: string;
  title: string;
  entityName: string;
  /** "Nov 2026", "As of 30 Nov 2026"… */
  subtitle: string;
  basis: 'accrual' | 'cash';
  /** Notes shown under the table (where a number comes from, what is left out). */
  notes?: string[];
  columns: ReportColumn[];
  rows: ReportRow[];
  checks: ReportCheck[];
  explain: string[];
  /** The parameters used (resolved dates included), to save a view or re-run. */
  params: Record<string, string>;
  generatedAt: string;
}

/** Percentage change, or null when the base is zero (shown as a dash). */
export function percentChange(current: number, previous: number): number | null {
  if (!previous) return null;
  return Math.round(((current - previous) / Math.abs(previous)) * 1000) / 10;
}
