import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { BusinessRuleException, BusinessRulesException } from '../common/books-errors';
import { OrgContext } from '../common/org-context.service';
import { savepoint } from '../common/savepoint';
import { Contact } from '../contacts/contacts.entities';
import { Account } from '../ledger/entities/account.entity';
import { JournalSource, JournalType } from '../ledger/entities/ledger.enums';
import { JournalsService, mapLedgerError } from '../ledger/journals.service';
import { ExpensesService } from '../purchases/expenses.service';
import { PaymentsMadeService } from '../purchases/payments-made.service';
import { PaymentsReceivedService } from '../receivables/payments-received.service';
import { BankAccountsService, BankTransactionView } from './bank-accounts.service';
import { signedAmount, Suggestion } from './banking-rules';
import { BankingSupport } from './banking-support.service';
import {
  BankAccount,
  BankClearing,
  BankRule,
  BankTransaction,
  Loan,
  LoanInstallment,
} from './banking.entities';
import {
  BulkActionDto,
  CategoriseDto,
  ExcludeDto,
  LoanEmiDto,
  MakePaymentDto,
  MatchEntriesDto,
  ReceivePaymentDto,
  TransferDto,
} from './banking.dto';

export interface BulkResult {
  id: string;
  ok: boolean;
  status?: string;
  errors?: string[];
}

/**
 * What can be done with one bank line (Spec 3 §7 "Uncategorised transactions"): match it to
 * book entries, record the customer or vendor payment it is, categorise it (with GST), mark it
 * a transfer between own accounts, an EMI, or exclude it. Undo while the period is open and
 * the line is not reconciled. Every action is logged with the suggestions shown.
 */
@Injectable()
export class BankTransactionsService {
  constructor(
    private readonly orgContext: OrgContext,
    private readonly support: BankingSupport,
    private readonly accounts: BankAccountsService,
    private readonly journals: JournalsService,
    private readonly paymentsReceived: PaymentsReceivedService,
    private readonly paymentsMade: PaymentsMadeService,
    private readonly expenses: ExpensesService,
  ) {}

  /** Match to book entries already recorded on this bank account; they must add up exactly. */
  match(organisationId: string, id: string, dto: MatchEntriesDto, actor: string) {
    return this.act(
      organisationId,
      id,
      'match_entries',
      dto,
      actor,
      async (manager, txn, account) => {
        const ids = [...new Set(dto.journalLineIds)];
        const lines: Array<{
          id: string;
          amount: string;
          account_id: string;
          status: string;
          cleared: boolean;
        }> = await manager.query(
          `SELECT l.id, (l.debit_paise - l.credit_paise) AS amount, l.account_id, j.status::text AS status,
                  EXISTS (SELECT 1 FROM books.bank_clearings c WHERE c.journal_line_id = l.id) AS cleared
             FROM books.journal_lines l JOIN books.journals j ON j.id = l.journal_id
            WHERE l.organisation_id = $1 AND l.id = ANY($2)`,
          [organisationId, ids],
        );
        const problems: string[] = [];
        if (lines.length !== ids.length) problems.push('Some entries were not found');
        if (lines.some((l) => l.account_id !== account.accountId))
          problems.push('Every entry must be on this bank account');
        if (lines.some((l) => l.status === 'draft'))
          problems.push('Draft journals cannot be matched');
        if (lines.some((l) => l.cleared))
          problems.push('An entry is already matched to another bank line');
        const total = lines.reduce((a, l) => a + Number(l.amount), 0);
        if (!problems.length && total !== signedAmount(txn))
          problems.push(
            `The entries add up to ${rupees(total)} but the bank line is ${rupees(signedAmount(txn))}`,
          );
        if (problems.length) throw new BusinessRulesException('bank_match.invalid', problems);
        for (const l of lines)
          await manager.save(
            manager.create(BankClearing, {
              organisationId,
              entityId: account.entityId,
              bankAccountId: account.id,
              journalLineId: l.id,
              amountPaise: Number(l.amount),
              bankTransactionId: txn.id,
              reconciliationId: null,
              createdBy: actor,
            }),
          );
        Object.assign(txn, { status: 'matched', action: 'match_entries' });
      },
    );
  }

