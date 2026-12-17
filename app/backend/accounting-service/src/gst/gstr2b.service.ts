import { Injectable, NotFoundException } from '@nestjs/common';
import { EntityManager, In, Not, IsNull } from 'typeorm';
import { BusinessRuleException, BusinessRulesException } from '../common/books-errors';
import { Contact } from '../contacts/contacts.entities';
import { LegalEntity } from '../legal-entities/legal-entity.entity';
import { AccountsService } from '../ledger/accounts.service';
import { JournalSource } from '../ledger/entities/ledger.enums';
import { JournalsService, LineInput, mapLedgerError } from '../ledger/journals.service';
import { NumberingService } from '../ledger/numbering.service';
import { Bill, BillLine, Expense, VendorCredit } from '../purchases/purchases.entities';
import { GstRegistration } from '../tax/tax.entities';
import { Import2bDto, ItcAdjustmentDto } from './gst-compliance.dto';
import {
  GstReturn,
  Gstr2bEntry,
  Gstr2bImport,
  ItcRegisterEntry,
  RcmEntry,
} from './gst-compliance.entities';
import { GstSupport } from './gst-support.service';
import { BookDoc, matchGstr2b, parseGstr2b } from './gstr2b-rules';
import { HEAD_KEYS, monthEnd, periodRange } from './gstr3b-rules';

export interface Gstr2bEntryView extends Gstr2bEntry {
  bookNo: string | null;
  bookDate: string | null;
}

export interface NotIn2bBill {
  billId: string;
  billNo: string;
  billDate: string;
  vendorId: string;
  vendorName: string;
  vendorGstin: string;
  vendorEmail: string | null;
  vendorPhone: string | null;
  itcPaise: number;
  totalPaise: number;
}

export interface Gstr2bView {
  gstRegistrationId: string;
  gstin: string;
  period: string;
  lastImport: Gstr2bImport | null;
  counts: {
    matched: number;
    mismatch: number;
    notInBooks: number;
    notIn2b: number;
    accepted: number;
    disputed: number;
  };
  entries: Gstr2bEntryView[];
  notIn2b: NotIn2bBill[];
  /** Text for the vendor follow-up email, per vendor. */
  followUps: Array<{
    vendorId: string;
    vendorName: string;
    email: string | null;
    subject: string;
    body: string;
  }>;
}

export interface ItcRow {
  kind: 'bill' | 'expense' | 'vendor_credit' | 'reversal' | 'reclaim';
  id: string;
  documentNo: string;
  date: string;
  party: string;
  eligiblePaise: number;
  ineligiblePaise: number;
  /** 2B status of a bill; "n/a" for expenses and adjustments. */
  in2b: 'matched' | 'mismatch' | 'not_in_2b' | 'n/a';
  reason: string | null;
  journalId: string | null;
  status: 'posted' | 'void';
}

export interface RcmRow {
  sourceKind: 'bill' | 'expense';
  sourceId: string;
  documentNo: string;
  date: string;
  supplierName: string;
  supplierGstin: string | null;
  taxablePaise: number;
  igstPaise: number;
  cgstPaise: number;
  sgstPaise: number;
  cessPaise: number;
  itcClaimed: boolean;
  selfInvoiceNo: string | null;
}

