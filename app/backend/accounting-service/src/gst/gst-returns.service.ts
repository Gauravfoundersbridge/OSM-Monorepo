import { Injectable, NotFoundException } from '@nestjs/common';
import { EntityManager, In } from 'typeorm';
import { BusinessRuleException, BusinessRulesException } from '../common/books-errors';
import { todayInIndia } from '../tax/tax-rates.service';
import { AccountsService } from '../ledger/accounts.service';
import { Account } from '../ledger/entities/account.entity';
import { AccountType, JournalSource } from '../ledger/entities/ledger.enums';
import { JournalsService, LineInput, mapLedgerError } from '../ledger/journals.service';
import {
  Bill,
  BillLine,
  Expense,
  VendorCredit,
  VendorCreditLine,
} from '../purchases/purchases.entities';
import { LegalEntity } from '../legal-entities/legal-entity.entity';
import { GstRegistration } from '../tax/tax.entities';
import { financialYearOf, quarterOf } from '../tax/rules/effective';
import { hsnDigitsRequired } from '../tax/rules/gst-rules';
import {
  GstReturn,
  Gstr1Section,
  Gstr2bEntry,
  ItcRegisterEntry,
  TdsChallan,
} from './gst-compliance.entities';
import { HeadsDto, MarkFiledDto, PrepareGstr3bDto } from './gst-compliance.dto';
import { GstSupport } from './gst-support.service';
import { buildGstr1, Gstr1Document } from './gstr1-rules';
import {
  computeGstr3b,
  Gstr3bInput,
  Heads,
  HEAD_KEYS,
  isQuarterEnd,
  monthEnd,
  noHeads,
  noTaxable,
  periodRange,
  TaxableHeads,
} from './gstr3b-rules';
import {
  daysLate,
  form26qDue,
  gstr1Due,
  gstr3bDue,
  lateFeeEstimate,
  monthsUpTo,
  tdsPaymentDue,
} from './filing-calendar';
import { TdsDeduction } from '../tax/tax.entities';

export interface ReturnView extends GstReturn {
  gstin: string;
  dueDate: string;
  sections?: Gstr1Section[];
}

export interface CalendarRow {
  kind: 'gstr1' | 'gstr3b' | 'tds_payment' | 'form26q';
  label: string;
  gstRegistrationId: string | null;
  gstin: string | null;
  period: string;
  dueDate: string;
  status: 'not_prepared' | 'prepared' | 'filed' | 'paid' | 'partly_paid' | 'due' | 'nothing_due';
  returnId: string | null;
  arn: string | null;
  filedOn: string | null;
  daysLate: number;
  lateFeeEstimatePaise: number;
}

const heads = (dto?: HeadsDto): Heads => ({
  igstPaise: dto?.igstPaise ?? 0,
  cgstPaise: dto?.cgstPaise ?? 0,
  sgstPaise: dto?.sgstPaise ?? 0,
  cessPaise: dto?.cessPaise ?? 0,
});
const addTaxable = (t: TaxableHeads, l: { taxablePaise: number } & Heads, sign = 1) => {
  t.taxablePaise += sign * l.taxablePaise;
  for (const k of HEAD_KEYS) t[`${k}Paise`] += sign * l[`${k}Paise`];
};
const addHeads = (t: Heads, l: Heads, sign = 1) => {
  for (const k of HEAD_KEYS) t[`${k}Paise`] += sign * l[`${k}Paise`];
};
const previousPeriod = (period: string, months: number) => {
  const [y, m] = period.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 - months, 1));
  return d.toISOString().slice(0, 7);
};

/**
 * GSTR-1 and GSTR-3B: prepare from the documents, download, mark filed (Spec 3 §8.1), and
 * the filing calendar of returns and TDS payments.
 */
@Injectable()
export class GstReturnsService {
  constructor(
    private readonly support: GstSupport,
    private readonly accounts: AccountsService,
    private readonly journals: JournalsService,
  ) {}

  // ---------------------------------------------------------------- common

  list(
    organisationId: string,
    entityId: string,
    registrationId?: string,
    type?: string,
  ): Promise<ReturnView[]> {
    return this.support.run(organisationId, async (manager) => {
      const where: Record<string, unknown> = { organisationId, entityId };
      if (registrationId) where.gstRegistrationId = registrationId;
      if (type) where.returnType = type;
      const rows = await manager.find(GstReturn, {
        where,
        order: { period: 'DESC', returnType: 'ASC' },
      });
      const regs = await manager.find(GstRegistration, { where: { organisationId, entityId } });
      return rows.map((r) =>
        this.view(
          r,
          regs.find((g) => g.id === r.gstRegistrationId)!,
        ),
      );
    });
  }

