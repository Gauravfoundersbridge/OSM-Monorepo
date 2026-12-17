import { FxService } from '../fx/fx.service';
import { toForeign } from '../fx/fx-rules';
import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { BusinessRuleException, BusinessRulesException, PG, pgCode } from '../common/books-errors';
import { OrgContext } from '../common/org-context.service';
import { Contact } from '../contacts/contacts.entities';
import { dueDateFrom } from '../invoices/invoice-rules';
import { Journal } from '../ledger/entities/journal.entity';
import { JournalSource, JournalType } from '../ledger/entities/ledger.enums';
import { JournalsService, mapLedgerError } from '../ledger/journals.service';
import { roundPaise } from '../tax/rules/effective';
import { TdsDeduction } from '../tax/tax.entities';
import { GstComputation } from '../tax/gst.service';
import { todayInIndia } from '../tax/tax-rates.service';
import { TdsService } from '../tax/tds.service';
import { PayableApplicationView, PayablesService } from './payables.service';
import { PurchaseBuilder } from './purchase-builder';
import {
  allocateLandedCost,
  billDisplayStatus,
  billJournalLines,
  CostLine,
  matchProblems,
  matchReceipts,
  msmeDueDate,
} from './purchase-rules';
import {
  BILL_TABS,
  BillFieldsDto,
  BillLineDto,
  BillTab,
  CreateBillDto,
  ListBillsQuery,
  PostBillDto,
  PurchaseSettingsDto,
  UpdateBillDto,
} from './purchases.dto';
import {
  Bill,
  BillDisplayStatus,
  BillLine,
  BillReceiveMatch,
  BillSource,
  LandedCostAllocation,
  PurchaseOrder,
  PurchaseOrderLine,
  PurchaseReceive,
  PurchaseReceiveLine,
  PurchaseSettings,
} from './purchases.entities';

export interface BillView extends Bill {
  lines: BillLine[];
  vendorName: string;
  displayStatus: BillDisplayStatus;
  journalNo: string | null;
  purchaseOrderNo: string | null;
  /** Payments and vendor credits on this bill (undone ones included). */
  applications: PayableApplicationView[];
  /** Received goods this bill cleared from GRNI. */
  receiveMatches: Array<BillReceiveMatch & { receiveNo: string }>;
  landedCost: Array<LandedCostAllocation & { receiveNo: string }>;
  /** GST warnings and errors from the last save. */
  issues: GstComputation['issues'];
}

export interface BillRow extends Bill {
  vendorName: string;
  displayStatus: BillDisplayStatus;
}

export interface BillPage {
  items: BillRow[];
  total: number;
  page: number;
  pageSize: number;
  counts: Record<BillTab, number>;
  /** Total still to pay on the posted bills that match the filters. */
  outstandingPaise: number;
}

const STATUS_SQL = `CASE
  WHEN b.status <> 'posted' THEN b.status
  WHEN b.balance_paise = 0 THEN 'paid'
  WHEN b.due_date < $TODAY THEN 'overdue'
  WHEN b.balance_paise < b.payable_paise THEN 'partially_paid'
  ELSE 'open' END`;

export interface BillOrigin {
  source: BillSource;
}

/**
 * Vendor bills (Zoho "Bills"; Spec 3 purchases). A draft is free to change; posting checks the
 * three-way match against the purchase order and goods received, deducts TDS, clears received
 * goods from GRNI (price differences to purchase price variance), books landed cost into
 * inventory and writes one journal. A posted bill is corrected by a vendor credit or by voiding.
 */
@Injectable()
export class BillsService {
  constructor(
    private readonly orgContext: OrgContext,
    private readonly journals: JournalsService,
    private readonly purchases: PurchaseBuilder,
    private readonly payables: PayablesService,
    private readonly tds: TdsService,
    private readonly fx: FxService,
  ) {}

  // ---------- reads ----------