  /** Money in from a customer: records the payment received (invoices, advance), matched. */
  receivePayment(organisationId: string, id: string, dto: ReceivePaymentDto, actor: string) {
    return this.act(
      organisationId,
      id,
      'receive_payment',
      dto,
      actor,
      async (manager, txn, account) => {
        if (!txn.creditPaise)
          throw new BusinessRuleException(
            'bank.direction',
            'This is money out; record a vendor payment instead',
          );
        const charges = dto.bankChargesPaise ?? 0;
        const payment = await this.paymentsReceived.createIn(
          manager,
          organisationId,
          {
            entityId: account.entityId,
            customerId: dto.customerId,
            paymentDate: txn.txnDate,
            mode: 'bank_transfer',
            referenceNo: reference(txn),
            depositAccountId: account.accountId,
            amountPaise: txn.creditPaise + charges,
            bankChargesPaise: charges || undefined,
            tdsPaise: dto.tdsPaise || undefined,
            notes: `From the bank line of ${txn.txnDate}: ${txn.narration}`.slice(0, 4000),
            allocations: dto.allocations?.map((a) => ({
              invoiceId: a.documentId,
              amountPaise: a.amountPaise,
            })),
          },
          actor,
        );
        await this.support.clearJournal(manager, account, payment.journalId, txn.id, actor);
        Object.assign(txn, {
          status: 'matched',
          action: 'receive_payment',
          documentKind: 'payment_received',
          documentId: payment.id,
        });
      },
    );
  }

  /** Money out to a vendor: records the payment made (bills, advance), matched. */
  makePayment(organisationId: string, id: string, dto: MakePaymentDto, actor: string) {
    return this.act(
      organisationId,
      id,
      'make_payment',
      dto,
      actor,
      async (manager, txn, account) => {
        if (!txn.debitPaise)
          throw new BusinessRuleException(
            'bank.direction',
            'This is money in; record a customer payment instead',
          );
        const charges = dto.bankChargesPaise ?? 0;
        if (charges >= txn.debitPaise)
          throw new BusinessRuleException('bank.charges', 'Bank charges are more than the amount');
        const payment = await this.paymentsMade.createIn(
          manager,
          organisationId,
          {
            entityId: account.entityId,
            vendorId: dto.vendorId,
            paymentDate: txn.txnDate,
            mode: 'bank_transfer',
            referenceNo: reference(txn),
            paidThroughAccountId: account.accountId,
            amountPaise: txn.debitPaise - charges,
            bankChargesPaise: charges || undefined,
            notes: `From the bank line of ${txn.txnDate}: ${txn.narration}`.slice(0, 4000),
            allocations: dto.allocations?.map((a) => ({
              billId: a.documentId,
              amountPaise: a.amountPaise,
            })),
          },
          actor,
          null,
        );
        await this.support.clearJournal(manager, account, payment.journalId, txn.id, actor);
        Object.assign(txn, {
          status: 'matched',
          action: 'make_payment',
          documentKind: 'payment_made',
          documentId: payment.id,
        });
      },
    );
  }

  /**
   * Categorise to one or more accounts (split). Lines with GST (money out only) become
   * expenses with their input tax; the rest is one journal with the bank on one side.
   */
  categorise(organisationId: string, id: string, dto: CategoriseDto, actor: string) {
    return this.act(organisationId, id, 'categorise', dto, actor, (manager, txn, account) =>
      this.categoriseIn(manager, txn, account, dto, actor),
    );
  }

