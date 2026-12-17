import { Injectable, NotFoundException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { BusinessRuleException, BusinessRulesException } from '../common/books-errors';
import { OrgContext } from '../common/org-context.service';
import { Contact } from '../contacts/contacts.entities';
import { PostingLine } from '../invoices/invoice-rules';
import { AccountsService } from '../ledger/accounts.service';
import { JournalSource, JournalType } from '../ledger/entities/ledger.enums';
import { JournalsService, mapLedgerError } from '../ledger/journals.service';
import { ReceivablesService } from '../receivables/receivables.service';
import { todayInIndia } from '../tax/tax-rates.service';
import { VendorRefundDto } from './purchases.dto';
import { Bill, PayableApplication, PaymentMade, VendorCredit } from './purchases.entities';
import {
  PayableCreditSource,
  payableApplyJournalLines,
  payableUnapplyJournalLines,
  rupees,
  vendorRefundJournalLines,
} from './purchase-rules';

/** A vendor payment or vendor credit whose spare credit can be used. */
export type PayableDocument =
  { kind: 'payment'; doc: PaymentMade } | { kind: 'vendor_credit'; doc: VendorCredit };

export interface OpenBill {
  id: string;
  billNo: string;
  billDate: string;
  dueDate: string;
  balancePaise: number;
}

export interface PayableApplicationView extends PayableApplication {
  /** Payment or vendor credit number. */
  sourceNo: string | null;
  billNo: string | null;
  journalNo: string | null;
}

export interface VendorCredits {
  payments: Array<Pick<PaymentMade, 'id' | 'paymentNo' | 'paymentDate' | 'unappliedPaise'>>;
  vendorCredits: Array<Pick<VendorCredit, 'id' | 'creditNo' | 'creditDate' | 'balancePaise'>>;
  totalPaise: number;
}

/**
 * The payable side of money and credits (Zoho: payments made and vendor credits applied to
 * bills): which bills a payment or vendor credit settles, refunds from vendors, undo, void.
 * Every move is a journal on the open items of the bill, payment or vendor credit, and the
 * balances on those documents change in the same transaction — as receivables (B3c).
 */
@Injectable()
export class PayablesService {
  constructor(
    private readonly orgContext: OrgContext,
    private readonly journals: JournalsService,
    private readonly receivables: ReceivablesService,
    private readonly accounts: AccountsService,
  ) {}

  credits(organisationId: string, entityId: string, vendorId: string): Promise<VendorCredits> {
    return this.run(organisationId, async (manager) => {
      const payments = await manager
        .getRepository(PaymentMade)
        .createQueryBuilder('p')
        .select(['p.id', 'p.paymentNo', 'p.paymentDate', 'p.unappliedPaise'])
        .where(
          `p.organisationId = :org AND p.entityId = :entityId AND p.vendorId = :vendorId
            AND p.status = 'posted' AND p.unappliedPaise > 0`,
          { org: organisationId, entityId, vendorId },
        )
        .orderBy('p.paymentDate')
        .getMany();
      const vendorCredits = await manager
        .getRepository(VendorCredit)
        .createQueryBuilder('c')
        .select(['c.id', 'c.creditNo', 'c.creditDate', 'c.balancePaise'])
        .where(
          `c.organisationId = :org AND c.entityId = :entityId AND c.vendorId = :vendorId
            AND c.status = 'posted' AND c.balancePaise > 0`,
          { org: organisationId, entityId, vendorId },
        )
        .orderBy('c.creditDate')
        .getMany();
      const totalPaise =
        payments.reduce((a, p) => a + p.unappliedPaise, 0) +
        vendorCredits.reduce((a, c) => a + c.balancePaise, 0);
      return { payments, vendorCredits, totalPaise };
    });
  }

  /** Takes one application back: the bill is owed again; a vendor refund is reversed. */
  undo(
    organisationId: string,
    applicationId: string,
    date: string | undefined,
    actor: string,
  ): Promise<PayableApplicationView> {
    return this.run(organisationId, async (manager) => {
      const app = await manager
        .getRepository(PayableApplication)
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
      const source = await this.loadSource(manager, app);
      if (source.doc.status !== 'posted')
        throw new BusinessRuleException(
          'application.source_void',
          'The payment or vendor credit is void',
        );
      let undoJournalId: string;
      if (app.targetKind === 'refund') {
        const reversal = await this.journals.reverseIn(
          manager,
          organisationId,
          app.journalId!,
          { reason: 'Vendor refund undone', date: on },
          actor,
        );
        undoJournalId = reversal.id;
      } else {
        const bill = await this.lockBill(manager, organisationId, app.billId!);
        const credit = await this.creditSource(manager, source);
        const payable = await this.billPayableAccount(manager, bill);
        const journal = await this.journals.postNew(
          manager,
          organisationId,
          {
            entityId: app.entityId,
            journalDate: on,
            narration: `${sourceNo(source)} taken off bill ${bill.billNo}`,
            referenceNo: sourceNo(source),
            type: JournalType.Journal,
            sourceKind: sourceJournalKind(source),
            sourceId: source.doc.id,
            lines: payableUnapplyJournalLines(credit, app.vendorId, payable, {
              billId: bill.id,
              amountPaise: app.amountPaise,
            }),
          },
          actor,
          {},
        );
        undoJournalId = journal.id;
        bill.balancePaise += app.amountPaise;
        bill.appliedPaise -= app.amountPaise;
        await manager.save(bill);
      }
      moveCredit(source, app.targetKind, -app.amountPaise);
      await manager.save(source.doc);
      Object.assign(app, {
        status: 'undone',
        undoJournalId,
        undoneAt: new Date(),
        undoneBy: actor,
      });
      return (await this.views(manager, [await manager.save(app)]))[0];
    });
  }

  // ---------- used by bills, payments and vendor credits (inside their transaction) ----------

  /** Posted bills of the vendor with something left to pay, locked. */
  async openBills(
    manager: EntityManager,
    organisationId: string,
    entityId: string,
    vendorId: string,
  ): Promise<OpenBill[]> {
    const rows = await manager
      .getRepository(Bill)
      .createQueryBuilder('b')
      .setLock('pessimistic_write')
      .where(
        `b.organisationId = :org AND b.entityId = :entityId AND b.vendorId = :vendorId
          AND b.status = 'posted' AND b.balancePaise > 0`,
        { org: organisationId, entityId, vendorId },
      )
      .getMany();
    return rows.map((b) => ({
      id: b.id,
      billNo: b.billNo,
      billDate: b.billDate,
      dueDate: b.dueDate,
      balancePaise: b.balancePaise,
    }));
  }

  /** Allocations booked inside the payment's or credit's own journal: rows and bill balances. */
  async recordInline(
    manager: EntityManager,
    source: PayableDocument,
    allocations: Array<{ billId: string; amountPaise: number }>,
    date: string,
    actor: string,
  ): Promise<void> {
    for (const a of allocations) {
      await manager.save(this.newApplication(manager, source, 'bill', a, date, null, actor));
      await this.lowerBill(manager, source.doc.organisationId, a.billId, a.amountPaise);
    }
  }

  /** Applies spare credit of a posted payment or vendor credit to bills: one journal. */
  async apply(
    manager: EntityManager,
    source: PayableDocument,
    allocations: Array<{ billId: string; amountPaise: number }>,
    date: string | undefined,
    actor: string,
  ): Promise<void> {
    const doc = source.doc;
    if (doc.status !== 'posted')
      throw new BusinessRuleException(`${source.kind}.not_posted`, `This is ${doc.status}`);
    const on = date ?? todayInIndia();
    const open = await this.openBills(manager, doc.organisationId, doc.entityId, doc.vendorId);
    const problems = checkBillAllocations(allocations, open, spare(source));
    if (on < docDate(source)) problems.push(`The date cannot be before ${sourceNo(source)}`);
    for (const a of allocations) {
      const bill = open.find((b) => b.id === a.billId);
      if (bill && on < bill.billDate)
        problems.push(`Bill ${bill.billNo}: the date cannot be before the bill`);
    }
    if (problems.length) throw new BusinessRulesException(`${source.kind}.apply`, problems);

    const credit = await this.creditSource(manager, source);
    const lines: PostingLine[] = [];
    for (const a of allocations) {
      const bill = await this.lockBill(manager, doc.organisationId, a.billId);
      lines.push(
        ...payableApplyJournalLines(
          credit,
          doc.vendorId,
          await this.billPayableAccount(manager, bill),
          a,
        ),
      );
    }
    const journal = await this.journals.postNew(
      manager,
      doc.organisationId,
      {
        entityId: doc.entityId,
        journalDate: on,
        narration: `${sourceNo(source)} applied to bills ${allocations
          .map((a) => open.find((b) => b.id === a.billId)!.billNo)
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
      await manager.save(this.newApplication(manager, source, 'bill', a, on, journal.id, actor));
      await this.lowerBill(manager, doc.organisationId, a.billId, a.amountPaise);
      moveCredit(source, 'bill', a.amountPaise);
    }
    await manager.save(doc);
  }

  /** The vendor pays spare credit back to us, into a bank or cash account. */
  async refund(
    manager: EntityManager,
    source: PayableDocument,
    dto: VendorRefundDto,
    actor: string,
  ): Promise<void> {
    const doc = source.doc;
    if (doc.status !== 'posted')
      throw new BusinessRuleException(`${source.kind}.not_posted`, `This is ${doc.status}`);
    const problems: string[] = [];
    if (dto.amountPaise > spare(source))
      problems.push(
        `₹${rupees(dto.amountPaise)} is more than the ₹${rupees(spare(source))} left to refund`,
      );
    if (dto.date < docDate(source))
      problems.push(`The refund cannot be dated before ${sourceNo(source)}`);
    const account = await this.receivables.moneyAccount(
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
        narration: `Refund from vendor of ${sourceNo(source)}${dto.note ? `: ${dto.note}` : ''}`,
        referenceNo: dto.referenceNo ?? sourceNo(source),
        type: JournalType.Receipt,
        sourceKind: sourceJournalKind(source),
        sourceId: doc.id,
        lines: vendorRefundJournalLines(credit, doc.vendorId, dto.accountId, dto.amountPaise),
      },
      actor,
      {},
    );
    const app = this.newApplication(
      manager,
      source,
      'refund',
      { amountPaise: dto.amountPaise },
      dto.date,
      journal.id,
      actor,
    );
    Object.assign(app, {
      refundAccountId: dto.accountId,
      refundMode: dto.mode,
      referenceNo: dto.referenceNo ?? null,
      note: dto.note ?? null,
    });
    await manager.save(app);
    moveCredit(source, 'refund', dto.amountPaise);
    await manager.save(doc);
  }

  /**
   * Voids a payment or vendor credit: refused while a vendor refund stands; otherwise its own
   * journal and every later apply/undo journal are reversed and the bills are owed again.
   */
  async voidSource(
    manager: EntityManager,
    source: PayableDocument,
    reason: string,
    actor: string,
  ): Promise<void> {
    const doc = source.doc;
    const apps = await this.applicationsOf(manager, source);
    if (apps.some((a) => a.status === 'active' && a.targetKind === 'refund'))
      throw new BusinessRuleException(
        `${source.kind}.refunded`,
        'Part of this was refunded by the vendor; undo the refund first',
      );
    const journalIds = new Set<string>();
    for (const a of apps) {
      if (a.targetKind === 'refund') continue;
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
      const bill = await this.lockBill(manager, doc.organisationId, a.billId!);
      bill.balancePaise += a.amountPaise;
      bill.appliedPaise -= a.amountPaise;
      if (a.fcAmountPaise) bill.fcBalancePaise = (bill.fcBalancePaise ?? 0) + a.fcAmountPaise;
      await manager.save(bill);
      Object.assign(a, { status: 'undone', undoneAt: new Date(), undoneBy: actor });
      await manager.save(a);
    }
  }

  applicationsOf(manager: EntityManager, source: PayableDocument): Promise<PayableApplication[]> {
    return manager.find(PayableApplication, {
      where: {
        organisationId: source.doc.organisationId,
        ...(source.kind === 'payment'
          ? { paymentId: source.doc.id }
          : { vendorCreditId: source.doc.id }),
      },
      order: { createdAt: 'ASC' },
    });
  }

  async applicationsOfBill(
    manager: EntityManager,
    organisationId: string,
    billId: string,
  ): Promise<PayableApplicationView[]> {
    const apps = await manager.find(PayableApplication, {
      where: { organisationId, billId },
      order: { createdAt: 'ASC' },
    });
    return this.views(manager, apps);
  }

  async views(
    manager: EntityManager,
    apps: PayableApplication[],
  ): Promise<PayableApplicationView[]> {
    if (!apps.length) return [];
    const rows: Array<{
      id: string;
      source_no: string | null;
      bill_no: string | null;
      journal_no: string | null;
    }> = await manager.query(
      `SELECT a.id, COALESCE(p.payment_no, c.credit_no) AS source_no, b.bill_no, j.journal_no
           FROM books.payable_applications a
           LEFT JOIN books.payments_made p ON p.id = a.payment_id
           LEFT JOIN books.vendor_credits c ON c.id = a.vendor_credit_id
           LEFT JOIN books.bills b ON b.id = a.bill_id
           LEFT JOIN books.journals j ON j.id = COALESCE(a.journal_id, p.journal_id, c.journal_id)
          WHERE a.id = ANY($1)`,
      [apps.map((a) => a.id)],
    );
    const byId = new Map(rows.map((r) => [r.id, r]));
    return apps.map((a) => ({
      ...a,
      sourceNo: byId.get(a.id)?.source_no ?? null,
      billNo: byId.get(a.id)?.bill_no ?? null,
      journalNo: byId.get(a.id)?.journal_no ?? null,
    }));
  }

  async vendor(
    manager: EntityManager,
    organisationId: string,
    entityId: string,
    vendorId: string,
  ): Promise<Contact> {
    const vendor = await manager.findOne(Contact, { where: { id: vendorId, organisationId } });
    if (!vendor || vendor.entityId !== entityId)
      throw new BusinessRuleException('payable.vendor', 'Vendor not found in this company');
    if (!vendor.isVendor)
      throw new BusinessRuleException(
        'payable.vendor',
        `${vendor.displayName} is not marked as a vendor`,
      );
    return vendor;
  }

  /** The payable account of a bill, read from the journal that opened its open item. */
  async billPayableAccount(manager: EntityManager, bill: Bill): Promise<string> {
    return this.receivables.openItemAccount(manager, bill.journalId!, 'bill', bill.id);
  }

  async lockBill(manager: EntityManager, organisationId: string, id: string): Promise<Bill> {
    const bill = await manager
      .getRepository(Bill)
      .createQueryBuilder('b')
      .setLock('pessimistic_write')
      .where('b.id = :id AND b.organisationId = :org', { id, org: organisationId })
      .getOne();
    if (!bill) throw new NotFoundException(`Bill ${id} not found`);
    return bill;
  }

  // ---------- internals ----------

  private newApplication(
    manager: EntityManager,
    source: PayableDocument,
    target: 'bill' | 'refund',
    a: { billId?: string; amountPaise: number },
    date: string,
    journalId: string | null,
    actor: string,
  ): PayableApplication {
    const doc = source.doc;
    return manager.create(PayableApplication, {
      organisationId: doc.organisationId,
      entityId: doc.entityId,
      vendorId: doc.vendorId,
      sourceKind: source.kind,
      paymentId: source.kind === 'payment' ? doc.id : null,
      vendorCreditId: source.kind === 'vendor_credit' ? doc.id : null,
      targetKind: target,
      billId: a.billId ?? null,
      amountPaise: a.amountPaise,
      appliedDate: date,
      journalId,
      status: 'active',
      createdBy: actor,
    });
  }

  /** Where spare credit sits: Vendor advances for payments, Accounts payable for vendor credits. */
  private async creditSource(
    manager: EntityManager,
    source: PayableDocument,
  ): Promise<PayableCreditSource> {
    const kind = source.kind === 'payment' ? 'payment_made' : 'vendor_credit';
    const [row] = await manager.query(
      `SELECT account_id FROM books.journal_lines
        WHERE journal_id = $1 AND sub_ledger_kind = $2 AND sub_ledger_id = $3 LIMIT 1`,
      [source.doc.journalId, kind, source.doc.id],
    );
    if (row) return { kind, id: source.doc.id, accountId: row.account_id };
    // Everything went onto bills when it was posted, so there is no open item yet.
    if (source.kind === 'payment') {
      const advances = await this.accounts.resolve(
        manager,
        source.doc.organisationId,
        source.doc.entityId,
        'vendor_advances',
      );
      if (!advances)
        throw new BusinessRuleException(
          'payable.account',
          'No Vendor advances account in the chart',
        );
      return { kind, id: source.doc.id, accountId: advances.id };
    }
    const [billLine] = await manager.query(
      `SELECT account_id FROM books.journal_lines
        WHERE journal_id = $1 AND sub_ledger_kind = 'bill' LIMIT 1`,
      [source.doc.journalId],
    );
    return { kind, id: source.doc.id, accountId: billLine.account_id };
  }

  private async loadSource(
    manager: EntityManager,
    app: PayableApplication,
  ): Promise<PayableDocument> {
    const lock = { lock: { mode: 'pessimistic_write' as const } };
    if (app.paymentId)
      return {
        kind: 'payment',
        doc: await manager.findOneOrFail(PaymentMade, {
          where: { id: app.paymentId, organisationId: app.organisationId },
          ...lock,
        }),
      };
    return {
      kind: 'vendor_credit',
      doc: await manager.findOneOrFail(VendorCredit, {
        where: { id: app.vendorCreditId!, organisationId: app.organisationId },
        ...lock,
      }),
    };
  }

  private async lowerBill(
    manager: EntityManager,
    organisationId: string,
    billId: string,
    amountPaise: number,
  ): Promise<void> {
    const bill = await this.lockBill(manager, organisationId, billId);
    if (amountPaise > bill.balancePaise)
      throw new BusinessRuleException(
        'payable.over_applied',
        `Bill ${bill.billNo} has only ₹${rupees(bill.balancePaise)} left`,
      );
    bill.balancePaise -= amountPaise;
    bill.appliedPaise += amountPaise;
    await manager.save(bill);
  }

  private run<T>(organisationId: string, work: (manager: EntityManager) => Promise<T>): Promise<T> {
    return this.orgContext.run(organisationId, work).catch((error) => {
      throw mapLedgerError(error);
    });
  }
}

/** Bills oldest due first (then date, number): what "pay oldest first" means. */
export function autoAllocateBills(
  bills: OpenBill[],
  amountPaise: number,
): Array<{ billId: string; amountPaise: number }> {
  const sorted = [...bills].sort(
    (a, b) =>
      a.dueDate.localeCompare(b.dueDate) ||
      a.billDate.localeCompare(b.billDate) ||
      a.billNo.localeCompare(b.billNo),
  );
  const out: Array<{ billId: string; amountPaise: number }> = [];
  let left = amountPaise;
  for (const b of sorted) {
    if (left <= 0) break;
    const take = Math.min(left, b.balancePaise);
    if (take > 0) out.push({ billId: b.id, amountPaise: take });
    left -= take;
  }
  return out;
}

/** Every problem with allocations typed by the user (empty when fine). */
export function checkBillAllocations(
  allocations: Array<{ billId: string; amountPaise: number }>,
  bills: OpenBill[],
  availablePaise: number,
): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  let total = 0;
  for (const a of allocations) {
    const bill = bills.find((b) => b.id === a.billId);
    if (!bill) {
      problems.push(`Bill ${a.billId} is not an open bill of this vendor`);
      continue;
    }
    if (seen.has(a.billId)) problems.push(`Bill ${bill.billNo} is listed twice`);
    seen.add(a.billId);
    if (!Number.isInteger(a.amountPaise) || a.amountPaise <= 0)
      problems.push(`Bill ${bill.billNo}: amount must be above zero`);
    else if (a.amountPaise > bill.balancePaise)
      problems.push(
        `Bill ${bill.billNo}: ₹${rupees(a.amountPaise)} is more than its balance of ₹${rupees(bill.balancePaise)}`,
      );
    total += Math.max(0, a.amountPaise);
  }
  if (total > availablePaise)
    problems.push(
      `Applying ₹${rupees(total)} is more than the ₹${rupees(availablePaise)} available`,
    );
  return problems;
}

export function spare(source: PayableDocument): number {
  return source.kind === 'payment' ? source.doc.unappliedPaise : source.doc.balancePaise;
}

function docDate(source: PayableDocument): string {
  return source.kind === 'payment' ? source.doc.paymentDate : source.doc.creditDate;
}

export function sourceNo(source: PayableDocument): string {
  return (source.kind === 'payment' ? source.doc.paymentNo : source.doc.creditNo) ?? '';
}

function sourceJournalKind(source: PayableDocument): JournalSource {
  return source.kind === 'payment' ? JournalSource.Payment : JournalSource.VendorCredit;
}

/** Moves spare credit to bills or a refund (negative: back). */
function moveCredit(source: PayableDocument, target: 'bill' | 'refund', amount: number): void {
  if (target === 'bill') source.doc.appliedPaise += amount;
  else source.doc.refundedPaise += amount;
  if (source.kind === 'payment') source.doc.unappliedPaise -= amount;
  else source.doc.balancePaise -= amount;
}