  list(organisationId: string, query: ListBillsQuery): Promise<BillPage> {
    return this.run(organisationId, async (manager) => {
      const page = query.page ?? 1;
      const pageSize = query.pageSize ?? 50;
      const where = ['b.organisation_id = $1', 'b.entity_id = $2', '$3::date IS NOT NULL'];
      const params: unknown[] = [organisationId, query.entityId, todayInIndia()];
      const status = STATUS_SQL.replace('$TODAY', '$3::date');
      const add = (sql: string, value: unknown) => {
        params.push(value);
        where.push(sql.replaceAll('?', `$${params.length}`));
      };
      if (query.vendorId) add('b.vendor_id = ?', query.vendorId);
      if (query.from) add('b.bill_date >= ?::date', query.from);
      if (query.to) add('b.bill_date <= ?::date', query.to);
      if (query.dueBy)
        add(`b.status = 'posted' AND b.balance_paise > 0 AND b.due_date <= ?::date`, query.dueBy);
      if (query.msme === 'true') where.push('b.msme_due_date IS NOT NULL');
      if (query.search)
        add(
          '(b.bill_no ILIKE ? OR b.reference_no ILIKE ? OR c.display_name ILIKE ?)',
          `%${query.search.replace(/[%_\\]/g, '\\$&')}%`,
        );
      const base = `FROM books.bills b JOIN books.contacts c ON c.id = b.vendor_id WHERE ${where.join(' AND ')}`;
      const countRows: Array<{ s: string; n: string; open: string }> = await manager.query(
        `SELECT ${status} AS s, count(*) AS n,
                COALESCE(sum(b.balance_paise) FILTER (WHERE b.status = 'posted'), 0) AS open
           ${base} GROUP BY 1`,
        params,
      );
      const counts = Object.fromEntries(BILL_TABS.map((t) => [t, 0])) as Record<BillTab, number>;
      let outstandingPaise = 0;
      for (const row of countRows) {
        counts[row.s as BillTab] = Number(row.n);
        counts.all += Number(row.n);
        outstandingPaise += Number(row.open);
      }
      const tab = query.status ?? 'all';
      const filter = tab === 'all' ? '' : ` AND ${status} = '${tab}'`;
      const ids: Array<{ id: string }> = await manager.query(
        `SELECT b.id ${base}${filter}
          ORDER BY b.bill_date DESC, b.created_at DESC
          LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`,
        params,
      );
      const bills = ids.length
        ? await manager
            .getRepository(Bill)
            .createQueryBuilder('b')
            .where('b.id IN (:...ids)', { ids: ids.map((r) => r.id) })
            .getMany()
        : [];
      const names = await vendorNames(
        manager,
        bills.map((b) => b.vendorId),
      );
      const byId = new Map(bills.map((b) => [b.id, b]));
      const today = todayInIndia();
      const items = ids.map((r) => {
        const b = byId.get(r.id)!;
        return {
          ...b,
          vendorName: names.get(b.vendorId) ?? '',
          displayStatus: billDisplayStatus(b, today),
        };
      });
      return {
        items,
        total: tab === 'all' ? counts.all : counts[tab],
        page,
        pageSize,
        counts,
        outstandingPaise,
      };
    });
  }

  get(organisationId: string, id: string): Promise<BillView> {
    return this.run(organisationId, async (manager) =>
      this.view(manager, await this.find(manager, organisationId, id), []),
    );
  }

  // ---------- drafts ----------

  create(organisationId: string, dto: CreateBillDto, actor: string): Promise<BillView> {
    return this.run(organisationId, (manager) =>
      this.createIn(manager, organisationId, dto, actor, { source: 'manual' }),
    );
  }

  /** Creates (and with `dto.post` posts) a bill inside the caller's transaction. */
  async createIn(
    manager: EntityManager,
    organisationId: string,
    dto: CreateBillDto,
    actor: string,
    origin: BillOrigin,
  ): Promise<BillView> {
    const problems: string[] = [];
    if (!dto.vendorId) problems.push('Choose a vendor');
    if (!dto.billNo?.trim()) problems.push("Enter the vendor's bill number");
    if (!dto.billDate) problems.push('Enter the bill date');
    if (!dto.lines?.length) problems.push('Add at least one line');
    if (problems.length) throw new BusinessRulesException('bill.invalid', problems);
    const bill = manager.create(Bill, {
      organisationId,
      entityId: dto.entityId,
      status: 'draft',
      currency: 'INR',
      reverseCharge: false,
      source: origin.source,
      matchStatus: 'not_applicable',
      tdsRateBp: 0,
      tdsBasePaise: 0,
      tdsPaise: 0,
      payablePaise: 0,
      appliedPaise: 0,
      externalRefs: dto.externalRefs ?? {},
      createdBy: actor,
    });
    const vendor = await manager.findOne(Contact, { where: { id: dto.vendorId, organisationId } });
    if (vendor && vendor.currency !== 'INR' && origin.source !== 'manual')
      throw new BusinessRuleException(
        'fx.not_supported',
        `${vendor.displayName} deals in ${vendor.currency}; make the bill directly in ${vendor.currency}`,
      );
    const prepared = await this.fx.prepare(
      manager,
      organisationId,
      vendor,
      dto.billDate!,
      dto.exchangeRate,
      dto.lines!,
      dto.overallDiscountPaise,
    );
    const { lines, gst } = await this.build(
      manager,
      bill,
      { ...dto, lines: prepared.lines, overallDiscountPaise: prepared.overallDiscountPaise },
      true,
    );
    this.fx.stamp(bill, lines, prepared);
    const saved = await this.saveDraft(manager, bill, lines);
    if (dto.post) return this.view(manager, await this.postIn(manager, saved, dto, actor), []);
    return this.view(manager, saved, gst.issues);
  }

