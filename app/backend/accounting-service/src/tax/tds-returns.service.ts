import { Injectable, NotFoundException } from '@nestjs/common';
import { EntityManager, In } from 'typeorm';
import { BusinessRuleException, BusinessRulesException } from '../common/books-errors';
import { OrgContext } from '../common/org-context.service';
import { Contact } from '../contacts/contacts.entities';
import { Form26asEntry, Form26asImport, TdsChallan } from '../gst/gst-compliance.entities';
import { AllocateDto, CreateChallanDto, Import26asDto } from '../gst/gst-compliance.dto';
import { form26qDue } from '../gst/filing-calendar';
import { LegalEntity } from '../legal-entities/legal-entity.entity';
import { AccountsService } from '../ledger/accounts.service';
import { Account } from '../ledger/entities/account.entity';
import { AccountType, JournalSource } from '../ledger/entities/ledger.enums';
import { JournalsService, LineInput, mapLedgerError } from '../ledger/journals.service';
import { PaymentReceived } from '../receivables/receivables.entities';
import { financialYearOf, quarterOf } from './rules/effective';
import { TaxSettings, TdsCertificate, TdsDeduction } from './tax.entities';
import { BooksTds, build26q, match26as, parse26as } from './tds-return-rules';

export interface DeductionView extends TdsDeduction {
  challanLabel: string | null;
}

export interface TcsRow {
  account: string;
  accountName: string;
  journalId: string;
  journalNo: string | null;
  date: string;
  narration: string | null;
  party: string | null;
  debitPaise: number;
  creditPaise: number;
}

const challanLabel = (c: TdsChallan) =>
  `${c.bsrCode} / ${c.challanDate.split('-').reverse().join('-')} / ${c.challanSerial}`;
const previousMonthDate = (date: string) => {
  const [y, m] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 10);
};

/** TDS challans, Form 26Q data, Form 26AS reconciliation and the TCS register (Spec 3 §8.2). */
@Injectable()
export class TdsReturnsService {
  constructor(
    private readonly orgContext: OrgContext,
    private readonly accounts: AccountsService,
    private readonly journals: JournalsService,
  ) {}

  private run<T>(organisationId: string, work: (manager: EntityManager) => Promise<T>): Promise<T> {
    return this.orgContext.run(organisationId, work);
  }

  private async entity(
    manager: EntityManager,
    organisationId: string,
    id: string,
  ): Promise<LegalEntity> {
    const e = await manager.findOne(LegalEntity, { where: { id, organisationId } });
    if (!e) throw new NotFoundException(`Legal entity ${id} not found`);
    return e;
  }

  // ---------------------------------------------------------------- deductions and challans

  deductions(
    organisationId: string,
    entityId: string,
    fy: string,
    quarter?: number,
    unallocated?: boolean,
  ): Promise<DeductionView[]> {
    return this.run(organisationId, async (manager) => {
      const where: Record<string, unknown> = { organisationId, entityId, fy, status: 'active' };
      if (quarter) where.quarter = quarter;
      const rows = (await manager.find(TdsDeduction, { where, order: { txnDate: 'ASC' } })).filter(
        (d) => d.tdsPaise > 0 && (!unallocated || !d.challanId),
      );
      const challans = await manager.find(TdsChallan, { where: { organisationId, entityId, fy } });
      return rows.map((d) => {
        const c = challans.find((x) => x.id === d.challanId);
        return { ...d, challanLabel: c ? challanLabel(c) : null };
      });
    });
  }

  challans(
    organisationId: string,
    entityId: string,
    fy: string,
  ): Promise<Array<TdsChallan & { allocatedPaise: number; deductions: number }>> {
    return this.run(organisationId, async (manager) => {
      const rows = await manager.find(TdsChallan, {
        where: { organisationId, entityId, fy },
        order: { challanDate: 'DESC' },
      });
      const deductions = rows.length
        ? await manager.find(TdsDeduction, {
            where: { organisationId, challanId: In(rows.map((c) => c.id)) },
          })
        : [];
      return rows.map((c) => {
        const own = deductions.filter((d) => d.challanId === c.id && d.status === 'active');
        return {
          ...c,
          allocatedPaise: own.reduce((t, d) => t + d.tdsPaise, 0),
          deductions: own.length,
        };
      });
    });
  }