  get(organisationId: string, id: string): Promise<ReturnView> {
    return this.support.run(organisationId, async (manager) => {
      const r = await this.find(manager, organisationId, id);
      const reg = await this.support.registration(manager, organisationId, r.gstRegistrationId);
      const sections = await manager.find(Gstr1Section, {
        where: { organisationId, returnId: r.id },
      });
      return { ...this.view(r, reg), sections };
    });
  }

  /** The portal JSON of a prepared GSTR-1, to upload in the GST offline tool / portal. */
  async download(
    organisationId: string,
    id: string,
  ): Promise<{ fileName: string; content: string }> {
    const r = await this.get(organisationId, id);
    if (r.returnType !== 'gstr1' || !r.payload)
      throw new BusinessRuleException(
        'gst.no_json',
        'Only GSTR-1 has a JSON to upload; GSTR-3B is filed on the portal from these workings',
      );
    return {
      fileName: `GSTR1_${r.gstin}_${r.period.slice(5, 7)}${r.period.slice(0, 4)}.json`,
      content: JSON.stringify(r.payload, null, 2),
    };
  }

  private view(r: GstReturn, reg: GstRegistration): ReturnView {
    const dueDate =
      r.returnType === 'gstr1'
        ? gstr1Due(r.period, reg.filingFrequency)
        : gstr3bDue(r.period, reg.filingFrequency, reg.stateCode);
    return { ...r, gstin: reg.gstin, dueDate };
  }

  private async find(
    manager: EntityManager,
    organisationId: string,
    id: string,
    lock = false,
  ): Promise<GstReturn> {
    const r = await manager.findOne(GstReturn, {
      where: { id, organisationId },
      ...(lock ? { lock: { mode: 'pessimistic_write' as const } } : {}),
    });
    if (!r) throw new NotFoundException(`GST return ${id} not found`);
    return r;
  }

  private range(reg: GstRegistration, period: string) {
    if (reg.filingFrequency === 'quarterly' && !isQuarterEnd(period))
      throw new BusinessRuleException(
        'gst.quarterly_period',
        `${reg.gstin} files quarterly (QRMP): choose the quarter's last month (June, September, December or March)`,
      );
    const range = periodRange(period, reg.filingFrequency);
    if (range.to < reg.effectiveFrom)
      throw new BusinessRuleException(
        'gst.before_registration',
        `${reg.gstin} was registered from ${reg.effectiveFrom}`,
      );
    return range;
  }

  /** Saves (or replaces, while not filed) the return of a GSTIN, type and period. */
  private async upsert(
    manager: EntityManager,
    reg: GstRegistration,
    type: 'gstr1' | 'gstr3b',
    period: string,
    range: { from: string; to: string },
    values: Pick<GstReturn, 'summary' | 'payload' | 'documentIds' | 'issues'>,
    actor: string,
  ): Promise<GstReturn> {
    const existing = await manager.findOne(GstReturn, {
      where: {
        organisationId: reg.organisationId,
        gstRegistrationId: reg.id,
        returnType: type,
        period,
      },
      lock: { mode: 'pessimistic_write' },
    });
    if (existing?.status === 'filed')
      throw new BusinessRuleException(
        'gst.already_filed',
        `${type.toUpperCase()} for ${period} is filed (ARN ${existing.arn})`,
      );
    const row =
      existing ??
      manager.create(GstReturn, {
        organisationId: reg.organisationId,
        entityId: reg.entityId,
        gstRegistrationId: reg.id,
        returnType: type,
        period,
        createdBy: actor,
      });
    Object.assign(row, values, {
      periodFrom: range.from,
      periodTo: range.to,
      status: 'prepared',
      preparedAt: new Date(),
      preparedBy: actor,
    });
    return manager.save(row);
  }

  // ---------------------------------------------------------------- GSTR-1