  update(organisationId: string, id: string, dto: UpdateBillDto): Promise<BillView> {
    return this.run(organisationId, async (manager) => {
      const bill = await this.find(manager, organisationId, id, true);
      this.assertDraft(bill);
      if (bill.version !== dto.version)
        throw new ConflictException(`Bill ${bill.billNo} was changed by someone else; reload it`);
      const current = await this.lines(manager, bill);
      const vendor = await manager.findOne(Contact, {
        where: { id: dto.vendorId ?? bill.vendorId, organisationId },
      });
      const foreign = !!vendor && vendor.currency !== 'INR';
      const wasForeign = bill.currency !== 'INR';
      const inputs =
        dto.lines ??
        (foreign && wasForeign
          ? this.fx.asForeign(current.map(lineToDto), current, bill.exchangeRate)
          : current.map(lineToDto));
      const keepRate = foreign && wasForeign && bill.currency === vendor!.currency && !dto.billDate;
      const prepared = await this.fx.prepare(
        manager,
        organisationId,
        vendor,
        dto.billDate ?? bill.billDate,
        dto.exchangeRate ?? (keepRate ? bill.exchangeRate : undefined),
        inputs,
        dto.overallDiscountPaise ??
          (foreign && wasForeign
            ? toForeign(bill.overallDiscountPaise, bill.exchangeRate)
            : undefined),
      );
      const merged: BillFieldsDto = {
        ...dto,
        lines: prepared.lines,
        overallDiscountPaise: prepared.overallDiscountPaise ?? dto.overallDiscountPaise,
      };
      const { lines, gst } = await this.build(manager, bill, merged, false);
      this.fx.stamp(bill, lines, prepared);
      return this.view(manager, await this.saveDraft(manager, bill, lines), gst.issues);
    });
  }

  remove(organisationId: string, id: string): Promise<void> {
    return this.run(organisationId, async (manager) => {
      const bill = await this.find(manager, organisationId, id, true);
      if (bill.status !== 'draft')
        throw new BusinessRuleException(
          'bill.not_draft',
          'Only drafts can be deleted; void a posted bill instead',
        );
      await manager.delete(Bill, { id, organisationId });
    });
  }

  // ---------- posting and after ----------

  post(organisationId: string, id: string, dto: PostBillDto, actor: string): Promise<BillView> {
    return this.run(organisationId, async (manager) => {
      const bill = await this.find(manager, organisationId, id, true);
      return this.view(manager, await this.postIn(manager, bill, dto, actor), []);
    });
  }

  void(organisationId: string, id: string, reason: string, actor: string): Promise<BillView> {
    return this.run(organisationId, async (manager) => {
      const bill = await this.find(manager, organisationId, id, true);
      if (bill.status !== 'posted')
        throw new BusinessRuleException('bill.not_posted', `This bill is ${bill.status}`);
      if (bill.appliedPaise > 0)
        throw new BusinessRuleException(
          'bill.has_payments',
          'Payments or vendor credits are applied; take them off before voiding',
        );
      await this.journals.reverseIn(
        manager,
        organisationId,
        bill.journalId!,
        { reason: `Bill ${bill.billNo} voided: ${reason}`, date: bill.billDate },
        actor,
      );
      if (bill.tdsDeductionId)
        await this.tds.reverseIn(
          manager,
          organisationId,
          bill.tdsDeductionId,
          `Bill ${bill.billNo} voided`,
        );
      // Received goods become unbilled again; landed cost is taken off the receipts.
      await manager.delete(BillReceiveMatch, { billId: bill.id, organisationId });
      await manager.delete(LandedCostAllocation, { billId: bill.id, organisationId });
      Object.assign(bill, {
        status: 'void',
        balancePaise: 0,
        voidedAt: new Date(),
        voidedBy: actor,
        voidReason: reason,
      });
      return this.view(manager, await manager.save(bill), []);
    });
  }

  // ---------- internals ----------

