import { randomUUID } from 'node:crypto';
import { Injectable, NotFoundException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { BusinessRuleException, BusinessRulesException } from '../common/books-errors';
import { OrgContext } from '../common/org-context.service';
import { Contact } from '../contacts/contacts.entities';
import { LegalEntity } from '../legal-entities/legal-entity.entity';
import { AccountsService } from '../ledger/accounts.service';
import { JournalLine } from '../ledger/entities/journal.entity';
import { JournalSource, JournalType } from '../ledger/entities/ledger.enums';
import { JournalsService, mapLedgerError } from '../ledger/journals.service';
import { NumberingService } from '../ledger/numbering.service';
import { addDays } from '../sales/sales-document-rules';
import { PayableApplication, PaymentMade } from '../purchases/purchases.entities';
import {
  PaymentMode,
  PaymentReceived,
  ReceivableApplication,
} from '../receivables/receivables.entities';
import { ExchangeRate, FxRevaluation, FxRevaluationLine } from './fx.entities';
import {
  CURRENCIES,
  foreignSettlementLines,
  isRate,
  normaliseRate,
  revalue,
  settle,
  toBase,
  toForeign,
} from './fx-rules';

/** A document line as the forms send it: prices in the document's currency. */
export interface PricedLine {
  unitPricePaise?: number;
  discountPaise?: number;
}

export interface Prepared<L extends PricedLine> {
  currency: string;
  rate: string;
  foreign: boolean;
  /** Lines with prices in paise (converted when foreign). */
  lines: L[];
  overallDiscountPaise: number | undefined;
  /** The prices as entered, in the document's currency (foreign documents only). */
  fcUnits: number[] | null;
}

export interface ForeignSettlementInput {
  entityId: string;
  partyId: string;
  date: string;
  mode: PaymentMode;
  accountId: string;
  /** Rupees received or paid, before bank charges. */
  amountPaise: number;
  /** The same amount in the party's currency. */
  fcAmountPaise: number;
  bankChargesPaise?: number;
  referenceNo?: string | null;
  chequeNo?: string | null;
  chequeDate?: string | null;
  notes?: string | null;
  /** Amounts in the party's currency. */
  allocations: Array<{ id: string; fcPaise: number }>;
}

export interface RevaluationPreview {
  asOf: string;
  rates: Record<string, string>;
  missingRates: string[];
  lines: Array<{
    docKind: 'invoice' | 'bill';
    docId: string;
    docNo: string | null;
    partyId: string;
    partyName: string;
    accountId: string;
    currency: string;
    fcBalancePaise: number;
    documentRate: string;
    rate: string;
    carriedPaise: number;
    revaluedPaise: number;
    /** Effect on profit: positive is a gain. */
    gainPaise: number;
  }>;
  gainPaise: number;
  existing: FxRevaluation | null;
}

/**
 * Foreign currency (B7): exchange rates, foreign invoices and bills (prices converted at the
 * document's rate, rupee figures kept for GST and reports), foreign receipts and payments
 * with the realised gain or loss, and the month-end revaluation of what is still open,
 * reversed on the next day (Spec 3 §11).
 */
@Injectable()
export class FxService {
  constructor(
    private readonly orgContext: OrgContext,
    private readonly journals: JournalsService,
    private readonly accounts: AccountsService,
    private readonly numbering: NumberingService,
  ) {}

  // ---------------- rates ----------------

  listRates(organisationId: string, currency?: string): Promise<ExchangeRate[]> {
    return this.run(organisationId, (manager) =>
      manager.find(ExchangeRate, {
        where: { organisationId, ...(currency ? { currency } : {}) },
        order: { rateDate: 'DESC', currency: 'ASC' },
        take: 500,
      }),
    );
  }

  /** Saves the rate of a currency on a day (a second save the same day replaces it). */
  saveRate(
    organisationId: string,
    input: { currency: string; rateDate: string; rate: string },
    actor: string,
  ): Promise<ExchangeRate> {
    const currency = input.currency.toUpperCase();
    const problems: string[] = [];
    if (!CURRENCIES[currency]) problems.push(`${input.currency} is not a currency Books handles`);
    if (!isRate(input.rate))
      problems.push('The rate must be a number above zero, up to 8 decimals');
    if (problems.length) throw new BusinessRulesException('fx.rate', problems);
    return this.run(organisationId, async (manager) => {
      const existing = await manager.findOne(ExchangeRate, {
        where: { organisationId, currency, rateDate: input.rateDate },
      });
      const row =
        existing ??
        manager.create(ExchangeRate, {
          organisationId,
          currency,
          rateDate: input.rateDate,
          source: 'manual',
          createdBy: actor,
        });
      row.rate = normaliseRate(input.rate);
      return manager.save(row);
    });
  }

  deleteRate(organisationId: string, id: string): Promise<void> {
    return this.run(organisationId, async (manager) => {
      const row = await manager.findOne(ExchangeRate, { where: { id, organisationId } });
      if (!row) throw new NotFoundException(`Exchange rate ${id} not found`);
      await manager.delete(ExchangeRate, { id, organisationId });
    });
  }

  /** The latest rate on or before a date. */
  async rateOn(
    manager: EntityManager,
    organisationId: string,
    currency: string,
    date: string,
  ): Promise<string | null> {
    const [row] = await manager.query(
      `SELECT rate FROM books.exchange_rates
        WHERE organisation_id = $1 AND currency = $2 AND rate_date <= $3
        ORDER BY rate_date DESC LIMIT 1`,
      [organisationId, currency, date],
    );
    return row ? normaliseRate(String(row.rate)) : null;
  }

  // ---------------- documents ----------------

  /**
   * Converts a foreign document's prices to rupees before the GST engine sees them. INR
   * parties pass through untouched. The rate is the one given, else the day's rate.
   */
  async prepare<L extends PricedLine>(
    manager: EntityManager,
    organisationId: string,
    party: Contact | null,
    date: string,
    givenRate: string | undefined,
    lines: L[],
    overallDiscountPaise: number | undefined,
  ): Promise<Prepared<L>> {
    const currency = party?.currency ?? 'INR';
    if (currency === 'INR')
      return { currency, rate: '1', foreign: false, lines, overallDiscountPaise, fcUnits: null };
    let rate = givenRate;
    if (rate !== undefined && !isRate(rate))
      throw new BusinessRuleException(
        'fx.rate',
        'The exchange rate must be a number above zero, up to 8 decimals',
      );
    rate ??= (await this.rateOn(manager, organisationId, currency, date)) ?? undefined;
    if (!rate)
      throw new BusinessRuleException(
        'fx.no_rate',
        `No ${currency} rate on or before ${date}: enter the exchange rate on the document, or add it under Accountant › Exchange Rates`,
      );
    rate = normaliseRate(rate);
    return {
      currency,
      rate,
      foreign: true,
      lines: lines.map((l) => ({
        ...l,
        unitPricePaise:
          l.unitPricePaise === undefined ? undefined : toBase(l.unitPricePaise, rate!),
        discountPaise: l.discountPaise === undefined ? undefined : toBase(l.discountPaise, rate!),
      })),
      overallDiscountPaise:
        overallDiscountPaise === undefined ? undefined : toBase(overallDiscountPaise, rate),
      fcUnits: lines.map((l) => l.unitPricePaise ?? 0),
    };
  }

  /** Lines of a saved foreign draft back in its currency, to rebuild at a new rate or date. */
  asForeign<L extends PricedLine>(
    lines: L[],
    saved: Array<{ fcUnitPricePaise: number | null; discountPaise: number }>,
    rate: string,
  ): L[] {
    return lines.map((l, i) => ({
      ...l,
      unitPricePaise: saved[i]?.fcUnitPricePaise ?? toForeign(l.unitPricePaise ?? 0, rate),
      discountPaise: toForeign(saved[i]?.discountPaise ?? 0, rate),
    }));
  }

  /** Writes currency, rate and foreign figures on a built document and its lines. */
  stamp(
    doc: {
      currency: string;
      exchangeRate: string;
      totalPaise: number;
      fcTotalPaise: number | null;
      fcBalancePaise: number | null;
    },
    lines: Array<{
      amountPaise: number;
      fcUnitPricePaise: number | null;
      fcAmountPaise: number | null;
    }>,
    prepared: Prepared<PricedLine>,
    balancePaise?: number,
  ): void {
    doc.currency = prepared.currency;
    doc.exchangeRate = prepared.foreign ? prepared.rate : '1';
    doc.fcTotalPaise = prepared.foreign ? toForeign(doc.totalPaise, prepared.rate) : null;
    doc.fcBalancePaise = prepared.foreign
      ? toForeign(balancePaise ?? doc.totalPaise, prepared.rate)
      : null;
    lines.forEach((l, i) => {
      l.fcUnitPricePaise = prepared.foreign ? (prepared.fcUnits?.[i] ?? null) : null;
      l.fcAmountPaise = prepared.foreign ? toForeign(l.amountPaise, prepared.rate) : null;
    });
  }

  // ---------------- receipts and payments ----------------

  /** A customer pays foreign invoices: fully allocated, realised gain or loss posted. */
  async receipt(
    manager: EntityManager,
    organisationId: string,
    customer: Contact,
    input: ForeignSettlementInput,
    actor: string,
  ): Promise<PaymentReceived> {
    const open = await manager.query(
      `SELECT id, invoice_no AS no, invoice_date::text AS date, balance_paise, fc_balance_paise, exchange_rate, journal_id
         FROM books.invoices WHERE organisation_id = $1 AND entity_id = $2 AND customer_id = $3
          AND status = 'posted' AND currency = $4 AND fc_balance_paise > 0 ORDER BY invoice_date, invoice_no`,
      [organisationId, input.entityId, customer.id, customer.currency],
    );
    const { entity, parts, problems } = await this.prepareSettlement(
      manager,
      organisationId,
      input,
      open,
    );
    if (problems.length) throw new BusinessRulesException('payment.invalid', problems);
    const accountOf = new Map<string, string>();
    for (const row of open)
      accountOf.set(row.id, await this.openItemAccount(manager, row.journal_id, 'invoice', row.id));
    await this.numbering.seedDefaults(manager, organisationId, entity.id);
    const paymentNo = await this.numbering.allocate(
      manager,
      organisationId,
      entity.id,
      'payment_received',
      input.date,
      entity.fyStartMonth,
    );
    const id = randomUUID();
    const built = foreignSettlementLines({
      direction: 'receipt',
      partyId: customer.id,
      moneyAccountId: input.accountId,
      fxAccountId: await this.systemAccount(
        manager,
        organisationId,
        entity.id,
        'fx_gain_loss',
        'Exchange gain or loss',
      ),
      bankChargesAccountId: input.bankChargesPaise
        ? await this.systemAccount(
            manager,
            organisationId,
            entity.id,
            'bank_charges',
            'Bank charges',
          )
        : null,
      amountPaise: input.amountPaise,
      bankChargesPaise: input.bankChargesPaise ?? 0,
      parts: parts.map((p) => ({ ...p, accountId: accountOf.get(p.id) })),
      subLedgerKind: 'invoice',
    });
    const rate = effectiveRate(input.amountPaise, input.fcAmountPaise);
    const journal = await this.journals.postNew(
      manager,
      organisationId,
      {
        entityId: entity.id,
        journalDate: input.date,
        narration: `Payment ${paymentNo} from ${customer.displayName} (${fcText(customer.currency, input.fcAmountPaise)} at ${rate})`,
        referenceNo: input.referenceNo ?? input.chequeNo ?? paymentNo,
        type: JournalType.Receipt,
        sourceKind: JournalSource.Receipt,
        sourceId: id,
        lines: built.lines,
      },
      actor,
      {},
    );
    const payment = await manager.save(
      manager.create(PaymentReceived, {
        id,
        organisationId,
        entityId: entity.id,
        customerId: customer.id,
        paymentNo,
        paymentDate: input.date,
        status: 'posted',
        mode: input.mode,
        referenceNo: input.referenceNo ?? null,
        chequeNo: input.chequeNo ?? null,
        chequeDate: input.chequeDate ?? null,
        depositAccountId: input.accountId,
        amountPaise: input.amountPaise,
        bankChargesPaise: input.bankChargesPaise ?? 0,
        tdsPaise: 0,
        appliedPaise: input.amountPaise,
        refundedPaise: 0,
        unappliedPaise: 0,
        currency: customer.currency,
        exchangeRate: rate,
        fcAmountPaise: input.fcAmountPaise,
        fxGainPaise: built.gainPaise,
        notes: input.notes ?? null,
        journalId: journal.id,
        createdBy: actor,
      }),
    );
    for (const p of parts) {
      await manager.save(
        manager.create(ReceivableApplication, {
          organisationId,
          entityId: entity.id,
          customerId: customer.id,
          sourceKind: 'payment',
          paymentId: id,
          creditNoteId: null,
          targetKind: 'invoice',
          invoiceId: p.id,
          amountPaise: p.carriedPaise,
          fcAmountPaise: p.fcPaise,
          appliedDate: input.date,
          journalId: null,
          status: 'active',
          createdBy: actor,
        }),
      );
      await manager.query(
        `UPDATE books.invoices SET balance_paise = balance_paise - $3, fc_balance_paise = fc_balance_paise - $4,
                version = version + 1, updated_at = now()
          WHERE organisation_id = $1 AND id = $2`,
        [organisationId, p.id, p.carriedPaise, p.fcPaise],
      );
    }
    return payment;
  }

  /** We pay foreign bills: fully allocated, realised gain or loss posted. */
  async payment(
    manager: EntityManager,
    organisationId: string,
    vendor: Contact,
    input: ForeignSettlementInput,
    actor: string,
    paymentRunId: string | null,
  ): Promise<PaymentMade> {
    if (paymentRunId)
      throw new BusinessRuleException(
        'fx.payment_run',
        'Foreign bills are paid one by one, not in a payment run',
      );
    const open = await manager.query(
      `SELECT id, bill_no AS no, bill_date::text AS date, balance_paise, fc_balance_paise, exchange_rate, journal_id
         FROM books.bills WHERE organisation_id = $1 AND entity_id = $2 AND vendor_id = $3
          AND status = 'posted' AND currency = $4 AND fc_balance_paise > 0 ORDER BY bill_date, bill_no`,
      [organisationId, input.entityId, vendor.id, vendor.currency],
    );
    const { entity, parts, problems } = await this.prepareSettlement(
      manager,
      organisationId,
      input,
      open,
    );
    if (problems.length) throw new BusinessRulesException('payment_made.invalid', problems);
    const accountOf = new Map<string, string>();
    for (const row of open)
      accountOf.set(row.id, await this.openItemAccount(manager, row.journal_id, 'bill', row.id));
    await this.numbering.seedDefaults(manager, organisationId, entity.id);
    const paymentNo = await this.numbering.allocate(
      manager,
      organisationId,
      entity.id,
      'payment_made',
      input.date,
      entity.fyStartMonth,
    );
    const id = randomUUID();
    const built = foreignSettlementLines({
      direction: 'payment',
      partyId: vendor.id,
      moneyAccountId: input.accountId,
      fxAccountId: await this.systemAccount(
        manager,
        organisationId,
        entity.id,
        'fx_gain_loss',
        'Exchange gain or loss',
      ),
      bankChargesAccountId: input.bankChargesPaise
        ? await this.systemAccount(
            manager,
            organisationId,
            entity.id,
            'bank_charges',
            'Bank charges',
          )
        : null,
      amountPaise: input.amountPaise,
      bankChargesPaise: input.bankChargesPaise ?? 0,
      parts: parts.map((p) => ({ ...p, accountId: accountOf.get(p.id) })),
      subLedgerKind: 'bill',
    });
    const rate = effectiveRate(input.amountPaise, input.fcAmountPaise);
    const journal = await this.journals.postNew(
      manager,
      organisationId,
      {
        entityId: entity.id,
        journalDate: input.date,
        narration: `Payment ${paymentNo} to ${vendor.displayName} (${fcText(vendor.currency, input.fcAmountPaise)} at ${rate})`,
        referenceNo: input.referenceNo ?? paymentNo,
        type: JournalType.Payment,
        sourceKind: JournalSource.Payment,
        sourceId: id,
        lines: built.lines,
      },
      actor,
      {},
    );
    const saved = await manager.save(
      manager.create(PaymentMade, {
        id,
        organisationId,
        entityId: entity.id,
        vendorId: vendor.id,
        paymentNo,
        paymentDate: input.date,
        status: 'posted',
        mode: input.mode,
        referenceNo: input.referenceNo ?? null,
        chequeNo: input.chequeNo ?? null,
        paidThroughAccountId: input.accountId,
        amountPaise: input.amountPaise,
        bankChargesPaise: input.bankChargesPaise ?? 0,
        appliedPaise: input.amountPaise,
        refundedPaise: 0,
        unappliedPaise: 0,
        paymentRunId: null,
        currency: vendor.currency,
        exchangeRate: rate,
        fcAmountPaise: input.fcAmountPaise,
        fxGainPaise: built.gainPaise,
        notes: input.notes ?? null,
        journalId: journal.id,
        createdBy: actor,
      }),
    );
    for (const p of parts) {
      await manager.save(
        manager.create(PayableApplication, {
          organisationId,
          entityId: entity.id,
          vendorId: vendor.id,
          sourceKind: 'payment',
          paymentId: id,
          vendorCreditId: null,
          targetKind: 'bill',
          billId: p.id,
          amountPaise: p.carriedPaise,
          fcAmountPaise: p.fcPaise,
          appliedDate: input.date,
          journalId: null,
          status: 'active',
          createdBy: actor,
        } as never),
      );
      await manager.query(
        `UPDATE books.bills SET balance_paise = balance_paise - $3, applied_paise = applied_paise + $3,
                fc_balance_paise = fc_balance_paise - $4, version = version + 1, updated_at = now()
          WHERE organisation_id = $1 AND id = $2`,
        [organisationId, p.id, p.carriedPaise, p.fcPaise],
      );
    }
    return saved;
  }

  private async prepareSettlement(
    manager: EntityManager,
    organisationId: string,
    input: ForeignSettlementInput,
    open: Array<{
      id: string;
      no: string;
      date: string | Date;
      balance_paise: string;
      fc_balance_paise: string;
      exchange_rate: string;
    }>,
  ) {
    const entity = await manager.findOne(LegalEntity, {
      where: { id: input.entityId, organisationId },
    });
    if (!entity) throw new NotFoundException(`Legal entity ${input.entityId} not found`);
    const problems: string[] = [];
    if (!(input.fcAmountPaise > 0)) problems.push('Enter the amount in the party’s currency');
    if (!(input.amountPaise > 0)) problems.push('Enter the amount in rupees, as the bank shows it');
    if ((input.bankChargesPaise ?? 0) > input.amountPaise)
      problems.push('Bank charges are more than the amount');
    if (!input.allocations?.length) problems.push('Choose the documents this settles');
    const allocated = (input.allocations ?? []).reduce((t, a) => t + a.fcPaise, 0);
    if (input.allocations?.length && allocated !== input.fcAmountPaise)
      problems.push(
        `Foreign payments must be fully allocated: ${allocated / 100} allocated of ${input.fcAmountPaise / 100}`,
      );
    for (const a of input.allocations ?? []) {
      const doc = open.find((d) => d.id === a.id);
      if (
        doc &&
        input.date <
          String(doc.date instanceof Date ? doc.date.toISOString() : doc.date).slice(0, 10)
      )
        problems.push(`${doc.no}: the payment cannot be dated before it`);
    }
    const result = settle(
      open.map((d) => ({
        id: d.id,
        balancePaise: Number(d.balance_paise),
        fcBalancePaise: Number(d.fc_balance_paise),
        rate: normaliseRate(String(d.exchange_rate)),
      })),
      input.allocations ?? [],
      input.amountPaise,
    );
    problems.push(...result.problems);
    return { entity, parts: result.parts, problems };
  }

  // ---------------- revaluation ----------------

  listRevaluations(organisationId: string, entityId: string): Promise<FxRevaluation[]> {
    return this.run(organisationId, (manager) =>
      manager.find(FxRevaluation, {
        where: { organisationId, entityId },
        order: { asOf: 'DESC', createdAt: 'DESC' },
      }),
    );
  }

  revaluationLines(organisationId: string, id: string): Promise<FxRevaluationLine[]> {
    return this.run(organisationId, (manager) =>
      manager.find(FxRevaluationLine, {
        where: { organisationId, revaluationId: id },
        order: { docKind: 'ASC', docNo: 'ASC' },
      }),
    );
  }

  preview(
    organisationId: string,
    entityId: string,
    asOf: string,
    rates: Record<string, string> = {},
  ): Promise<RevaluationPreview> {
    return this.run(organisationId, (manager) =>
      this.previewIn(manager, organisationId, entityId, asOf, rates),
    );
  }

  /** Posts the revaluation on `asOf` and its reversal on the next day. */
  runRevaluation(
    organisationId: string,
    entityId: string,
    asOf: string,
    rates: Record<string, string>,
    actor: string,
  ): Promise<FxRevaluation> {
    return this.run(organisationId, async (manager) => {
      const preview = await this.previewIn(manager, organisationId, entityId, asOf, rates);
      if (preview.existing)
        throw new BusinessRuleException(
          'fx.revaluation_exists',
          `Open balances were already revalued on ${asOf}; undo that run first`,
        );
      if (preview.missingRates.length)
        throw new BusinessRuleException(
          'fx.no_rate',
          `Enter the ${preview.missingRates.join(', ')} rate for ${asOf}`,
        );
      const moving = preview.lines.filter((l) => l.gainPaise !== 0);
      if (!moving.length)
        throw new BusinessRuleException(
          'fx.nothing',
          'Nothing to revalue: no open foreign balance moved',
        );
      const fx = await this.systemAccount(
        manager,
        organisationId,
        entityId,
        'fx_gain_loss',
        'Exchange gain or loss',
      );
      const runId = randomUUID();
      const lines = moving.map((l) => {
        // The open item's value changes by (revalued − carried): up on a receivable is a debit.
        const change = l.revaluedPaise - l.carriedPaise;
        const debit = l.docKind === 'invoice' ? change > 0 : change < 0;
        return {
          accountId: l.accountId,
          debitPaise: debit ? Math.abs(change) : 0,
          creditPaise: debit ? 0 : Math.abs(change),
          partyId: l.partyId,
          subLedgerKind: l.docKind,
          subLedgerId: l.docId,
          description:
            `${l.docNo ?? ''} ${fcText(l.currency, l.fcBalancePaise)} at ${l.rate}`.trim(),
        };
      });
      if (preview.gainPaise !== 0)
        lines.push({
          accountId: fx,
          debitPaise: preview.gainPaise < 0 ? -preview.gainPaise : 0,
          creditPaise: preview.gainPaise > 0 ? preview.gainPaise : 0,
          description: `Unrealised exchange ${preview.gainPaise > 0 ? 'gain' : 'loss'} on ${asOf}`,
        } as never);
      const journal = await this.journals.postNew(
        manager,
        organisationId,
        {
          entityId,
          journalDate: asOf,
          narration: `Revaluation of open foreign balances on ${asOf}`,
          type: JournalType.Journal,
          sourceKind: JournalSource.Fx,
          sourceId: runId,
          lines,
        },
        actor,
        {},
      );
      const reversal = await this.journals.reverseIn(
        manager,
        organisationId,
        journal.id,
        { reason: `Revaluation of ${asOf} reversed the next day`, date: addDays(asOf, 1) },
        actor,
      );
      const run = await manager.save(
        manager.create(FxRevaluation, {
          id: runId,
          organisationId,
          entityId,
          asOf,
          status: 'posted',
          rates: preview.rates,
          differencePaise: preview.gainPaise,
          journalId: journal.id,
          reversalJournalId: reversal.id,
          undoneReason: null,
          createdBy: actor,
        }),
      );
      await manager.save(
        moving.map((l) =>
          manager.create(FxRevaluationLine, {
            organisationId,
            revaluationId: run.id,
            docKind: l.docKind,
            docId: l.docId,
            docNo: l.docNo,
            partyId: l.partyId,
            accountId: l.accountId,
            currency: l.currency,
            fcBalancePaise: l.fcBalancePaise,
            rate: l.rate,
            carriedPaise: l.carriedPaise,
            revaluedPaise: l.revaluedPaise,
            differencePaise: l.gainPaise,
          }),
        ),
      );
      return run;
    });
  }

  /** Takes a revaluation back: both of its journals are reversed. */
  undoRevaluation(
    organisationId: string,
    id: string,
    reason: string,
    actor: string,
  ): Promise<FxRevaluation> {
    return this.run(organisationId, async (manager) => {
      const run = await manager.findOne(FxRevaluation, { where: { id, organisationId } });
      if (!run) throw new NotFoundException(`Revaluation ${id} not found`);
      if (run.status !== 'posted')
        throw new BusinessRuleException('fx.undone', 'This revaluation was already undone');
      if (!reason?.trim()) throw new BusinessRuleException('fx.reason', 'Give a reason');
      // The month-end journal is already marked reversed by its next-day reversal, so the
      // undo is: an opposite entry on the month end, and a reversal of the next-day entry.
      const lines = await manager.find(JournalLine, {
        where: { organisationId, journalId: run.journalId! },
        order: { lineNo: 'ASC' },
      });
      await this.journals.postNew(
        manager,
        organisationId,
        {
          entityId: run.entityId,
          journalDate: run.asOf,
          narration: `Revaluation of ${run.asOf} undone: ${reason}`,
          type: JournalType.Journal,
          sourceKind: JournalSource.Fx,
          sourceId: run.id,
          lines: lines.map((l) => ({
            accountId: l.accountId,
            debitPaise: l.creditPaise,
            creditPaise: l.debitPaise,
            partyId: l.partyId ?? undefined,
            subLedgerKind: l.subLedgerKind ?? undefined,
            subLedgerId: l.subLedgerId ?? undefined,
            description: l.description ?? undefined,
          })),
        },
        actor,
        {},
      );
      if (run.reversalJournalId)
        await this.journals.reverseIn(
          manager,
          organisationId,
          run.reversalJournalId,
          { reason: `Revaluation undone: ${reason}`, date: addDays(run.asOf, 1) },
          actor,
        );
      Object.assign(run, { status: 'undone', undoneReason: reason });
      return manager.save(run);
    });
  }

  private async previewIn(
    manager: EntityManager,
    organisationId: string,
    entityId: string,
    asOf: string,
    given: Record<string, string>,
  ): Promise<RevaluationPreview> {
    const entity = await manager.findOne(LegalEntity, { where: { id: entityId, organisationId } });
    if (!entity) throw new NotFoundException(`Legal entity ${entityId} not found`);
    const docs: Array<{
      kind: 'invoice' | 'bill';
      id: string;
      no: string | null;
      party_id: string;
      party_name: string;
      currency: string;
      balance_paise: string;
      fc_balance_paise: string;
      exchange_rate: string;
      journal_id: string;
    }> = await manager.query(
      `SELECT 'invoice' AS kind, i.id, i.invoice_no AS no, i.customer_id AS party_id, c.display_name AS party_name,
              i.currency, i.balance_paise, i.fc_balance_paise, i.exchange_rate, i.journal_id
         FROM books.invoices i JOIN books.contacts c ON c.id = i.customer_id
        WHERE i.organisation_id = $1 AND i.entity_id = $2 AND i.status = 'posted' AND i.currency <> 'INR'
          AND i.fc_balance_paise > 0 AND i.invoice_date <= $3
       UNION ALL
       SELECT 'bill', b.id, b.bill_no, b.vendor_id, c.display_name, b.currency, b.balance_paise,
              b.fc_balance_paise, b.exchange_rate, b.journal_id
         FROM books.bills b JOIN books.contacts c ON c.id = b.vendor_id
        WHERE b.organisation_id = $1 AND b.entity_id = $2 AND b.status = 'posted' AND b.currency <> 'INR'
          AND b.fc_balance_paise > 0 AND b.bill_date <= $3
        ORDER BY 1, 3`,
      [organisationId, entityId, asOf],
    );
    const rates: Record<string, string> = {};
    const missing: string[] = [];
    for (const currency of [...new Set(docs.map((d) => d.currency))]) {
      const raw = given[currency];
      if (raw !== undefined && !isRate(raw))
        throw new BusinessRuleException(
          'fx.rate',
          `The ${currency} rate must be a number above zero`,
        );
      const rate = raw ?? (await this.rateOn(manager, organisationId, currency, asOf));
      if (rate) rates[currency] = normaliseRate(rate);
      else missing.push(currency);
    }
    const lines: RevaluationPreview['lines'] = [];
    for (const d of docs) {
      const rate = rates[d.currency];
      if (!rate) continue;
      const { revaluedPaise } = revalue(
        {
          id: d.id,
          balancePaise: Number(d.balance_paise),
          fcBalancePaise: Number(d.fc_balance_paise),
        },
        rate,
      );
      const carried = Number(d.balance_paise);
      lines.push({
        docKind: d.kind,
        docId: d.id,
        docNo: d.no,
        partyId: d.party_id,
        partyName: d.party_name,
        accountId: await this.openItemAccount(manager, d.journal_id, d.kind, d.id),
        currency: d.currency,
        fcBalancePaise: Number(d.fc_balance_paise),
        documentRate: normaliseRate(String(d.exchange_rate)),
        rate,
        carriedPaise: carried,
        revaluedPaise,
        gainPaise: d.kind === 'invoice' ? revaluedPaise - carried : carried - revaluedPaise,
      });
    }
    const existing = await manager.findOne(FxRevaluation, {
      where: { organisationId, entityId, asOf, status: 'posted' },
    });
    return {
      asOf,
      rates,
      missingRates: missing,
      lines,
      gainPaise: lines.reduce((t, l) => t + l.gainPaise, 0),
      existing,
    };
  }

  // ---------------- helpers ----------------

  private async openItemAccount(
    manager: EntityManager,
    journalId: string,
    kind: string,
    id: string,
  ): Promise<string> {
    const [row] = await manager.query(
      `SELECT account_id FROM books.journal_lines WHERE journal_id = $1 AND sub_ledger_kind = $2 AND sub_ledger_id = $3 LIMIT 1`,
      [journalId, kind, id],
    );
    if (!row) throw new BusinessRuleException('fx.open_item', `No open item for ${kind} ${id}`);
    return row.account_id;
  }

  private async systemAccount(
    manager: EntityManager,
    organisationId: string,
    entityId: string,
    key: string,
    name: string,
  ): Promise<string> {
    const account = await this.accounts.resolve(manager, organisationId, entityId, key);
    if (!account) throw new BusinessRuleException('fx.account', `No ${name} account in the chart`);
    return account.id;
  }

  private run<T>(organisationId: string, work: (manager: EntityManager) => Promise<T>): Promise<T> {
    return this.orgContext.run(organisationId, work).catch((error) => {
      throw mapLedgerError(error);
    });
  }
}

/** Rupees per unit implied by a payment: the rate the bank actually gave. */
export function effectiveRate(paise: number, fcPaise: number): string {
  if (!fcPaise) return '1.00000000';
  const units = (BigInt(paise) * 100_000_000n * 2n + BigInt(fcPaise)) / (BigInt(fcPaise) * 2n);
  return normaliseRate(`${units / 100_000_000n}.${String(units % 100_000_000n).padStart(8, '0')}`);
}

export function fcText(currency: string, fcPaise: number): string {
  const symbol = CURRENCIES[currency]?.symbol ?? `${currency} `;
  return `${symbol}${(fcPaise / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
