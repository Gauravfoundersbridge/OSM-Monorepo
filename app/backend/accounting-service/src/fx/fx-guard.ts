import { EntityManager } from 'typeorm';
import { BusinessRuleException } from '../common/books-errors';

/**
 * Credit notes and vendor credits stay in rupees in B7: refuse them for a party who deals
 * in another currency, with the way out (docs/accounting/23-b7-automation-close.md).
 */
export async function assertRupeeParty(
  manager: EntityManager,
  organisationId: string,
  party: { contactId?: string | null; invoiceId?: string | null; billId?: string | null },
  what: string,
): Promise<void> {
  const [row] = await manager.query(
    `SELECT currency, display_name FROM books.contacts WHERE organisation_id = $1 AND id = COALESCE(
       $2::uuid,
       (SELECT customer_id FROM books.invoices WHERE organisation_id = $1 AND id = $3::uuid),
       (SELECT vendor_id FROM books.bills WHERE organisation_id = $1 AND id = $4::uuid))`,
    [organisationId, party.contactId ?? null, party.invoiceId ?? null, party.billId ?? null],
  );
  if (row && row.currency !== 'INR')
    throw new BusinessRuleException(
      'fx.not_supported',
      `${row.display_name} deals in ${row.currency}; ${what} in foreign currency come in a later phase. Record the correction as a journal for now.`,
    );
}