  private async build(
    manager: EntityManager,
    bill: Bill,
    dto: BillFieldsDto,
    isNew: boolean,
  ): Promise<{ lines: BillLine[]; gst: GstComputation }> {
    const org = bill.organisationId;
    const vendorChanged = isNew || (dto.vendorId !== undefined && dto.vendorId !== bill.vendorId);
    const date = dto.billDate ?? bill.billDate;
    const vendor = await manager.findOne(Contact, {
      where: { id: dto.vendorId ?? bill.vendorId, organisationId: org },
    });
    const terms =
      dto.paymentTermsDays !== undefined
        ? dto.paymentTermsDays
        : vendorChanged
          ? (vendor?.paymentTermsDays ?? null)
          : bill.paymentTermsDays;
    const dueDate =
      dto.dueDate ??
      (dto.billDate || dto.paymentTermsDays !== undefined || vendorChanged || !bill.dueDate
        ? dueDateFrom(date, terms)
        : bill.dueDate);
    const billNo = (dto.billNo ?? bill.billNo ?? '').trim();
    const problems: string[] = [];
    if (dueDate < date) problems.push('Due date is before the bill date');
    const purchaseOrderId =
      dto.purchaseOrderId !== undefined ? dto.purchaseOrderId : (bill.purchaseOrderId ?? null);
    if (vendor && billNo) {
      const [dup] = await manager.query(
        `SELECT 1 FROM books.bills
          WHERE organisation_id = $1 AND entity_id = $2 AND vendor_id = $3
            AND lower(bill_no) = lower($4) AND status <> 'void' AND id IS DISTINCT FROM $5::uuid`,
        [org, bill.entityId, vendor.id, billNo, bill.id ?? null],
      );
      if (dup) problems.push(`Bill ${billNo} from ${vendor.displayName} is already recorded`);
    }
    const built = await this.purchases.build(manager, {
      organisationId: org,
      entityId: bill.entityId,
      vendorId: dto.vendorId ?? bill.vendorId,
      gstRegistrationId: dto.gstRegistrationId ?? bill.gstRegistrationId ?? null,
      date,
      vendorChanged,
      current: {
        gstTreatment: bill.gstTreatment ?? null,
        placeOfSupply: bill.placeOfSupply ?? null,
        reverseCharge: bill.reverseCharge ?? null,
      },
      gstTreatment: dto.gstTreatment,
      placeOfSupply: dto.placeOfSupply,
      reverseCharge: dto.reverseCharge,
      overallDiscountPaise:
        dto.overallDiscountPaise ?? (isNew ? 0 : (bill.overallDiscountPaise ?? 0)),
      lines: dto.lines ?? [],
      errorCode: 'bill.invalid',
      docLabel: 'bill',
      problems,
    });
    const inputs = dto.lines ?? [];
    const lines = built.lines.map((l, i) =>
      manager.create(BillLine, {
        ...l,
        organisationId: org,
        purchaseOrderLineId: inputs[i]?.purchaseOrderLineId ?? null,
        receiveLineId: inputs[i]?.receiveLineId ?? null,
        landedCostReceiveId: inputs[i]?.landedCostReceiveId ?? null,
      }),
    );
    await this.checkLinks(manager, bill, built.vendor.id, purchaseOrderId, lines);
    const t = built.gst.totals;
    const tdsSection =
      dto.tdsSection !== undefined
        ? dto.tdsSection || null
        : vendorChanged
          ? built.vendor.tdsSection
          : bill.tdsSection;
    Object.assign(bill, {
      vendorId: built.vendor.id,
      gstRegistrationId: built.registration.id,
      billNo,
      billDate: date,
      dueDate,
      paymentTermsDays: terms ?? null,
      referenceNo: dto.referenceNo !== undefined ? dto.referenceNo : (bill.referenceNo ?? null),
      purchaseOrderId,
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
      tdsSection,
      msmeDueDate: msmeDueDate(date, built.vendor.msmeType, terms ?? null),
      notes: dto.notes !== undefined ? dto.notes : (bill.notes ?? null),
      externalRefs: dto.externalRefs ?? bill.externalRefs ?? {},
    });
    if (bill.status === 'draft') {
      bill.payablePaise = t.totalPaise;
      bill.balancePaise = t.totalPaise;
    }
    return { lines, gst: built.gst };
  }

  /** PO lines must be on the bill's PO (or any PO of the vendor); receipts and landed cost likewise. */
  private async checkLinks(
    manager: EntityManager,
    bill: Bill,
    vendorId: string,
    purchaseOrderId: string | null,
    lines: BillLine[],
  ): Promise<void> {
    const org = bill.organisationId;
    const problems: string[] = [];
    if (purchaseOrderId) {
      const po = await manager.findOne(PurchaseOrder, {
        where: { id: purchaseOrderId, organisationId: org },
      });
      if (!po || po.entityId !== bill.entityId) problems.push('Purchase order not found');
      else if (po.vendorId !== vendorId)
        problems.push(`Purchase order ${po.poNo ?? ''} is for another vendor`);
      else if (po.status === 'draft' || po.status === 'cancelled')
        problems.push(`Purchase order ${po.poNo ?? '(draft)'} is ${po.status}`);
    }
    for (const l of lines) {
      if (l.purchaseOrderLineId) {
        const [row] = await manager.query(
          `SELECT o.id, o.vendor_id, o.status FROM books.purchase_order_lines pl
             JOIN books.purchase_orders o ON o.id = pl.purchase_order_id
            WHERE pl.id = $1 AND pl.organisation_id = $2`,
          [l.purchaseOrderLineId, org],
        );
        if (!row) problems.push(`Line ${l.lineNo}: order line not found`);
        else if (row.vendor_id !== vendorId)
          problems.push(`Line ${l.lineNo}: the order line is another vendor's`);
        else if (purchaseOrderId && row.id !== purchaseOrderId)
          problems.push(`Line ${l.lineNo}: the order line is from another purchase order`);
        else if (row.status === 'cancelled')
          problems.push(`Line ${l.lineNo}: the order is cancelled`);
      }
      if (l.receiveLineId) {
        const [row] = await manager.query(
          `SELECT r.vendor_id, r.status, rl.item_id FROM books.purchase_receive_lines rl
             JOIN books.purchase_receives r ON r.id = rl.receive_id
            WHERE rl.id = $1 AND rl.organisation_id = $2`,
          [l.receiveLineId, org],
        );
        if (!row || row.status !== 'posted')
          problems.push(`Line ${l.lineNo}: received line not found`);
        else if (row.vendor_id !== vendorId)
          problems.push(`Line ${l.lineNo}: those goods came from another vendor`);
        else if (l.itemId && row.item_id !== l.itemId)
          problems.push(`Line ${l.lineNo}: the received line is a different item`);
      }
      if (l.landedCostReceiveId) {
        const receive = await manager.findOne(PurchaseReceive, {
          where: { id: l.landedCostReceiveId, organisationId: org },
        });
        if (!receive || receive.entityId !== bill.entityId || receive.status !== 'posted')
          problems.push(`Line ${l.lineNo}: the receipt for landed cost is not found or void`);
      }
    }
    if (problems.length) throw new BusinessRulesException('bill.links', problems);
  }