  private async categoriseIn(
    manager: EntityManager,
    txn: BankTransaction,
    account: BankAccount,
    dto: CategoriseDto,
    actor: string,
  ): Promise<void> {
    const organisationId = txn.organisationId;
    const amount = Math.abs(signedAmount(txn));
    const moneyIn = txn.creditPaise > 0;
    const problems: string[] = [];
    const total = dto.lines.reduce((a, l) => a + l.amountPaise, 0);
    if (total !== amount)
      problems.push(`The lines add up to ${rupees(total)} but the bank line is ${rupees(amount)}`);
    let contact: Contact | null = null;
    if (dto.contactId) {
      contact = await manager.findOne(Contact, { where: { id: dto.contactId, organisationId } });
      if (!contact || contact.entityId !== account.entityId)
        problems.push('Contact not found in this company');
    }
    for (const [i, l] of dto.lines.entries()) {
      const acc = await manager.findOne(Account, { where: { id: l.accountId, organisationId } });
      if (!acc || acc.entityId !== account.entityId)
        problems.push(`Line ${i + 1}: account not found`);
      else if (acc.id === account.accountId)
        problems.push(`Line ${i + 1}: choose another account than the bank itself`);
      else if (!acc.isActive) problems.push(`Line ${i + 1}: account ${acc.code} is inactive`);
      if (l.taxCode && moneyIn)
        problems.push(`Line ${i + 1}: GST on money received belongs on an invoice, not here`);
      if (l.taxCode && contact && !contact.isVendor)
        problems.push(
          `Line ${i + 1}: GST credit needs a vendor; ${contact.displayName} is not one`,
        );
    }
    if (problems.length) throw new BusinessRulesException('bank_categorise.invalid', problems);

    const taxed = dto.lines.filter((l) => l.taxCode);
    const plain = dto.lines.filter((l) => !l.taxCode);
    for (const l of taxed) {
      const base = {
        entityId: account.entityId,
        expenseDate: txn.txnDate,
        expenseAccountId: l.accountId,
        paidThroughAccountId: account.accountId,
        vendorId: contact?.id,
        taxCode: l.taxCode,
        hsnSac: l.hsnSac,
        isService: l.isService,
        itcBlocked: l.itcBlocked,
        reverseCharge: l.reverseCharge,
        roundOff: false,
        referenceNo: reference(txn),
        description: (l.description ?? txn.narration).slice(0, 2000),
        notes: dto.notes,
      };
      const before = await this.expenses.amountBeforeTax(
        manager,
        organisationId,
        { ...base, amountPaise: l.amountPaise },
        l.amountPaise,
      );
      const { expense } = await this.expenses.createIn(
        manager,
        organisationId,
        { ...base, amountPaise: before },
        actor,
      );
      await this.support.clearJournal(manager, account, expense.journalId, txn.id, actor);
      txn.documentKind = 'expense';
      txn.documentId = expense.id;
    }
    if (plain.length) {
      const sum = plain.reduce((a, l) => a + l.amountPaise, 0);
      const journal = await this.journals.postNew(
        manager,
        organisationId,
        {
          entityId: account.entityId,
          journalDate: txn.txnDate,
          narration: txn.narration.slice(0, 500) || `Bank line of ${txn.txnDate}`,
          referenceNo: reference(txn),
          notes: dto.notes ?? null,
          type: moneyIn ? JournalType.Receipt : JournalType.Payment,
          sourceKind: JournalSource.Bank,
          sourceId: txn.id,
          lines: [
            {
              accountId: account.accountId,
              debitPaise: moneyIn ? sum : 0,
              creditPaise: moneyIn ? 0 : sum,
            },
            ...plain.map((l) => ({
              accountId: l.accountId,
              debitPaise: moneyIn ? 0 : l.amountPaise,
              creditPaise: moneyIn ? l.amountPaise : 0,
              partyId: contact?.id,
              description: l.description,
            })),
          ],
        },
        actor,
        {},
      );
      await this.support.clearJournal(manager, account, journal.id, txn.id, actor);
      txn.createdJournalId = journal.id;
    }
    Object.assign(txn, { status: 'categorised', action: 'categorise' });
  }

  /** Between own accounts: Dr where it went, Cr where it came from; both lines matched. */
  transfer(organisationId: string, id: string, dto: TransferDto, actor: string) {
    return this.act(organisationId, id, 'transfer', dto, actor, (manager, txn, account) =>
      this.transferIn(manager, txn, account, dto, actor),
    );
  }

