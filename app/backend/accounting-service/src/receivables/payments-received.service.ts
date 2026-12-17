import { FxService } from '../fx/fx.service';
import { Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { EntityManager } from 'typeorm';
import { BusinessRuleException, BusinessRulesException } from '../common/books-errors';
import { OrgContext } from '../common/org-context.service';
import { Journal } from '../ledger/entities/journal.entity';
import { JournalSource, JournalType } from '../ledger/entities/ledger.enums';
import { JournalsService, mapLedgerError } from '../ledger/journals.service';
import { NumberingService } from '../ledger/numbering.service';
import { LegalEntity } from '../legal-entities/legal-entity.entity';
import { SalesBuilder } from '../sales/sales-builder';
import { autoAllocate, checkAllocations, paymentJournalLines } from './receivable-rules';
import { ApplyCreditDto, CreatePaymentDto, ListPaymentsQuery, RefundDto } from './receivables.dto';
import { PaymentReceived } from './receivables.entities';
import { ApplicationView, CreditDocument, ReceivablesService } from './receivables.service';

export interface PaymentView extends PaymentReceived {
  customerName: string;
  depositAccountName: string;
  journalNo: string | null;
  applications: ApplicationView[];
}

export interface PaymentRow extends PaymentReceived {
  customerName: string;
}

export interface PaymentPage {
  items: PaymentRow[];
  total: number;
  page: number;
  pageSize: number;
  counts: Record<'all' | 'posted' | 'void' | 'unapplied', number>;
}

/**
 * Payments received (Spec 3 §5): money from a customer, posted when saved, settling invoices
 * (picked, or oldest due first) with any excess kept as an advance. Corrected by voiding.
 */
@Injectable()
export class PaymentsReceivedService {
  constructor(
    private readonly orgContext: OrgContext,
    private readonly journals: JournalsService,
    private readonly numbering: NumberingService,
    private readonly sales: SalesBuilder,
    private readonly receivables: ReceivablesService,
    private readonly fx: FxService,
  ) {}

  list(organisationId: string, query: ListPaymentsQuery): Promise<PaymentPage> {
    return this.run(organisationId, async (manager) => {
      const page = query.page ?? 1;
      const pageSize = query.pageSize ?? 50;
      const where = ['p.organisation_id = $1', 'p.entity_id = $2'];
      const params: unknown[] = [organisationId, query.entityId];
      const add = (sql: string, value: unknown) => {
        params.push(value);
        where.push(sql.replaceAll('?', `$${params.length}`));
      };
      if (query.customerId) add('p.customer_id = ?', query.customerId);
      if (query.from) add('p.payment_date >= ?::date', query.from);
      if (query.to) add('p.payment_date <= ?::date', query.to);
      if (query.search)
        add(
          '(p.payment_no ILIKE ? OR p.reference_no ILIKE ? OR c.display_name ILIKE ?)',
          `%${query.search.replace(/[%_\\]/g, '\\$&')}%`,
        );
      const base = `FROM books.payments_received p JOIN books.contacts c ON c.id = p.customer_id WHERE ${where.join(' AND ')}`;
      const countRows: Array<{ status: 'posted' | 'void'; unapplied: boolean; n: string }> =
        await manager.query(
          `SELECT p.status, (p.status = 'posted' AND p.unapplied_paise > 0) AS unapplied,
                  count(*) AS n ${base} GROUP BY 1, 2`,
          params,
        );
      const counts = { all: 0, posted: 0, void: 0, unapplied: 0 };
      for (const r of countRows) {
        const n = Number(r.n);
        counts.all += n;
        counts[r.status] += n;
        if (r.unapplied) counts.unapplied += n;
      }
      const tab = query.status ?? 'all';
      const filter =
        tab === 'all'
          ? ''
          : tab === 'unapplied'
            ? ` AND p.status = 'posted' AND p.unapplied_paise > 0`
            : ` AND p.status = '${tab}'`;
      const rows: Array<{ id: string; name: string }> = await manager.query(
        `SELECT p.id, c.display_name AS name ${base}${filter}
          ORDER BY p.payment_date DESC, p.payment_no DESC
          LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`,
        params,
      );
      const found = rows.length
        ? await manager
            .getRepository(PaymentReceived)
            .createQueryBuilder('p')
            .where('p.id IN (:...ids)', { ids: rows.map((r) => r.id) })
            .getMany()
        : [];
      const byId = new Map(found.map((p) => [p.id, p]));
      const items = rows.map((r) => ({ ...byId.get(r.id)!, customerName: r.name }));
      return { items, total: counts[tab], page, pageSize, counts };
    });
  }

  get(organisationId: string, id: string): Promise<PaymentView> {
    return this.run(organisationId, async (manager) =>
      this.view(manager, await this.find(manager, organisationId, id)),
    );
  }

  /** Records and posts a payment; allocations default to oldest due first. */
  create(organisationId: string, dto: CreatePaymentDto, actor: string): Promise<PaymentView> {
    return this.run(organisationId, async (manager) =>
      this.view(manager, await this.createIn(manager, organisationId, dto, actor)),
    );
  }

  /** Records a payment inside the caller's transaction (banking matches use this). */
  async createIn(
    manager: EntityManager,
    organisationId: string,
    dto: CreatePaymentDto,
    actor: string,
  ): Promise<PaymentReceived> {
    const entity = await manager.findOne(LegalEntity, {
      where: { id: dto.entityId, organisationId },
    });
    if (!entity) throw new NotFoundException(`Legal entity ${dto.entityId} not found`);
    const customer = await this.receivables.customer(
      manager,
      organisationId,
      entity.id,
      dto.customerId,
    );
    if (customer.currency !== 'INR') {
      if (!customer.isCustomer)
        throw new BusinessRuleException(
          'payment.invalid',
          `${customer.displayName} is not marked as a customer`,
        );
      const deposit = await this.receivables.moneyAccount(
        manager,
        organisationId,
        entity.id,
        dto.depositAccountId,
      );
      if (typeof deposit === 'string')
        throw new BusinessRuleException('payment.invalid', `Deposit to: ${deposit}`);
      if (dto.tdsPaise)
        throw new BusinessRuleException(
          'payment.invalid',
          'TDS is not recorded on foreign payments',
        );
      return this.fx.receipt(
        manager,
        organisationId,
        customer,
        {
          entityId: entity.id,
          partyId: customer.id,
          date: dto.paymentDate,
          mode: dto.mode,
          accountId: dto.depositAccountId,
          amountPaise: dto.amountPaise,
          fcAmountPaise: dto.fcAmountPaise ?? 0,
          bankChargesPaise: dto.bankChargesPaise,
          referenceNo: dto.referenceNo,
          chequeNo: dto.chequeNo,
          chequeDate: dto.chequeDate,
          notes: dto.notes,
          allocations: (dto.allocations ?? []).map((a) => ({
            id: a.invoiceId,
            fcPaise: a.amountPaise,
          })),
        },
        actor,
      );
    }
    const problems: string[] = [];
    if (!customer.isCustomer) problems.push(`${customer.displayName} is not marked as a customer`);
    const charges = dto.bankChargesPaise ?? 0;
    const tds = dto.tdsPaise ?? 0;
    if (charges > dto.amountPaise) problems.push('Bank charges are more than the amount');
    if (dto.mode === 'cheque' && !dto.chequeNo) problems.push('Enter the cheque number');
    const deposit = await this.receivables.moneyAccount(
      manager,
      organisationId,
      entity.id,
      dto.depositAccountId,
    );
    if (typeof deposit === 'string') problems.push(`Deposit to: ${deposit}`);
    const open = await this.receivables.openInvoices(
      manager,
      organisationId,
      entity.id,
      customer.id,
      dto.paymentDate,
    );
    const credit = dto.amountPaise + tds;
    const allocations =
      dto.allocations === undefined ? autoAllocate(open, credit) : dto.allocations;
    problems.push(...checkAllocations(allocations, open, credit));
    if (problems.length) throw new BusinessRulesException('payment.invalid', problems);

    await this.numbering.seedDefaults(manager, organisationId, entity.id);
    const paymentNo = await this.numbering.allocate(
      manager,
      organisationId,
      entity.id,
      'payment_received',
      dto.paymentDate,
      entity.fyStartMonth,
    );
    const id = randomUUID();
    const applied = allocations.reduce((a, x) => a + x.amountPaise, 0);
    const doc = { organisationId, entityId: entity.id };
    const journal = await this.journals.postNew(
      manager,
      organisationId,
      {
        entityId: entity.id,
        journalDate: dto.paymentDate,
        narration: `Payment ${paymentNo} from ${customer.displayName}`,
        referenceNo: dto.referenceNo ?? dto.chequeNo ?? paymentNo,
        type: JournalType.Receipt,
        sourceKind: JournalSource.Receipt,
        sourceId: id,
        lines: paymentJournalLines({
          paymentId: id,
          customerId: customer.id,
          depositAccountId: dto.depositAccountId,
          receivableAccountId: await this.sales.receivableFor(manager, customer),
          advancesAccountId:
            credit > applied
              ? await this.receivables.systemAccount(
                  manager,
                  doc,
                  'customer_advances',
                  'Customer advances',
                )
              : null,
          bankChargesAccountId: charges
            ? await this.receivables.systemAccount(manager, doc, 'bank_charges', 'Bank charges')
            : null,
          tdsAccountId: tds
            ? await this.receivables.systemAccount(manager, doc, 'tds_receivable', 'TDS receivable')
            : null,
          amountPaise: dto.amountPaise,
          bankChargesPaise: charges,
          tdsPaise: tds,
          allocations,
        }),
      },
      actor,
      {},
    );
    // Inline allocations credit the customer's receivable; when an invoice was booked to a
    // different receivable account the open item would not clear, so refuse that case.
    await this.assertSameReceivable(
      manager,
      journal.id,
      allocations.map((a) => a.invoiceId),
    );
    const payment = await manager.save(
      manager.create(PaymentReceived, {
        id,
        organisationId,
        entityId: entity.id,
        customerId: customer.id,
        paymentNo,
        paymentDate: dto.paymentDate,
        status: 'posted',
        mode: dto.mode,
        referenceNo: dto.referenceNo ?? null,
        chequeNo: dto.chequeNo ?? null,
        chequeDate: dto.chequeDate ?? null,
        depositAccountId: dto.depositAccountId,
        amountPaise: dto.amountPaise,
        bankChargesPaise: charges,
        tdsPaise: tds,
        appliedPaise: applied,
        refundedPaise: 0,
        unappliedPaise: credit - applied,
        notes: dto.notes ?? null,
        journalId: journal.id,
        createdBy: actor,
      }),
    );
    await this.receivables.recordInline(
      manager,
      { kind: 'payment', doc: payment },
      allocations,
      dto.paymentDate,
      actor,
    );
    return payment;
  }

  apply(
    organisationId: string,
    id: string,
    dto: ApplyCreditDto,
    actor: string,
  ): Promise<PaymentView> {
    return this.withSource(organisationId, id, async (manager, source) => {
      await this.receivables.apply(manager, source, dto.allocations, dto.date, actor);
    });
  }

  refund(organisationId: string, id: string, dto: RefundDto, actor: string): Promise<PaymentView> {
    return this.withSource(organisationId, id, async (manager, source) => {
      await this.receivables.refund(manager, source, dto, actor);
    });
  }

  void(organisationId: string, id: string, reason: string, actor: string): Promise<PaymentView> {
    return this.withSource(organisationId, id, async (manager, source) => {
      if (source.doc.status !== 'posted')
        throw new BusinessRuleException('payment.void', 'This payment is already void');
      await this.receivables.voidSource(manager, source, reason, actor);
      Object.assign(source.doc, {
        status: 'void',
        appliedPaise: 0,
        refundedPaise: 0,
        unappliedPaise: 0,
        voidedAt: new Date(),
        voidedBy: actor,
        voidReason: reason,
      });
      await manager.save(source.doc);
    });
  }

  // ---------- internals ----------

  private withSource(
    organisationId: string,
    id: string,
    work: (manager: EntityManager, source: CreditDocument) => Promise<void>,
  ): Promise<PaymentView> {
    return this.run(organisationId, async (manager) => {
      const payment = await this.find(manager, organisationId, id, true);
      await work(manager, { kind: 'payment', doc: payment });
      return this.view(manager, await this.find(manager, organisationId, id));
    });
  }

  private async assertSameReceivable(
    manager: EntityManager,
    paymentJournalId: string,
    invoiceIds: string[],
  ): Promise<void> {
    if (!invoiceIds.length) return;
    const rows: Array<{ invoice_no: string }> = await manager.query(
      `SELECT i.invoice_no FROM books.invoices i
         JOIN books.journal_lines il ON il.journal_id = i.journal_id
              AND il.sub_ledger_kind = 'invoice' AND il.sub_ledger_id = i.id::text
         JOIN books.journal_lines pl ON pl.journal_id = $1
              AND pl.sub_ledger_kind = 'invoice' AND pl.sub_ledger_id = i.id::text
        WHERE i.id = ANY($2) AND il.account_id <> pl.account_id`,
      [paymentJournalId, invoiceIds],
    );
    if (rows.length)
      throw new BusinessRuleException(
        'payment.receivable_changed',
        `${rows.map((r) => r.invoice_no).join(', ')} were booked to a different receivable account; record the payment as an advance and apply it`,
      );
  }

  private async view(manager: EntityManager, payment: PaymentReceived): Promise<PaymentView> {
    const [names] = await manager.query(
      `SELECT c.display_name AS customer, a.code || ' ' || a.name AS account
         FROM books.contacts c, books.accounts a WHERE c.id = $1 AND a.id = $2`,
      [payment.customerId, payment.depositAccountId],
    );
    const journal = await manager.findOne(Journal, {
      where: { id: payment.journalId, organisationId: payment.organisationId },
    });
    const apps = await this.receivables.applicationsOf(manager, { kind: 'payment', doc: payment });
    return {
      ...payment,
      customerName: names?.customer ?? '',
      depositAccountName: names?.account ?? '',
      journalNo: journal?.journalNo ?? null,
      applications: await this.receivables.views(manager, apps),
    };
  }

  private async find(
    manager: EntityManager,
    organisationId: string,
    id: string,
    lock = false,
  ): Promise<PaymentReceived> {
    const qb = manager
      .getRepository(PaymentReceived)
      .createQueryBuilder('p')
      .where('p.id = :id AND p.organisationId = :organisationId', { id, organisationId });
    if (lock) qb.setLock('pessimistic_write');
    const payment = await qb.getOne();
    if (!payment) throw new NotFoundException(`Payment ${id} not found`);
    return payment;
  }

  private run<T>(organisationId: string, work: (manager: EntityManager) => Promise<T>): Promise<T> {
    return this.orgContext.run(organisationId, work).catch((error) => {
      throw mapLedgerError(error);
    });
  }
}
