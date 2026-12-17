import { Injectable, NotFoundException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { BusinessRuleException, BusinessRulesException } from '../common/books-errors';
import { OrgContext } from '../common/org-context.service';
import { Contact } from '../contacts/contacts.entities';
import { Invoice } from '../invoices/invoice.entities';
import { PostingLine } from '../invoices/invoice-rules';
import { AccountsService } from '../ledger/accounts.service';
import { Account } from '../ledger/entities/account.entity';
import { AccountType, JournalSource, JournalType } from '../ledger/entities/ledger.enums';
import { JournalsService, mapLedgerError } from '../ledger/journals.service';
import { todayInIndia } from '../tax/tax-rates.service';
import {
  Allocation,
  applyJournalLines,
  checkAllocations,
  CreditSource,
  OpenInvoice,
  refundJournalLines,
  unapplyJournalLines,
  writeOffJournalLines,
} from './receivable-rules';
import { RefundDto } from './receivables.dto';
import {
  CreditNote,
  PaymentMode,
  PaymentReceived,
  ReceivableApplication,
} from './receivables.entities';

/** A payment or credit note whose spare credit can be used. */
export type CreditDocument =
  { kind: 'payment'; doc: PaymentReceived } | { kind: 'credit_note'; doc: CreditNote };

/** An application as shown on an invoice, payment or credit note. */
export interface ApplicationView extends ReceivableApplication {
  /** Payment or credit note number (empty for a write-off). */
  sourceNo: string | null;
  invoiceNo: string | null;
  journalNo: string | null;
}

export interface CustomerCredits {
  payments: Array<Pick<PaymentReceived, 'id' | 'paymentNo' | 'paymentDate' | 'unappliedPaise'>>;
  creditNotes: Array<Pick<CreditNote, 'id' | 'creditNoteNo' | 'creditNoteDate' | 'balancePaise'>>;
  totalPaise: number;
}

/**
 * The receivable side of money and credits (Spec 3 §5): which invoices a payment or credit
 * note settles, refunds of spare credit, write-offs, and undoing any of them. Every move is a
 * journal on the open items (sub-ledger) of the invoice, payment or credit note, and the
 * balances on those documents are kept in step in the same transaction.
 */
@Injectable()
export class ReceivablesService {
  constructor(
    private readonly orgContext: OrgContext,
    private readonly journals: JournalsService,
    private readonly accounts: AccountsService,
  ) {}

  // ---------- endpoints of their own ----------

  credits(organisationId: string, entityId: string, customerId: string): Promise<CustomerCredits> {
    return this.run(organisationId, async (manager) => {
      const payments = await manager
        .getRepository(PaymentReceived)
        .createQueryBuilder('p')
        .select(['p.id', 'p.paymentNo', 'p.paymentDate', 'p.unappliedPaise'])
        .where(
          `p.organisationId = :org AND p.entityId = :entityId AND p.customerId = :customerId
            AND p.status = 'posted' AND p.unappliedPaise > 0`,
          { org: organisationId, entityId, customerId },
        )
        .orderBy('p.paymentDate')
        .getMany();
      const creditNotes = await manager
        .getRepository(CreditNote)
        .createQueryBuilder('c')
        .select(['c.id', 'c.creditNoteNo', 'c.creditNoteDate', 'c.balancePaise'])
        .where(
          `c.organisationId = :org AND c.entityId = :entityId AND c.customerId = :customerId
            AND c.status = 'posted' AND c.balancePaise > 0`,
          { org: organisationId, entityId, customerId },
        )
        .orderBy('c.creditNoteDate')
        .getMany();
      const totalPaise =
        payments.reduce((a, p) => a + p.unappliedPaise, 0) +
        creditNotes.reduce((a, c) => a + c.balancePaise, 0);
      return { payments, creditNotes, totalPaise };
    });
  }

  /** Writes off what is left on a posted invoice to Bad debts. */
  writeOff(
    organisationId: string,
    invoiceId: string,
    date: string,
    reason: string,
    actor: string,
  ): Promise<ApplicationView> {
    return this.run(organisationId, async (manager) => {
      const invoice = await this.lockInvoice(manager, organisationId, invoiceId);
      if (invoice.status !== 'posted')
        throw new BusinessRuleException('invoice.not_posted', `This invoice is ${invoice.status}`);
      if (invoice.balancePaise <= 0)
        throw new BusinessRuleException('invoice.paid', 'Nothing is left to write off');
      if (date < invoice.invoiceDate)
        throw new BusinessRuleException(
          'invoice.write_off_date',
          'A write-off cannot be dated before the invoice',
        );
      const badDebts = await this.systemAccount(manager, invoice, 'bad_debts', 'Bad debts');
      const receivable = await this.openItemAccount(
        manager,
        invoice.journalId!,
        'invoice',
        invoice.id,
      );
      const journal = await this.journals.postNew(
        manager,
        organisationId,
        {
          entityId: invoice.entityId,
          journalDate: date,
          narration: `Write-off of ${invoice.invoiceNo}: ${reason}`,
          referenceNo: invoice.invoiceNo,
          type: JournalType.Journal,
          sourceKind: JournalSource.Invoice,
          sourceId: invoice.id,
          lines: writeOffJournalLines({
            invoiceId: invoice.id,
            customerId: invoice.customerId,
            receivableAccountId: receivable,
            badDebtsAccountId: badDebts,
            amountPaise: invoice.balancePaise,
          }),
        },
        actor,
        {},
      );
      const app = await manager.save(
        manager.create(ReceivableApplication, {
          organisationId,
          entityId: invoice.entityId,
          customerId: invoice.customerId,
          sourceKind: 'write_off',
          targetKind: 'invoice',
          invoiceId: invoice.id,
          amountPaise: invoice.balancePaise,
          appliedDate: date,
          note: reason,
          journalId: journal.id,
          status: 'active',
          createdBy: actor,
        }),
      );
      invoice.balancePaise = 0;
      await manager.save(invoice);
      return (await this.views(manager, [app]))[0];
    });
  }

  /**
   * Takes one application back: an invoice is owed again and the credit returns to the
   * payment or credit note; a refund or write-off is reversed.
   */
  undo(
    organisationId: string,
    applicationId: string,
    date: string | undefined,
    actor: string,
  ): Promise<ApplicationView> {
    return this.run(organisationId, async (manager) => {
      const app = await manager
        .getRepository(ReceivableApplication)
        .createQueryBuilder('a')
        .setLock('pessimistic_write')
        .where('a.id = :id AND a.organisationId = :org', { id: applicationId, org: organisationId })
        .getOne();
      if (!app) throw new NotFoundException(`Application ${applicationId} not found`);
      if (app.status !== 'active')
        throw new BusinessRuleException('application.undone', 'This has already been undone');
      const on = date ?? app.appliedDate;
      if (on < app.appliedDate)
        throw new BusinessRuleException(
          'application.date',
          'Undo cannot be dated before the original',
        );
      const source = await this.loadSource(manager, app, true);
      if (source && source.doc.status !== 'posted')
        throw new BusinessRuleException(
          'application.source_void',
          'The payment or credit note is void',
        );
      let undoJournalId: string;
      if (app.sourceKind === 'write_off' || app.targetKind === 'refund') {
        const reversal = await this.journals.reverseIn(
          manager,
          organisationId,
          app.journalId!,
          { reason: app.targetKind === 'refund' ? 'Refund undone' : 'Write-off undone', date: on },
          actor,
        );
        undoJournalId = reversal.id;
      } else {
        const invoice = await this.lockInvoice(manager, organisationId, app.invoiceId!);
        const credit = await this.creditSource(manager, source!);
        const receivable = await this.openItemAccount(
          manager,
          invoice.journalId!,
          'invoice',
          invoice.id,
        );
        const journal = await this.journals.postNew(
          manager,
          organisationId,
          {
            entityId: app.entityId,
            journalDate: on,
            narration: `${sourceNo(source!)} taken off ${invoice.invoiceNo}`,
            referenceNo: sourceNo(source!),
            type: JournalType.Journal,
            sourceKind: sourceJournalKind(source!),
            sourceId: source!.doc.id,
            lines: unapplyJournalLines(credit, app.customerId, receivable, {
              invoiceId: invoice.id,
              amountPaise: app.amountPaise,
            }),
          },
          actor,
          {},
        );
        undoJournalId = journal.id;
      }
      if (app.invoiceId) {
        const invoice = await this.lockInvoice(manager, organisationId, app.invoiceId);
        invoice.balancePaise += app.amountPaise;
        await manager.save(invoice);
      }
      if (source) {
        moveCredit(source, app.targetKind, -app.amountPaise);
        await manager.save(source.doc);
      }
      Object.assign(app, {
        status: 'undone',
        undoJournalId,
        undoneAt: new Date(),
        undoneBy: actor,
      });
      return (await this.views(manager, [await manager.save(app)]))[0];
    });
  }

  // ---------- used by payments and credit notes (inside their transaction) ----------

  /** Posted invoices of the customer with something left to pay, locked. */
  async openInvoices(
    manager: EntityManager,
    organisationId: string,
    entityId: string,
    customerId: string,
    onOrBefore?: string,
  ): Promise<OpenInvoice[]> {
    const qb = manager
      .getRepository(Invoice)
      .createQueryBuilder('i')
      .setLock('pessimistic_write')
      .where(
        `i.organisationId = :org AND i.entityId = :entityId AND i.customerId = :customerId
          AND i.status = 'posted' AND i.balancePaise > 0`,
        { org: organisationId, entityId, customerId },
      );
    if (onOrBefore) qb.andWhere('i.invoiceDate <= :on', { on: onOrBefore });
    const rows = await qb.getMany();
    return rows.map((i) => ({
      id: i.id,
      invoiceNo: i.invoiceNo!,
      invoiceDate: i.invoiceDate,
      dueDate: i.dueDate,
      balancePaise: i.balancePaise,
    }));
  }

  /**
   * Records allocations already booked in the payment's or credit note's own journal
   * (no journal of their own) and lowers the invoice balances.
   */
  async recordInline(
    manager: EntityManager,
    source: CreditDocument,
    allocations: Allocation[],
    date: string,
    actor: string,
  ): Promise<void> {
    for (const a of allocations) {
      await manager.save(
        manager.create(ReceivableApplication, {
          organisationId: source.doc.organisationId,
          entityId: source.doc.entityId,
          customerId: source.doc.customerId,
          sourceKind: source.kind,
          paymentId: source.kind === 'payment' ? source.doc.id : null,
          creditNoteId: source.kind === 'credit_note' ? source.doc.id : null,
          targetKind: 'invoice',
          invoiceId: a.invoiceId,
          amountPaise: a.amountPaise,
          appliedDate: date,
          journalId: null,
          status: 'active',
          createdBy: actor,
        }),
      );
      await this.lowerInvoice(manager, source.doc.organisationId, a.invoiceId, a.amountPaise);
    }
  }

  /** Applies spare credit of a posted payment or credit note to invoices: one journal. */
  async apply(
    manager: EntityManager,
    source: CreditDocument,
    allocations: Allocation[],
    date: string | undefined,
    actor: string,
  ): Promise<void> {
    const doc = source.doc;
    if (doc.status !== 'posted')
      throw new BusinessRuleException(`${source.kind}.not_posted`, `This is ${doc.status}`);
    const on = date ?? todayInIndia();
    const open = await this.openInvoices(manager, doc.organisationId, doc.entityId, doc.customerId);
    const problems = checkAllocations(allocations, open, spare(source));
    if (on < docDate(source)) problems.push(`The date cannot be before ${sourceNo(source)}`);
    for (const a of allocations) {
      const inv = open.find((i) => i.id === a.invoiceId);
      if (inv && on < inv.invoiceDate)
        problems.push(`${inv.invoiceNo}: the date cannot be before the invoice`);
    }
    if (problems.length) throw new BusinessRulesException(`${source.kind}.apply`, problems);

    const credit = await this.creditSource(manager, source);
    const lines: PostingLine[] = [];
    for (const a of allocations) {
      const invoice = await this.lockInvoice(manager, doc.organisationId, a.invoiceId);
      const receivable = await this.openItemAccount(
        manager,
        invoice.journalId!,
        'invoice',
        invoice.id,
      );
      lines.push(...applyJournalLines(credit, doc.customerId, receivable, a));
    }
    const journal = await this.journals.postNew(
      manager,
      doc.organisationId,
      {
        entityId: doc.entityId,
        journalDate: on,
        narration: `${sourceNo(source)} applied to ${allocations
          .map((a) => open.find((i) => i.id === a.invoiceId)!.invoiceNo)
          .join(', ')}`,
        referenceNo: sourceNo(source),
        type: JournalType.Journal,
        sourceKind: sourceJournalKind(source),
        sourceId: doc.id,
        lines,
      },
      actor,
      {},
    );
    for (const a of allocations) {
      await manager.save(
        manager.create(ReceivableApplication, {
          organisationId: doc.organisationId,
          entityId: doc.entityId,
          customerId: doc.customerId,
          sourceKind: source.kind,
          paymentId: source.kind === 'payment' ? doc.id : null,
          creditNoteId: source.kind === 'credit_note' ? doc.id : null,
          targetKind: 'invoice',
          invoiceId: a.invoiceId,
          amountPaise: a.amountPaise,
          appliedDate: on,
          journalId: journal.id,
          status: 'active',
          createdBy: actor,
        }),
      );
      await this.lowerInvoice(manager, doc.organisationId, a.invoiceId, a.amountPaise);
      moveCredit(source, 'invoice', a.amountPaise);
    }
    await manager.save(doc);
  }

  /** Pays spare credit back to the customer from a bank or cash account. */
  async refund(
    manager: EntityManager,
    source: CreditDocument,
    dto: RefundDto,
    actor: string,
  ): Promise<void> {
    const doc = source.doc;
    if (doc.status !== 'posted')
      throw new BusinessRuleException(`${source.kind}.not_posted`, `This is ${doc.status}`);
    const problems: string[] = [];
    if (dto.amountPaise > spare(source))
      problems.push(
        `₹${(dto.amountPaise / 100).toFixed(2)} is more than the ₹${(spare(source) / 100).toFixed(2)} left to refund`,
      );
    if (dto.date < docDate(source))
      problems.push(`The refund cannot be dated before ${sourceNo(source)}`);
    const account = await this.moneyAccount(
      manager,
      doc.organisationId,
      doc.entityId,
      dto.accountId,
    );
    if (typeof account === 'string') problems.push(account);
    if (problems.length) throw new BusinessRulesException(`${source.kind}.refund`, problems);

    const credit = await this.creditSource(manager, source);
    const journal = await this.journals.postNew(
      manager,
      doc.organisationId,
      {
        entityId: doc.entityId,
        journalDate: dto.date,
        narration: `Refund of ${sourceNo(source)}${dto.note ? `: ${dto.note}` : ''}`,
        referenceNo: dto.referenceNo ?? sourceNo(source),
        type: JournalType.Payment,
        sourceKind: sourceJournalKind(source),
        sourceId: doc.id,
        lines: refundJournalLines(credit, doc.customerId, dto.accountId, dto.amountPaise),
      },
      actor,
      {},
    );
    await manager.save(
      manager.create(ReceivableApplication, {
        organisationId: doc.organisationId,
        entityId: doc.entityId,
        customerId: doc.customerId,
        sourceKind: source.kind,
        paymentId: source.kind === 'payment' ? doc.id : null,
        creditNoteId: source.kind === 'credit_note' ? doc.id : null,
        targetKind: 'refund',
        amountPaise: dto.amountPaise,
        appliedDate: dto.date,
        refundAccountId: dto.accountId,
        refundMode: dto.mode as PaymentMode,
        referenceNo: dto.referenceNo ?? null,
        note: dto.note ?? null,
        journalId: journal.id,
        status: 'active',
        createdBy: actor,
      }),
    );
    moveCredit(source, 'refund', dto.amountPaise);
    await manager.save(doc);
  }

  /**
   * Voids a payment or credit note: refused while a refund stands; otherwise its own journal
   * and every later apply/undo journal are reversed (they net to nothing) and the invoices are
   * owed again.
   */
  async voidSource(
    manager: EntityManager,
    source: CreditDocument,
    reason: string,
    actor: string,
  ): Promise<void> {
    const doc = source.doc;
    const apps = await this.applicationsOf(manager, source);
    if (apps.some((a) => a.status === 'active' && a.targetKind === 'refund'))
      throw new BusinessRuleException(
        `${source.kind}.refunded`,
        'Part of this was refunded; undo the refund first',
      );
    const journalIds = new Set<string>();
    for (const a of apps) {
      if (a.targetKind === 'refund') continue; // undone refunds are already reversed
      if (a.journalId) journalIds.add(a.journalId);
      if (a.undoJournalId) journalIds.add(a.undoJournalId);
    }
    const label = `${sourceNo(source)} voided: ${reason}`;
    for (const id of journalIds)
      await this.journals.reverseIn(manager, doc.organisationId, id, { reason: label }, actor);
    await this.journals.reverseIn(
      manager,
      doc.organisationId,
      doc.journalId!,
      { reason: label, date: docDate(source) },
      actor,
    );
    for (const a of apps.filter((x) => x.status === 'active')) {
      const invoice = await this.lockInvoice(manager, doc.organisationId, a.invoiceId!);
      invoice.balancePaise += a.amountPaise;
      if (a.fcAmountPaise) invoice.fcBalancePaise = (invoice.fcBalancePaise ?? 0) + a.fcAmountPaise;
      await manager.save(invoice);
      Object.assign(a, { status: 'undone', undoneAt: new Date(), undoneBy: actor });
      await manager.save(a);
    }
  }

  async applicationsOf(
    manager: EntityManager,
    source: CreditDocument,
  ): Promise<ReceivableApplication[]> {
    return manager.find(ReceivableApplication, {
      where: {
        organisationId: source.doc.organisationId,
        ...(source.kind === 'payment'
          ? { paymentId: source.doc.id }
          : { creditNoteId: source.doc.id }),
      },
      order: { createdAt: 'ASC' },
    });
  }

  async applicationsOfInvoice(
    manager: EntityManager,
    organisationId: string,
    invoiceId: string,
  ): Promise<ApplicationView[]> {
    const apps = await manager.find(ReceivableApplication, {
      where: { organisationId, invoiceId },
      order: { createdAt: 'ASC' },
    });
    return this.views(manager, apps);
  }

  /** Adds document and journal numbers for display. */
  async views(manager: EntityManager, apps: ReceivableApplication[]): Promise<ApplicationView[]> {
    if (!apps.length) return [];
    const rows: Array<{
      id: string;
      source_no: string | null;
      invoice_no: string | null;
      journal_no: string | null;
    }> = await manager.query(
      `SELECT a.id, COALESCE(p.payment_no, c.credit_note_no) AS source_no, i.invoice_no,
                j.journal_no
           FROM books.receivable_applications a
           LEFT JOIN books.payments_received p ON p.id = a.payment_id
           LEFT JOIN books.credit_notes c ON c.id = a.credit_note_id
           LEFT JOIN books.invoices i ON i.id = a.invoice_id
           LEFT JOIN books.journals j ON j.id = COALESCE(a.journal_id, p.journal_id, c.journal_id)
          WHERE a.id = ANY($1)`,
      [apps.map((a) => a.id)],
    );
    const byId = new Map(rows.map((r) => [r.id, r]));
    return apps.map((a) => ({
      ...a,
      sourceNo: byId.get(a.id)?.source_no ?? null,
      invoiceNo: byId.get(a.id)?.invoice_no ?? null,
      journalNo: byId.get(a.id)?.journal_no ?? null,
    }));
  }

  /** A bank or cash account of the company, or the problem with it. */
  async moneyAccount(
    manager: EntityManager,
    organisationId: string,
    entityId: string,
    accountId: string,
  ): Promise<Account | string> {
    const account = await manager.findOne(Account, { where: { id: accountId, organisationId } });
    if (!account || account.entityId !== entityId) return 'Account not found in this company';
    if (!account.isActive) return `Account ${account.code} is inactive`;
    if (
      !account.isBank &&
      account.accountType !== AccountType.Bank &&
      account.accountType !== AccountType.Cash
    )
      return `${account.code} ${account.name} is not a bank or cash account`;
    return account;
  }

  /** The account holding an open item, read from the journal that opened it. */
  async openItemAccount(
    manager: EntityManager,
    journalId: string,
    kind: string,
    id: string,
  ): Promise<string> {
    const [row] = await manager.query(
      `SELECT account_id FROM books.journal_lines
        WHERE journal_id = $1 AND sub_ledger_kind = $2 AND sub_ledger_id = $3 LIMIT 1`,
      [journalId, kind, id],
    );
    if (!row)
      throw new BusinessRuleException('receivable.open_item', `No open item for ${kind} ${id}`);
    return row.account_id;
  }

  async systemAccount(
    manager: EntityManager,
    doc: { organisationId: string; entityId: string },
    key: string,
    name: string,
  ): Promise<string> {
    const account = await this.accounts.resolve(manager, doc.organisationId, doc.entityId, key);
    if (!account)
      throw new BusinessRuleException('receivable.account', `No ${name} account in the chart`);
    return account.id;
  }

  async customer(
    manager: EntityManager,
    organisationId: string,
    entityId: string,
    customerId: string,
  ): Promise<Contact> {
    const customer = await manager.findOne(Contact, {
      where: { id: customerId, organisationId },
    });
    if (!customer || customer.entityId !== entityId)
      throw new BusinessRuleException('receivable.customer', 'Customer not found in this company');
    return customer;
  }

  // ---------- internals ----------

  /** Where a document's spare credit sits: advances for payments, the receivable for credit notes. */
  private async creditSource(
    manager: EntityManager,
    source: CreditDocument,
  ): Promise<CreditSource> {
    const doc = source.doc;
    if (source.kind === 'credit_note')
      return {
        kind: 'credit_note',
        id: doc.id,
        accountId: await this.receivableOfCreditNote(manager, source.doc),
      };
    const [row] = await manager.query(
      `SELECT account_id FROM books.journal_lines
        WHERE journal_id = $1 AND sub_ledger_kind = 'payment' AND sub_ledger_id = $2 LIMIT 1`,
      [doc.journalId, doc.id],
    );
    return {
      kind: 'payment',
      id: doc.id,
      accountId:
        row?.account_id ??
        (await this.systemAccount(manager, doc, 'customer_advances', 'Customer advances')),
    };
  }

  private async receivableOfCreditNote(manager: EntityManager, note: CreditNote): Promise<string> {
    const [row] = await manager.query(
      `SELECT account_id FROM books.journal_lines
        WHERE journal_id = $1 AND sub_ledger_kind IN ('credit_note', 'invoice') AND credit_paise > 0
        ORDER BY sub_ledger_kind LIMIT 1`,
      [note.journalId],
    );
    return row.account_id;
  }

  private async loadSource(
    manager: EntityManager,
    app: ReceivableApplication,
    lock: boolean,
  ): Promise<CreditDocument | null> {
    const options = lock ? { lock: { mode: 'pessimistic_write' as const } } : {};
    if (app.paymentId)
      return {
        kind: 'payment',
        doc: await manager.findOneOrFail(PaymentReceived, {
          where: { id: app.paymentId, organisationId: app.organisationId },
          ...options,
        }),
      };
    if (app.creditNoteId)
      return {
        kind: 'credit_note',
        doc: await manager.findOneOrFail(CreditNote, {
          where: { id: app.creditNoteId, organisationId: app.organisationId },
          ...options,
        }),
      };
    return null;
  }

  private async lockInvoice(
    manager: EntityManager,
    organisationId: string,
    id: string,
  ): Promise<Invoice> {
    const invoice = await manager
      .getRepository(Invoice)
      .createQueryBuilder('i')
      .setLock('pessimistic_write')
      .where('i.id = :id AND i.organisationId = :org', { id, org: organisationId })
      .getOne();
    if (!invoice) throw new NotFoundException(`Invoice ${id} not found`);
    return invoice;
  }

  private async lowerInvoice(
    manager: EntityManager,
    organisationId: string,
    invoiceId: string,
    amountPaise: number,
  ): Promise<void> {
    const invoice = await this.lockInvoice(manager, organisationId, invoiceId);
    if (amountPaise > invoice.balancePaise)
      throw new BusinessRuleException(
        'receivable.over_applied',
        `${invoice.invoiceNo} has only ₹${(invoice.balancePaise / 100).toFixed(2)} left`,
      );
    invoice.balancePaise -= amountPaise;
    await manager.save(invoice);
  }

  private run<T>(organisationId: string, work: (manager: EntityManager) => Promise<T>): Promise<T> {
    return this.orgContext.run(organisationId, work).catch((error) => {
      throw mapLedgerError(error);
    });
  }
}

/** Spare credit of a payment or credit note. */
export function spare(source: CreditDocument): number {
  return source.kind === 'payment' ? source.doc.unappliedPaise : source.doc.balancePaise;
}

function docDate(source: CreditDocument): string {
  return source.kind === 'payment' ? source.doc.paymentDate : source.doc.creditNoteDate;
}

function sourceNo(source: CreditDocument): string {
  return (source.kind === 'payment' ? source.doc.paymentNo : source.doc.creditNoteNo) ?? '';
}

function sourceJournalKind(source: CreditDocument): JournalSource {
  return source.kind === 'payment' ? JournalSource.Receipt : JournalSource.CreditNote;
}

/** Moves `amount` of a document's spare credit to invoices or refunds (negative: back). */
function moveCredit(source: CreditDocument, target: 'invoice' | 'refund', amount: number): void {
  const doc = source.doc;
  if (target === 'invoice') doc.appliedPaise += amount;
  else doc.refundedPaise += amount;
  if (source.kind === 'payment') source.doc.unappliedPaise -= amount;
  else source.doc.balancePaise -= amount;
}