  prepareGstr1(
    organisationId: string,
    registrationId: string,
    period: string,
    actor: string,
  ): Promise<ReturnView> {
    return this.support.run(organisationId, async (manager) => {
      const reg = await this.support.registration(manager, organisationId, registrationId);
      const range = this.range(reg, period);
      const docs = await this.support.salesDocuments(
        manager,
        organisationId,
        reg,
        range.from,
        range.to,
      );
      const result = buildGstr1({
        gstin: reg.gstin,
        stateCode: reg.stateCode,
        period,
        hsnDigits: hsnDigitsRequired(range.to, reg.aatoAbove5Cr),
        documents: docs,
      });
      const issues = [...result.issues];
      const ledger = await this.ledgerOutputTax(manager, reg, range.from, range.to);
      const returnTax =
        result.totals.igstPaise +
        result.totals.cgstPaise +
        result.totals.sgstPaise +
        result.totals.cessPaise;
      if (ledger.otherSources > 0 || ledger.total !== returnTax + ledger.rcmSales)
        issues.push({
          level: 'warning',
          code: 'gstr1.books_difference',
          message: `Output GST in the ledger for these dates is ₹${(ledger.total / 100).toFixed(2)}; the return has ₹${(returnTax / 100).toFixed(2)}. Journals other than invoices and credit notes touched output GST: check them before filing.`,
        });
      const saved = await this.upsert(
        manager,
        reg,
        'gstr1',
        period,
        range,
        {
          summary: {
            totals: result.totals,
            sections: result.sections.map((s) => ({
              key: s.key,
              table: s.table,
              label: s.label,
              totals: s.totals,
            })),
            fingerprint: this.fingerprint(docs),
          },
          payload: result.json,
          documentIds: result.documentIds,
          issues,
        },
        actor,
      );
      await manager.delete(Gstr1Section, { organisationId, returnId: saved.id });
      await manager.save(
        result.sections.map((s) =>
          manager.create(Gstr1Section, {
            organisationId,
            returnId: saved.id,
            section: s.key,
            rows: s.rows,
            documentIds: s.documentIds,
            taxablePaise: s.totals.taxablePaise,
            taxPaise:
              s.totals.igstPaise + s.totals.cgstPaise + s.totals.sgstPaise + s.totals.cessPaise,
          }),
        ),
      );
      const sections = await manager.find(Gstr1Section, {
        where: { organisationId, returnId: saved.id },
      });
      return { ...this.view(saved, reg), sections };
    });
  }

  /** What GSTR-1 covers, so a change after preparing is noticed before filing. */
  private fingerprint(docs: Gstr1Document[]): string {
    return docs
      .map((d) => `${d.id}:${d.status}:${d.totalPaise}`)
      .sort()
      .join('|');
  }

  /** Output GST credited in the ledger between two dates, by journal source. */
  private async ledgerOutputTax(
    manager: EntityManager,
    reg: GstRegistration,
    from: string,
    to: string,
  ) {
    const rows: Array<{ source: string; net: string }> = await manager.query(
      `SELECT j.source_kind AS source, COALESCE(sum(l.credit_paise - l.debit_paise), 0) AS net
         FROM books.journal_lines l
         JOIN books.journals j ON j.id = l.journal_id AND j.status <> 'draft'
         JOIN books.accounts a ON a.id = l.account_id
        WHERE l.organisation_id = $1 AND l.entity_id = $2 AND l.journal_date BETWEEN $3 AND $4
          AND a.system_key IN ('output_gst.igst', 'output_gst.cgst', 'output_gst.sgst', 'output_gst.cess')
          AND (l.gst_registration_id = $5 OR l.gst_registration_id IS NULL)
          AND j.source_kind <> 'gst'
        GROUP BY j.source_kind`,
      [reg.organisationId, reg.entityId, from, to, reg.id],
    );
    let total = 0;
    let otherSources = 0;
    for (const r of rows) {
      const net = Number(r.net);
      total += net;
      if (!['invoice', 'credit_note', 'reversal'].includes(r.source) && net !== 0)
        otherSources += Math.abs(net);
    }
    // Sales under reverse charge carry tax on the document but none in the ledger.
    const [rcm] = await manager.query(
      `SELECT COALESCE(sum(i.igst_paise + i.cgst_paise + i.sgst_paise + i.cess_paise), 0) AS tax
         FROM books.invoices i
        WHERE i.organisation_id = $1 AND i.gst_registration_id = $2 AND i.status = 'posted'
          AND i.reverse_charge AND i.invoice_date BETWEEN $3 AND $4`,
      [reg.organisationId, reg.id, from, to],
    );
    return { total, otherSources, rcmSales: -Number(rcm.tax) };
  }

  // ---------------------------------------------------------------- GSTR-3B

