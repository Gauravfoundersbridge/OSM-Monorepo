import { Injectable, NotFoundException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { BusinessRuleException } from '../common/books-errors';
import { OrgContext } from '../common/org-context.service';
import { Contact } from '../contacts/contacts.entities';
import { todayInIndia } from '../tax/tax-rates.service';
import { rupees, toCsv } from './csv';
import { formatDateIn, statementPdf } from './pdf-layouts';
import { PdfService } from './pdf.service';
import { PrintService } from './print.service';
import { ageing, buildStatement, Statement, StatementEntry, TYPE_LABELS } from './statement-rules';

export interface CustomerStatement extends Statement {
  customerId: string;
  customerName: string;
  customerEmail: string | null;
  /** Unpaid invoices by days past due, as of today. */
  ageing: Array<[string, number]>;
  /** Unused advances and open credit notes, today. */
  unusedCreditsPaise: number;
}

/**
 * Customer statement of account (Spec 3 §5). Built from the documents: posted invoices,
 * payments (amount + TDS the customer kept), credit notes, refunds and write-offs that
 * still stand. Voided documents and undone applications net to nothing and are left out.
 */
@Injectable()
export class StatementsService {
  constructor(
    private readonly orgContext: OrgContext,
    private readonly pdf: PdfService,
    private readonly print: PrintService,
  ) {}

  get(org: string, entityId: string, customerId: string, from: string, to: string) {
    return this.orgContext.run(org, (manager) =>
      this.build(manager, org, entityId, customerId, from, to),
    );
  }

  async pdfOf(org: string, entityId: string, customerId: string, from: string, to: string) {
    return this.orgContext.run(org, async (manager) => {
      const s = await this.build(manager, org, entityId, customerId, from, to);
      const { seller, buyer } = await this.print.parties(
        manager,
        org,
        entityId,
        null,
        customerId,
        null,
      );
      const bytes = await this.pdf.render(
        statementPdf({
          seller,
          buyer,
          from,
          to,
          openingPaise: s.openingPaise,
          rows: s.rows.map((r) => ({ ...r, type: TYPE_LABELS[r.type] })),
          closingPaise: s.closingPaise,
          invoicedPaise: s.invoicedPaise,
          receivedPaise: s.receivedPaise,
          ageing: s.ageing,
        }),
      );
      return { bytes, fileName: fileName(s, 'pdf') };
    });
  }

  async csvOf(org: string, entityId: string, customerId: string, from: string, to: string) {
    const s = await this.get(org, entityId, customerId, from, to);
    const text = toCsv(
      ['Date', 'Type', 'Number', 'Details', 'Debit', 'Credit', 'Balance'],
      [
        [from, 'Opening balance', '', '', null, null, rupees(s.openingPaise)],
        ...s.rows.map((r) => [
          r.date,
          TYPE_LABELS[r.type],
          r.number,
          r.detail,
          r.debitPaise ? rupees(r.debitPaise) : null,
          r.creditPaise ? rupees(r.creditPaise) : null,
          rupees(r.balancePaise),
        ]),
        [to, 'Closing balance', '', '', null, null, rupees(s.closingPaise)],
      ],
    );
    return { text, fileName: fileName(s, 'csv') };
  }

  async build(
    manager: EntityManager,
    org: string,
    entityId: string,
    customerId: string,
    from: string,
    to: string,
  ): Promise<CustomerStatement> {
    if (from > to)
      throw new BusinessRuleException('statement.period', 'The period starts after it ends');
    const customer = await manager.findOne(Contact, {
      where: { id: customerId, organisationId: org },
    });
    if (!customer || customer.entityId !== entityId)
      throw new NotFoundException(`Customer ${customerId} not found`);
    const p = [org, customerId, to];
    const entries: StatementEntry[] = [];
    const invoices: Array<Record<string, string>> = await manager.query(
      `SELECT id, invoice_no, invoice_date::text AS d, due_date::text AS due, total_paise, reference_no
         FROM books.invoices WHERE organisation_id = $1 AND customer_id = $2 AND status = 'posted'
          AND invoice_date <= $3`,
      p,
    );
    for (const r of invoices)
      entries.push({
        date: r.d,
        type: 'invoice',
        number: r.invoice_no,
        detail: `Due ${formatDateIn(r.due)}${r.reference_no ? ` · ${r.reference_no}` : ''}`,
        debitPaise: Number(r.total_paise),
        creditPaise: 0,
        documentId: r.id,
      });
    const payments: Array<Record<string, string>> = await manager.query(
      `SELECT id, payment_no, payment_date::text AS d, amount_paise, tds_paise, mode, reference_no
         FROM books.payments_received WHERE organisation_id = $1 AND customer_id = $2
          AND status = 'posted' AND payment_date <= $3`,
      p,
    );
    for (const r of payments)
      entries.push({
        date: r.d,
        type: 'payment',
        number: r.payment_no,
        detail: [
          r.mode.replace('_', ' '),
          r.reference_no,
          Number(r.tds_paise) ? `incl. TDS ${(Number(r.tds_paise) / 100).toFixed(2)}` : '',
        ]
          .filter(Boolean)
          .join(' · '),
        debitPaise: 0,
        creditPaise: Number(r.amount_paise) + Number(r.tds_paise),
        documentId: r.id,
      });
    const notes: Array<Record<string, string>> = await manager.query(
      `SELECT id, credit_note_no, credit_note_date::text AS d, total_paise, original_invoice_no
         FROM books.credit_notes WHERE organisation_id = $1 AND customer_id = $2
          AND status = 'posted' AND credit_note_date <= $3`,
      p,
    );
    for (const r of notes)
      entries.push({
        date: r.d,
        type: 'credit_note',
        number: r.credit_note_no,
        detail: r.original_invoice_no ? `Against ${r.original_invoice_no}` : '',
        debitPaise: 0,
        creditPaise: Number(r.total_paise),
        documentId: r.id,
      });
    const apps: Array<Record<string, string>> = await manager.query(
      `SELECT a.id, a.applied_date::text AS d, a.amount_paise, a.source_kind, a.target_kind,
              COALESCE(pr.payment_no, cn.credit_note_no) AS source_no, i.invoice_no, a.note
         FROM books.receivable_applications a
         LEFT JOIN books.payments_received pr ON pr.id = a.payment_id
         LEFT JOIN books.credit_notes cn ON cn.id = a.credit_note_id
         LEFT JOIN books.invoices i ON i.id = a.invoice_id
        WHERE a.organisation_id = $1 AND a.customer_id = $2 AND a.status = 'active'
          AND (a.target_kind = 'refund' OR a.source_kind = 'write_off') AND a.applied_date <= $3`,
      p,
    );
    for (const r of apps)
      entries.push(
        r.target_kind === 'refund'
          ? {
              date: r.d,
              type: 'refund',
              number: r.source_no,
              detail: 'Refunded to you',
              debitPaise: Number(r.amount_paise),
              creditPaise: 0,
              documentId: r.id,
            }
          : {
              date: r.d,
              type: 'write_off',
              number: r.invoice_no,
              detail: r.note ?? 'Written off',
              debitPaise: 0,
              creditPaise: Number(r.amount_paise),
              documentId: r.id,
            },
      );

    const statement = buildStatement(entries, from, to);
    const today = todayInIndia();
    const open: Array<{ due: string; balance_paise: string }> = await manager.query(
      `SELECT due_date::text AS due, balance_paise FROM books.invoices
        WHERE organisation_id = $1 AND customer_id = $2 AND status = 'posted' AND balance_paise > 0`,
      [org, customerId],
    );
    const [credits] = await manager.query(
      `SELECT COALESCE((SELECT sum(unapplied_paise) FROM books.payments_received
                         WHERE organisation_id = $1 AND customer_id = $2 AND status = 'posted'), 0)
            + COALESCE((SELECT sum(balance_paise) FROM books.credit_notes
                         WHERE organisation_id = $1 AND customer_id = $2 AND status = 'posted'), 0) AS unused`,
      [org, customerId],
    );
    return {
      ...statement,
      customerId,
      customerName: customer.displayName,
      customerEmail: customer.email,
      ageing: ageing(
        open.map((o) => ({ dueDate: o.due, balancePaise: Number(o.balance_paise) })),
        today,
      ),
      unusedCreditsPaise: Number(credits.unused),
    };
  }
}

function fileName(s: CustomerStatement, ext: string): string {
  return `Statement-${s.customerName.replace(/[^A-Za-z0-9]+/g, '-')}-${s.from}-to-${s.to}.${ext}`;
}
