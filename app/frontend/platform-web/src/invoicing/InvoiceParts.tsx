import { formatPaise } from '../orders/totals';
import { Invoice } from './types';

/** Tax split of one invoice: CGST + SGST for intra-state, IGST for inter-state (§10). */
export function TaxSplit({ invoice }: { invoice: Invoice }): JSX.Element {
  if (invoice.supplyType === 'inter') return <>IGST {formatPaise(invoice.igstPaise)}</>;
  return (
    <>
      CGST {formatPaise(invoice.cgstPaise)} · SGST {formatPaise(invoice.sgstPaise)}
    </>
  );
}