  prepareGstr3b(organisationId: string, dto: PrepareGstr3bDto, actor: string): Promise<ReturnView> {
    return this.support.run(organisationId, async (manager) => {
      const reg = await this.support.registration(manager, organisationId, dto.gstRegistrationId);
      const range = this.range(reg, dto.period);
      const docs = await this.support.salesDocuments(
        manager,
        organisationId,
        reg,
        range.from,
        range.to,
      );
      const input: Gstr3bInput = {
        outwardTaxable: noTaxable(),
        outwardZeroRated: noTaxable(),
        outwardNilExemptPaise: 0,
        inwardRcm: noTaxable(),
        outwardNonGstPaise: 0,
        interStateUnregistered: [],
        itc: {
          importGoods: noHeads(),
          importServices: noHeads(),
          rcm: noHeads(),
          isd: noHeads(),
          other: noHeads(),
        },
        reversals: { rules: noHeads(), others: noHeads() },
        ineligible: { section17_5: noHeads(), others: noHeads() },
        exemptInward: { interPaise: 0, intraPaise: 0 },
        openingCredit: noHeads(),
        interest: heads(dto.interest),
        lateFee: heads(dto.lateFee),
      };
      const notes: string[] = [];
      let rcmSalesPaise = 0;

      // ---- 3.1 and 3.2: outward supplies ----
      const unregistered = new Map<string, { taxablePaise: number; igstPaise: number }>();
      for (const d of docs.filter((x) => x.status === 'posted')) {
        const sign = d.kind === 'credit_note' ? -1 : 1;
        const zeroRated = d.treatment.startsWith('export') || d.treatment.startsWith('sez');
        for (const l of d.lines) {
          if (l.kind === 'exempt' || l.kind === 'nil_rated')
            input.outwardNilExemptPaise += sign * l.taxablePaise;
          else if (l.kind === 'non_gst') input.outwardNonGstPaise += sign * l.taxablePaise;
          else if (zeroRated) addTaxable(input.outwardZeroRated, l, sign);
          else if (d.reverseCharge) rcmSalesPaise += sign * l.taxablePaise;
          else addTaxable(input.outwardTaxable, l, sign);
          if (d.treatment === 'b2c' && d.supplyType === 'inter' && l.kind === 'gst') {
            const row = unregistered.get(d.placeOfSupply) ?? { taxablePaise: 0, igstPaise: 0 };
            row.taxablePaise += sign * l.taxablePaise;
            row.igstPaise += sign * l.igstPaise;
            unregistered.set(d.placeOfSupply, row);
          }
        }
      }
      input.interStateUnregistered = [...unregistered.entries()].map(([placeOfSupply, r]) => ({
        placeOfSupply,
        ...r,
      }));
      if (rcmSalesPaise)
        notes.push(
          `Sales under reverse charge (₹${(rcmSalesPaise / 100).toFixed(2)} taxable): the buyers pay that tax; not in 3.1.`,
        );

      // ---- purchases of the period ----
      const bills = await manager
        .getRepository(Bill)
        .createQueryBuilder('b')
        .where(
          `b.organisationId = :organisationId AND b.gstRegistrationId = :reg AND b.status = 'posted'`,
          { organisationId, reg: reg.id },
        )
        .andWhere('b.billDate BETWEEN :from AND :to', range)
        .andWhere("b.source <> 'opening'")
        .getMany();
      const billLines = bills.length
        ? await manager.find(BillLine, {
            where: { organisationId, billId: In(bills.map((b) => b.id)) },
          })
        : [];
      const kinds = await this.support.taxKinds(manager, organisationId, reg.entityId);
      for (const b of bills) {
        for (const l of billLines.filter((x) => x.billId === b.id)) {
          const kind = kinds.get(l.taxCode) ?? 'gst';
          if (kind !== 'gst') {
            if (b.supplyType === 'inter') input.exemptInward.interPaise += l.taxablePaise;
            else input.exemptInward.intraPaise += l.taxablePaise;
            continue;
          }
          if (b.reverseCharge) {
            addTaxable(input.inwardRcm, l);
            addHeads(l.itcBlocked ? input.ineligible.section17_5 : input.itc.rcm, l);
          } else if (l.itcBlocked) addHeads(input.ineligible.section17_5, l);
        }
      }
      const expenses = await manager
        .getRepository(Expense)
        .createQueryBuilder('e')
        .where(
          `e.organisationId = :organisationId AND e.gstRegistrationId = :reg AND e.status = 'posted'`,
          { organisationId, reg: reg.id },
        )
        .andWhere('e.expenseDate BETWEEN :from AND :to', range)
        .getMany();
      for (const e of expenses) {
        const tax: Heads = {
          igstPaise: e.igstPaise,
          cgstPaise: e.cgstPaise,
          sgstPaise: e.sgstPaise,
          cessPaise: e.cessPaise,
        };
        if (e.reverseCharge) {
          addTaxable(input.inwardRcm, { taxablePaise: e.amountPaise, ...tax });
          addHeads(e.itcBlocked ? input.ineligible.section17_5 : input.itc.rcm, tax);
        } else if (e.itcBlocked) addHeads(input.ineligible.section17_5, tax);
        // Expenses with GST are claimed by their date (no 2B matching for one-off expenses).
        else if (e.itcPaise > 0) addHeads(input.itc.other, tax);
      }

      // ---- 4A(5): ITC on bills — 2B-matched only when strict ----
      let deferred = noHeads();
      const claimable = (b: Bill) =>
        billLines.filter(
          (l) => l.billId === b.id && !l.itcBlocked && (kinds.get(l.taxCode) ?? 'gst') === 'gst',
        );
      if (reg.itcStrict) {
        const months =
          reg.filingFrequency === 'quarterly'
            ? [dto.period, previousPeriod(dto.period, 1), previousPeriod(dto.period, 2)]
            : [dto.period];
        const entries = await manager.find(Gstr2bEntry, {
          where: { organisationId, gstRegistrationId: reg.id, period: In(months), docType: 'inv' },
        });
        const claimed = entries.filter(
          (e) =>
            e.billId &&
            e.itcAvailable &&
            e.action !== 'disputed' &&
            (e.matchStatus === 'matched' || e.action === 'accepted'),
        );
        const claimedBills = claimed.length
          ? await manager.find(Bill, {
              where: { organisationId, id: In(claimed.map((e) => e.billId!)) },
            })
          : [];
        const claimedLines = claimedBills.length
          ? await manager.find(BillLine, {
              where: { organisationId, billId: In(claimedBills.map((b) => b.id)) },
            })
          : [];
        for (const e of claimed) {
          const bill = claimedBills.find((b) => b.id === e.billId);
          if (!bill || bill.status !== 'posted' || bill.reverseCharge) continue;
          const books = noHeads();
          for (const l of claimedLines.filter((x) => x.billId === bill.id && !x.itcBlocked))
            addHeads(books, l);
          // An accepted difference is claimed at the lower of 2B and books, head by head.
          const claim = noHeads();
          for (const k of HEAD_KEYS)
            claim[`${k}Paise`] =
              e.matchStatus === 'matched'
                ? books[`${k}Paise`]
                : Math.min(books[`${k}Paise`], e[`${k}Paise`]);
          addHeads(input.itc.other, claim);
        }
        const claimedIds = new Set(claimed.map((e) => e.billId));
        const everMatched = new Set(
          bills.length
            ? (
                await manager.find(Gstr2bEntry, {
                  where: {
                    organisationId,
                    gstRegistrationId: reg.id,
                    billId: In(bills.map((b) => b.id)),
                  },
                })
              ).map((e) => e.billId)
            : [],
        );
        for (const b of bills.filter(
          (x) => !x.reverseCharge && !claimedIds.has(x.id) && !everMatched.has(x.id),
        ))
          for (const l of claimable(b)) addHeads(deferred, l);
        if (HEAD_KEYS.some((k) => deferred[`${k}Paise`] > 0))
          notes.push(
            'ITC on bills of this period not yet in GSTR-2B is held back (strict claiming); it is claimed in the month the vendor reports it.',
          );
      } else {
        for (const b of bills.filter((x) => !x.reverseCharge))
          for (const l of claimable(b)) addHeads(input.itc.other, l);
        deferred = noHeads();
      }
      // Vendor credit notes received reduce ITC in the month of the note.
      const credits = await manager
        .getRepository(VendorCredit)
        .createQueryBuilder('v')
        .where(
          `v.organisationId = :organisationId AND v.gstRegistrationId = :reg AND v.status = 'posted'`,
          { organisationId, reg: reg.id },
        )
        .andWhere('v.creditDate BETWEEN :from AND :to', range)
        .getMany();
      const creditLines = credits.length
        ? await manager.find(VendorCreditLine, {
            where: { organisationId, vendorCreditId: In(credits.map((c) => c.id)) },
          })
        : [];
      for (const l of creditLines.filter((x) => !x.itcBlocked && x.itcPaise > 0))
        addHeads(input.itc.other, l, -1);

      // ---- 4B: reversals; reclaims back into 4A(5) ----
      const register = await manager.find(ItcRegisterEntry, {
        where: { organisationId, gstRegistrationId: reg.id, period: dto.period, status: 'posted' },
      });
      for (const r of register) {
        if (r.kind === 'reclaim') addHeads(input.itc.other, r);
        else if (['rule_42_43', 'section_17_5', 'gifts_samples'].includes(r.reasonCode))
          addHeads(input.reversals.rules, r);
        else addHeads(input.reversals.others, r);
      }

      // ---- opening credit: last filed 3B's closing credit, else what the CA enters ----
      const previous = await manager
        .getRepository(GstReturn)
        .createQueryBuilder('r')
        .where(
          `r.organisationId = :organisationId AND r.gstRegistrationId = :reg AND r.returnType = 'gstr3b'`,
          { organisationId, reg: reg.id },
        )
        .andWhere(`r.status = 'filed' AND r.period < :period`, { period: dto.period })
        .orderBy('r.period', 'DESC')
        .getOne();
      const carried = (previous?.summary as { result?: { closingCredit?: Heads } } | undefined)
        ?.result?.closingCredit;
      input.openingCredit = carried ?? heads(dto.openingCredit);
      if (!carried && !dto.openingCredit)
        notes.push(
          'No earlier GSTR-3B in Books: enter the credit ledger balance from the portal as the opening credit.',
        );

      const due = gstr3bDue(dto.period, reg.filingFrequency, reg.stateCode);
      const late = daysLate(due, null, todayInIndia());
      const result = computeGstr3b(input);
      const saved = await this.upsert(
        manager,
        reg,
        'gstr3b',
        dto.period,
        range,
        {
          summary: {
            input,
            result,
            deferredItc: deferred,
            rcmSalesPaise,
            notes,
            openingCreditFrom: carried ? previous!.period : null,
            lateFeeSuggestionPaise:
              late > 0 ? lateFeeEstimate(late, false, reg.aatoAbove5Cr) : null,
          },
          payload: null,
          documentIds: docs.map((d) => d.id).concat(bills.map((b) => b.id)),
          issues: result.warnings.map((w) => ({
            level: 'warning',
            code: 'gstr3b.warning',
            message: w,
          })),
        },
        actor,
      );
      return this.view(saved, reg);
    });
  }

