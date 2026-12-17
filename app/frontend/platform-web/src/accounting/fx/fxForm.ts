/**
 * Foreign currency on the screens (B7). Same list and rules as the backend
 * (`accounting-service/src/fx/fx-rules.ts`): rates are INR per unit, up to 8 decimals;
 * foreign amounts are in the currency's minor units (cents).
 */
export const CURRENCIES: Array<{ code: string; name: string; symbol: string }> = [
  { code: 'USD', name: 'US dollar', symbol: '$' },
  { code: 'EUR', name: 'Euro', symbol: '€' },
  { code: 'GBP', name: 'Pound sterling', symbol: '£' },
  { code: 'AED', name: 'UAE dirham', symbol: 'AED ' },
  { code: 'SGD', name: 'Singapore dollar', symbol: 'S$' },
  { code: 'AUD', name: 'Australian dollar', symbol: 'A$' },
  { code: 'CAD', name: 'Canadian dollar', symbol: 'C$' },
  { code: 'CHF', name: 'Swiss franc', symbol: 'CHF ' },
  { code: 'CNY', name: 'Chinese yuan', symbol: 'CN¥' },
  { code: 'HKD', name: 'Hong Kong dollar', symbol: 'HK$' },
  { code: 'SAR', name: 'Saudi riyal', symbol: 'SAR ' },
  { code: 'MYR', name: 'Malaysian ringgit', symbol: 'RM ' },
  { code: 'THB', name: 'Thai baht', symbol: '฿' },
  { code: 'NZD', name: 'New Zealand dollar', symbol: 'NZ$' },
];

const RATE = /^\d{1,10}(\.\d{1,8})?$/;

/** A typed rate: "83.25" ok; blank, zero, letters or 9 decimals are not. */
export function isRate(text: string): boolean {
  const t = text.trim();
  return RATE.test(t) && Number(t) > 0;
}

/** "83.25000000" → "83.25". */
export function shortRate(rate: string | null | undefined): string {
  if (!rate) return '';
  return rate.includes('.') ? rate.replace(/0+$/, '').replace(/\.$/, '') : rate;
}

export function symbolOf(currency: string): string {
  return CURRENCIES.find((c) => c.code === currency)?.symbol ?? `${currency} `;
}

/** 100050 cents of USD → "$1,000.50". */
export function formatFc(currency: string, minor: number | null | undefined): string {
  if (minor === null || minor === undefined) return '';
  const sign = minor < 0 ? '-' : '';
  const text = (Math.abs(minor) / 100).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${sign}${symbolOf(currency)}${text}`;
}

/** Rupees a foreign amount is worth at a rate (paise), rounded half away from zero. */
export function toPaise(minor: number, rate: string): number {
  if (!isRate(rate)) return 0;
  const [whole, frac = ''] = rate.trim().split('.');
  const units = BigInt(whole) * 100_000_000n + BigInt((frac + '00000000').slice(0, 8));
  const product = BigInt(minor) * units;
  const scale = 100_000_000n;
  const negative = product < 0n;
  const abs = negative ? -product : product;
  const q = (abs * 2n + scale) / (scale * 2n);
  return Number(negative ? -q : q);
}

/** The rate a payment implies: rupees ÷ foreign amount, 4 decimals for display. */
export function impliedRate(paise: number, minor: number): string {
  if (!minor) return '';
  return (paise / minor).toFixed(4);
}

export interface ForeignDoc {
  id: string;
  no: string;
  date: string;
  /** Rupees the document still carries. */
  balancePaise: number;
  /** Still owed in its currency. */
  fcBalancePaise: number;
  exchangeRate: string;
}

/**
 * The realised gain a foreign settlement would post (same rule as the backend): each
 * document gives up the rupees it carries for the part paid (all when fully paid).
 * `direction` receipt: gain = received − carried; payment: gain = carried − paid.
 */
export function settlementPreview(
  docs: ForeignDoc[],
  allocations: Record<string, number>,
  rupeesPaise: number,
  direction: 'receipt' | 'payment',
): { carriedPaise: number; gainPaise: number; allocatedMinor: number } {
  let carried = 0;
  let allocated = 0;
  for (const d of docs) {
    const minor = allocations[d.id] ?? 0;
    if (minor <= 0) continue;
    allocated += minor;
    carried +=
      minor >= d.fcBalancePaise
        ? d.balancePaise
        : Math.min(d.balancePaise, toPaise(minor, d.exchangeRate));
  }
  const gain = direction === 'receipt' ? rupeesPaise - carried : carried - rupeesPaise;
  return { carriedPaise: carried, gainPaise: gain, allocatedMinor: allocated };
}

/** Oldest first, up to the amount (in the currency's minor units). */
export function allocateOldest(docs: ForeignDoc[], minor: number): Record<string, number> {
  const out: Record<string, number> = {};
  let left = minor;
  for (const d of [...docs].sort(
    (a, b) => a.date.localeCompare(b.date) || a.no.localeCompare(b.no),
  )) {
    if (left <= 0) break;
    const take = Math.min(left, d.fcBalancePaise);
    out[d.id] = take;
    left -= take;
  }
  return out;
}