  private async allocatable(
    manager: EntityManager,
    organisationId: string,
    entityId: string,
    section: string,
    ids: string[],
    challanId: string | null,
  ): Promise<TdsDeduction[]> {
    if (!ids.length) return [];
    const rows = await manager.find(TdsDeduction, {
      where: { organisationId, entityId, id: In(ids) },
      lock: { mode: 'pessimistic_write' },
    });
    const problems: string[] = [];
    if (rows.length !== new Set(ids).size)
      problems.push('Some deductions were not found in this company');
    for (const d of rows) {
      if (d.status !== 'active')
        problems.push(`${d.deducteeName} ${d.txnDate}: deduction is reversed`);
      if (d.tdsPaise <= 0) problems.push(`${d.deducteeName} ${d.txnDate}: no TDS was deducted`);
      if (d.section !== section)
        problems.push(
          `${d.deducteeName} ${d.txnDate}: section ${d.section}, the challan is for ${section}`,
        );
      if (d.challanId && d.challanId !== challanId)
        problems.push(`${d.deducteeName} ${d.txnDate}: already paid by another challan`);
    }
    if (new Set(rows.map((d) => `${d.fy}Q${d.quarter}`)).size > 1)
      problems.push('A challan pays deductions of one quarter');
    if (problems.length) throw new BusinessRulesException('tds_challan.allocation', problems);
    return rows;
  }

  /** Records a challan (TDS paid to the government) and the deductions it pays. */
  createChallan(organisationId: string, dto: CreateChallanDto, actor: string): Promise<TdsChallan> {
    return this.run(organisationId, async (manager) => {
      const entity = await this.entity(manager, organisationId, dto.entityId);
      const deductions = await this.allocatable(
        manager,
        organisationId,
        entity.id,
        dto.section,
        dto.deductionIds,
        null,
      );
      const amounts = {
        taxPaise: dto.taxPaise ?? 0,
        surchargePaise: dto.surchargePaise ?? 0,
        cessPaise: dto.cessPaise ?? 0,
        interestPaise: dto.interestPaise ?? 0,
        feePaise: dto.feePaise ?? 0,
        otherPaise: dto.otherPaise ?? 0,
      };
      const total = Object.values(amounts).reduce((t, v) => t + v, 0);
      if (total <= 0)
        throw new BusinessRuleException('tds_challan.amount', 'Enter the amounts paid');
      const allocated = deductions.reduce((t, d) => t + d.tdsPaise, 0);
      if (allocated > amounts.taxPaise + amounts.surchargePaise + amounts.cessPaise)
        throw new BusinessRuleException(
          'tds_challan.short',
          `The deductions chosen are ₹${(allocated / 100).toFixed(2)}, more than the challan's tax`,
        );
      // The quarter is the deductions' (March TDS paid in April belongs to Q4).
      const basis = deductions[0]?.txnDate ?? previousMonthDate(dto.challanDate);
      const challan = manager.create(TdsChallan, {
        organisationId,
        entityId: entity.id,
        section: dto.section,
        fy: deductions[0]?.fy ?? financialYearOf(basis),
        quarter: deductions[0]?.quarter ?? quarterOf(basis),
        ...amounts,
        totalPaise: total,
        challanDate: dto.challanDate,
        bsrCode: dto.bsrCode,
        challanSerial: dto.challanSerial,
        minorHead: '200',
        paidFromAccountId: dto.paidFromAccountId ?? null,
        journalId: null,
        status: 'active',
        notes: dto.notes ?? null,
        createdBy: actor,
      });
      if (dto.paidFromAccountId)
        challan.journalId = await this.postPayment(
          manager,
          organisationId,
          entity.id,
          challan,
          dto.paidFromAccountId,
          actor,
        );
      let saved: TdsChallan;
      try {
        saved = await manager.save(challan);
      } catch (error) {
        if (
          (error as { code?: string }).code === '23505' ||
          (error as { driverError?: { code?: string } }).driverError?.code === '23505'
        )
          throw new BusinessRuleException(
            'tds_challan.duplicate',
            'A challan with this BSR code, date and serial is already recorded',
          );
        throw error;
      }
      for (const d of deductions) d.challanId = saved.id;
      await manager.save(deductions);
      return saved;
    });
  }

