import { assertRupeeParty } from '../fx/fx-guard';
import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { BusinessRuleException, BusinessRulesException } from '../common/books-errors';
import { OrgContext } from '../common/org-context.service';
import { Journal } from '../ledger/entities/journal.entity';
import { JournalSource, JournalType } from '../ledger/entities/ledger.enums';
import { JournalsService, mapLedgerError } from '../ledger/journals.service';
import { NumberingService } from '../ledger/numbering.service';
import { LegalEntity } from '../legal-entities/legal-entity.entity';
import { GstComputation } from '../tax/gst.service';
import { vendorNames } from './bills.service';
import { PayableApplicationView, PayableDocument, PayablesService } from './payables.service';
import { PurchaseBuilder } from './purchase-builder';
import { rupees, vendorCreditJournalLines } from './purchase-rules';
import {
  ApplyToBillsDto,
  CreateVendorCreditDto,
  ListVendorCreditsQuery,
  PurchaseLineDto,
  UpdateVendorCreditDto,
  VendorCreditFieldsDto,
  VendorRefundDto,
} from './purchases.dto';
import { Bill, BillLine, VendorCredit, VendorCreditLine } from './purchases.entities';

export interface VendorCreditView extends VendorCredit {
  lines: VendorCreditLine[];
  vendorName: string;
  billNo: string | null;
  journalNo: string | null;
  applications: PayableApplicationView[];
  issues: GstComputation['issues'];
}

export interface VendorCreditPage {
  items: Array<VendorCredit & { vendorName: string }>;
  total: number;
  page: number;
  pageSize: number;
}

/**
 * Vendor credits (Zoho "Vendor Credits"; a debit note we raise under GST): goods returned or a
 * price reduced. Posting reverses the cost and the input credit, sets the credit against the
 * bill it corrects (what is still owed on it), and keeps the rest to apply or be refunded.
 */
@Injectable()
export class VendorCreditsService {
  constructor(
    private readonly orgContext: OrgContext,
    private readonly journals: JournalsService,
    private readonly numbering: NumberingService,
    private readonly purchases: PurchaseBuilder,
    private readonly payables: PayablesService,
  ) {}

