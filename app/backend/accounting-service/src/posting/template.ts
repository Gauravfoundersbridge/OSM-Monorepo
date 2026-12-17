import { DomainEvent } from '@oms/shared-types';

/**
 * Posting templates turn a business event into journal lines (Spec 3 §4 "Posting rules",
 * §9 defaults). Pure functions only: no database, so rules can be simulated and unit-tested.
 *
 * A template line names its account by system key or code, with `{{path}}` interpolation
 * (`marketplace_receivable.{{data.platform}}`), and takes its amount from one or more
 * paths in the event (`data.tax.cgst_paise`; prefix `-` to subtract). `foreach` expands a
 * line once per element of an array (`data.fees`), with the element available as `item`.
 * A negative amount moves the line to the other side; a zero amount drops it. Nothing is
 * ever plugged: an event whose lines do not balance becomes a posting exception.
 */
export type Side = 'debit' | 'credit';

export interface TemplateLine {
  account: string;
  side: Side;
  amount: string | string[];
  /** Missing amount paths count as 0 instead of failing the event. */
  optional?: boolean;
  foreach?: string;
  party?: string;
  location?: string;
  taxCode?: string;
  subLedger?: { kind: string; id: string };
  description?: string;
  dimensions?: Record<string, string>;
}

export interface PostingTemplate {
  /**
   * The event is recorded and nothing is posted (Spec 3 §9: memo recoveries, rejected
   * quantities, a delivery when revenue is recognised at dispatch). No lines needed.
   */
  noJournal?: boolean;
  narration?: string;
  /** Path to the business date; defaults to `occurred_at` in India time. */
  date?: string;
  /** Path to the source document id (invoice, settlement batch). */
  sourceId?: string;
  lines: TemplateLine[];
}

export type ConditionValue =
  | string
  | number
  | boolean
  | null
  | { in: Array<string | number | boolean> }
  | { ne: string | number | boolean | null }
  | { exists: boolean };

export type Conditions = Record<string, ConditionValue>;

/** The shared envelope (`@oms/shared-types`); `data` holds the event's fields. */
export type EventEnvelope = DomainEvent<Record<string, unknown>>;

export interface EvaluatedLine {
  accountRef: string;
  debitPaise: number;
  creditPaise: number;
  partyId?: string;
  locationId?: string;
  taxCode?: string;
  subLedgerKind?: string;
  subLedgerId?: string;
  description?: string;
  dimensions?: Record<string, string>;
}

export interface Evaluation {
  journalDate: string;
  narration: string | null;
  sourceId: string | null;
  lines: EvaluatedLine[];
}

export class TemplateError extends Error {
  constructor(
    readonly reason: 'invalid_payload',
    message: string,
  ) {
    super(message);
  }
}

const PATH = /^-?[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z0-9_]+)*$/;
const PLACEHOLDER = /\{\{\s*([A-Za-z_][A-Za-z0-9_.]*)\s*\}\}/g;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function getPath(scope: unknown, path: string): unknown {
  let value: unknown = scope;
  for (const key of path.split('.')) {
    if (value === null || typeof value !== 'object') return undefined;
    value = (value as Record<string, unknown>)[key];
  }
  return value;
}

/** Replaces `{{path}}`; a missing value is an error, so an account is never half-named. */
export function interpolate(text: string, scope: unknown): string {
  return text.replace(PLACEHOLDER, (_, path: string) => {
    const value = getPath(scope, path);
    if (value === undefined || value === null || typeof value === 'object')
      throw new TemplateError('invalid_payload', `"${path}" is missing for "${text}"`);
    return String(value)
      .trim()
      .toLowerCase()
      .replace(/[\s-]+/g, '_');
  });
}

/** Plain interpolation for narrations and descriptions: missing values become blank. */
export function interpolateText(text: string, scope: unknown): string {
  return text.replace(PLACEHOLDER, (_, path: string) => {
    const value = getPath(scope, path);
    return value === undefined || value === null || typeof value === 'object' ? '' : String(value);
  });
}

export function matches(conditions: Conditions | null | undefined, scope: unknown): boolean {
  for (const [path, expected] of Object.entries(conditions ?? {})) {
    const actual = getPath(scope, path);
    if (expected !== null && typeof expected === 'object') {
      if ('in' in expected && !expected.in.includes(actual as never)) return false;
      if ('ne' in expected && actual === expected.ne) return false;
      if ('exists' in expected && (actual !== undefined && actual !== null) !== expected.exists)
        return false;
    } else if (actual !== expected) return false;
  }
  return true;
}

function paiseAt(scope: unknown, path: string, optional: boolean): number {
  const negative = path.startsWith('-');
  const raw = getPath(scope, negative ? path.slice(1) : path);
  if (raw === undefined || raw === null) {
    if (optional) return 0;
    throw new TemplateError('invalid_payload', `Amount "${path}" is missing`);
  }
  const value = typeof raw === 'string' && /^-?\d+$/.test(raw) ? Number(raw) : raw;
  if (typeof value !== 'number' || !Number.isSafeInteger(value))
    throw new TemplateError(
      'invalid_payload',
      `Amount "${path}" must be whole paise, got ${JSON.stringify(raw)}`,
    );
  return negative ? -value : value;
}

/** Business date of an instant in India time (Spec 0 §7: display and dates in tenant zone). */
export function indiaDate(instant: string): string {
  const parsed = new Date(instant);
  if (Number.isNaN(parsed.getTime()))
    throw new TemplateError('invalid_payload', `Bad date ${instant}`);
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(parsed);
}