  /** Dr TDS payable (tax), Dr interest, Dr other expenses (fee, other), Cr bank. */
  private async postPayment(
    manager: EntityManager,
    organisationId: string,
    entityId: string,
    c: TdsChallan,
    bankId: string,
    actor: string,
  ): Promise<string> {
    const bank = await manager.findOne(Account, {
      where: { id: bankId, organisationId, entityId },
    });
    if (!bank || ![AccountType.Bank, AccountType.Cash].includes(bank.accountType as AccountType))
      throw new BusinessRuleException('tds_challan.paid_from', 'Choose a bank or cash account');
    const resolve = async (key: string) => {
      const a = await this.accounts.resolve(manager, organisationId, entityId, key, {
        exact: true,
      });
      if (!a) throw new BusinessRuleException('tds_challan.account', `Account ${key} not found`);
      return a.id;
    };
    const lines: LineInput[] = [];
    const tax = c.taxPaise + c.surchargePaise + c.cessPaise;
    if (tax)
      lines.push({
        accountId: await resolve('tds_payable'),
        debitPaise: tax,
        creditPaise: 0,
        description: `TDS ${c.section}`,
      });
    if (c.interestPaise)
      lines.push({
        accountId: await resolve('interest_expense'),
        debitPaise: c.interestPaise,
        creditPaise: 0,
        description: 'Interest on late TDS',
      });
    if (c.feePaise + c.otherPaise)
      lines.push({
        accountId: await resolve('other_expenses'),
        debitPaise: c.feePaise + c.otherPaise,
        creditPaise: 0,
        description: 'TDS late fee and other',
      });
    lines.push({
      accountId: bank.id,
      debitPaise: 0,
      creditPaise: c.totalPaise,
      description: `TDS challan ${c.bsrCode}/${c.challanSerial}`,
    });
    try {
      const journal = await this.journals.postNew(
        manager,
        organisationId,
        {
          entityId,
          journalDate: c.challanDate,
          narration: `TDS ${c.section} paid, challan ${c.bsrCode} ${c.challanDate} ${c.challanSerial}`,
          referenceNo: `${c.bsrCode}/${c.challanSerial}`,
          sourceKind: JournalSource.Tds,
          lines,
        },
        actor,
        {},
      );
      return journal.id;
    } catch (error) {
      throw mapLedgerError(error);
    }
  }

  allocate(organisationId: string, challanId: string, dto: AllocateDto): Promise<TdsChallan> {
    return this.run(organisationId, async (manager) => {
      const c = await this.challan(manager, organisationId, challanId);
      const rows = await this.allocatable(
        manager,
        organisationId,
        c.entityId,
        c.section,
        dto.deductionIds,
        c.id,
      );
      if (rows.some((d) => d.fy !== c.fy || d.quarter !== c.quarter))
        throw new BusinessRuleException(
          'tds_challan.quarter',
          `This challan pays Q${c.quarter} ${c.fy}`,
        );
      const already = await manager.find(TdsDeduction, {
        where: { organisationId, challanId: c.id, status: 'active' },
      });
      const total = [...already.filter((d) => !rows.some((r) => r.id === d.id)), ...rows].reduce(
        (t, d) => t + d.tdsPaise,
        0,
      );
      if (total > c.taxPaise + c.surchargePaise + c.cessPaise)
        throw new BusinessRuleException(
          'tds_challan.short',
          `Allocated ₹${(total / 100).toFixed(2)} would be more than the challan's tax`,
        );
      for (const d of rows) d.challanId = c.id;
      await manager.save(rows);
      return c;
    });
  }