  list(organisationId: string, query: ListVendorCreditsQuery): Promise<VendorCreditPage> {
    return this.run(organisationId, async (manager) => {
      const page = query.page ?? 1;
      const pageSize = query.pageSize ?? 50;
      const qb = manager
        .getRepository(VendorCredit)
        .createQueryBuilder('c')
        .where('c.organisationId = :org AND c.entityId = :entityId', {
          org: organisationId,
          entityId: query.entityId,
        });
      if (query.vendorId) qb.andWhere('c.vendorId = :vendorId', { vendorId: query.vendorId });
      const tab = query.status ?? 'all';
      if (tab === 'draft' || tab === 'void') qb.andWhere('c.status = :tab', { tab });
      if (tab === 'open') qb.andWhere("c.status = 'posted' AND c.balancePaise > 0");
      if (tab === 'closed') qb.andWhere("c.status = 'posted' AND c.balancePaise = 0");
      if (query.search)
        qb.andWhere('(c.creditNo ILIKE :s OR c.referenceNo ILIKE :s)', {
          s: `%${query.search.replace(/[%_\\]/g, '\\$&')}%`,
        });
      const [rows, total] = await qb
        .orderBy('c.creditDate', 'DESC')
        .addOrderBy('c.createdAt', 'DESC')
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

  get(organisationId: string, id: string): Promise<VendorCreditView> {
    return this.run(organisationId, async (manager) =>
      this.view(manager, await this.find(manager, organisationId, id), []),
    );
  }

  create(
    organisationId: string,
    dto: CreateVendorCreditDto,
    actor: string,
  ): Promise<VendorCreditView> {
    return this.run(organisationId, async (manager) => {
      await assertRupeeParty(
        manager,
        organisationId,
        { contactId: dto.vendorId, billId: dto.billId },
        'vendor credits',
      );
      const credit = manager.create(VendorCredit, {
        organisationId,
        entityId: dto.entityId,
        status: 'draft',
        currency: 'INR',
        reverseCharge: false,
        reason: dto.reason ?? 'purchase_return',
        appliedPaise: 0,
        refundedPaise: 0,
        balancePaise: 0,
        createdBy: actor,
      });
      const { lines, gst } = await this.build(manager, credit, dto, true);
      const saved = await this.save(manager, credit, lines);
      if (dto.post) return this.view(manager, await this.postIn(manager, saved, actor), []);
      return this.view(manager, saved, gst.issues);
    });
  }

  update(
    organisationId: string,
    id: string,
    dto: UpdateVendorCreditDto,
  ): Promise<VendorCreditView> {
    return this.run(organisationId, async (manager) => {
      const credit = await this.find(manager, organisationId, id, true);
      this.assertDraft(credit);
      if (credit.version !== dto.version)
        throw new ConflictException('This vendor credit was changed by someone else; reload it');
      const current = await this.lines(manager, credit);
      const { lines, gst } = await this.build(
        manager,
        credit,
        { ...dto, lines: dto.lines ?? current.map(toLineDto) },
        false,
      );
      return this.view(manager, await this.save(manager, credit, lines), gst.issues);
    });
  }

  remove(organisationId: string, id: string): Promise<void> {
    return this.run(organisationId, async (manager) => {
      const credit = await this.find(manager, organisationId, id, true);
      this.assertDraft(credit);
      await manager.delete(VendorCredit, { id, organisationId });
    });
  }

  post(organisationId: string, id: string, actor: string): Promise<VendorCreditView> {
    return this.run(organisationId, async (manager) => {
      const credit = await this.find(manager, organisationId, id, true);
      return this.view(manager, await this.postIn(manager, credit, actor), []);
    });
  }

  apply(
    organisationId: string,
    id: string,
    dto: ApplyToBillsDto,
    actor: string,
  ): Promise<VendorCreditView> {
    return this.withSource(organisationId, id, async (manager, source) => {
      await this.payables.apply(manager, source, dto.allocations, dto.date, actor);
    });
  }

  refund(
    organisationId: string,
    id: string,
    dto: VendorRefundDto,
    actor: string,
  ): Promise<VendorCreditView> {
    return this.withSource(organisationId, id, async (manager, source) => {
      await this.payables.refund(manager, source, dto, actor);
    });
  }

  void(
    organisationId: string,
    id: string,
    reason: string,
    actor: string,
  ): Promise<VendorCreditView> {
    return this.withSource(organisationId, id, async (manager, source) => {
      if (source.doc.status !== 'posted')
        throw new BusinessRuleException('vendor_credit.not_posted', `This is ${source.doc.status}`);
      await this.payables.voidSource(manager, source, reason, actor);
      Object.assign(source.doc, {
        status: 'void',
        appliedPaise: 0,
        balancePaise: 0,
        voidedAt: new Date(),
        voidedBy: actor,
        voidReason: reason,
      });
    });
  }

  // ---------- internals ----------

  private async build(
    manager: EntityManager,
    credit: VendorCredit,
    dto: VendorCreditFieldsDto,
    isNew: boolean,
  ): Promise<{ lines: VendorCreditLine[]; gst: GstComputation }> {
    const org = credit.organisationId;
    const billId = dto.billId !== undefined ? dto.billId : (credit.billId ?? null);
    let bill: Bill | null = null;
    let lineInputs = dto.lines;
    if (billId) {
      bill = await manager.findOne(Bill, { where: { id: billId, organisationId: org } });
      if (!bill || bill.entityId !== credit.entityId)
        throw new BusinessRuleException('vendor_credit.bill', 'Bill not found in this company');
      if (bill.status !== 'posted')
        throw new BusinessRuleException(
          'vendor_credit.bill',
          `Bill ${bill.billNo} is ${bill.status}`,
        );
      // Goods on the bill go back to the account the bill used; received goods (GRNI) to Inventory.
      const grni = await this.purchases.systemAccount(manager, bill, 'grni', 'GRNI');
      const inventory = await this.purchases.systemAccount(manager, bill, 'inventory', 'Inventory');
      const billLines = await manager.find(BillLine, {
        where: { billId: bill.id, organisationId: org },
        order: { lineNo: 'ASC' },
      });
      const accountFor = (l: BillLine) => (l.accountId === grni ? inventory : l.accountId);
      if (!lineInputs)
        lineInputs = billLines.map((l) => ({ ...toLineDto(l), accountId: accountFor(l) }));
      else
        lineInputs = lineInputs.map((l) => {
          const match = l.itemId ? billLines.find((b) => b.itemId === l.itemId) : undefined;
          return l.accountId || !match ? l : { ...l, accountId: accountFor(match) };
        });
    }
    const vendorId = bill?.vendorId ?? dto.vendorId ?? credit.vendorId;
    const date = dto.creditDate ?? credit.creditDate;
    const problems: string[] = [];
    if (!vendorId) problems.push('Choose a vendor');
    if (!date) problems.push('Enter the date');
    if (!lineInputs?.length) problems.push('Add at least one line');
    if (bill && date && date < bill.billDate)
      problems.push('A vendor credit cannot be dated before its bill');
    if (problems.length) throw new BusinessRulesException('vendor_credit.invalid', problems);
    const vendorChanged = isNew || vendorId !== credit.vendorId;
    const built = await this.purchases.build(manager, {
      organisationId: org,
      entityId: credit.entityId,
      vendorId,
      gstRegistrationId:
        bill?.gstRegistrationId ?? dto.gstRegistrationId ?? credit.gstRegistrationId ?? null,
      date,
      vendorChanged,
      current: {
        gstTreatment: bill?.gstTreatment ?? credit.gstTreatment ?? null,
        placeOfSupply: bill?.placeOfSupply ?? credit.placeOfSupply ?? null,
        reverseCharge: bill?.reverseCharge ?? credit.reverseCharge ?? null,
      },
      gstTreatment: dto.gstTreatment ?? bill?.gstTreatment,
      placeOfSupply: dto.placeOfSupply ?? bill?.placeOfSupply,
      reverseCharge: dto.reverseCharge ?? bill?.reverseCharge,
      overallDiscountPaise: dto.overallDiscountPaise ?? (isNew ? 0 : credit.overallDiscountPaise),
      lines: lineInputs!,
      errorCode: 'vendor_credit.invalid',
      docLabel: 'vendor credit',
      allowInactive: true,
    });
    const lines = built.lines.map((l) =>
      manager.create(VendorCreditLine, { ...l, organisationId: org }),
    );
    const t = built.gst.totals;
    Object.assign(credit, {
      vendorId: built.vendor.id,
      billId: bill?.id ?? null,
      gstRegistrationId: built.registration.id,
      creditDate: date,
      reason: dto.reason ?? credit.reason,
      referenceNo: dto.referenceNo !== undefined ? dto.referenceNo : (credit.referenceNo ?? null),
      gstTreatment: built.treatment,
      placeOfSupply: built.gst.placeOfSupply,
      vendorGstin: built.vendor.gstin,
      reverseCharge: built.reverseCharge,
      supplyType: built.gst.supplyType,
      subtotalPaise: built.subtotalPaise,
      discountPaise: built.discountPaise,
      overallDiscountPaise: built.overallDiscountPaise,
      taxablePaise: t.taxablePaise,
      cgstPaise: t.cgstPaise,
      sgstPaise: t.sgstPaise,
      igstPaise: t.igstPaise,
      cessPaise: t.cessPaise,
      roundOffPaise: t.roundOffPaise,
      totalPaise: t.totalPaise,
      itcPaise: t.itcPaise,
      balancePaise: t.totalPaise,
      notes: dto.notes !== undefined ? dto.notes : (credit.notes ?? null),
    });
    return { lines, gst: built.gst };
  }

  private async postIn(
    manager: EntityManager,
    credit: VendorCredit,
    actor: string,
  ): Promise<VendorCredit> {
    this.assertDraft(credit);
    const org = credit.organisationId;
    const current = await this.lines(manager, credit);
    const { lines, gst } = await this.build(
      manager,
      credit,
      { lines: current.map(toLineDto) },
      false,
    );
    const errors = gst.issues.filter((i) => i.level === 'error');
    if (errors.length)
      throw new BusinessRulesException(
        'vendor_credit.gst',
        errors.map((e) => (e.line ? `Line ${e.line}: ${e.message}` : e.message)),
      );
    if (credit.totalPaise <= 0)
      throw new BusinessRuleException(
        'vendor_credit.zero',
        'A vendor credit needs a total above zero',
      );

    let bill: Bill | null = null;
    if (credit.billId) {
      bill = await this.payables.lockBill(manager, org, credit.billId);
      const [{ credited }] = await manager.query(
        `SELECT COALESCE(sum(total_paise), 0) AS credited FROM books.vendor_credits
          WHERE organisation_id = $1 AND bill_id = $2 AND status = 'posted'`,
        [org, credit.billId],
      );
      const after = Number(credited) + credit.totalPaise;
      if (after > bill.totalPaise)
        throw new BusinessRuleException(
          'vendor_credit.over_bill',
          `Vendor credits would total ₹${rupees(after)}, more than bill ${bill.billNo} (₹${rupees(bill.totalPaise)})`,
        );
    }
    const entity = await manager.findOneOrFail(LegalEntity, {
      where: { id: credit.entityId, organisationId: org },
    });
    await this.numbering.seedDefaults(manager, org, credit.entityId);
    const creditNo = await this.numbering.allocate(
      manager,
      org,
      credit.entityId,
      'vendor_credit',
      credit.creditDate,
      entity.fyStartMonth,
    );
    const vendor = await this.payables.vendor(manager, org, credit.entityId, credit.vendorId);
    const payable = bill
      ? await this.payables.billPayableAccount(manager, bill)
      : await this.purchases.payableFor(manager, vendor);
    const applied = bill ? Math.min(credit.totalPaise, bill.balancePaise) : 0;
    const taxAccount = new Map(gst.accounts.map((a) => [a.systemKey, a.accountId]));
    const journal = await this.journals.postNew(
      manager,
      org,
      {
        entityId: credit.entityId,
        journalDate: credit.creditDate,
        narration: `Vendor credit ${creditNo} from ${vendor.displayName}${bill ? ` against bill ${bill.billNo}` : ''}`,
        referenceNo: creditNo,
        type: JournalType.Purchase,
        sourceKind: JournalSource.VendorCredit,
        sourceId: credit.id,
        lines: vendorCreditJournalLines({
          vendorCreditId: credit.id,
          vendorId: vendor.id,
          gstRegistrationId: credit.gstRegistrationId,
          payableAccountId: payable,
          totalPaise: credit.totalPaise,
          appliedToBill: applied > 0 ? { billId: bill!.id, amountPaise: applied } : null,
          costs: lines.map((l) => ({
            accountId: l.accountId,
            amountPaise: l.taxablePaise,
            taxCode: l.taxCode,
          })),
          tax: gst.postingLines.map((p) => ({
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
    Object.assign(credit, {
      status: 'posted',
      creditNo,
      journalId: journal.id,
      appliedPaise: applied,
      refundedPaise: 0,
      balancePaise: credit.totalPaise - applied,
      postedAt: new Date(),
      postedBy: actor,
    });
    const saved = await this.save(manager, credit, lines, true);
    if (applied > 0)
      await this.payables.recordInline(
        manager,
        { kind: 'vendor_credit', doc: saved },
        [{ billId: bill!.id, amountPaise: applied }],
        credit.creditDate,
        actor,
      );
    return saved;
  }

  private withSource(
    organisationId: string,
    id: string,
    work: (manager: EntityManager, source: PayableDocument) => Promise<void>,
  ): Promise<VendorCreditView> {
    return this.run(organisationId, async (manager) => {
      const credit = await this.find(manager, organisationId, id, true);
      await work(manager, { kind: 'vendor_credit', doc: credit });
      return this.view(manager, await manager.save(credit), []);
    });
  }

  private async save(
    manager: EntityManager,
    credit: VendorCredit,
    lines: VendorCreditLine[],
    keepLines = false,
  ): Promise<VendorCredit> {
    const saved = await manager.save(credit);
    if (!keepLines) {
      await manager.delete(VendorCreditLine, {
        vendorCreditId: saved.id,
        organisationId: saved.organisationId,
      });
      await manager.save(
        lines.map((l) =>
          manager.create(VendorCreditLine, { ...l, id: undefined, vendorCreditId: saved.id }),
        ),
      );
    }
    return saved;
  }

  private async view(
    manager: EntityManager,
    credit: VendorCredit,
    issues: GstComputation['issues'],
  ): Promise<VendorCreditView> {
    const names = await vendorNames(manager, [credit.vendorId]);
    const bill = credit.billId
      ? await manager.findOne(Bill, {
          where: { id: credit.billId, organisationId: credit.organisationId },
        })
      : null;
    const journal = credit.journalId
      ? await manager.findOne(Journal, {
          where: { id: credit.journalId, organisationId: credit.organisationId },
        })
      : null;
    return {
      ...credit,
      lines: await this.lines(manager, credit),
      vendorName: names.get(credit.vendorId) ?? '',
      billNo: bill?.billNo ?? null,
      journalNo: journal?.journalNo ?? null,
      applications:
        credit.status === 'draft'
          ? []
          : await this.payables.views(
              manager,
              await this.payables.applicationsOf(manager, { kind: 'vendor_credit', doc: credit }),
            ),
      issues,
    };
  }

  private lines(manager: EntityManager, credit: VendorCredit): Promise<VendorCreditLine[]> {
    return manager.find(VendorCreditLine, {
      where: { vendorCreditId: credit.id, organisationId: credit.organisationId },
      order: { lineNo: 'ASC' },
    });
  }

  private assertDraft(credit: VendorCredit): void {
    if (credit.status !== 'draft')
      throw new BusinessRuleException(
        'vendor_credit.not_draft',
        `Vendor credit ${credit.creditNo ?? ''} is ${credit.status}; void it instead`,
      );
  }

  private async find(
    manager: EntityManager,
    organisationId: string,
    id: string,
    lock = false,
  ): Promise<VendorCredit> {
    const qb = manager
      .getRepository(VendorCredit)
      .createQueryBuilder('c')
      .where('c.id = :id AND c.organisationId = :organisationId', { id, organisationId });
    if (lock) qb.setLock('pessimistic_write');
    const credit = await qb.getOne();
    if (!credit) throw new NotFoundException(`Vendor credit ${id} not found`);
    return credit;
  }

  private run<T>(organisationId: string, work: (manager: EntityManager) => Promise<T>): Promise<T> {
    return this.orgContext.run(organisationId, work).catch((error) => {
      throw mapLedgerError(error);
    });
  }
}

function toLineDto(line: BillLine | VendorCreditLine): PurchaseLineDto {
  return {
    itemId: line.itemId ?? undefined,
    description: line.description ?? undefined,
    hsnSac: line.hsnSac ?? undefined,
    isService: line.isService,
    quantity: line.quantity,
    unit: line.unit ?? undefined,
    unitPricePaise: line.unitPricePaise,
    discountPaise: line.discountPaise,
    taxCode: line.taxCode,
    accountId: line.accountId,
    itcBlocked: line.itcBlocked,
    externalRefs: line.externalRefs,
  };
}