function dateAt(scope: unknown, path: string): string {
  const value = getPath(scope, path);
  if (typeof value !== 'string')
    throw new TemplateError('invalid_payload', `Date "${path}" is missing`);
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : indiaDate(value);
}

function optionalString(
  scope: unknown,
  path: string | undefined,
  label: string,
): string | undefined {
  if (!path) return undefined;
  const value = getPath(scope, path);
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string' && typeof value !== 'number')
    throw new TemplateError('invalid_payload', `${label} "${path}" must be text`);
  return String(value);
}

function uuidAt(scope: unknown, path: string | undefined, label: string): string | undefined {
  const value = optionalString(scope, path, label);
  if (value !== undefined && !UUID.test(value))
    throw new TemplateError('invalid_payload', `${label} "${path}" must be a UUID`);
  return value;
}

export function evaluate(
  template: PostingTemplate,
  event: EventEnvelope,
  overrideDate?: string,
): Evaluation {
  const scope = event as unknown as Record<string, unknown>;
  const lines: EvaluatedLine[] = [];
  for (const line of template.lines ?? []) {
    const items: unknown[] = line.foreach ? arrayAt(scope, line.foreach) : [undefined];
    for (const item of items) {
      const local = item === undefined ? scope : { ...scope, item };
      const paths = Array.isArray(line.amount) ? line.amount : [line.amount];
      let amount = 0;
      for (const path of paths) amount += paiseAt(local, path, !!line.optional);
      if (!Number.isSafeInteger(amount))
        throw new TemplateError('invalid_payload', 'Amount overflow');
      if (amount === 0) continue;
      const side: Side = amount > 0 ? line.side : line.side === 'debit' ? 'credit' : 'debit';
      const abs = Math.abs(amount);
      lines.push({
        accountRef: interpolate(line.account, local),
        debitPaise: side === 'debit' ? abs : 0,
        creditPaise: side === 'credit' ? abs : 0,
        partyId: uuidAt(local, line.party, 'party'),
        locationId: uuidAt(local, line.location, 'location'),
        taxCode: optionalString(local, line.taxCode, 'taxCode'),
        ...(line.subLedger
          ? {
              subLedgerKind: line.subLedger.kind,
              subLedgerId: optionalString(local, line.subLedger.id, 'subLedger'),
            }
          : {}),
        description: line.description ? interpolateText(line.description, local) : undefined,
        dimensions: line.dimensions
          ? Object.fromEntries(
              Object.entries(line.dimensions).map(([k, v]) => [k, interpolateText(v, local)]),
            )
          : undefined,
      });
    }
  }
  for (const line of lines)
    if (line.subLedgerKind && !line.subLedgerId) {
      delete line.subLedgerKind;
      delete line.subLedgerId;
    }
  return {
    journalDate:
      overrideDate ?? (template.date ? dateAt(scope, template.date) : indiaDate(event.occurred_at)),
    narration: template.narration
      ? interpolateText(template.narration, scope).trim() || null
      : null,
    sourceId: optionalString(scope, template.sourceId, 'sourceId') ?? null,
    lines,
  };
}

function arrayAt(scope: unknown, path: string): unknown[] {
  const value = getPath(scope, path);
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new TemplateError('invalid_payload', `"${path}" must be a list`);
  return value;
}

/** Structural check used before a rule is saved; returns problems, empty when valid. */
export function templateProblems(template: unknown, conditions: unknown): string[] {
  const problems: string[] = [];
  const t = template as PostingTemplate;
  if (t && typeof t === 'object' && t.noJournal === true) {
    if (Array.isArray(t.lines) && t.lines.length)
      problems.push('A rule that posts nothing has no lines');
    if (
      conditions !== undefined &&
      (conditions === null || typeof conditions !== 'object' || Array.isArray(conditions))
    )
      problems.push('conditions must be an object of path: value');
    return problems;
  }
  if (!t || typeof t !== 'object' || !Array.isArray(t.lines) || t.lines.length < 2)
    return ['template.lines must be a list of at least two lines'];
  t.lines.forEach((line, i) => {
    const at = `lines[${i}]`;
    if (typeof line?.account !== 'string' || !line.account.trim())
      problems.push(`${at}.account is required`);
    if (line?.side !== 'debit' && line?.side !== 'credit')
      problems.push(`${at}.side must be debit or credit`);
    const amounts = Array.isArray(line?.amount) ? line.amount : [line?.amount];
    if (!amounts.length || amounts.some((a) => typeof a !== 'string' || !PATH.test(a)))
      problems.push(`${at}.amount must be a path or list of paths`);
    for (const key of ['foreach', 'party', 'location', 'taxCode'] as const)
      if (
        line?.[key] !== undefined &&
        (typeof line[key] !== 'string' || !PATH.test(line[key] as string))
      )
        problems.push(`${at}.${key} must be a path`);
  });
  if (!t.lines.some((l) => l?.side === 'debit') || !t.lines.some((l) => l?.side === 'credit'))
    problems.push('template needs at least one debit and one credit line');
  for (const key of ['date', 'sourceId'] as const)
    if (t[key] !== undefined && (typeof t[key] !== 'string' || !PATH.test(t[key] as string)))
      problems.push(`template.${key} must be a path`);
  if (
    conditions !== undefined &&
    (conditions === null || typeof conditions !== 'object' || Array.isArray(conditions))
  )
    problems.push('conditions must be an object of path: value');
  return problems;
}