  // ---------------------------------------------------------------- filing

  markFiled(
    organisationId: string,
    id: string,
    dto: MarkFiledDto,
    actor: string,
  ): Promise<ReturnView> {
    return this.support.run(organisationId, async (manager) => {
      const r = await this.find(manager, organisationId, id, true);
      const reg = await this.support.registration(manager, organisationId, r.gstRegistrationId);
      if (r.status === 'filed')
        throw new BusinessRuleException('gst.already_filed', `Already filed (ARN ${r.arn})`);
      if (dto.filedOn < r.periodTo)
        throw new BusinessRuleException(
          'gst.filed_early',
          'A return is filed after its period ends',
        );
      if (r.returnType === 'gstr1') {
        // Nothing may have changed since it was prepared: the lock covers exactly what was filed.
        const docs = await this.support.salesDocuments(
          manager,
          organisationId,
          reg,
          r.periodFrom,
          r.periodTo,
        );
        if (this.fingerprint(docs) !== (r.summary as { fingerprint?: string }).fingerprint)
          throw new BusinessRuleException(
            'gst.changed_since_prepared',
            'Sales documents changed after this GSTR-1 was prepared: prepare it again, upload the new JSON, then mark it filed',
          );
        const errors = r.issues.filter((i) => i.level === 'error');
        if (errors.length)
          throw new BusinessRulesException(
            'gst.return_errors',
            errors.map((e) => e.message),
          );
      } else {
        r.journalId = await this.postSetOff(manager, r, reg, dto, actor);
      }
      Object.assign(r, { status: 'filed', arn: dto.arn, filedOn: dto.filedOn, filedBy: actor });
      return this.view(await manager.save(r), reg);
    });
  }

