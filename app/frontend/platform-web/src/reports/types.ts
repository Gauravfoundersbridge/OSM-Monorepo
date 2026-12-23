/** Reports (Build Spec 1 §15), rendered by one generic viewer. */

export type ColumnType = 'text' | 'number' | 'count' | 'paise' | 'percent' | 'date';

export interface ReportFilter {
  key: string;
  label: string;
  type: string;
}

export interface ReportDefinition {
  code: string;
  title: string;
  description?: string;
  groupBys: string[];
  filters: ReportFilter[];
  measures: string[];
}

export interface ReportColumn {
  key: string;
  label: string;
  type: ColumnType;
}

export type ReportRow = Record<string, string | number | null>;

export interface ReportResult {
  columns: ReportColumn[];
  rows: ReportRow[];
  totals?: ReportRow | null;
  comparison?: { rows?: ReportRow[]; totals?: ReportRow | null; from?: string; to?: string } | null;
}

export type Preset =
  'today' | 'yesterday' | 'last7' | 'last30' | 'this_month' | 'last_month' | 'custom';

export interface ReportQuery {
  preset: Preset;
  from?: string;
  to?: string;
  groupBy?: string;
  compare?: boolean;
  filters?: Record<string, string>;
}