  private async postIn(
    manager: EntityManager,
    bill: Bill,
    dto: PostBillDto,
    actor: string,
  ): Promise<Bill> {
    this.assertDraft(bill);
    const org = bill.organisationId;
    const vendor = await manager.findOneOrFail(Contact, {
      where: { id: bill.vendorId, organisationId: org },
    });
    if (!vendor.isActive)
      throw new BusinessRuleException('bill.vendor_inactive', `${vendor.displayName} is inactive`);

    const current = await this.lines(manager, bill);
    const { lines, gst } = await this.build(
      manager,
      bill,
      { lines: current.map(lineToDto) },
      false,
    );
    const errors = gst.issues.filter((i) => i.level === 'error');
    if (errors.length)
      throw new BusinessRulesException(
        'bill.gst',
        errors.map((e) => (e.line ? `Line ${e.line}: ${e.message}` : e.message)),
      );
    if (bill.totalPaise <= 0)
      throw new BusinessRuleException('bill.zero', 'A bill needs a total above zero');

    // Three-way match (lines on a PO).
    const settings = await this.settings(manager, org, bill.entityId);
    const matchLines = await this.matchInput(manager, bill, lines);
    if (matchLines.length) {
      const problems = matchProblems(matchLines, settings);
      if (problems.length && !dto.acceptVariance)
        throw new BusinessRulesException('bill.match', [
          ...problems,
          'Correct the bill, or post it accepting the differences (with a note)',
        ]);
      bill.matchStatus = problems.length ? 'variance_accepted' : 'matched';
      bill.matchNote = problems.length
        ? [dto.varianceNote, ...problems].filter(Boolean).join('\n')
        : null;
    } else {
      bill.matchStatus = 'not_applicable';
      bill.matchNote = null;
    }

    // Cost side: received goods out of GRNI, landed cost into inventory, the rest as typed.
    const grni = await this.purchases.systemAccount(manager, bill, 'grni', 'GRNI');
    const ppv = await this.purchases.systemAccount(
      manager,
      bill,
      'purchase_price_variance',
      'Purchase price variance',
    );
    const costs: CostLine[] = [];
    // Each match and landed-cost share remembers its bill line (by number) until the lines are saved.
    const matches: Array<{ lineNo: number; row: BillReceiveMatch }> = [];
    const landed: Array<{ lineNo: number; row: LandedCostAllocation }> = [];
    for (const line of lines) {
      if (line.landedCostReceiveId) {
        const receiveLines = await manager.find(PurchaseReceiveLine, {
          where: { receiveId: line.landedCostReceiveId, organisationId: org },
          order: { lineNo: 'ASC' },
        });
        for (const part of allocateLandedCost(
          line.taxablePaise,
          receiveLines.map((r) => ({ receiveLineId: r.id, valuePaise: r.valuePaise })),
        )) {
          const rl = receiveLines.find((r) => r.id === part.receiveLineId)!;
          if (part.amountPaise)
            costs.push({
              accountId: rl.accountId,
              amountPaise: part.amountPaise,
              taxCode: line.taxCode,
            });
          landed.push({
            lineNo: line.lineNo,
            row: manager.create(LandedCostAllocation, {
              organisationId: org,
              receiveId: line.landedCostReceiveId,
              receiveLineId: rl.id,
              amountPaise: part.amountPaise,
            }),
          });
        }
        line.accountId = receiveLines[0]?.accountId ?? line.accountId;
        continue;
      }
      const open = line.receiveLineId
        ? await this.openReceipts(manager, org, { receiveLineId: line.receiveLineId })
        : line.purchaseOrderLineId && !line.isService
          ? await this.openReceipts(manager, org, { purchaseOrderLineId: line.purchaseOrderLineId })
          : [];
      if (!open.length) {
        costs.push({
          accountId: line.accountId,
          amountPaise: line.taxablePaise,
          taxCode: line.taxCode,
        });
        continue;
      }
      const { matches: taken, unmatched } = matchReceipts(open, line.quantity);
      const unmatchedValue = roundPaise((unmatched * line.taxablePaise) / line.quantity);
      const matchedBill = line.taxablePaise - unmatchedValue;
      const matchedReceived = taken.reduce((a, m) => a + m.valuePaise, 0);
      for (const m of taken) {
        costs.push({
          accountId: grni,
          amountPaise: m.valuePaise,
          subLedger: { kind: 'purchase_receive', id: m.receiveId },
        });
        matches.push({
          lineNo: line.lineNo,
          row: manager.create(BillReceiveMatch, {
            organisationId: org,
            receiveId: m.receiveId,
            receiveLineId: m.receiveLineId,
            quantity: m.quantity,
            valuePaise: m.valuePaise,
          }),
        });
      }
      if (matchedBill !== matchedReceived)
        costs.push({
          accountId: ppv,
          amountPaise: matchedBill - matchedReceived,
          description: 'Price variance',
        });
      if (unmatchedValue)
        costs.push({
          accountId: line.accountId,
          amountPaise: unmatchedValue,
          taxCode: line.taxCode,
        });
      if (taken.length) line.accountId = grni;
    }

    // TDS on the taxable value (CBDT circular 23/2017: GST shown separately is left out).
    bill.tdsPaise = 0;
    bill.tdsRateBp = 0;
    bill.tdsBasePaise = 0;
    bill.tdsDeductionId = null;
    let deduction: TdsDeduction | null = null;
    if (bill.tdsSection && (await this.tds.enabledIn(manager, org, bill.entityId))) {
      if (!vendor.deducteeKind)
        throw new BusinessRuleException(
          'bill.tds_kind',
          `Set ${vendor.displayName}'s deductee type (or PAN) to deduct TDS, or remove the TDS section`,
        );
      deduction = await this.tds.recordIn(
        manager,
        org,
        {
          entityId: bill.entityId,
          partyId: vendor.id,
          deducteeName: vendor.displayName,
          pan: vendor.pan ?? undefined,
          deducteeKind: vendor.deducteeKind,
          section: bill.tdsSection,
          date: bill.billDate,
          amountPaise: bill.taxablePaise,
          sourceKind: 'bill',
          sourceId: bill.id,
          reference: bill.billNo,
        },
        actor,
      );
      Object.assign(bill, {
        tdsPaise: deduction.tdsPaise,
        tdsRateBp: deduction.rateBp,
        tdsBasePaise: deduction.taxableBasePaise,
        tdsDeductionId: deduction.id,
      });
    }
    bill.payablePaise = bill.totalPaise - bill.tdsPaise;

    const taxAccount = new Map(gst.accounts.map((a) => [a.systemKey, a.accountId]));
    const missing = gst.postingLines.filter((p) => !taxAccount.get(p.systemKey));
    if (missing.length)
      throw new BusinessRuleException(
        'bill.account',
        `No account in the chart for ${missing.map((m) => m.systemKey).join(', ')}`,
      );
    const journal = await this.journals.postNew(
      manager,
      org,
      {
        entityId: bill.entityId,
        journalDate: bill.billDate,
        narration: `Bill ${bill.billNo} from ${vendor.displayName}`,
        referenceNo: bill.billNo,
        type: JournalType.Purchase,
        sourceKind: JournalSource.Bill,
        sourceId: bill.id,
        lines: billJournalLines({
          billId: bill.id,
          vendorId: vendor.id,
          gstRegistrationId: bill.gstRegistrationId,
          payableAccountId: await this.purchases.payableFor(manager, vendor),
          payablePaise: bill.payablePaise,
          tdsAccountId:
            bill.tdsPaise > 0
              ? await this.purchases.systemAccount(manager, bill, 'tds_payable', 'TDS payable')
              : null,
          tdsPaise: bill.tdsPaise,
          tdsSection: bill.tdsSection,
          costs,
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
    if (deduction) {
      deduction.journalId = journal.id;
      await manager.save(deduction);
    }
    if (bill.currency !== 'INR') {
      bill.fcTotalPaise = toForeign(bill.totalPaise, bill.exchangeRate);
      bill.fcBalancePaise = toForeign(bill.payablePaise, bill.exchangeRate);
    }
    Object.assign(bill, {
      status: 'posted',
      journalId: journal.id,
      appliedPaise: 0,
      balancePaise: bill.payablePaise,
      postedAt: new Date(),
      postedBy: actor,
    });
    const saved = await this.saveDraft(manager, bill, lines, true);
    const stored = await this.lines(manager, saved);
    const lineId = new Map(stored.map((l) => [l.lineNo, l.id]));
    for (const { lineNo, row } of [...matches, ...landed])
      Object.assign(row, { billId: saved.id, billLineId: lineId.get(lineNo) });
    if (matches.length) await manager.save(matches.map((m) => m.row));
    if (landed.length) await manager.save(landed.map((l) => l.row));
    return saved;
  }

  /** What the three-way match compares, for bill lines on a PO line. */
  private async matchInput(manager: EntityManager, bill: Bill, lines: BillLine[]) {
    const linked = lines.filter((l) => l.purchaseOrderLineId);
    const out = [];
    for (const l of linked) {
      const po = await manager.findOneOrFail(PurchaseOrderLine, {
        where: { id: l.purchaseOrderLineId!, organisationId: bill.organisationId },
      });
      const [row] = await manager.query(
        `SELECT
           COALESCE((SELECT sum(rl.quantity) FROM books.purchase_receive_lines rl
                       JOIN books.purchase_receives r ON r.id = rl.receive_id
                      WHERE rl.purchase_order_line_id = $1 AND r.status = 'posted'), 0) AS received,
           COALESCE((SELECT sum(bl.quantity) FROM books.bill_lines bl
                       JOIN books.bills b ON b.id = bl.bill_id
                      WHERE bl.purchase_order_line_id = $1 AND b.status = 'posted'
                        AND b.id IS DISTINCT FROM $2::uuid), 0) AS billed`,
        [po.id, bill.id ?? null],
      );
      const sameLineBefore = linked
        .filter((x) => x.purchaseOrderLineId === po.id && x.lineNo < l.lineNo)
        .reduce((a, x) => a + Number(x.quantity), 0);
      out.push({
        lineNo: l.lineNo,
        name: l.description ?? `PO line ${po.lineNo}`,
        isGoods: !po.isService,
        ordered: Number(po.quantity),
        received: Number(row.received),
        billedBefore: Number(row.billed) + sameLineBefore,
        quantity: Number(l.quantity),
        poUnitPaise: Math.round(po.taxablePaise / Number(po.quantity)),
        billUnitPaise: Math.round(l.taxablePaise / Number(l.quantity)),
      });
    }
    return out;
  }

  /** Received lines not yet billed, oldest first, for one PO line or one received line. */
  private async openReceipts(
    manager: EntityManager,
    org: string,
    by: { purchaseOrderLineId?: string; receiveLineId?: string },
  ) {
    const rows: Array<{
      id: string;
      receive_id: string;
      receive_date: string;
      receive_no: string;
      quantity: string;
      unit_cost_paise: string;
      matched: string;
    }> = await manager.query(
      `SELECT rl.id, rl.receive_id, r.receive_date::text AS receive_date, r.receive_no,
              rl.quantity, rl.unit_cost_paise,
              COALESCE((SELECT sum(m.quantity) FROM books.bill_receive_matches m
                         WHERE m.receive_line_id = rl.id), 0) AS matched
         FROM books.purchase_receive_lines rl
         JOIN books.purchase_receives r ON r.id = rl.receive_id
        WHERE rl.organisation_id = $1 AND r.status = 'posted'
          AND ${by.receiveLineId ? 'rl.id = $2' : 'rl.purchase_order_line_id = $2'}
        FOR UPDATE OF rl`,
      [org, by.receiveLineId ?? by.purchaseOrderLineId],
    );
    return rows
      .map((r) => ({
        receiveLineId: r.id,
        receiveId: r.receive_id,
        receiveDate: r.receive_date,
        receiveNo: r.receive_no,
        openQuantity: Number(r.quantity) - Number(r.matched),
        unitCostPaise: Number(r.unit_cost_paise),
      }))
      .filter((r) => r.openQuantity > 1e-9);
  }

  getSettings(organisationId: string, entityId: string): Promise<PurchaseSettings> {
    return this.run(organisationId, (manager) => this.settings(manager, organisationId, entityId));
  }

  saveSettings(
    organisationId: string,
    dto: PurchaseSettingsDto,
    actor: string,
  ): Promise<PurchaseSettings> {
    return this.run(organisationId, async (manager) => {
      const settings = await this.settings(manager, organisationId, dto.entityId);
      if (!settings.id) settings.createdBy = actor;
      for (const key of ['priceToleranceBp', 'quantityToleranceBp', 'requireReceipt'] as const)
        if (dto[key] !== undefined)
          (settings as unknown as Record<string, unknown>)[key] = dto[key];
      return manager.save(settings);
    });
  }

  async settings(manager: EntityManager, org: string, entityId: string): Promise<PurchaseSettings> {
    return (
      (await manager.findOne(PurchaseSettings, { where: { organisationId: org, entityId } })) ??
      manager.create(PurchaseSettings, {
        organisationId: org,
        entityId,
        priceToleranceBp: 0,
        quantityToleranceBp: 0,
        requireReceipt: true,
        createdBy: 'system',
      })
    );
  }

  private async saveDraft(
    manager: EntityManager,
    bill: Bill,
    lines: BillLine[],
    keepLines = false,
  ): Promise<Bill> {
    let saved: Bill;
    try {
      saved = await manager.save(bill);
    } catch (error) {
      if (pgCode(error) === PG.uniqueViolation)
        throw new BusinessRuleException(
          'bill.duplicate',
          `Bill ${bill.billNo} from this vendor is already recorded`,
        );
      throw error;
    }
    if (!keepLines) {
      await manager.delete(BillLine, { billId: saved.id, organisationId: saved.organisationId });
      await manager.save(
        lines.map((l) => manager.create(BillLine, { ...l, id: undefined, billId: saved.id })),
      );
    } else {
      const existing = await this.lines(manager, saved);
      for (const line of existing) {
        const fresh = lines.find((l) => l.lineNo === line.lineNo);
        if (fresh)
          Object.assign(line, {
            rateBp: fresh.rateBp,
            cgstPaise: fresh.cgstPaise,
            sgstPaise: fresh.sgstPaise,
            igstPaise: fresh.igstPaise,
            cessPaise: fresh.cessPaise,
            amountPaise: fresh.amountPaise,
            itcPaise: fresh.itcPaise,
            taxablePaise: fresh.taxablePaise,
            overallDiscountPaise: fresh.overallDiscountPaise,
            accountId: fresh.accountId,
          });
      }
      await manager.save(existing);
    }
    return saved;
  }

  async view(
    manager: EntityManager,
    bill: Bill,
    issues: GstComputation['issues'],
  ): Promise<BillView> {
    const lines = await this.lines(manager, bill);
    const names = await vendorNames(manager, [bill.vendorId]);
    const journal = bill.journalId
      ? await manager.findOne(Journal, {
          where: { id: bill.journalId, organisationId: bill.organisationId },
        })
      : null;
    const po = bill.purchaseOrderId
      ? await manager.findOne(PurchaseOrder, {
          where: { id: bill.purchaseOrderId, organisationId: bill.organisationId },
        })
      : null;
    const receiveMatches = await this.withReceiveNo(
      manager,
      await manager.find(BillReceiveMatch, {
        where: { billId: bill.id, organisationId: bill.organisationId },
      }),
    );
    const landedCost = await this.withReceiveNo(
      manager,
      await manager.find(LandedCostAllocation, {
        where: { billId: bill.id, organisationId: bill.organisationId },
      }),
    );
    return {
      ...bill,
      lines,
      vendorName: names.get(bill.vendorId) ?? '',
      displayStatus: billDisplayStatus(bill, todayInIndia()),
      journalNo: journal?.journalNo ?? null,
      purchaseOrderNo: po?.poNo ?? null,
      applications:
        bill.status === 'draft'
          ? []
          : await this.payables.applicationsOfBill(manager, bill.organisationId, bill.id),
      receiveMatches,
      landedCost,
      issues,
    };
  }

  private async withReceiveNo<T extends { receiveId: string }>(
    manager: EntityManager,
    rows: T[],
  ): Promise<Array<T & { receiveNo: string }>> {
    if (!rows.length) return [];
    const receives = await manager
      .getRepository(PurchaseReceive)
      .createQueryBuilder('r')
      .select(['r.id', 'r.receiveNo'])
      .where('r.id IN (:...ids)', { ids: [...new Set(rows.map((r) => r.receiveId))] })
      .getMany();
    const no = new Map(receives.map((r) => [r.id, r.receiveNo]));
    return rows.map((r) => ({ ...r, receiveNo: no.get(r.receiveId) ?? '' }));
  }

  private lines(manager: EntityManager, bill: Bill): Promise<BillLine[]> {
    return manager.find(BillLine, {
      where: { billId: bill.id, organisationId: bill.organisationId },
      order: { lineNo: 'ASC' },
    });
  }

  async find(
    manager: EntityManager,
    organisationId: string,
    id: string,
    lock = false,
  ): Promise<Bill> {
    const qb = manager
      .getRepository(Bill)
      .createQueryBuilder('b')
      .where('b.id = :id AND b.organisationId = :organisationId', { id, organisationId });
    if (lock) qb.setLock('pessimistic_write');
    const bill = await qb.getOne();
    if (!bill) throw new NotFoundException(`Bill ${id} not found`);
    return bill;
  }

  private assertDraft(bill: Bill): void {
    if (bill.status !== 'draft')
      throw new BusinessRuleException(
        'bill.not_draft',
        `Bill ${bill.billNo} is ${bill.status}; a posted bill changes only through a vendor credit or void`,
      );
  }

  private run<T>(organisationId: string, work: (manager: EntityManager) => Promise<T>): Promise<T> {
    return this.orgContext.run(organisationId, work).catch((error) => {
      throw mapLedgerError(error);
    });
  }
}

/** A saved line back to its input form (for re-computing and posting). */
export function lineToDto(line: BillLine): BillLineDto {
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
    purchaseOrderLineId: line.purchaseOrderLineId ?? undefined,
    receiveLineId: line.receiveLineId ?? undefined,
    landedCostReceiveId: line.landedCostReceiveId ?? undefined,
  };
}

export async function vendorNames(
  manager: EntityManager,
  ids: string[],
): Promise<Map<string, string>> {
  const unique = [...new Set(ids)];
  if (!unique.length) return new Map();
  const rows = await manager
    .getRepository(Contact)
    .createQueryBuilder('c')
    .select(['c.id', 'c.displayName'])
    .where('c.id IN (:...ids)', { ids: unique })
    .getMany();
  return new Map(rows.map((c) => [c.id, c.displayName]));
}
