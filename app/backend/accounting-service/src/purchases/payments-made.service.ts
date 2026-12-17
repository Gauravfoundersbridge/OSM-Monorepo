import { FxService } from '../fx/fx.service';
import { Injectable, NotFoundException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { BusinessRuleException, BusinessRulesException } from '../common/books-errors';
import { OrgContext } from '../common/org-context.service';
import { Account } from '../ledger/entities/account.entity';
import { AccountType, JournalSource, JournalType } from '../ledger/entities/ledger.enums';
import { Journal } from '../ledger/entities/journal.entity';
import { JournalsService, mapLedgerError } from '../ledger/journals.service';
import { NumberingService } from '../ledger/numbering.service';
import { LegalEntity } from '../legal-entities/legal-entity.entity';
import { vendorNames } from './bills.service';
import {
  autoAllocateBills,
  checkBillAllocations,
  PayableApplicationView,
  PayableDocument,
  PayablesService,
} from './payables.service';
import { PurchaseBuilder } from './purchase-builder';
import { paymentMadeJournalLines } from './purchase-rules';
import {
  ApplyToBillsDto,
  CreatePaymentMadeDto,
  ListPaymentsMadeQuery,
  VendorRefundDto,
} from './purchases.dto';
import { PaymentMade } from './purchases.entities';

export interface PaymentMadeView extends PaymentMade {
  vendorName: string;
  paidThroughName: string;
  journalNo: string | null;
  applications: PayableApplicationView[];
}

export interface PaymentMadePage {
  items: Array<PaymentMade & { vendorName: string }>;
  total: number;
  page: number;
  pageSize: number;
}

/**
 * Payments made to vendors (Zoho "Payments Made"). Posted when saved: pays bills (oldest due
 * first unless told which), and keeps any excess as an advance to the vendor.
 */
@Injectable()
export class PaymentsMadeService {
  constructor(
    private readonly orgContext: OrgContext,
    private readonly journals: JournalsService,
    private readonly numbering: NumberingService,
    private readonly purchases: PurchaseBuilder,
    private readonly payables: PayablesService,
    private readonly fx: FxService,
  ) {}

  list(organisationId: string, query: ListPaymentsMadeQuery): Promise<PaymentMadePage> {
    return this.run(organisationId, async (manager) => {
      const page = query.page ?? 1;
      const pageSize = query.pageSize ?? 50;
      const qb = manager
        .getRepository(PaymentMade)
        .createQueryBuilder('p')
        .where('p.organisationId = :org AND p.entityId = :entityId', {
          org: organisationId,
          entityId: query.entityId,
        });
      if (query.vendorId) qb.andWhere('p.vendorId = :vendorId', { vendorId: query.vendorId });
      const tab = query.status ?? 'all';
      if (tab === 'posted' || tab === 'void') qb.andWhere('p.status = :tab', { tab });
      if (tab === 'unapplied') qb.andWhere("p.status = 'posted' AND p.unappliedPaise > 0");
      if (query.from) qb.andWhere('p.paymentDate >= :from', { from: query.from });
      if (query.to) qb.andWhere('p.paymentDate <= :to', { to: query.to });
      if (query.search)
        qb.andWhere('(p.paymentNo ILIKE :s OR p.referenceNo ILIKE :s)', {
          s: `%${query.search.replace(/[%_\\]/g, '\\$&')}%`,
        });
      const [rows, total] = await qb
        .orderBy('p.paymentDate', 'DESC')
        .addOrderBy('p.paymentNo', 'DESC')
        .skip((page - 1) * pageSize)
        .take(pageSize)
        .getManyAndCount();
      const names = await vendorNames(
        manager,
        rows.map((r) => r.vendorId),
      );
      return {
        items: rows.map((r) => ({ ...r, vendorName: names.get(r.vendorId) ?? '' })),
        total,
        page,
        pageSize,
      };
    });
  }

  get(organisationId: string, id: string): Promise<PaymentMadeView> {
    return this.run(organisationId, async (manager) =>
      this.view(manager, await this.find(manager, organisationId, id)),
    );
  }

  create(
    organisationId: string,
    dto: CreatePaymentMadeDto,
    actor: string,
  ): Promise<PaymentMadeView> {
    return this.run(organisationId, async (manager) =>
      this.view(manager, await this.createIn(manager, organisationId, dto, actor, null)),
    );
  }

  /** Records a payment inside the caller's transaction (payment runs use this). */
  async createIn(
    manager: EntityManager,
    organisationId: string,
    dto: CreatePaymentMadeDto,
    actor: string,
    paymentRunId: string | null,
  ): Promise<PaymentMade> {
    const problems: string[] = [];
    const vendor = await this.payables.vendor(manager, organisationId, dto.entityId, dto.vendorId);
    if (vendor.currency !== 'INR') {
      const paidFrom = await this.paidThroughAccount(
        manager,
        organisationId,
        dto.entityId,
        dto.paidThroughAccountId,
      );
      if (typeof paidFrom === 'string')
        throw new BusinessRuleException('payment_made.invalid', paidFrom);
      return this.fx.payment(
        manager,
        organisationId,
        vendor,
        {
          entityId: dto.entityId,
          partyId: vendor.id,
          date: dto.paymentDate,
          mode: dto.mode,
          accountId: dto.paidThroughAccountId,
          amountPaise: dto.amountPaise,
          fcAmountPaise: dto.fcAmountPaise ?? 0,
          bankChargesPaise: dto.bankChargesPaise,
          referenceNo: dto.referenceNo,
          chequeNo: dto.chequeNo,
          notes: dto.notes,
          allocations: (dto.allocations ?? []).map((a) => ({
            id: a.billId,
            fcPaise: a.amountPaise,
          })),
        },
        actor,
        paymentRunId,
      );
    }
    const account = await this.paidThroughAccount(
      manager,
      organisationId,
      dto.entityId,
      dto.paidThroughAccountId,
    );
    if (typeof account === 'string') problems.push(account);
    if (dto.mode === 'cheque' && !dto.chequeNo) problems.push('Enter the cheque number');
    const open = await this.payables.openBills(manager, organisationId, dto.entityId, vendor.id);
    const allocations = dto.allocations ?? autoAllocateBills(open, dto.amountPaise);
    problems.push(...checkBillAllocations(allocations, open, dto.amountPaise));
    for (const a of allocations) {
      const bill = open.find((b) => b.id === a.billId);
      if (bill && dto.paymentDate < bill.billDate)
        problems.push(`Bill ${bill.billNo}: a payment cannot be dated before the bill`);
    }
    if (problems.length) throw new BusinessRulesException('payment_made.invalid', problems);

    const entity = await manager.findOneOrFail(LegalEntity, {
      where: { id: dto.entityId, organisationId },
    });
    await this.numbering.seedDefaults(manager, organisationId, dto.entityId);
    const paymentNo = await this.numbering.allocate(
      manager,
      organisationId,
      dto.entityId,
      'payment_made',
      dto.paymentDate,
      entity.fyStartMonth,
    );
    const applied = allocations.reduce((a, x) => a + x.amountPaise, 0);
    // The journal needs the payment id and the payment needs the journal: insert after posting.
    const id = (await manager.query(`SELECT gen_random_uuid() AS id`))[0].id as string;
    const payableOf = new Map<string, string>();
    for (const a of allocations) {
      const bill = await this.payables.lockBill(manager, organisationId, a.billId);
      payableOf.set(a.billId, await this.payables.billPayableAccount(manager, bill));
    }
    const journal = await this.journals.postNew(
      manager,
      organisationId,
      {
        entityId: dto.entityId,
        journalDate: dto.paymentDate,
        narration: `Payment ${paymentNo} to ${vendor.displayName}`,
        referenceNo: dto.referenceNo ?? paymentNo,
        type: JournalType.Payment,
        sourceKind: JournalSource.Payment,
        sourceId: id,
        lines: paymentMadeJournalLines({
          paymentId: id,
          vendorId: vendor.id,
          paidThroughAccountId: dto.paidThroughAccountId,
          payableAccountFor: (billId) => payableOf.get(billId)!,
          advancesAccountId:
            dto.amountPaise > applied
              ? await this.purchases.systemAccount(
                  manager,
                  { organisationId, entityId: dto.entityId },
                  'vendor_advances',
                  'Vendor advances',
                )
              : null,
          bankChargesAccountId:
            (dto.bankChargesPaise ?? 0) > 0
              ? await this.purchases.systemAccount(
                  manager,
                  { organisationId, entityId: dto.entityId },
                  'bank_charges',
                  'Bank charges',
                )
              : null,
          amountPaise: dto.amountPaise,
          bankChargesPaise: dto.bankChargesPaise ?? 0,
          allocations,
        }),
      },
      actor,
      {},
    );
    const saved = await manager.save(
      manager.create(PaymentMade, {
        id,
        organisationId,
        entityId: dto.entityId,
        vendorId: vendor.id,
        paymentNo,
        paymentDate: dto.paymentDate,
        status: 'posted',
        mode: dto.mode,
        referenceNo: dto.referenceNo ?? null,
        chequeNo: dto.chequeNo ?? null,
        paidThroughAccountId: dto.paidThroughAccountId,
        amountPaise: dto.amountPaise,
        bankChargesPaise: dto.bankChargesPaise ?? 0,
        appliedPaise: applied,
        refundedPaise: 0,
        unappliedPaise: dto.amountPaise - applied,
        paymentRunId,
        notes: dto.notes ?? null,
        journalId: journal.id,
        createdBy: actor,
      }),
    );
    await this.payables.recordInline(
      manager,
      { kind: 'payment', doc: saved },
      allocations,
      dto.paymentDate,
      actor,
    );
    return saved;
  }

  apply(
    organisationId: string,
    id: string,
    dto: ApplyToBillsDto,
    actor: string,
  ): Promise<PaymentMadeView> {
    return this.withSource(organisationId, id, (manager, source) =>
      this.payables.apply(manager, source, dto.allocations, dto.date, actor),
    );
  }

  refund(
    organisationId: string,
    id: string,
    dto: VendorRefundDto,
    actor: string,
  ): Promise<PaymentMadeView> {
    return this.withSource(organisationId, id, (manager, source) =>
      this.payables.refund(manager, source, dto, actor),
    );
  }

  void(
    organisationId: string,
    id: string,
    reason: string,
    actor: string,
  ): Promise<PaymentMadeView> {
    return this.withSource(organisationId, id, async (manager, source) => {
      if (source.doc.status !== 'posted')
        throw new BusinessRuleException('payment_made.not_posted', 'This payment is already void');
      await this.payables.voidSource(manager, source, reason, actor);
      Object.assign(source.doc, {
        status: 'void',
        appliedPaise: 0,
        unappliedPaise: 0,
        voidedAt: new Date(),
        voidedBy: actor,
        voidReason: reason,
      });
    });
  }

  /** Bank, cash or credit card account of the company, or the problem with it. */
  async paidThroughAccount(
    manager: EntityManager,
    organisationId: string,
    entityId: string,
    accountId: string,
  ): Promise<Account | string> {
    const account = await manager.findOne(Account, { where: { id: accountId, organisationId } });
    if (!account || account.entityId !== entityId)
      return 'Paid-through account not found in this company';
    if (!account.isActive) return `Account ${account.code} is inactive`;
    if (
      !account.isBank &&
      ![AccountType.Bank, AccountType.Cash, AccountType.CreditCard].includes(
        account.accountType as AccountType,
      )
    )
      return `${account.code} ${account.name} is not a bank, cash or credit card account`;
    return account;
  }

  private withSource(
    organisationId: string,
    id: string,
    work: (manager: EntityManager, source: PayableDocument) => Promise<void>,
  ): Promise<PaymentMadeView> {
    return this.run(organisationId, async (manager) => {
      const payment = await this.find(manager, organisationId, id, true);
      await work(manager, { kind: 'payment', doc: payment });
      return this.view(manager, await manager.save(payment));
    });
  }

  private async view(manager: EntityManager, payment: PaymentMade): Promise<PaymentMadeView> {
    const names = await vendorNames(manager, [payment.vendorId]);
    const account = await manager.findOne(Account, {
      where: { id: payment.paidThroughAccountId, organisationId: payment.organisationId },
    });
    const journal = await manager.findOne(Journal, {
      where: { id: payment.journalId, organisationId: payment.organisationId },
    });
    return {
      ...payment,
      vendorName: names.get(payment.vendorId) ?? '',
      paidThroughName: account ? `${account.code} ${account.name}` : '',
      journalNo: journal?.journalNo ?? null,
      applications: await this.payables.views(
        manager,
        await this.payables.applicationsOf(manager, { kind: 'payment', doc: payment }),
      ),
    };
  }

  private async find(
    manager: EntityManager,
    organisationId: string,
    id: string,
    lock = false,
  ): Promise<PaymentMade> {
    const qb = manager
      .getRepository(PaymentMade)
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