  /**
   * GSTR-3B set-off journal: output tax cleared against the input tax used and the cash paid.
   * Reverse-charge credit of the month first moves into the regular input heads.
   */
  private async postSetOff(
    manager: EntityManager,
    r: GstReturn,
    reg: GstRegistration,
    dto: MarkFiledDto,
    actor: string,
  ): Promise<string | null> {
    const summary = r.summary as { input: Gstr3bInput; result: ReturnType<typeof computeGstr3b> };
    if (!summary?.result)
      throw new BusinessRuleException('gst.not_prepared', 'Prepare the GSTR-3B first');
    const { input, result } = summary;
    const org = r.organisationId;
    const account = async (key: string): Promise<Account> => {
      const a = await this.accounts.resolve(manager, org, reg.entityId, key, { exact: true });
      if (!a)
        throw new BusinessRuleException(
          'gst.account_missing',
          `Account ${key} not found in the chart`,
        );
      return a;
    };
    const lines: LineInput[] = [];
    const add = (
      accountId: string,
      debitPaise: number,
      creditPaise: number,
      description: string,
    ) => {
      if (debitPaise > 0 || creditPaise > 0)
        lines.push({ accountId, debitPaise, creditPaise, description, gstRegistrationId: reg.id });
    };
    for (const k of HEAD_KEYS) {
      const label = k.toUpperCase();
      // The liability of the head is output tax plus any credit reversed beyond what was there.
      const liability = result.utilisation.find((u) => u.head === k)!.liabilityPaise;
      const shortfall = Math.min(
        liability,
        Math.max(0, -(input.openingCredit[`${k}Paise`] + result.netItc[`${k}Paise`])),
      );
      add(
        (await account(`output_gst.${k}`)).id,
        liability - shortfall,
        0,
        `${label} on sales set off`,
      );
      // Reverse-charge credit claimed this month becomes ordinary credit.
      const rcmCredit = input.itc.rcm[`${k}Paise`];
      if (rcmCredit > 0) {
        add(
          (await account(`input_gst.${k}`)).id,
          rcmCredit,
          0,
          `${label} reverse-charge credit claimed`,
        );
        add(
          (await account('input_gst.rcm')).id,
          0,
          rcmCredit,
          `${label} reverse-charge credit claimed`,
        );
      }
      add(
        (await account(`input_gst.${k}`)).id,
        0,
        result.creditUsed[`${k}Paise`],
        `${label} credit used`,
      );
      // Reversals above the credit are paid back in cash.
      add(
        (await account(`input_gst.${k}`)).id,
        shortfall,
        0,
        `${label} credit reversed, paid in cash`,
      );
    }
    const rcmLiability = HEAD_KEYS.reduce((t, k) => t + result.cashForRcm[`${k}Paise`], 0);
    add((await account('output_gst.rcm')).id, rcmLiability, 0, 'Reverse-charge tax paid');
    const interest = HEAD_KEYS.reduce((t, k) => t + input.interest[`${k}Paise`], 0);
    const fee = HEAD_KEYS.reduce((t, k) => t + input.lateFee[`${k}Paise`], 0);
    add((await account('interest_expense')).id, interest, 0, 'Interest on GST');
    add((await account('other_expenses')).id, fee, 0, 'GST late fee');
    if (result.totalCashPaise > 0) {
      if (!dto.paidFromAccountId)
        throw new BusinessRuleException(
          'gst.paid_from',
          `₹${(result.totalCashPaise / 100).toFixed(2)} is paid in cash: choose the bank account it was paid from`,
        );
      const bank = await manager.findOne(Account, {
        where: { id: dto.paidFromAccountId, organisationId: org, entityId: reg.entityId },
      });
      if (!bank || ![AccountType.Bank, AccountType.Cash].includes(bank.accountType as AccountType))
        throw new BusinessRuleException('gst.paid_from', 'Choose a bank or cash account');
      add(bank.id, 0, result.totalCashPaise, `GSTR-3B ${r.period} paid`);
    }
    if (!lines.length) return null;
    try {
      const journal = await this.journals.postNew(
        manager,
        org,
        {
          entityId: reg.entityId,
          journalDate: dto.filedOn,
          narration: `GSTR-3B ${r.period} ${reg.gstin} set-off (ARN ${dto.arn})`,
          referenceNo: dto.arn,
          sourceKind: JournalSource.Gst,
          sourceId: r.id,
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

  // ---------------------------------------------------------------- calendar

  calendar(organisationId: string, entityId: string, date?: string): Promise<CalendarRow[]> {
    return this.support.run(organisationId, async (manager) => {
      const today = todayInIndia();
      const on = date ?? today;
      const regs = await manager.find(GstRegistration, {
        where: { organisationId, entityId, isActive: true },
      });
      const returns = await manager.find(GstReturn, { where: { organisationId, entityId } });
      // Months before the company started keeping its books here were filed elsewhere.
      const entity = await manager.findOne(LegalEntity, {
        where: { id: entityId, organisationId },
      });
      const booksFrom = entity?.booksBeginDate ?? '0000-00-00';
      const rows: CalendarRow[] = [];
      const lastMonth = on.slice(0, 7);
      for (const reg of regs) {
        for (const period of monthsUpTo(lastMonth)) {
          if (`${period}-31` < reg.effectiveFrom || monthEnd(period) < booksFrom) continue;
          if (reg.filingFrequency === 'quarterly' && !isQuarterEnd(period)) continue;
          for (const kind of ['gstr1', 'gstr3b'] as const) {
            const r = returns.find(
              (x) => x.gstRegistrationId === reg.id && x.returnType === kind && x.period === period,
            );
            const due =
              kind === 'gstr1'
                ? gstr1Due(period, reg.filingFrequency)
                : gstr3bDue(period, reg.filingFrequency, reg.stateCode);
            const late = daysLate(due, r?.filedOn ?? null, today);
            const fee =
              kind === 'gstr3b' && late > 0 ? lateFeeEstimate(late, false, reg.aatoAbove5Cr) : null;
            rows.push({
              kind,
              label: kind === 'gstr1' ? 'GSTR-1' : 'GSTR-3B',
              gstRegistrationId: reg.id,
              gstin: reg.gstin,
              period,
              dueDate: due,
              status: r?.status ?? 'not_prepared',
              returnId: r?.id ?? null,
              arn: r?.arn ?? null,
              filedOn: r?.filedOn ?? null,
              daysLate: late,
              lateFeeEstimatePaise: fee ? fee.cgstPaise + fee.sgstPaise : 0,
            });
          }
        }
      }
      // TDS: payment by the 7th for each month's deductions; 26Q each quarter.
      const fy = financialYearOf(on);
      const deductions = await manager.find(TdsDeduction, {
        where: { organisationId, entityId, fy, status: 'active' },
      });
      const challans = await manager.find(TdsChallan, {
        where: { organisationId, entityId, fy, status: 'active' },
      });
      for (const period of monthsUpTo(lastMonth).filter((p) => monthEnd(p) >= booksFrom)) {
        const month = deductions.filter((d) => d.txnDate.startsWith(period) && d.tdsPaise > 0);
        const paid = month.filter((d) => d.challanId && challans.some((c) => c.id === d.challanId));
        const due = tdsPaymentDue(period);
        const status: CalendarRow['status'] = !month.length
          ? 'nothing_due'
          : paid.length === month.length
            ? 'paid'
            : paid.length
              ? 'partly_paid'
              : 'due';
        const lastPaid = paid
          .map((d) => challans.find((c) => c.id === d.challanId)!.challanDate)
          .sort()
          .pop();
        rows.push({
          kind: 'tds_payment',
          label: 'TDS payment',
          gstRegistrationId: null,
          gstin: null,
          period,
          dueDate: due,
          status,
          returnId: null,
          arn: null,
          filedOn: lastPaid ?? null,
          daysLate:
            status === 'nothing_due'
              ? 0
              : daysLate(due, status === 'paid' ? (lastPaid ?? null) : null, today),
          lateFeeEstimatePaise: 0,
        });
      }
      for (const q of [1, 2, 3, 4] as const) {
        const quarterMonths = monthsUpTo(lastMonth).filter((p) => quarterOf(`${p}-01`) === q);
        if (!quarterMonths.length) continue;
        const has = deductions.some((d) => d.quarter === q);
        rows.push({
          kind: 'form26q',
          label: 'Form 26Q',
          gstRegistrationId: null,
          gstin: null,
          period: quarterMonths[quarterMonths.length - 1],
          dueDate: form26qDue(fy, q),
          status: has ? 'due' : 'nothing_due',
          returnId: null,
          arn: null,
          filedOn: null,
          daysLate: has ? daysLate(form26qDue(fy, q), null, today) : 0,
          lateFeeEstimatePaise: 0,
        });
      }
      return rows.sort(
        (a, b) => a.dueDate.localeCompare(b.dueDate) || a.label.localeCompare(b.label),
      );
    });
  }
}