  private async transferIn(
    manager: EntityManager,
    txn: BankTransaction,
    account: BankAccount,
    dto: TransferDto,
    actor: string,
  ): Promise<void> {
    const organisationId = txn.organisationId;
    if (dto.toBankAccountId === account.id)
      throw new BusinessRuleException(
        'bank_transfer.same',
        'Choose the other account of the transfer',
      );
    const other = await this.support.bankAccount(manager, organisationId, dto.toBankAccountId);
    if (other.entityId !== account.entityId)
      throw new BusinessRuleException(
        'bank_transfer.entity',
        'The other account must belong to this company',
      );
    let counterpart: BankTransaction | null = null;
    if (dto.counterpartTransactionId) {
      counterpart = await this.support.transaction(
        manager,
        organisationId,
        dto.counterpartTransactionId,
        true,
      );
      const problems: string[] = [];
      if (counterpart.bankAccountId !== other.id)
        problems.push('That line is not in the other account');
      if (counterpart.status !== 'uncategorised') problems.push('That line is already dealt with');
      if (signedAmount(counterpart) !== -signedAmount(txn))
        problems.push('The other line must be the same amount the other way');
      if (problems.length) throw new BusinessRulesException('bank_transfer.counterpart', problems);
    }
    const amount = Math.abs(signedAmount(txn));
    const moneyIn = txn.creditPaise > 0;
    const to = moneyIn ? account : other;
    const from = moneyIn ? other : account;
    const journal = await this.journals.postNew(
      manager,
      organisationId,
      {
        entityId: account.entityId,
        journalDate: txn.txnDate,
        narration: `Transfer from ${from.name} to ${to.name}`,
        referenceNo: reference(txn),
        type: JournalType.Contra,
        sourceKind: JournalSource.Bank,
        sourceId: txn.id,
        lines: [
          { accountId: to.accountId, debitPaise: amount, creditPaise: 0 },
          { accountId: from.accountId, debitPaise: 0, creditPaise: amount },
        ],
      },
      actor,
      {},
    );
    await this.support.clearJournal(manager, account, journal.id, txn.id, actor);
    Object.assign(txn, {
      status: 'transfer',
      action: 'transfer',
      createdJournalId: journal.id,
      transferTxnId: counterpart?.id ?? null,
    });
    if (counterpart) {
      await this.support.clearJournal(manager, other, journal.id, counterpart.id, actor);
      Object.assign(counterpart, {
        status: 'transfer',
        action: 'transfer',
        createdJournalId: journal.id,
        transferTxnId: txn.id,
      });
      await manager.save(counterpart);
    }
  }

  /** A loan EMI: Dr loan (principal), Dr interest, Cr bank, by the schedule. */
  loanEmi(organisationId: string, id: string, dto: LoanEmiDto, actor: string) {
    return this.act(organisationId, id, 'loan_emi', dto, actor, async (manager, txn, account) => {
      if (!txn.debitPaise) throw new BusinessRuleException('bank.direction', 'An EMI is money out');
      const loan = await manager.findOne(Loan, { where: { id: dto.loanId, organisationId } });
      if (!loan || loan.entityId !== account.entityId)
        throw new BusinessRuleException('loan.missing', 'Loan not found in this company');
      if (loan.status !== 'active')
        throw new BusinessRuleException('loan.closed', 'This loan is closed');
      const qb = manager
        .getRepository(LoanInstallment)
        .createQueryBuilder('i')
        .setLock('pessimistic_write')
        .where("i.loanId = :loanId AND i.organisationId = :org AND i.status = 'due'", {
          loanId: loan.id,
          org: organisationId,
        });
      if (dto.installmentNo) qb.andWhere('i.installmentNo = :n', { n: dto.installmentNo });
      const installment = await qb.orderBy('i.installmentNo', 'ASC').getOne();
      if (!installment)
        throw new BusinessRuleException(
          'loan.no_due',
          'No EMI of this loan is due with that number',
        );
      if (installment.emiPaise !== txn.debitPaise)
        throw new BusinessRuleException(
          'loan.amount',
          `EMI ${installment.installmentNo} is ${rupees(installment.emiPaise)} but the bank line is ${rupees(txn.debitPaise)}; categorise the difference with a split if the bank added charges`,
        );
      const journal = await this.journals.postNew(
        manager,
        organisationId,
        {
          entityId: account.entityId,
          journalDate: txn.txnDate,
          narration: `EMI ${installment.installmentNo} of ${loan.name}`,
          referenceNo: reference(txn),
          type: JournalType.Payment,
          sourceKind: JournalSource.Bank,
          sourceId: txn.id,
          lines: [
            ...(installment.principalPaise
              ? [
                  {
                    accountId: loan.loanAccountId,
                    debitPaise: installment.principalPaise,
                    creditPaise: 0,
                  },
                ]
              : []),
            ...(installment.interestPaise
              ? [
                  {
                    accountId: loan.interestAccountId,
                    debitPaise: installment.interestPaise,
                    creditPaise: 0,
                  },
                ]
              : []),
            { accountId: account.accountId, debitPaise: 0, creditPaise: installment.emiPaise },
          ],
        },
        actor,
        {},
      );
      await this.support.clearJournal(manager, account, journal.id, txn.id, actor);
      Object.assign(installment, {
        status: 'paid',
        paidOn: txn.txnDate,
        bankTransactionId: txn.id,
        journalId: journal.id,
      });
      await manager.save(installment);
      const left = await manager.count(LoanInstallment, {
        where: { organisationId, loanId: loan.id, status: 'due' },
      });
      if (!left) {
        loan.status = 'closed';
        await manager.save(loan);
      }
      Object.assign(txn, { status: 'matched', action: 'loan_emi', createdJournalId: journal.id });
    });
  }