  voidChallan(
    organisationId: string,
    id: string,
    reason: string,
    actor: string,
  ): Promise<TdsChallan> {
    return this.run(organisationId, async (manager) => {
      const c = await this.challan(manager, organisationId, id);
      if (c.journalId)
        await this.journals.reverseIn(
          manager,
          organisationId,
          c.journalId,
          { reason: `TDS challan voided: ${reason}`, date: c.challanDate },
          actor,
        );
      await manager.update(TdsDeduction, { organisationId, challanId: c.id }, { challanId: null });
      c.status = 'void';
      c.notes = [c.notes, `Voided: ${reason}`].filter(Boolean).join('\n');
      return manager.save(c);
    });
  }

  private async challan(
    manager: EntityManager,
    organisationId: string,
    id: string,
  ): Promise<TdsChallan> {
    const c = await manager.findOne(TdsChallan, {
      where: { id, organisationId },
      lock: { mode: 'pessimistic_write' },
    });
    if (!c) throw new NotFoundException(`TDS challan ${id} not found`);
    if (c.status === 'void')
      throw new BusinessRuleException('tds_challan.void', 'This challan is void');
    return c;
  }

  // ---------------------------------------------------------------- Form 26Q

  form26q(organisationId: string, entityId: string, fy: string, quarter: number) {
    return this.run(organisationId, async (manager) => {
      const settings = await manager.findOne(TaxSettings, { where: { organisationId, entityId } });
      const deductions = (
        await manager.find(TdsDeduction, {
          where: { organisationId, entityId, fy, quarter, status: 'active' },
          order: { txnDate: 'ASC' },
        })
      ).filter((d) => d.tdsPaise > 0 || d.reason === 'lower_certificate');
      const challanIds = [
        ...new Set(deductions.map((d) => d.challanId).filter((x): x is string => !!x)),
      ];
      const challans = challanIds.length
        ? await manager.find(TdsChallan, {
            where: { organisationId, id: In(challanIds), status: 'active' },
            order: { challanDate: 'ASC' },
          })
        : [];
      const certs = await manager.find(TdsCertificate, { where: { organisationId, entityId } });
      const built = build26q({
        tan: settings?.tan ?? null,
        fy,
        quarter,
        challans,
        deductees: deductions.map((d) => ({
          challanId: d.challanId,
          section: d.section,
          pan: d.pan,
          deducteeName: d.deducteeName,
          deducteeKind: d.deducteeKind,
          txnDate: d.txnDate,
          basePaise: d.basePaise,
          rateBp: d.rateBp,
          tdsPaise: d.tdsPaise,
          reason: d.reason,
          certificateNo: certs.find((c) => c.id === d.certificateId)?.certificateNo ?? null,
        })),
      });
      const q = `Q${quarter}`;
      return {
        fy,
        quarter,
        dueDate: form26qDue(fy, quarter as 1 | 2 | 3 | 4),
        deductions: deductions.length,
        challans: challans.length,
        tdsPaise: deductions.reduce((t, d) => t + d.tdsPaise, 0),
        depositedPaise: challans.reduce(
          (t, c) => t + c.taxPaise + c.surchargePaise + c.cessPaise,
          0,
        ),
        problems: built.problems,
        files: [
          { fileName: `26Q_${fy}_${q}_challans.csv`, content: built.challansCsv },
          { fileName: `26Q_${fy}_${q}_deductees.csv`, content: built.deducteesCsv },
        ],
      };
    });
  }

  // ---------------------------------------------------------------- Form 26AS