const ZERO_UUID = '00000000-0000-0000-0000-000000000000';
const inr = (p: number) =>
  `₹${(p / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * GSTR-2B matching, ITC register and reverse charge (Spec 3 §8.1 "GSTR-2B reconciliation",
 * "ITC register", "Reverse charge register").
 */
@Injectable()
export class Gstr2bService {
  constructor(
    private readonly support: GstSupport,
    private readonly accounts: AccountsService,
    private readonly journals: JournalsService,
    private readonly numbering: NumberingService,
  ) {}

  // ---------------------------------------------------------------- 2B

  import(
    organisationId: string,
    dto: Import2bDto,
    actor: string,
  ): Promise<Gstr2bView & { problems: string[] }> {
    return this.support.run(organisationId, async (manager) => {
      const reg = await this.support.registration(manager, organisationId, dto.gstRegistrationId);
      const parsed = parseGstr2b(dto.content);
      const problems = [...parsed.problems];
      if (!parsed.period)
        throw new BusinessRuleException(
          'gstr2b.period',
          'The file has no return period (rtnprd); download GSTR-2B again from the portal',
        );
      if (parsed.gstin && parsed.gstin !== reg.gstin)
        throw new BusinessRuleException(
          'gstr2b.gstin',
          `This 2B is for ${parsed.gstin}, not ${reg.gstin}`,
        );
      if (!parsed.docs.length && problems.length)
        throw new BusinessRulesException('gstr2b.invalid', problems);
      const filed3b = await manager.findOne(GstReturn, {
        where: {
          organisationId,
          gstRegistrationId: reg.id,
          returnType: 'gstr3b',
          period: parsed.period,
          status: 'filed',
        },
      });
      if (filed3b)
        throw new BusinessRuleException(
          'gstr2b.filed',
          `GSTR-3B for ${parsed.period} is filed; its 2B cannot be replaced`,
        );

      const imp = await manager.save(
        manager.create(Gstr2bImport, {
          organisationId,
          entityId: reg.entityId,
          gstRegistrationId: reg.id,
          period: parsed.period,
          fileName: dto.fileName ?? null,
          generatedOn: parsed.generatedOn,
          rowsRead: parsed.docs.length,
          importedBy: actor,
          importedAt: new Date(),
        }),
      );
      // Re-importing a period keeps the accept / dispute decisions already taken.
      const previous = await manager.find(Gstr2bEntry, {
        where: { organisationId, gstRegistrationId: reg.id, period: parsed.period },
      });
      const key = (e: Pick<Gstr2bEntry, 'supplierGstin' | 'docType' | 'invoiceNo'>) =>
        `${e.supplierGstin}|${e.docType}|${e.invoiceNo}`;
      const decisions = new Map(previous.map((e) => [key(e), e]));
      await manager.delete(Gstr2bEntry, {
        organisationId,
        gstRegistrationId: reg.id,
        period: parsed.period,
      });

      const books = await this.bookDocs(
        manager,
        reg,
        parsed.docs.map((d) => d.supplierGstin),
        parsed.period,
      );
      const results = matchGstr2b(parsed.docs, books);
      await manager.save(
        parsed.docs.map((d, i) => {
          const old = decisions.get(key(d));
          return manager.create(Gstr2bEntry, {
            organisationId,
            entityId: reg.entityId,
            gstRegistrationId: reg.id,
            period: parsed.period!,
            importId: imp.id,
            docType: d.docType,
            supplierGstin: d.supplierGstin,
            supplierName: d.supplierName,
            invoiceNo: d.invoiceNo,
            invoiceDate: d.invoiceDate,
            invoiceValuePaise: d.invoiceValuePaise,
            placeOfSupply: d.placeOfSupply,
            reverseCharge: d.reverseCharge,
            taxablePaise: d.taxablePaise,
            igstPaise: d.igstPaise,
            cgstPaise: d.cgstPaise,
            sgstPaise: d.sgstPaise,
            cessPaise: d.cessPaise,
            itcAvailable: d.itcAvailable,
            itcReason: d.itcReason,
            supplierFiledOn: d.supplierFiledOn,
            matchStatus: results[i].status,
            billId: results[i].bookKind === 'bill' ? results[i].bookId : null,
            vendorCreditId: results[i].bookKind === 'vendor_credit' ? results[i].bookId : null,
            differences: results[i].differences,
            action: old?.action ?? 'pending',
            actionNote: old?.actionNote ?? null,
            actionBy: old?.actionBy ?? null,
            actionAt: old?.actionAt ?? null,
            raw: d.raw,
            createdBy: actor,
          });
        }),
      );
      return { ...(await this.viewIn(manager, reg, parsed.period)), problems };
    });
  }

  /** Posted bills and vendor credits of these vendors not yet matched in another period. */
  private async bookDocs(
    manager: EntityManager,
    reg: GstRegistration,
    gstins: string[],
    period: string,
  ): Promise<BookDoc[]> {
    if (!gstins.length) return [];
    const org = reg.organisationId;
    const taken = await manager.find(Gstr2bEntry, {
      where: {
        organisationId: org,
        gstRegistrationId: reg.id,
        period: Not(period),
        billId: Not(IsNull()),
      },
      select: { billId: true },
    });
    const takenCredits = await manager.find(Gstr2bEntry, {
      where: {
        organisationId: org,
        gstRegistrationId: reg.id,
        period: Not(period),
        vendorCreditId: Not(IsNull()),
      },
      select: { vendorCreditId: true },
    });
    const bills = await manager.find(Bill, {
      where: {
        organisationId: org,
        gstRegistrationId: reg.id,
        status: 'posted',
        vendorGstin: In([...new Set(gstins)]),
        source: Not('opening' as const),
      },
    });
    const lines = bills.length
      ? await manager.find(BillLine, {
          where: { organisationId: org, billId: In(bills.map((b) => b.id)) },
        })
      : [];
    const credits = await manager.find(VendorCredit, {
      where: {
        organisationId: org,
        gstRegistrationId: reg.id,
        status: 'posted',
        vendorGstin: In([...new Set(gstins)]),
      },
    });
    const takenIds = new Set([
      ...taken.map((t) => t.billId),
      ...takenCredits.map((t) => t.vendorCreditId),
    ]);
    const out: BookDoc[] = [];
    for (const b of bills.filter((x) => !takenIds.has(x.id))) {
      const own = lines.filter((l) => l.billId === b.id);
      out.push({
        id: b.id,
        kind: 'bill',
        vendorGstin: b.vendorGstin!,
        vendorName: '',
        docNo: b.billNo,
        docDate: b.billDate,
        taxablePaise: b.taxablePaise,
        igstPaise: b.igstPaise,
        cgstPaise: b.cgstPaise,
        sgstPaise: b.sgstPaise,
        cessPaise: b.cessPaise,
        itcPaise: own.reduce((t, l) => t + l.itcPaise, 0),
      });
    }
    for (const c of credits.filter((x) => !takenIds.has(x.id)))
      out.push({
        id: c.id,
        kind: 'vendor_credit',
        vendorGstin: c.vendorGstin!,
        vendorName: '',
        docNo: c.referenceNo ?? c.creditNo ?? '',
        docDate: c.creditDate,
        taxablePaise: c.taxablePaise,
        igstPaise: c.igstPaise,
        cgstPaise: c.cgstPaise,
        sgstPaise: c.sgstPaise,
        cessPaise: c.cessPaise,
        itcPaise: c.itcPaise,
      });
    return out;
  }

  view(organisationId: string, registrationId: string, period: string): Promise<Gstr2bView> {
    return this.support.run(organisationId, async (manager) => {
      const reg = await this.support.registration(manager, organisationId, registrationId);
      return this.viewIn(manager, reg, period);
    });
  }

  private async viewIn(
    manager: EntityManager,
    reg: GstRegistration,
    period: string,
  ): Promise<Gstr2bView> {
    const org = reg.organisationId;
    const entries = await manager.find(Gstr2bEntry, {
      where: { organisationId: org, gstRegistrationId: reg.id, period },
      order: { supplierGstin: 'ASC', invoiceDate: 'ASC' },
    });
    const lastImport = await manager.findOne(Gstr2bImport, {
      where: { organisationId: org, gstRegistrationId: reg.id, period },
      order: { importedAt: 'DESC' },
    });
    const billIds = entries.map((e) => e.billId).filter((x): x is string => !!x);
    const creditIds = entries.map((e) => e.vendorCreditId).filter((x): x is string => !!x);
    const bills = billIds.length
      ? await manager.find(Bill, { where: { organisationId: org, id: In(billIds) } })
      : [];
    const credits = creditIds.length
      ? await manager.find(VendorCredit, { where: { organisationId: org, id: In(creditIds) } })
      : [];
    const views: Gstr2bEntryView[] = entries.map((e) => {
      const b = bills.find((x) => x.id === e.billId);
      const c = credits.find((x) => x.id === e.vendorCreditId);
      return {
        ...e,
        bookNo: b?.billNo ?? c?.referenceNo ?? c?.creditNo ?? null,
        bookDate: b?.billDate ?? c?.creditDate ?? null,
      };
    });

    // Bills with ITC, up to the period's end, that no 2B so far contains: vendor has not filed.
    const to = monthEnd(period);
    const from = periodRange(period, 'monthly').from.replace(/^(\d{4})/, (y) =>
      String(Number(y) - 1),
    );
    const matchedAnywhere = await manager.find(Gstr2bEntry, {
      where: { organisationId: org, gstRegistrationId: reg.id, billId: Not(IsNull()) },
      select: { billId: true },
    });
    const matchedIds = new Set(matchedAnywhere.map((m) => m.billId));
    const candidates = await manager
      .getRepository(Bill)
      .createQueryBuilder('b')
      .where(`b.organisationId = :org AND b.gstRegistrationId = :reg AND b.status = 'posted'`, {
        org,
        reg: reg.id,
      })
      .andWhere('b.vendorGstin IS NOT NULL AND NOT b.reverseCharge AND b.itcPaise > 0')
      .andWhere("b.source <> 'opening'")
      .andWhere('b.billDate BETWEEN :from AND :to', { from, to })
      .orderBy('b.billDate')
      .getMany();
    const missing = candidates.filter((b) => !matchedIds.has(b.id));
    const vendors = missing.length
      ? await manager.find(Contact, {
          where: { organisationId: org, id: In([...new Set(missing.map((b) => b.vendorId))]) },
        })
      : [];
    const notIn2b: NotIn2bBill[] = missing.map((b) => {
      const v = vendors.find((x) => x.id === b.vendorId);
      return {
        billId: b.id,
        billNo: b.billNo,
        billDate: b.billDate,
        vendorId: b.vendorId,
        vendorName: v?.companyName || v?.displayName || '',
        vendorGstin: b.vendorGstin!,
        vendorEmail: v?.email ?? null,
        vendorPhone: v?.phone ?? null,
        itcPaise: b.itcPaise,
        totalPaise: b.totalPaise,
      };
    });
    const entity = await manager.findOne(LegalEntity, {
      where: { id: reg.entityId, organisationId: org },
    });
    const followUps = [...new Set(notIn2b.map((n) => n.vendorId))].map((vendorId) => {
      const own = notIn2b.filter((n) => n.vendorId === vendorId);
      const list = own
        .map((n) => `  - ${n.billNo} dated ${n.billDate}, ${inr(n.totalPaise)}`)
        .join('\n');
      return {
        vendorId,
        vendorName: own[0].vendorName,
        email: own[0].vendorEmail,
        subject: `GSTR-1: invoices to ${reg.gstin} not yet reported`,
        body: `Dear ${own[0].vendorName},\n\nThe following invoices to ${entity?.legalName ?? ''} (GSTIN ${reg.gstin}) do not appear in our GSTR-2B up to ${period}:\n${list}\n\nPlease report them in your GSTR-1 so that we can claim the input tax credit, and let us know the period in which you have reported them.\n\nThank you,\n${entity?.legalName ?? ''}`,
      };
    });
    const count = (s: string) => entries.filter((e) => e.matchStatus === s).length;
    return {
      gstRegistrationId: reg.id,
      gstin: reg.gstin,
      period,
      lastImport,
      counts: {
        matched: count('matched'),
        mismatch: count('mismatch'),
        notInBooks: count('not_in_books'),
        notIn2b: notIn2b.length,
        accepted: entries.filter((e) => e.action === 'accepted').length,
        disputed: entries.filter((e) => e.action === 'disputed').length,
      },
      entries: views,
      notIn2b,
      followUps,
    };
  }

  private async entry(
    manager: EntityManager,
    organisationId: string,
    id: string,
  ): Promise<Gstr2bEntry> {
    const e = await manager.findOne(Gstr2bEntry, {
      where: { id, organisationId },
      lock: { mode: 'pessimistic_write' },
    });
    if (!e) throw new NotFoundException(`GSTR-2B entry ${id} not found`);
    const filed = await manager.findOne(GstReturn, {
      where: {
        organisationId,
        gstRegistrationId: e.gstRegistrationId,
        returnType: 'gstr3b',
        period: e.period,
        status: 'filed',
      },
    });
    if (filed)
      throw new BusinessRuleException(
        'gstr2b.filed',
        `GSTR-3B for ${e.period} is filed; its 2B decisions are final`,
      );
    return e;
  }

  /** Accept (claim at the lower amount) or dispute (do not claim) one 2B line. */
  act(
    organisationId: string,
    id: string,
    action: 'accepted' | 'disputed' | 'pending',
    note: string | undefined,
    actor: string,
  ): Promise<Gstr2bEntry> {
    return this.support.run(organisationId, async (manager) => {
      const e = await this.entry(manager, organisationId, id);
      if (action === 'disputed' && !note?.trim())
        throw new BusinessRuleException(
          'gstr2b.note',
          'Say why the line is disputed (it goes into the vendor follow-up)',
        );
      Object.assign(e, {
        action,
        actionNote: note?.trim() || null,
        actionBy: actor,
        actionAt: new Date(),
      });
      return manager.save(e);
    });
  }

  /** Links a 2B line to a bill by hand (a number written very differently). */
  link(organisationId: string, id: string, billId: string, actor: string): Promise<Gstr2bEntry> {
    return this.support.run(organisationId, async (manager) => {
      const e = await this.entry(manager, organisationId, id);
      if (e.docType !== 'inv')
        throw new BusinessRuleException('gstr2b.link', 'Only invoices link to bills');
      const bill = await manager.findOne(Bill, { where: { id: billId, organisationId } });
      if (!bill || bill.status !== 'posted')
        throw new NotFoundException(`Posted bill ${billId} not found`);
      if (bill.vendorGstin !== e.supplierGstin)
        throw new BusinessRuleException(
          'gstr2b.link',
          `Bill ${bill.billNo} is from ${bill.vendorGstin ?? 'an unregistered vendor'}, the 2B line from ${e.supplierGstin}`,
        );
      const other = await manager.findOne(Gstr2bEntry, {
        where: { organisationId, billId, id: Not(e.id) },
      });
      if (other)
        throw new BusinessRuleException(
          'gstr2b.link',
          `Bill ${bill.billNo} is already matched to ${other.invoiceNo} (${other.period})`,
        );
      const [result] = matchGstr2b(
        [{ ...e, raw: e.raw }],
        [
          {
            id: bill.id,
            kind: 'bill',
            vendorGstin: bill.vendorGstin!,
            vendorName: '',
            docNo: e.invoiceNo,
            docDate: bill.billDate,
            taxablePaise: bill.taxablePaise,
            igstPaise: bill.igstPaise,
            cgstPaise: bill.cgstPaise,
            sgstPaise: bill.sgstPaise,
            cessPaise: bill.cessPaise,
            itcPaise: bill.itcPaise,
          },
        ],
      );
      const differences =
        bill.billNo === e.invoiceNo
          ? result.differences
          : [`Number: 2B ${e.invoiceNo}, books ${bill.billNo}`, ...result.differences];
      Object.assign(e, {
        billId,
        matchStatus: result.status,
        differences,
        actionBy: actor,
        actionAt: new Date(),
      });
      return manager.save(e);
    });
  }

  // ---------------------------------------------------------------- ITC register

  itcRegister(
    organisationId: string,
    registrationId: string,
    period: string,
  ): Promise<{ rows: ItcRow[]; totals: Record<string, number>; strict: boolean }> {
    return this.support.run(organisationId, async (manager) => {
      const reg = await this.support.registration(manager, organisationId, registrationId);
      const { from, to } = periodRange(period, 'monthly');
      const rows: ItcRow[] = [];
      const bills = await manager
        .getRepository(Bill)
        .createQueryBuilder('b')
        .where(
          `b.organisationId = :organisationId AND b.gstRegistrationId = :reg AND b.status = 'posted'`,
          { organisationId, reg: reg.id },
        )
        .andWhere("b.source <> 'opening'")
        .andWhere('b.billDate BETWEEN :from AND :to', { from, to })
        .orderBy('b.billDate')
        .getMany();
      const lines = bills.length
        ? await manager.find(BillLine, {
            where: { organisationId, billId: In(bills.map((b) => b.id)) },
          })
        : [];
      const entries = bills.length
        ? await manager.find(Gstr2bEntry, {
            where: { organisationId, billId: In(bills.map((b) => b.id)) },
          })
        : [];
      const contacts = await this.names(
        manager,
        organisationId,
        bills.map((b) => b.vendorId),
      );
      for (const b of bills) {
        const own = lines.filter((l) => l.billId === b.id);
        const tax = (l: BillLine) => l.igstPaise + l.cgstPaise + l.sgstPaise + l.cessPaise;
        const e = entries.find((x) => x.billId === b.id);
        rows.push({
          kind: 'bill',
          id: b.id,
          documentNo: b.billNo,
          date: b.billDate,
          party: contacts.get(b.vendorId) ?? '',
          eligiblePaise: own.filter((l) => !l.itcBlocked).reduce((t, l) => t + tax(l), 0),
          ineligiblePaise: own.filter((l) => l.itcBlocked).reduce((t, l) => t + tax(l), 0),
          in2b:
            b.reverseCharge || !b.vendorGstin
              ? 'n/a'
              : e
                ? e.matchStatus === 'matched'
                  ? 'matched'
                  : 'mismatch'
                : 'not_in_2b',
          reason: b.reverseCharge
            ? 'Reverse charge: claimed with the tax paid'
            : own.some((l) => l.itcBlocked)
              ? 'Blocked under s.17(5)'
              : null,
          journalId: b.journalId,
          status: 'posted',
        });
      }
      const expenses = await manager
        .getRepository(Expense)
        .createQueryBuilder('e')
        .where(
          `e.organisationId = :organisationId AND e.gstRegistrationId = :reg AND e.status = 'posted'`,
          { organisationId, reg: reg.id },
        )
        .andWhere('e.expenseDate BETWEEN :from AND :to', { from, to })
        .getMany();
      const expenseNames = await this.names(
        manager,
        organisationId,
        expenses.map((x) => x.vendorId).filter((x): x is string => !!x),
      );
      for (const x of expenses.filter(
        (e) => e.igstPaise + e.cgstPaise + e.sgstPaise + e.cessPaise > 0,
      )) {
        const tax = x.igstPaise + x.cgstPaise + x.sgstPaise + x.cessPaise;
        rows.push({
          kind: 'expense',
          id: x.id,
          documentNo: x.referenceNo ?? '—',
          date: x.expenseDate,
          party: (x.vendorId && expenseNames.get(x.vendorId)) || x.description || '',
          eligiblePaise: x.itcBlocked ? 0 : tax,
          ineligiblePaise: x.itcBlocked ? tax : 0,
          in2b: 'n/a',
          reason: x.itcBlocked ? 'Blocked under s.17(5)' : null,
          journalId: x.journalId,
          status: 'posted',
        });
      }
      const credits = await manager
        .getRepository(VendorCredit)
        .createQueryBuilder('v')
        .where(
          `v.organisationId = :organisationId AND v.gstRegistrationId = :reg AND v.status = 'posted'`,
          { organisationId, reg: reg.id },
        )
        .andWhere('v.creditDate BETWEEN :from AND :to', { from, to })
        .getMany();
      const creditNames = await this.names(
        manager,
        organisationId,
        credits.map((c) => c.vendorId),
      );
      for (const c of credits.filter((v) => v.itcPaise > 0))
        rows.push({
          kind: 'vendor_credit',
          id: c.id,
          documentNo: c.referenceNo ?? c.creditNo ?? '',
          date: c.creditDate,
          party: creditNames.get(c.vendorId) ?? '',
          eligiblePaise: -c.itcPaise,
          ineligiblePaise: 0,
          in2b: 'n/a',
          reason: 'Credit note from the vendor reduces ITC',
          journalId: c.journalId,
          status: 'posted',
        });
      const adjustments = await manager.find(ItcRegisterEntry, {
        where: { organisationId, gstRegistrationId: reg.id, period },
        order: { createdAt: 'ASC' },
      });
      for (const a of adjustments)
        rows.push({
          kind: a.kind,
          id: a.id,
          documentNo: a.reasonCode,
          date: monthEnd(period),
          party: '',
          eligiblePaise:
            (a.kind === 'reversal' ? -1 : 1) *
            (a.igstPaise + a.cgstPaise + a.sgstPaise + a.cessPaise),
          ineligiblePaise: 0,
          in2b: 'n/a',
          reason: a.reason,
          journalId: a.journalId,
          status: a.status,
        });
      const live = rows.filter((r) => r.status === 'posted');
      const sum = (pick: (r: ItcRow) => number) => live.reduce((t, r) => t + pick(r), 0);
      return {
        rows,
        strict: reg.itcStrict,
        totals: {
          eligiblePaise: sum((r) =>
            ['bill', 'expense', 'vendor_credit'].includes(r.kind) ? r.eligiblePaise : 0,
          ),
          ineligiblePaise: sum((r) => r.ineligiblePaise),
          reversedPaise: -sum((r) => (r.kind === 'reversal' ? r.eligiblePaise : 0)),
          reclaimedPaise: sum((r) => (r.kind === 'reclaim' ? r.eligiblePaise : 0)),
          notIn2bPaise: sum((r) =>
            r.kind === 'bill' && r.in2b === 'not_in_2b' ? r.eligiblePaise : 0,
          ),
        },
      };
    });
  }

  private async names(
    manager: EntityManager,
    organisationId: string,
    ids: string[],
  ): Promise<Map<string, string>> {
    if (!ids.length) return new Map();
    const rows = await manager.find(Contact, {
      where: { organisationId, id: In([...new Set(ids)]) },
    });
    return new Map(rows.map((c) => [c.id, c.companyName || c.displayName]));
  }

  /** ITC reversal (Dr Ineligible input GST, Cr Input GST) or reclaim (the other way). */
  adjust(organisationId: string, dto: ItcAdjustmentDto, actor: string): Promise<ItcRegisterEntry> {
    return this.support.run(organisationId, async (manager) => {
      const reg = await this.support.registration(manager, organisationId, dto.gstRegistrationId);
      await this.assert3bOpen(manager, reg, dto.period);
      if (dto.billId) {
        const bill = await manager.findOne(Bill, {
          where: { id: dto.billId, organisationId, gstRegistrationId: reg.id },
        });
        if (!bill) throw new NotFoundException(`Bill ${dto.billId} not found for ${reg.gstin}`);
      }
      const amounts = {
        igstPaise: dto.igstPaise ?? 0,
        cgstPaise: dto.cgstPaise ?? 0,
        sgstPaise: dto.sgstPaise ?? 0,
        cessPaise: dto.cessPaise ?? 0,
      };
      if (HEAD_KEYS.every((k) => amounts[`${k}Paise`] === 0))
        throw new BusinessRuleException('itc.amount', 'Enter the tax to reverse or reclaim');
      const ineligible = await this.accounts.resolve(
        manager,
        organisationId,
        reg.entityId,
        'gst_ineligible_itc',
        { exact: true },
      );
      const lines: LineInput[] = [];
      for (const k of HEAD_KEYS) {
        const amount = amounts[`${k}Paise`];
        if (!amount) continue;
        const input = await this.accounts.resolve(
          manager,
          organisationId,
          reg.entityId,
          `input_gst.${k}`,
          { exact: true },
        );
        const reversal = dto.kind === 'reversal';
        lines.push({
          accountId: ineligible!.id,
          debitPaise: reversal ? amount : 0,
          creditPaise: reversal ? 0 : amount,
          gstRegistrationId: reg.id,
          description: `${k.toUpperCase()} ITC ${dto.kind}`,
        });
        lines.push({
          accountId: input!.id,
          debitPaise: reversal ? 0 : amount,
          creditPaise: reversal ? amount : 0,
          gstRegistrationId: reg.id,
          description: `${k.toUpperCase()} ITC ${dto.kind}`,
        });
      }
      const entry = manager.create(ItcRegisterEntry, {
        organisationId,
        entityId: reg.entityId,
        gstRegistrationId: reg.id,
        period: dto.period,
        kind: dto.kind,
        reasonCode: dto.reasonCode,
        billId: dto.billId ?? null,
        ...amounts,
        reason: dto.reason.trim(),
        status: 'posted',
        createdBy: actor,
      });
      try {
        const journal = await this.journals.postNew(
          manager,
          organisationId,
          {
            entityId: reg.entityId,
            journalDate: monthEnd(dto.period),
            narration:
              `ITC ${dto.kind} ${dto.period} (${dto.reasonCode.replace(/_/g, ' ')}): ${dto.reason.trim()}`.slice(
                0,
                500,
              ),
            sourceKind: JournalSource.Gst,
            lines,
          },
          actor,
          {},
        );
        entry.journalId = journal.id;
      } catch (error) {
        throw mapLedgerError(error);
      }
      return manager.save(entry);
    });
  }

  voidAdjustment(
    organisationId: string,
    id: string,
    reason: string,
    actor: string,
  ): Promise<ItcRegisterEntry> {
    return this.support.run(organisationId, async (manager) => {
      const entry = await manager.findOne(ItcRegisterEntry, {
        where: { id, organisationId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!entry) throw new NotFoundException(`ITC entry ${id} not found`);
      if (entry.status === 'void') throw new BusinessRuleException('itc.void', 'Already void');
      const reg = await this.support.registration(manager, organisationId, entry.gstRegistrationId);
      await this.assert3bOpen(manager, reg, entry.period);
      if (entry.journalId)
        await this.journals.reverseIn(
          manager,
          organisationId,
          entry.journalId,
          { reason: `ITC ${entry.kind} voided: ${reason}`, date: monthEnd(entry.period) },
          actor,
        );
      entry.status = 'void';
      return manager.save(entry);
    });
  }

  private async assert3bOpen(manager: EntityManager, reg: GstRegistration, period: string) {
    const filed = await manager.findOne(GstReturn, {
      where: {
        organisationId: reg.organisationId,
        gstRegistrationId: reg.id,
        returnType: 'gstr3b',
        status: 'filed',
        period,
      },
    });
    if (filed)
      throw new BusinessRuleException(
        'gst.period_filed',
        `GSTR-3B for ${period} is filed; record the change in an open month`,
      );
  }

  // ---------------------------------------------------------------- reverse charge

  rcmRegister(organisationId: string, registrationId: string, period: string): Promise<RcmRow[]> {
    return this.support.run(organisationId, (manager) =>
      this.rcmRows(manager, organisationId, registrationId, period),
    );
  }

  private async rcmRows(
    manager: EntityManager,
    organisationId: string,
    registrationId: string,
    period: string,
  ): Promise<RcmRow[]> {
    const reg = await this.support.registration(manager, organisationId, registrationId);
    const { from, to } = periodRange(period, 'monthly');
    const bills = await manager
      .getRepository(Bill)
      .createQueryBuilder('b')
      .where(
        `b.organisationId = :organisationId AND b.gstRegistrationId = :reg AND b.status = 'posted' AND b.reverseCharge`,
        { organisationId, reg: reg.id },
      )
      .andWhere("b.source <> 'opening'")
      .andWhere('b.billDate BETWEEN :from AND :to', { from, to })
      .getMany();
    const lines = bills.length
      ? await manager.find(BillLine, {
          where: { organisationId, billId: In(bills.map((b) => b.id)) },
        })
      : [];
    const expenses = await manager
      .getRepository(Expense)
      .createQueryBuilder('e')
      .where(
        `e.organisationId = :organisationId AND e.gstRegistrationId = :reg AND e.status = 'posted' AND e.reverseCharge`,
        { organisationId, reg: reg.id },
      )
      .andWhere('e.expenseDate BETWEEN :from AND :to', { from, to })
      .getMany();
    const entries = await manager.find(RcmEntry, {
      where: {
        organisationId,
        sourceId: In([...bills.map((b) => b.id), ...expenses.map((e) => e.id), ZERO_UUID]),
      },
    });
    const names = await this.names(manager, organisationId, [
      ...bills.map((b) => b.vendorId),
      ...expenses.map((e) => e.vendorId).filter((x): x is string => !!x),
    ]);
    const rows: RcmRow[] = bills.map((b) => ({
      sourceKind: 'bill',
      sourceId: b.id,
      documentNo: b.billNo,
      date: b.billDate,
      supplierName: names.get(b.vendorId) ?? '',
      supplierGstin: b.vendorGstin,
      taxablePaise: b.taxablePaise,
      igstPaise: b.igstPaise,
      cgstPaise: b.cgstPaise,
      sgstPaise: b.sgstPaise,
      cessPaise: b.cessPaise,
      itcClaimed: lines.some((l) => l.billId === b.id && !l.itcBlocked),
      selfInvoiceNo: entries.find((e) => e.sourceId === b.id)?.selfInvoiceNo ?? null,
    }));
    for (const e of expenses)
      rows.push({
        sourceKind: 'expense',
        sourceId: e.id,
        documentNo: e.referenceNo ?? '—',
        date: e.expenseDate,
        supplierName: (e.vendorId && names.get(e.vendorId)) || e.description || '',
        supplierGstin: e.vendorGstin,
        taxablePaise: e.amountPaise,
        igstPaise: e.igstPaise,
        cgstPaise: e.cgstPaise,
        sgstPaise: e.sgstPaise,
        cessPaise: e.cessPaise,
        itcClaimed: !e.itcBlocked,
        selfInvoiceNo: entries.find((x) => x.sourceId === e.id)?.selfInvoiceNo ?? null,
      });
    return rows.sort((a, b) => a.date.localeCompare(b.date));
  }

  /** Numbers a self-invoice (SI/26-27/00001) for every reverse-charge purchase of the month without one. */
  generateSelfInvoices(
    organisationId: string,
    registrationId: string,
    period: string,
    actor: string,
  ): Promise<RcmRow[]> {
    return this.support.run(organisationId, async (manager) => {
      const reg = await this.support.registration(manager, organisationId, registrationId);
      const entity = await manager.findOneOrFail(LegalEntity, {
        where: { id: reg.entityId, organisationId },
      });
      await this.numbering.seedDefaults(manager, organisationId, reg.entityId);
      const rows = await this.rcmRows(manager, organisationId, registrationId, period);
      for (const r of rows.filter((x) => !x.selfInvoiceNo)) {
        const no = await this.numbering.allocate(
          manager,
          organisationId,
          reg.entityId,
          'rcm_self_invoice',
          r.date,
          entity.fyStartMonth,
        );
        await manager.save(
          manager.create(RcmEntry, {
            organisationId,
            entityId: reg.entityId,
            gstRegistrationId: reg.id,
            sourceKind: r.sourceKind,
            sourceId: r.sourceId,
            selfInvoiceNo: no,
            selfInvoiceDate: r.date,
            period,
            supplierName: r.supplierName || '—',
            supplierGstin: r.supplierGstin,
            taxablePaise: r.taxablePaise,
            igstPaise: r.igstPaise,
            cgstPaise: r.cgstPaise,
            sgstPaise: r.sgstPaise,
            cessPaise: r.cessPaise,
            itcClaimed: r.itcClaimed,
            createdBy: actor,
          }),
        );
        r.selfInvoiceNo = no;
      }
      return rows;
    });
  }
}