  exclude(organisationId: string, id: string, dto: ExcludeDto, actor: string) {
    return this.act(organisationId, id, 'exclude', dto, actor, async (_manager, txn) => {
      Object.assign(txn, { status: 'excluded', excludeReason: dto.reason.trim() });
    });
  }

  restore(organisationId: string, id: string, actor: string): Promise<BankTransactionView> {
    return this.run(organisationId, async (manager) => {
      const txn = await this.support.transaction(manager, organisationId, id, true);
      if (txn.status !== 'excluded')
        throw new BusinessRuleException('bank.not_excluded', 'Only excluded lines can be restored');
      Object.assign(txn, { status: 'uncategorised', excludeReason: null });
      await manager.save(txn);
      await this.support.log(manager, txn, 'restore', [], {}, actor);
      return this.view(manager, txn);
    });
  }

  /**
   * Undo a match, categorisation, transfer or EMI. Entries made here are reversed; payments
   * and expenses recorded from the line stay (void them on their own page if they were wrong).
   */
  unmatch(
    organisationId: string,
    id: string,
    actor: string,
  ): Promise<BankTransactionView & { kept: string[] }> {
    return this.run(organisationId, async (manager) => {
      const txn = await this.support.transaction(manager, organisationId, id, true);
      const kept = await this.unmatchIn(manager, txn, actor);
      return { ...(await this.view(manager, txn)), kept };
    });
  }

  private async unmatchIn(
    manager: EntityManager,
    txn: BankTransaction,
    actor: string,
  ): Promise<string[]> {
    const organisationId = txn.organisationId;
    if (!['matched', 'categorised', 'transfer'].includes(txn.status))
      throw new BusinessRuleException(
        'bank.not_matched',
        'This line is not matched or categorised',
      );
    const reconciled = await manager.query(
      `SELECT 1 FROM books.bank_clearings WHERE organisation_id = $1 AND bank_transaction_id = $2
          AND reconciliation_id IS NOT NULL LIMIT 1`,
      [organisationId, txn.id],
    );
    if (txn.reconciliationId || reconciled.length)
      throw new BusinessRuleException(
        'bank.reconciled',
        'This line is in a completed reconciliation; undo that reconciliation first',
      );
    if (!(await this.support.periodOpen(manager, organisationId, txn.entityId, txn.txnDate)))
      throw new BusinessRuleException(
        'bank.period_closed',
        `The period of ${txn.txnDate} is closed; a matched line can only be undone while it is open`,
      );
    const lines = [txn];
    if (txn.transferTxnId)
      lines.push(await this.support.transaction(manager, organisationId, txn.transferTxnId, true));
    for (const l of lines)
      await manager.delete(BankClearing, { organisationId, bankTransactionId: l.id });
    const kept: string[] = [];
    if (txn.createdJournalId)
      await this.journals.reverseIn(
        manager,
        organisationId,
        txn.createdJournalId,
        { reason: 'Bank line unmatched', date: txn.txnDate },
        actor,
      );
    if (txn.action === 'loan_emi') {
      const installment = await manager.findOne(LoanInstallment, {
        where: { organisationId, bankTransactionId: txn.id },
      });
      if (installment) {
        Object.assign(installment, {
          status: 'due',
          paidOn: null,
          bankTransactionId: null,
          journalId: null,
        });
        await manager.save(installment);
        await manager.update(
          Loan,
          { id: installment.loanId, organisationId },
          { status: 'active' },
        );
      }
    }
    if (txn.documentKind)
      kept.push(
        `The ${txn.documentKind.replace('_', ' ')} recorded from this line stays; void it on its own page if it was wrong, or match the line to it again`,
      );
    for (const l of lines) {
      Object.assign(l, {
        status: 'uncategorised',
        action: null,
        createdJournalId: null,
        documentKind: null,
        documentId: null,
        transferTxnId: null,
      });
      await manager.save(l);
      await this.support.log(manager, l, 'unmatch', [], {}, actor);
    }
    return kept;
  }