  import26as(organisationId: string, dto: Import26asDto, actor: string) {
    return this.run(organisationId, async (manager) => {
      const entity = await this.entity(manager, organisationId, dto.entityId);
      const parsed = parse26as(dto.content);
      if (!parsed.rows.length)
        throw new BusinessRulesException('form26as.invalid', parsed.problems);
      const outside = parsed.rows.filter((r) => financialYearOf(r.txnDate) !== dto.fy);
      if (outside.length)
        parsed.problems.push(`${outside.length} rows are outside ${dto.fy} and were left out`);
      const rows = parsed.rows.filter((r) => financialYearOf(r.txnDate) === dto.fy);
      const imp = await manager.save(
        manager.create(Form26asImport, {
          organisationId,
          entityId: entity.id,
          fy: dto.fy,
          fileName: dto.fileName ?? null,
          rowsRead: rows.length,
          importedBy: actor,
          importedAt: new Date(),
        }),
      );
      // A new upload replaces the year's rows (26AS is cumulative), keeping TANs already linked.
      const old = await manager.find(Form26asEntry, {
        where: { organisationId, entityId: entity.id, fy: dto.fy },
      });
      await manager.delete(Form26asEntry, { organisationId, entityId: entity.id, fy: dto.fy });
      const saved = await manager.save(
        rows.map((r) =>
          manager.create(Form26asEntry, {
            organisationId,
            entityId: entity.id,
            importId: imp.id,
            fy: dto.fy,
            kind: 'tds',
            deductorName: r.deductorName,
            deductorTan: r.deductorTan,
            section: r.section,
            txnDate: r.txnDate,
            amountPaidPaise: r.amountPaidPaise,
            taxPaise: r.taxPaise,
            bookingStatus: r.bookingStatus,
            matchStatus: 'not_in_books',
            contactId:
              old.find((o) => o.deductorTan === r.deductorTan && o.contactId)?.contactId ?? null,
            matchedPaise: 0,
            note: null,
            raw: r.raw,
            createdBy: actor,
          }),
        ),
      );
      await this.rematch(manager, organisationId, entity.id, dto.fy, saved);
      return {
        ...(await this.list26asIn(manager, organisationId, entity.id, dto.fy)),
        problems: parsed.problems,
      };
    });
  }

  private async rematch(
    manager: EntityManager,
    organisationId: string,
    entityId: string,
    fy: string,
    entries: Form26asEntry[],
  ) {
    const customers = await manager.find(Contact, {
      where: { organisationId, entityId, isCustomer: true },
    });
    const from = `${fy.slice(0, 4)}-04-01`;
    const to = `${Number(fy.slice(0, 4)) + 1}-03-31`;
    const payments = await manager
      .getRepository(PaymentReceived)
      .createQueryBuilder('p')
      .where(
        `p.organisationId = :organisationId AND p.entityId = :entityId AND p.status = 'posted' AND p.tdsPaise > 0`,
        { organisationId, entityId },
      )
      .andWhere('p.paymentDate BETWEEN :from AND :to', { from, to })
      .getMany();
    const linked = new Map<string, string[]>();
    for (const e of entries.filter((x) => x.contactId))
      linked.set(e.contactId!, [...(linked.get(e.contactId!) ?? []), e.deductorTan]);
    const books: BooksTds[] = [];
    for (const c of customers) {
      const own = payments.filter((p) => p.customerId === c.id);
      for (const q of [1, 2, 3, 4]) {
        const tds = own
          .filter((p) => quarterOf(p.paymentDate) === q)
          .reduce((t, p) => t + p.tdsPaise, 0);
        books.push({
          contactId: c.id,
          name: c.companyName || c.displayName,
          tans: linked.get(c.id) ?? [],
          quarter: q,
          tdsPaise: tds,
        });
      }
    }
    const results = match26as(
      entries.map((e) => ({ ...e, quarter: quarterOf(e.txnDate) })),
      books,
    );
    entries.forEach((e, i) =>
      Object.assign(e, {
        contactId: results[i].contactId,
        matchStatus: results[i].status,
        matchedPaise: results[i].matchedPaise,
        note: results[i].note,
      }),
    );
    await manager.save(entries);
  }

  list26as(organisationId: string, entityId: string, fy: string) {
    return this.run(organisationId, (manager) =>
      this.list26asIn(manager, organisationId, entityId, fy),
    );
  }

