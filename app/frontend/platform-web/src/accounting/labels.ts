import { Frequency, JournalSource } from './types';

export const SOURCE_LABELS: Partial<Record<JournalSource, string>> = {
  manual: 'Manual',
  automatic: 'Automatic',
  recurring: 'Recurring',
  reversal: 'Reversal',
  opening: 'Opening balance',
  invoice: 'Invoice',
  bill: 'Bill',
  payment: 'Payment',
  receipt: 'Receipt',
};

export const FREQUENCY_LABELS: Record<Frequency, [singular: string, plural: string]> = {
  daily: ['Day', 'Days'],
  weekly: ['Week', 'Weeks'],
  monthly: ['Month', 'Months'],
  quarterly: ['Quarter', 'Quarters'],
  half_yearly: ['Half-year', 'Half-years'],
  yearly: ['Year', 'Years'],
};

export function repeatLabel(frequency: Frequency, every: number): string {
  const [one, many] = FREQUENCY_LABELS[frequency];
  return every === 1 ? `Every ${one.toLowerCase()}` : `Every ${every} ${many.toLowerCase()}`;
}

export const EXCEPTION_REASONS: Record<string, string> = {
  no_rule: 'No posting rule',
  unbalanced: 'Does not balance',
  locked_period: 'Period locked',
  no_period: 'No period for date',
  missing_account: 'Account missing',
  unknown_fee_code: 'Unknown fee code',
  invalid_payload: 'Invalid event data',
  negative_amount: 'Negative amount',
};
