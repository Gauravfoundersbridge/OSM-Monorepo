import { daysBetween } from './report-period';

/**
 * Receivable and payable ageing (Spec 3 §16 "AR ageing summary and details (buckets 0 to
 * 30, 31 to 60, 61 to 90, 91 to 180, 180 plus; by invoice or due date)"). Built from the
 * ledger's receivable and payable accounts, one open item per document, so the total
 * always equals the control account. Pure.
 */

export type AgeingBasis = 'due_date' | 'invoice_date';

export interface AgeingBucket {
  key: string;
  label: string;
  /** Inclusive day range; null = no limit. */
  min: number | null;
  max: number | null;
}

/** By due date, items not yet due get their own column (Zoho's "Current"). */
export function bucketsFor(basis: AgeingBasis): AgeingBucket[] {
  const aged: AgeingBucket[] = [
    {
      key: 'd0_30',
      label: basis === 'due_date' ? '1 – 30 days' : '0 – 30 days',
      min: basis === 'due_date' ? 1 : 0,
      max: 30,
    },
    { key: 'd31_60', label: '31 – 60 days', min: 31, max: 60 },
    { key: 'd61_90', label: '61 – 90 days', min: 61, max: 90 },
    { key: 'd91_180', label: '91 – 180 days', min: 91, max: 180 },
    { key: 'd180', label: 'Above 180 days', min: 181, max: null },
  ];
  return basis === 'due_date'
    ? [{ key: 'current', label: 'Not yet due', min: null, max: 0 }, ...aged]
    : aged;
}

export function bucketOf(days: number, buckets: AgeingBucket[]): AgeingBucket {
  return (
    buckets.find((b) => (b.min === null || days >= b.min) && (b.max === null || days <= b.max)) ??
    buckets[0]
  );
}

export interface OpenItemInput {
  partyId: string | null;
  partyName: string;
  /** invoice, bill, credit_note… or null for amounts not tied to a document (on account). */
  documentKind: string | null;
  documentId: string | null;
  documentNo: string | null;
  documentDate: string;
  dueDate: string | null;
  /** Amount still owed, positive (customers owe us / we owe vendors); negative = credit. */
  amountPaise: number;
}

export interface AgedItem extends OpenItemInput {
  days: number;
  bucket: string;
}

/** Age = days from the invoice date, or past the due date (items without a due date age from their date). */
export function ageItems(items: OpenItemInput[], asOf: string, basis: AgeingBasis): AgedItem[] {
  const buckets = bucketsFor(basis);
  return items
    .filter((i) => i.amountPaise !== 0)
    .map((i) => {
      const from = basis === 'due_date' ? (i.dueDate ?? i.documentDate) : i.documentDate;
      const days = daysBetween(from, asOf);
      return { ...i, days, bucket: bucketOf(days, buckets).key };
    });
}

export interface PartyAgeing {
  partyId: string | null;
  partyName: string;
  buckets: Record<string, number>;
  totalPaise: number;
  items: number;
}

export function summarise(
  items: AgedItem[],
  basis: AgeingBasis,
): {
  parties: PartyAgeing[];
  totals: Record<string, number>;
  totalPaise: number;
} {
  const buckets = bucketsFor(basis);
  const empty = () => Object.fromEntries(buckets.map((b) => [b.key, 0])) as Record<string, number>;
  const byParty = new Map<string, PartyAgeing>();
  const totals = empty();
  let total = 0;
  for (const item of items) {
    const key = item.partyId ?? '';
    const party =
      byParty.get(key) ??
      ({
        partyId: item.partyId,
        partyName: item.partyName,
        buckets: empty(),
        totalPaise: 0,
        items: 0,
      } as PartyAgeing);
    party.buckets[item.bucket] += item.amountPaise;
    party.totalPaise += item.amountPaise;
    party.items += 1;
    byParty.set(key, party);
    totals[item.bucket] += item.amountPaise;
    total += item.amountPaise;
  }
  const parties = [...byParty.values()]
    .filter((p) => p.totalPaise !== 0 || Object.values(p.buckets).some((x) => x !== 0))
    .sort((a, b) => b.totalPaise - a.totalPaise || a.partyName.localeCompare(b.partyName));
  return { parties, totals, totalPaise: total };
}