  private async list26asIn(
    manager: EntityManager,
    organisationId: string,
    entityId: string,
    fy: string,
  ) {
    const entries = await manager.find(Form26asEntry, {
      where: { organisationId, entityId, fy },
      order: { txnDate: 'ASC' },
    });
    const lastImport = await manager.findOne(Form26asImport, {
      where: { organisationId, entityId, fy },
      order: { importedAt: 'DESC' },
    });
    const contacts = entries.some((e) => e.contactId)
      ? await manager.find(Contact, {
          where: {
            organisationId,
            id: In([...new Set(entries.map((e) => e.contactId).filter((x): x is string => !!x))]),
          },
        })
      : [];
    const count = (s: string) => entries.filter((e) => e.matchStatus === s).length;
    return {
      fy,
      lastImport,
      counts: {
        matched: count('matched'),
        mismatch: count('mismatch'),
        notInBooks: count('not_in_books'),
      },
      totalPaise: entries.reduce((t, e) => t + e.taxPaise, 0),
      entries: entries.map((e) => ({
        ...e,
        contactName: contacts.find((c) => c.id === e.contactId)?.displayName ?? null,
      })),
    };
  }

  /** Says which customer a deductor (TAN) is; every row of that TAN in the year is matched again. */
  link26as(organisationId: string, id: string, contactId: string) {
    return this.run(organisationId, async (manager) => {
      const e = await manager.findOne(Form26asEntry, { where: { id, organisationId } });
      if (!e) throw new NotFoundException(`26AS row ${id} not found`);
      const contact = await manager.findOne(Contact, {
        where: { id: contactId, organisationId, entityId: e.entityId },
      });
      if (!contact?.isCustomer) throw new NotFoundException(`Customer ${contactId} not found`);
      const all = await manager.find(Form26asEntry, {
        where: { organisationId, entityId: e.entityId, fy: e.fy },
      });
      for (const row of all.filter((x) => x.deductorTan === e.deductorTan))
        row.contactId = contactId;
      await this.rematch(manager, organisationId, e.entityId, e.fy, all);
      return this.list26asIn(manager, organisationId, e.entityId, e.fy);
    });
  }

  // ---------------------------------------------------------------- TCS

  /** TCS collected (206C(1H)) and TCS receivable (GST TCS by marketplaces, 206C on us), from the ledger. */
  tcsRegister(organisationId: string, entityId: string, from: string, to: string) {
    return this.run(organisationId, async (manager) => {
      const rows: Array<Record<string, string | null>> = await manager.query(
        `SELECT a.system_key AS account, a.name AS account_name, j.id AS journal_id, j.journal_no, l.journal_date AS date,
                j.narration, c.display_name AS party, l.debit_paise, l.credit_paise
           FROM books.journal_lines l
           JOIN books.journals j ON j.id = l.journal_id AND j.status <> 'draft'
           JOIN books.accounts a ON a.id = l.account_id
           LEFT JOIN books.contacts c ON c.id = l.party_id
          WHERE l.organisation_id = $1 AND l.entity_id = $2 AND l.journal_date BETWEEN $3 AND $4
            AND a.system_key IN ('tcs_payable', 'tcs_receivable_gst', 'tcs_receivable_206c')
          ORDER BY l.journal_date, j.journal_no`,
        [organisationId, entityId, from, to],
      );
      const items: TcsRow[] = rows.map((r) => ({
        account: r.account!,
        accountName: r.account_name!,
        journalId: r.journal_id!,
        journalNo: r.journal_no,
        date:
          typeof r.date === 'string'
            ? r.date
            : new Date(r.date as unknown as Date).toISOString().slice(0, 10),
        narration: r.narration,
        party: r.party,
        debitPaise: Number(r.debit_paise),
        creditPaise: Number(r.credit_paise),
      }));
      const net = (key: string, sign: 1 | -1) =>
        items
          .filter((i) => i.account === key)
          .reduce((t, i) => t + sign * (i.creditPaise - i.debitPaise), 0);
      return {
        items,
        totals: {
          collectedPaise: net('tcs_payable', 1),
          gstTcsReceivablePaise: net('tcs_receivable_gst', -1),
          tcs206cReceivablePaise: net('tcs_receivable_206c', -1),
        },
      };
    });
  }
}