  /** Confirm the rule suggestion on many lines, or exclude many; each line on its own. */
  bulk(organisationId: string, dto: BulkActionDto, actor: string): Promise<BulkResult[]> {
    return this.run(organisationId, async (manager) => {
      const results: BulkResult[] = [];
      for (const id of [...new Set(dto.ids)]) {
        try {
          await savepoint(manager, async (manager) => {
            const txn = await this.support.transaction(manager, organisationId, id, true);
            this.support.assertUncategorised(txn);
            const account = await this.support.bankAccount(
              manager,
              organisationId,
              txn.bankAccountId,
            );
            const shown =
              (await this.support.suggestions(manager, account, [txn])).get(txn.id) ?? [];
            if (dto.action === 'exclude') {
              if (!dto.reason)
                throw new BusinessRuleException('bank.reason', 'Give a reason to exclude');
              Object.assign(txn, { status: 'excluded', excludeReason: dto.reason.trim() });
            } else {
              const rule = shown.find((s) => s.kind === 'rule');
              if (!rule?.ruleId)
                throw new BusinessRuleException(
                  'bank.no_rule',
                  'No rule suggests anything for this line',
                );
              const r = await manager.findOneOrFail(BankRule, {
                where: { id: rule.ruleId, organisationId },
              });
              if (r.action.kind === 'categorise')
                await this.categoriseIn(
                  manager,
                  txn,
                  account,
                  {
                    contactId: r.action.contactId,
                    lines: [
                      {
                        accountId: r.action.accountId,
                        amountPaise: Math.abs(signedAmount(txn)),
                        taxCode: r.action.taxCode,
                        itcBlocked: r.action.itcBlocked,
                        description: r.action.description,
                      },
                    ],
                  },
                  actor,
                );
              else if (r.action.kind === 'transfer') {
                const other = shown.find(
                  (s) => s.kind === 'transfer' && s.confidence >= 0.8 && s.targets[0]?.label,
                );
                await this.transferIn(
                  manager,
                  txn,
                  account,
                  {
                    toBankAccountId: r.action.toBankAccountId,
                    counterpartTransactionId: other?.targets[0]?.id,
                  },
                  actor,
                );
              }
              txn.ruleId = r.id;
            }
            await manager.save(txn);
            await this.support.log(
              manager,
              txn,
              `bulk_${dto.action}`,
              shown,
              { ruleId: txn.ruleId },
              actor,
            );
            results.push({ id, ok: true, status: txn.status });
          });
        } catch (error) {
          const mapped = mapLedgerError(error) as { getResponse?: () => unknown; message?: string };
          const response = mapped.getResponse?.() as
            { errors?: string[]; message?: string } | undefined;
          results.push({
            id,
            ok: false,
            errors: response?.errors ?? [response?.message ?? mapped.message ?? 'Failed'],
          });
        }
      }
      return results;
    });
  }

  // ---------------------------------------------------------------- shared

  private act(
    organisationId: string,
    id: string,
    action: string,
    chosen: object,
    actor: string,
    work: (manager: EntityManager, txn: BankTransaction, account: BankAccount) => Promise<void>,
  ): Promise<BankTransactionView> {
    return this.run(organisationId, async (manager) => {
      const txn = await this.support.transaction(manager, organisationId, id, true);
      this.support.assertUncategorised(txn);
      const account = await this.support.bankAccount(manager, organisationId, txn.bankAccountId);
      const shown: Suggestion[] =
        (await this.support.suggestions(manager, account, [txn])).get(txn.id) ?? [];
      await work(manager, txn, account);
      await manager.save(txn);
      await this.support.log(manager, txn, action, shown, { ...chosen }, actor);
      return this.view(manager, txn);
    });
  }

  private async view(manager: EntityManager, txn: BankTransaction): Promise<BankTransactionView> {
    const account = await this.support.bankAccount(manager, txn.organisationId, txn.bankAccountId);
    return (await this.accounts.transactionViews(manager, account, [txn]))[0];
  }

  private run<T>(organisationId: string, work: (manager: EntityManager) => Promise<T>): Promise<T> {
    return this.orgContext.run(organisationId, work).catch((error) => {
      throw mapLedgerError(error);
    });
  }
}

const reference = (txn: BankTransaction) =>
  (txn.reference ?? txn.narration).slice(0, 64) || undefined;

const rupees = (paise: number) =>
  `₹${(paise / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
