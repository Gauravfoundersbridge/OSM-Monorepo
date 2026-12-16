import { Injectable, NotFoundException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { BusinessRuleException, BusinessRulesException } from '../common/books-errors';
import { OrgContext } from '../common/org-context.service';
import { Contact } from '../contacts/contacts.entities';
import { Account } from '../ledger/entities/account.entity';
import { AccountType, JournalSource, JournalType } from '../ledger/entities/ledger.enums';
import { Journal } from '../ledger/entities/journal.entity';
import { JournalsService, mapLedgerError } from '../ledger/journals.service';
import { GstTreatment } from '../tax/gst-calculator';
import { GstComputation, GstService } from '../tax/gst.service';
import { OUTSIDE_INDIA } from '../tax/gstin';
import { vendorNames } from './bills.service';
import { PurchaseBuilder } from './purchase-builder';
import { expenseJournalLines, purchaseTreatment } from './purchase-rules';
import { CreateExpenseDto, ListExpensesQuery } from './purchases.dto';
import { Expense } from './purchases.entities';

export interface ExpenseView extends Expense {
  vendorName: string | null;
  expenseAccountName: string;
  paidThroughName: string;
  journalNo: string | null;
  issues: GstComputation['issues'];
}

export interface ExpensePage {
  items: Array<Expense & { vendorName: string | null; expenseAccountName: string }>;
  total: number;
  page: number;
  pageSize: number;
  totalPaise: number;
}

/**
 * Expenses (Zoho "Expenses"): paid on the spot — from a bank, cash or credit card account, or
 * by an employee (Employee reimbursements, settled later). Posted when saved; GST through the
 * B2 engine when a rate is given (input credit from a registered vendor, reverse charge).
 */
@Injectable()
export class ExpensesService {
  constructor(
    private readonly orgContext: OrgContext,
    private readonly journals: JournalsService,
    private readonly purchases: PurchaseBuilder,
    private readonly gst: GstService,
  ) {}

  list(organisationId: string, query: ListExpensesQuery): Promise<ExpensePage> {
    return this.run(organisationId, async (manager) => {
      const page = query.page ?? 1;
      const pageSize = query.pageSize ?? 50;
      const qb = manager
        .getRepository(Expense)
        .createQueryBuilder('e')
        .where('e.organisationId = :org AND e.entityId = :entityId', {
          org: organisationId,
          entityId: query.entityId,
        });
      if (query.status) qb.andWhere('e.status = :status', { status: query.status });
      if (query.vendorId) qb.andWhere('e.vendorId = :vendorId', { vendorId: query.vendorId });
      if (query.expenseAccountId)
        qb.andWhere('e.expenseAccountId = :acc', { acc: query.expenseAccountId });
      if (query.from) qb.andWhere('e.expenseDate >= :from', { from: query.from });
      if (query.to) qb.andWhere('e.expenseDate <= :to', { to: query.to });
      if (query.search)
        qb.andWhere('(e.referenceNo ILIKE :s OR e.description ILIKE :s)', {
          s: `%${query.search.replace(/[%_\\]/g, '\\$&')}%`,
        });
      const [{ sum }] = await qb
        .clone()
        .andWhere("e.status = 'posted'")
        .select('COALESCE(SUM(e.totalPaise), 0)', 'sum')
        .getRawMany<{ sum: string }>();
      const [rows, total] = await qb
        .orderBy('e.expenseDate', 'DESC')
        .addOrderBy('e.createdAt', 'DESC')
        .skip((page - 1) * pageSize)
        .take(pageSize)
        .getManyAndCount();
      const names = await vendorNames(
        manager,
        rows.map((r) => r.vendorId).filter((x): x is string => !!x),
      );
      const accounts = await this.accountNames(
        manager,
        rows.map((r) => r.expenseAccountId),
      );
      return {
        items: rows.map((r) => ({
          ...r,
          vendorName: r.vendorId ? (names.get(r.vendorId) ?? null) : null,
          expenseAccountName: accounts.get(r.expenseAccountId) ?? '',
        })),
        total,
        page,
        pageSize,
        totalPaise: Number(sum),
      };
    });
  }

  get(organisationId: string, id: string): Promise<ExpenseView> {
    return this.run(organisationId, async (manager) =>
      this.view(manager, await this.find(manager, organisationId, id), []),
    );
  }

  create(organisationId: string, dto: CreateExpenseDto, actor: string): Promise<ExpenseView> {
    return this.run(organisationId, async (manager) => {
      const { expense, issues } = await this.createIn(manager, organisationId, dto, actor);
      return this.view(manager, expense, issues);
    });
  }

  /** Records an expense inside the caller's transaction (banking categorisation uses this). */
  async createIn(
    manager: EntityManager,
    organisationId: string,
    dto: CreateExpenseDto,
    actor: string,
  ): Promise<{ expense: Expense; issues: GstComputation['issues'] }> {
    const problems: string[] = [];
    problems.push(
      ...(
        await this.purchases.checkCostAccounts(manager, dto.entityId, organisationId, [
          { lineNo: 1, accountId: dto.expenseAccountId },
        ])
      ).map((p) => p.replace('Line 1: ', 'Expense account: ')),
    );
    const paid = await this.paidThrough(
      manager,
      organisationId,
      dto.entityId,
      dto.paidThroughAccountId,
    );
    if (typeof paid === 'string') problems.push(paid);
    let vendor: Contact | null = null;
    if (dto.vendorId) {
      vendor = await manager.findOne(Contact, { where: { id: dto.vendorId, organisationId } });
      if (!vendor || vendor.entityId !== dto.entityId)
        problems.push('Vendor not found in this company');
    }
    if (problems.length) throw new BusinessRulesException('expense.invalid', problems);

    const { gst, treatment, reverseCharge } = await this.gstFor(
      manager,
      organisationId,
      dto,
      vendor,
    );
    const t = gst?.totals;
    const totalPaise = t ? t.totalPaise : dto.amountPaise;
    const id = (await manager.query(`SELECT gen_random_uuid() AS id`))[0].id as string;
    const taxAccount = new Map((gst?.accounts ?? []).map((a) => [a.systemKey, a.accountId]));
    const journal = await this.journals.postNew(
      manager,
      organisationId,
      {
        entityId: dto.entityId,
        journalDate: dto.expenseDate,
        narration:
          `Expense${vendor ? ` — ${vendor.displayName}` : ''}${dto.description ? `: ${dto.description}` : ''}`.slice(
            0,
            500,
          ),
        referenceNo: dto.referenceNo ?? null,
        type: JournalType.Payment,
        sourceKind: JournalSource.Expense,
        sourceId: id,
        lines: expenseJournalLines({
          vendorId: vendor?.id ?? null,
          gstRegistrationId: gst?.registration.id ?? null,
          expenseAccountId: dto.expenseAccountId,
          paidThroughAccountId: dto.paidThroughAccountId,
          amountPaise: dto.amountPaise,
          totalPaise,
          taxCode: dto.taxCode?.toUpperCase() ?? null,
          tax: (gst?.postingLines ?? []).map((p) => ({
            accountId: taxAccount.get(p.systemKey)!,
            debitPaise: p.debitPaise,
            creditPaise: p.creditPaise,
            head: p.head,
          })),
        }),
      },
      actor,
      {},
    );
    const expense = await manager.save(
      manager.create(Expense, {
        id,
        organisationId,
        entityId: dto.entityId,
        expenseDate: dto.expenseDate,
        status: 'posted',
        expenseAccountId: dto.expenseAccountId,
        paidThroughAccountId: dto.paidThroughAccountId,
        vendorId: vendor?.id ?? null,
        gstRegistrationId: gst?.registration.id ?? null,
        referenceNo: dto.referenceNo ?? null,
        description: dto.description ?? null,
        isService: dto.isService ?? true,
        hsnSac: dto.hsnSac ?? null,
        taxCode: dto.taxCode?.toUpperCase() ?? null,
        itcBlocked: dto.itcBlocked ?? false,
        gstTreatment: treatment,
        placeOfSupply: gst?.placeOfSupply ?? null,
        vendorGstin: vendor?.gstin ?? null,
        reverseCharge,
        amountPaise: dto.amountPaise,
        cgstPaise: t?.cgstPaise ?? 0,
        sgstPaise: t?.sgstPaise ?? 0,
        igstPaise: t?.igstPaise ?? 0,
        cessPaise: t?.cessPaise ?? 0,
        itcPaise: t?.itcPaise ?? 0,
        totalPaise,
        externalRefs: dto.externalRefs ?? {},
        notes: dto.notes ?? null,
        journalId: journal.id,
        createdBy: actor,
      }),
    );
    return { expense, issues: gst?.issues ?? [] };
  }

  /**
   * The amount before GST for a total that includes it (a bank line pays the total). Works up
   * from an estimate until the expense total equals `totalPaise` exactly, paisa for paisa.
   */
  async amountBeforeTax(
    manager: EntityManager,
    organisationId: string,
    dto: CreateExpenseDto,
    totalPaise: number,
  ): Promise<number> {
    if (!dto.taxCode) return totalPaise;
    const vendor = dto.vendorId
      ? await manager.findOne(Contact, { where: { id: dto.vendorId, organisationId } })
      : null;
    let amount = totalPaise;
    for (let i = 0; i < 8; i++) {
      const { gst } = await this.gstFor(
        manager,
        organisationId,
        { ...dto, amountPaise: amount },
        vendor,
      );
      const total = gst ? gst.totals.totalPaise : amount;
      if (total === totalPaise) return amount;
      const next =
        i === 0 ? Math.round((amount * totalPaise) / total) : amount + (totalPaise - total);
      if (next < 1) break;
      amount = next;
    }
    throw new BusinessRuleException(
      'expense.gross',
      'This total cannot be split exactly into an amount and its GST; enter the amount before GST',
    );
  }

  private async gstFor(
    manager: EntityManager,
    organisationId: string,
    dto: CreateExpenseDto,
    vendor: Contact | null,
  ): Promise<{
    gst: GstComputation | null;
    treatment: GstTreatment | null;
    reverseCharge: boolean;
  }> {
    let gst: GstComputation | null = null;
    let treatment: GstTreatment | null = null;
    let reverseCharge = dto.reverseCharge ?? false;
    if (dto.taxCode) {
      const fromVendor = vendor
        ? purchaseTreatment(vendor.gstTreatment)
        : { treatment: 'b2c' as const, reverseCharge: false };
      treatment = fromVendor.treatment;
      reverseCharge = dto.reverseCharge ?? fromVendor.reverseCharge;
      const registration = dto.gstRegistrationId
        ? { id: dto.gstRegistrationId }
        : await this.gst.primary(manager, organisationId, dto.entityId);
      gst = await this.gst.computeIn(manager, organisationId, {
        entityId: dto.entityId,
        gstRegistrationId: registration.id,
        date: dto.expenseDate,
        direction: 'purchase',
        treatment,
        counterpartyGstin: vendor?.gstin ?? undefined,
        placeOfSupply: treatment === 'export_with_payment' ? OUTSIDE_INDIA : undefined,
        reverseCharge,
        roundOff: dto.roundOff,
        lines: [
          {
            description: dto.description,
            hsnSac: dto.hsnSac,
            isService: dto.isService ?? true,
            quantity: 1,
            taxableValuePaise: dto.amountPaise,
            taxCode: dto.taxCode.toUpperCase(),
            itcBlocked: dto.itcBlocked ?? false,
          },
        ],
      });
      const errors = gst.issues.filter((i) => i.level === 'error');
      if (errors.length)
        throw new BusinessRulesException(
          'expense.gst',
          errors.map((e) => e.message),
        );
    }
    return { gst, treatment, reverseCharge };
  }

  void(organisationId: string, id: string, reason: string, actor: string): Promise<ExpenseView> {
    return this.run(organisationId, async (manager) => {
      const expense = await this.find(manager, organisationId, id, true);
      if (expense.status !== 'posted')
        throw new BusinessRuleException('expense.not_posted', 'This expense is already void');
      await this.journals.reverseIn(
        manager,
        organisationId,
        expense.journalId,
        { reason: `Expense voided: ${reason}`, date: expense.expenseDate },
        actor,
      );
      Object.assign(expense, {
        status: 'void',
        voidedAt: new Date(),
        voidedBy: actor,
        voidReason: reason,
      });
      return this.view(manager, await manager.save(expense), []);
    });
  }

  /** Bank, cash, credit card, or Employee reimbursements (paid by an employee). */
  private async paidThrough(
    manager: EntityManager,
    organisationId: string,
    entityId: string,
    accountId: string,
  ): Promise<Account | string> {
    const account = await manager.findOne(Account, { where: { id: accountId, organisationId } });
    if (!account || account.entityId !== entityId)
      return 'Paid-through account not found in this company';
    if (!account.isActive) return `Account ${account.code} is inactive`;
    const ok =
      account.isBank ||
      [AccountType.Bank, AccountType.Cash, AccountType.CreditCard].includes(
        account.accountType as AccountType,
      ) ||
      account.systemKey === 'employee_reimbursements';
    return ok
      ? account
      : `${account.code} ${account.name} is not a bank, cash, credit card or employee reimbursement account`;
  }

  private async view(
    manager: EntityManager,
    expense: Expense,
    issues: GstComputation['issues'],
  ): Promise<ExpenseView> {
    const names = expense.vendorId
      ? await vendorNames(manager, [expense.vendorId])
      : new Map<string, string>();
    const accounts = await this.accountNames(manager, [
      expense.expenseAccountId,
      expense.paidThroughAccountId,
    ]);
    const journal = await manager.findOne(Journal, {
      where: { id: expense.journalId, organisationId: expense.organisationId },
    });
    return {
      ...expense,
      vendorName: expense.vendorId ? (names.get(expense.vendorId) ?? null) : null,
      expenseAccountName: accounts.get(expense.expenseAccountId) ?? '',
      paidThroughName: accounts.get(expense.paidThroughAccountId) ?? '',
      journalNo: journal?.journalNo ?? null,
      issues,
    };
  }

  private async accountNames(manager: EntityManager, ids: string[]): Promise<Map<string, string>> {
    const unique = [...new Set(ids)];
    if (!unique.length) return new Map();
    const rows = await manager
      .getRepository(Account)
      .createQueryBuilder('a')
      .select(['a.id', 'a.code', 'a.name'])
      .where('a.id IN (:...ids)', { ids: unique })
      .getMany();
    return new Map(rows.map((a) => [a.id, `${a.code} ${a.name}`]));
  }

  private async find(
    manager: EntityManager,
    organisationId: string,
    id: string,
    lock = false,
  ): Promise<Expense> {
    const qb = manager
      .getRepository(Expense)
      .createQueryBuilder('e')
      .where('e.id = :id AND e.organisationId = :organisationId', { id, organisationId });
    if (lock) qb.setLock('pessimistic_write');
    const expense = await qb.getOne();
    if (!expense) throw new NotFoundException(`Expense ${id} not found`);
    return expense;
  }

  private run<T>(organisationId: string, work: (manager: EntityManager) => Promise<T>): Promise<T> {
    return this.orgContext.run(organisationId, work).catch((error) => {
      throw mapLedgerError(error);
    });
  }
}
