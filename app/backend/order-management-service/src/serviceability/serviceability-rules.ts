import type { OverrideAction } from './entities/serviceability-override.entity';
import type { ShippingMode } from './entities/serviceability.entity';

/**
 * Pure serviceability decision (Build Spec 1 §8.6; design note 04 §4). The service loads the
 * tenant's accounts, coverage rows and live overrides for one pincode; this decides per account.
 */

export interface CheckInput {
  pincode: string;
  /** `cod` or `prepaid` (anything other than `cod` is treated as prepaid). */
  paymentMode: string;
  /** Omitted: any mode the account serves, the fastest one wins. */
  mode?: string;
  reverse?: boolean;
  weightG?: number;
  /** COD amount, checked against the account's `max_cod_paise`. */
  codAmountPaise?: number;
}

export interface AccountForCheck {
  id: string;
  label: string;
  provider: string;
  status: string;
  maxWeightG: number | null;
  maxCodPaise: number | null;
}

export interface CoverageRow {
  courierAccountId: string;
  mode: ShippingMode | string;
  cod: boolean;
  prepaid: boolean;
  reverse: boolean;
  tatDays: number | null;
}

export interface OverrideForCheck {
  courierAccountId: string;
  action: OverrideAction;
  reason: string;
}

export interface ServiceabilityResult {
  courierAccountId: string;
  label: string;
  provider: string;
  /** The mode the answer is for (the chosen row), or the requested mode, or null. */
  mode: string | null;
  serviceable: boolean;
  reason?: string;
  tatDays?: number;
  preferred: boolean;
  cod: boolean;
  prepaid: boolean;
  reverse: boolean;
}

const STATUS_TEXT: Record<string, string> = {
  paused: 'Courier account is paused',
  disabled: 'Courier account is disabled',
};

const rupees = (paise: number) =>
  `₹${(paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const kg = (grams: number) =>
  `${(grams / 1000).toLocaleString('en-IN', { maximumFractionDigits: 3 })} kg`;

/** Why a coverage row cannot take this shipment, or null when it can. */
function rowRefusal(row: CoverageRow, input: CheckInput): string | null {
  const isCod = input.paymentMode.toLowerCase() === 'cod';
  if (input.reverse) {
    if (!row.reverse) return 'Reverse pickup is not available at this pincode';
    return null;
  }
  if (isCod && !row.cod) return 'Cash on delivery is not available at this pincode';
  if (!isCod && !row.prepaid) return 'Prepaid delivery is not available at this pincode';
  return null;
}

/** Fastest first; unknown TAT last. */
const byTat = (a: CoverageRow, b: CoverageRow) =>
  (a.tatDays ?? Number.MAX_SAFE_INTEGER) - (b.tatDays ?? Number.MAX_SAFE_INTEGER);

export function decideServiceability(
  account: AccountForCheck,
  rows: CoverageRow[],
  override: OverrideForCheck | undefined,
  input: CheckInput,
): ServiceabilityResult {
  const mode = input.mode?.toLowerCase();
  const accountRows = rows.filter((r) => r.courierAccountId === account.id);
  const candidates = (mode ? accountRows.filter((r) => r.mode === mode) : accountRows)
    .slice()
    .sort(byTat);
  const eligible = candidates.filter((r) => rowRefusal(r, input) === null);
  const chosen = eligible[0] ?? candidates[0];

  const result: ServiceabilityResult = {
    courierAccountId: account.id,
    label: account.label,
    provider: account.provider,
    mode: chosen?.mode ?? mode ?? null,
    serviceable: false,
    preferred: override?.action === 'prefer',
    cod: chosen?.cod ?? false,
    prepaid: chosen?.prepaid ?? false,
    reverse: chosen?.reverse ?? false,
  };
  if (chosen?.tatDays !== null && chosen?.tatDays !== undefined) result.tatDays = chosen.tatDays;

  const refuse = (reason: string): ServiceabilityResult => ({ ...result, reason });

  if (account.status !== 'active')
    return refuse(STATUS_TEXT[account.status] ?? `Courier account is ${account.status}`);
  if (override?.action === 'block') return refuse(`Blocked for this pincode: ${override.reason}`);
  if (accountRows.length === 0) return refuse('No coverage data for this pincode');
  if (candidates.length === 0) return refuse(`No ${mode} service at this pincode`);
  if (!eligible.length) return refuse(rowRefusal(candidates[0], input) as string);
  if (account.maxWeightG && input.weightG && input.weightG > account.maxWeightG)
    return refuse(`Weight is above this account's limit of ${kg(account.maxWeightG)}`);
  if (
    account.maxCodPaise &&
    input.paymentMode.toLowerCase() === 'cod' &&
    !input.reverse &&
    input.codAmountPaise &&
    input.codAmountPaise > account.maxCodPaise
  )
    return refuse(`COD amount is above this account's limit of ${rupees(account.maxCodPaise)}`);
  return { ...result, serviceable: true };
}
