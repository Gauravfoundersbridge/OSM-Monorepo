import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { fiscalYearKey } from './fiscal-calendar';
import { NumberingSeries } from './entities/numbering.entity';

export const DEFAULT_SERIES: ReadonlyArray<
  Pick<NumberingSeries, 'docType' | 'prefix' | 'padding' | 'reset'>
> = [
  { docType: 'journal', prefix: 'JV', padding: 6, reset: 'fy' },
  { docType: 'invoice', prefix: 'INV', padding: 5, reset: 'fy' },
  { docType: 'payment_received', prefix: 'RCPT', padding: 5, reset: 'fy' },
  { docType: 'credit_note', prefix: 'CN', padding: 5, reset: 'fy' },
  { docType: 'estimate', prefix: 'EST', padding: 5, reset: 'fy' },
  { docType: 'sales_order', prefix: 'SO', padding: 5, reset: 'fy' },
  { docType: 'delivery_challan', prefix: 'DC', padding: 5, reset: 'fy' },
  { docType: 'purchase_order', prefix: 'PO', padding: 5, reset: 'fy' },
  { docType: 'purchase_receive', prefix: 'PR', padding: 5, reset: 'fy' },
  { docType: 'vendor_credit', prefix: 'VC', padding: 5, reset: 'fy' },
  { docType: 'payment_made', prefix: 'PAY', padding: 5, reset: 'fy' },
  { docType: 'payment_run', prefix: 'PRUN', padding: 5, reset: 'fy' },
  { docType: 'rcm_self_invoice', prefix: 'SI', padding: 5, reset: 'fy' },
];

/** "JV/26-27/000042" for yearly series, "JV000042" for never-reset ones. */
export function formatNumber(
  series: Pick<NumberingSeries, 'prefix' | 'padding' | 'reset'>,
  periodKey: string,
  n: number,
): string {
  const padded = String(n).padStart(series.padding, '0');
  return series.reset === 'fy'
    ? `${series.prefix}/${periodKey}/${padded}`
    : `${series.prefix}${padded}`;
}

/**
 * Gapless numbers allocated inside the posting transaction (Spec 0 §7): the counter row
 * is locked with SELECT ... FOR UPDATE, so two concurrent postings queue instead of
 * sharing a number, and a rolled-back posting gives its number back.
 */
@Injectable()
export class NumberingService {
  async seedDefaults(
    manager: EntityManager,
    organisationId: string,
    entityId: string,
  ): Promise<void> {
    for (const series of DEFAULT_SERIES)
      await manager.query(
        `INSERT INTO books.numbering_series (organisation_id, entity_id, doc_type, prefix, padding, reset, gapless)
         VALUES ($1, $2, $3, $4, $5, $6, true)
         ON CONFLICT (organisation_id, entity_id, doc_type) DO NOTHING`,
        [organisationId, entityId, series.docType, series.prefix, series.padding, series.reset],
      );
  }

  async allocate(
    manager: EntityManager,
    organisationId: string,
    entityId: string,
    docType: string,
    date: string,
    fyStartMonth: number,
  ): Promise<string> {
    const series = await manager.findOneOrFail(NumberingSeries, {
      where: { organisationId, entityId, docType },
    });
    const periodKey = series.reset === 'fy' ? fiscalYearKey(date, fyStartMonth) : 'all';
    await manager.query(
      `INSERT INTO books.numbering_counters (series_id, organisation_id, period_key, next_no)
       VALUES ($1, $2, $3, 1) ON CONFLICT (series_id, period_key) DO NOTHING`,
      [series.id, organisationId, periodKey],
    );
    const [row] = await manager.query(
      `SELECT next_no FROM books.numbering_counters
        WHERE series_id = $1 AND period_key = $2 FOR UPDATE`,
      [series.id, periodKey],
    );
    const n = Number(row.next_no);
    await manager.query(
      `UPDATE books.numbering_counters SET next_no = next_no + 1 WHERE series_id = $1 AND period_key = $2`,
      [series.id, periodKey],
    );
    return formatNumber(series, periodKey, n);
  }
}
