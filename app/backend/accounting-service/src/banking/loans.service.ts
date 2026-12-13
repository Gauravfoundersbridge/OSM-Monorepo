import { Injectable, NotFoundException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { BusinessRuleException, BusinessRulesException } from '../common/books-errors';
import { OrgContext } from '../common/org-context.service';
import { AccountsService } from '../ledger/accounts.service';
import { Account } from '../ledger/entities/account.entity';
import {
  AccountType,
  ACCOUNT_GROUP,
  JournalSource,
  JournalType,
} from '../ledger/entities/ledger.enums';
import { JournalsService, mapLedgerError } from '../ledger/journals.service';
import { emiAmount, emiSchedule } from './banking-rules';
import { BankingSupport } from './banking-support.service';
import { Loan, LoanInstallment } from './banking.entities';
import { CreateLoanDto } from './banking.dto';

export interface LoanView extends Loan {
  loanAccountName: string;
  interestAccountName: string;
  bankAccountName: string | null;
  installments: LoanInstallment[];
  paidCount: number;
  outstandingPrincipalPaise: number;
  interestPaidPaise: number;
  nextDue: LoanInstallment | null;
}

/**
 * Loans and EMIs (Spec 3 §7): a loan with principal, rate and tenure gets its EMI schedule;
 * each EMI matched from the bank is split into principal and interest by the schedule.
 */
@Injectable()
export class LoansService {
  constructor(
    private readonly orgContext: OrgContext,
    private readonly support: BankingSupport,
    private readonly accounts: AccountsService,
    private readonly journals: JournalsService,
  ) {}

  list(organisationId: string, entityId: string): Promise<LoanView[]> {
    return this.run(organisationId, async (manager) => {
      const loans = await manager.find(Loan, {
        where: { organisationId, entityId },
        order: { status: 'ASC', createdAt: 'DESC' },
      });
      return Promise.all(loans.map((l) => this.view(manager, l)));
    });
  }

  get(organisationId: string, id: string): Promise<LoanView> {
    return this.run(organisationId, async (manager) => {
      const loan = await manager.findOne(Loan, { where: { id, organisationId } });
      if (!loan) throw new NotFoundException(`Loan ${id} not found`);
      return this.view(manager, loan);
    });
  }

  /** The schedule a loan would get, without saving anything (for the form). */
  preview(
    dto: Pick<
      CreateLoanDto,
      'principalPaise' | 'annualRateBp' | 'tenureMonths' | 'firstEmiDate' | 'emiPaise'
    >,
  ) {
    const emi = dto.emiPaise ?? emiAmount(dto.principalPaise, dto.annualRateBp, dto.tenureMonths);
    return {
      emiPaise: emi,
      installments: emiSchedule(
        dto.principalPaise,
        dto.annualRateBp,
        dto.tenureMonths,
        dto.firstEmiDate,
        emi,
      ),
    };
  }

  create(organisationId: string, dto: CreateLoanDto, actor: string): Promise<LoanView> {
    return this.run(organisationId, async (manager) => {
      const problems: string[] = [];
      const bank = dto.bankAccountId
        ? await this.support.bankAccount(manager, organisationId, dto.bankAccountId)
        : null;
      if (bank && bank.entityId !== dto.entityId)
        problems.push('Bank account not found in this company');
      if (dto.disbursedOn && !bank) problems.push('Choose the bank account the loan was paid into');
      if (dto.disbursedOn && dto.disbursedOn > dto.firstEmiDate)
        problems.push('The first EMI cannot be before the loan was received');
      const emi = dto.emiPaise ?? emiAmount(dto.principalPaise, dto.annualRateBp, dto.tenureMonths);
      const schedule = emiSchedule(
        dto.principalPaise,
        dto.annualRateBp,
        dto.tenureMonths,
        dto.firstEmiDate,
        emi,
      );
      if (schedule.length < dto.tenureMonths || schedule.some((i) => i.principalPaise < 0))
        problems.push(
          'This EMI does not repay the loan in the tenure; leave the EMI empty to work it out',
        );
      let interest: Account | null = null;
      if (dto.interestAccountId) {
        interest = await this.support.account(manager, organisationId, dto.interestAccountId);
        if (interest.entityId !== dto.entityId || ACCOUNT_GROUP[interest.accountType] !== 'expense')
          problems.push('The interest account must be an expense account of this company');
      } else
        interest = await this.accounts.resolve(
          manager,
          organisationId,
          dto.entityId,
          'interest_expense',
        );
      if (!interest) problems.push('Interest expense account is missing');
      let loanAccount: Account | null = null;
      if (dto.loanAccountId) {
        loanAccount = await this.support.account(manager, organisationId, dto.loanAccountId);
        if (
          loanAccount.entityId !== dto.entityId ||
          ACCOUNT_GROUP[loanAccount.accountType] !== 'liability'
        )
          problems.push('The loan account must be a liability account of this company');
      }
      if (problems.length) throw new BusinessRulesException('loan.invalid', problems);
      loanAccount ??= await this.newLoanAccount(manager, organisationId, dto, actor);

      const loan = await manager.save(
        manager.create(Loan, {
          organisationId,
          entityId: dto.entityId,
          name: dto.name.trim(),
          lender: dto.lender?.trim() || null,
          loanAccountId: loanAccount.id,
          interestAccountId: interest!.id,
          bankAccountId: bank?.id ?? null,
          principalPaise: dto.principalPaise,
          annualRateBp: dto.annualRateBp,
          tenureMonths: dto.tenureMonths,
          firstEmiDate: dto.firstEmiDate,
          emiPaise: emi,
          disbursedOn: dto.disbursedOn ?? null,
          disbursementJournalId: null,
          status: 'active',
          notes: dto.notes ?? null,
          createdBy: actor,
        }),
      );
      for (const i of schedule)
        await manager.save(
          manager.create(LoanInstallment, {
            organisationId,
            loanId: loan.id,
            ...i,
            status: 'due',
            paidOn: null,
            bankTransactionId: null,
            journalId: null,
          }),
        );
      if (dto.disbursedOn && bank) {
        const journal = await this.journals.postNew(
          manager,
          organisationId,
          {
            entityId: dto.entityId,
            journalDate: dto.disbursedOn,
            narration: `Loan received: ${loan.name}`,
            type: JournalType.Receipt,
            sourceKind: JournalSource.Bank,
            sourceId: loan.id,
            lines: [
              { accountId: bank.accountId, debitPaise: dto.principalPaise, creditPaise: 0 },
              { accountId: loanAccount.id, debitPaise: 0, creditPaise: dto.principalPaise },
            ],
          },
          actor,
          {},
        );
        loan.disbursementJournalId = journal.id;
        await manager.save(loan);
      }
      return this.view(manager, loan);
    });
  }

  private async newLoanAccount(
    manager: EntityManager,
    organisationId: string,
    dto: CreateLoanDto,
    actor: string,
  ): Promise<Account> {
    const parent = await this.accounts.resolve(
      manager,
      organisationId,
      dto.entityId,
      'long_term_borrowings',
      {
        exact: true,
      },
    );
    if (!parent)
      throw new BusinessRuleException('loan.parent', 'The Long-term borrowings account is missing');
    const codes: Array<{ code: string }> = await manager.query(
      `SELECT code FROM books.accounts WHERE organisation_id = $1 AND entity_id = $2 AND code LIKE $3`,
      [organisationId, dto.entityId, `${parent.code}.%`],
    );
    const used = new Set(codes.map((c) => c.code));
    let n = 1;
    while (used.has(`${parent.code}.${String(n).padStart(2, '0')}`)) n++;
    return manager.save(
      manager.create(Account, {
        organisationId,
        entityId: dto.entityId,
        code: `${parent.code}.${String(n).padStart(2, '0')}`,
        name: `Loan — ${dto.name.trim()}`.slice(0, 200),
        accountType: AccountType.LongTermLiability,
        parentId: parent.id,
        schedule3Line: parent.schedule3Line,
        isControl: false,
        controlKind: null,
        currency: null,
        isBank: false,
        isActive: true,
        isSystem: false,
        systemKey: null,
        description: dto.lender ? `Lender: ${dto.lender}` : null,
        createdBy: actor,
      }),
    );
  }

  private async view(manager: EntityManager, loan: Loan): Promise<LoanView> {
    const installments = await manager.find(LoanInstallment, {
      where: { organisationId: loan.organisationId, loanId: loan.id },
      order: { installmentNo: 'ASC' },
    });
    const names: Array<{ id: string; code: string; name: string }> = await manager.query(
      `SELECT id, code, name FROM books.accounts WHERE organisation_id = $1 AND id = ANY($2)`,
      [loan.organisationId, [loan.loanAccountId, loan.interestAccountId]],
    );
    const name = (id: string) => {
      const a = names.find((x) => x.id === id);
      return a ? `${a.code} ${a.name}` : '';
    };
    const bank = loan.bankAccountId
      ? await this.support.bankAccount(manager, loan.organisationId, loan.bankAccountId)
      : null;
    const paid = installments.filter((i) => i.status === 'paid');
    return {
      ...loan,
      loanAccountName: name(loan.loanAccountId),
      interestAccountName: name(loan.interestAccountId),
      bankAccountName: bank?.name ?? null,
      installments,
      paidCount: paid.length,
      outstandingPrincipalPaise:
        loan.principalPaise - paid.reduce((a, i) => a + i.principalPaise, 0),
      interestPaidPaise: paid.reduce((a, i) => a + i.interestPaise, 0),
      nextDue: installments.find((i) => i.status === 'due') ?? null,
    };
  }

  private run<T>(organisationId: string, work: (manager: EntityManager) => Promise<T>): Promise<T> {
    return this.orgContext.run(organisationId, work).catch((error) => {
      throw mapLedgerError(error);
    });
  }
}
