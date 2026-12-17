import { BadgeTone } from '../../shared/ui';
import { AgeBucket, ChecklistItem, PeriodStatus, TieOutRow } from './closeApi';

export const PERIOD_STATUS: Record<PeriodStatus, { label: string; tone: BadgeTone }> = {
  open: { label: 'Open', tone: 'info' },
  soft_closed: { label: 'Soft-closed', tone: 'warning' },
  locked: { label: 'Locked', tone: 'neutral' },
};

export const TIE_STATUS: Record<TieOutRow['status'], { label: string; tone: BadgeTone }> = {
  tied: { label: 'Tied', tone: 'success' },
  not_tied: { label: 'Not tied', tone: 'danger' },
  balance_only: { label: 'Tied elsewhere', tone: 'neutral' },
};

export const BUCKETS: AgeBucket[] = ['0-30', '31-60', '61-90', '90+'];

/** What a checklist row shows as its state. */
export function itemState(item: ChecklistItem): { label: string; tone: BadgeTone } {
  if (item.status === 'not_applicable') return { label: 'Not applicable', tone: 'neutral' };
  if (item.kind === 'auto' && item.evaluation.state === 'ok')
    return { label: 'Clean', tone: 'success' };
  if (item.status === 'done')
    return { label: item.kind === 'auto' ? 'Reviewed' : 'Done', tone: 'success' };
  if (item.evaluation.state === 'attention')
    return {
      label: item.blocking ? 'Must fix' : 'To review',
      tone: item.blocking ? 'danger' : 'warning',
    };
  return { label: 'To do', tone: 'warning' };
}

/** The last day of the month before a date: the usual "as of" for tie-outs and revaluation. */
export function lastMonthEnd(today: string): string {
  const d = new Date(`${today.slice(0, 7)}-01T00:00:00Z`);
  d.setUTCDate(0);
  return d.toISOString().slice(0, 10);
}

/** "Gateway receivables - Razorpay" grouped under a readable heading. */
export function controlGroup(row: Pick<TieOutRow, 'systemKey' | 'controlKind'>): string {
  const key = row.systemKey ?? '';
  if (key.startsWith('marketplace_receivable')) return 'Marketplaces';
  if (key.startsWith('gateway_receivable') || key.startsWith('chargeback'))
    return 'Payment gateways';
  if (key.startsWith('cod_receivable') || key.startsWith('freight')) return 'Couriers';
  if (key === 'grni' || row.controlKind === 'grn') return 'Goods received not invoiced';
  if (key.startsWith('accounts_receivable') || key.startsWith('accounts_payable'))
    return 'Customers and vendors';
  if (key.includes('advances')) return 'Advances';
  if (row.controlKind === 'location') return 'Inventory';
  return 'Tax and other';
}
