import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { BusinessRuleException, BusinessRulesException } from '../common/books-errors';
import { OrgContext } from '../common/org-context.service';
import { mapLedgerError } from '../ledger/journals.service';
import { NumberingService } from '../ledger/numbering.service';
import { LegalEntity } from '../legal-entities/legal-entity.entity';
import { GstComputation } from '../tax/gst.service';
import { todayInIndia } from '../tax/tax-rates.service';
import { BillsService, BillView, vendorNames } from './bills.service';
import { PurchaseBuilder } from './purchase-builder';
import { purchaseOrderDisplayStatus } from './purchase-rules';
import {
  ConvertPurchaseOrderDto,
  CreatePurchaseOrderDto,
  ListPurchaseOrdersQuery,
  PurchaseLineDto,
  PurchaseOrderFieldsDto,
  UpdatePurchaseOrderDto,
} from './purchases.dto';
import { PurchaseOrder, PurchaseOrderDisplayStatus, PurchaseOrderLine } from './purchases.entities';
import { ReceivesService, ReceiveView } from './receives.service';

export interface PurchaseOrderLineView extends PurchaseOrderLine {
  receivedQuantity: number;
  /** On bills that are not void (drafts included). */
  billedQuantity: number;
}

export interface PurchaseOrderView extends PurchaseOrder {
  lines: PurchaseOrderLineView[];
  vendorName: string;
  displayStatus: PurchaseOrderDisplayStatus;
  receives: Array<{
    id: string;
    receiveNo: string;
    receiveDate: string;
    status: string;
    valuePaise: number;
  }>;
  bills: Array<{
    id: string;
    billNo: string;
    billDate: string;
    status: string;
    totalPaise: number;
  }>;
  /** What can be done now. */
  actions: string[];
  issues: GstComputation['issues'];
}

export const PO_TABS = [
  'all',
  'draft',
  'issued',
  'partially_received',
  'received',
  'partially_billed',
  'billed',
  'closed',
  'cancelled',
] as const;
export type PoTab = (typeof PO_TABS)[number];

/**
 * Purchase orders (Zoho "Purchase Orders"): drafted, issued to the vendor (numbered), then
 * received (goods) and billed, in part or in full. A PO writes nothing to the accounts; the
 * goods received and the bills do. Its status follows what is received and billed.
 */
@Injectable()
export class PurchaseOrdersService {
  constructor(
    private readonly orgContext: OrgContext,
    private readonly numbering: NumberingService,
    private readonly purchases: PurchaseBuilder,
    private readonly bills: BillsService,
    private readonly receives: ReceivesService,
  ) {}

  list(organisationId: string, query: ListPurchaseOrdersQuery) {
    return this.run(organisationId, async (manager) => {
      const page = query.page ?? 1;
      const pageSize = query.pageSize ?? 50;
      const qb = manager
        .getRepository(PurchaseOrder)
        .createQueryBuilder('o')
        .where('o.organisationId = :org AND o.entityId = :entityId', {
          org: organisationId,
          entityId: query.entityId,
        });
      if (query.vendorId) qb.andWhere('o.vendorId = :vendorId', { vendorId: query.vendorId });
      if (query.from) qb.andWhere('o.poDate >= :from', { from: query.from });
      if (query.to) qb.andWhere('o.poDate <= :to', { to: query.to });
      if (query.search)
        qb.andWhere('(o.poNo ILIKE :s OR o.referenceNo ILIKE :s)', {
          s: `%${query.search.replace(/[%_\\]/g, '\\$&')}%`,
        });
      const all = await qb.orderBy('o.poDate', 'DESC').addOrderBy('o.createdAt', 'DESC').getMany();
      const progress = await this.progress(
        manager,
        all.map((o) => o.id),
      );
      const rows = all.map((o) => ({
        ...o,
        displayStatus: purchaseOrderDisplayStatus(o.status, progress.get(o.id) ?? []),
      }));
      const counts = Object.fromEntries(PO_TABS.map((t) => [t, 0])) as Record<PoTab, number>;
      for (const r of rows) {
        counts.all += 1;
        counts[r.displayStatus] += 1;
      }
      const tab = (query.status ?? 'all') as PoTab;
      const filtered = tab === 'all' ? rows : rows.filter((r) => r.displayStatus === tab);
      const items = filtered.slice((page - 1) * pageSize, page * pageSize);
      const names = await vendorNames(
        manager,
        items.map((i) => i.vendorId),
      );
      return {
        items: items.map((i) => ({ ...i, vendorName: names.get(i.vendorId) ?? '' })),
        total: filtered.length,
        page,
        pageSize,
        counts,
      };
    });
  }

  get(organisationId: string, id: string): Promise<PurchaseOrderView> {
    return this.run(organisationId, async (manager) =>
      this.view(manager, await this.find(manager, organisationId, id), []),
    );
  }

  create(
    organisationId: string,
    dto: CreatePurchaseOrderDto,
    actor: string,
  ): Promise<PurchaseOrderView> {
    return this.run(organisationId, async (manager) => {
      const problems: string[] = [];
      if (!dto.vendorId) problems.push('Choose a vendor');
      if (!dto.poDate) problems.push('Enter the order date');
      if (!dto.lines?.length) problems.push('Add at least one line');
      if (problems.length) throw new BusinessRulesException('purchase_order.invalid', problems);
      const po = manager.create(PurchaseOrder, {
        organisationId,
        entityId: dto.entityId,
        status: 'draft',
        currency: 'INR',
        reverseCharge: false,
        source: 'manual',
        externalRefs: dto.externalRefs ?? {},
        createdBy: actor,
      });
      const { lines, gst } = await this.build(manager, po, dto, true);
      const saved = await this.save(manager, po, lines);
      if (dto.issue) return this.view(manager, await this.issueIn(manager, saved), []);
      return this.view(manager, saved, gst.issues);
    });
  }

  update(
    organisationId: string,
    id: string,
    dto: UpdatePurchaseOrderDto,
  ): Promise<PurchaseOrderView> {
    return this.run(organisationId, async (manager) => {
      const po = await this.find(manager, organisationId, id, true);
      if (po.version !== dto.version)
        throw new ConflictException('This purchase order was changed by someone else; reload it');
      await this.assertEditable(manager, po);
      const current = await this.lines(manager, po);
      const { lines, gst } = await this.build(
        manager,
        po,
        { ...dto, lines: dto.lines ?? current.map(toLineDto) },
        false,
      );
      return this.view(manager, await this.save(manager, po, lines), gst.issues);
    });
  }

  remove(organisationId: string, id: string): Promise<void> {
    return this.run(organisationId, async (manager) => {
      const po = await this.find(manager, organisationId, id, true);
      if (po.status !== 'draft')
        throw new BusinessRuleException(
          'purchase_order.not_draft',
          'Only drafts can be deleted; cancel an issued order',
        );
      await manager.delete(PurchaseOrder, { id, organisationId });
    });
  }

  /** issue · close · reopen · cancel */
  action(
    organisationId: string,
    id: string,
    name: string,
    note?: string,
  ): Promise<PurchaseOrderView> {
    return this.run(organisationId, async (manager) => {
      const po = await this.find(manager, organisationId, id, true);
      const actions = await this.actions(manager, po);
      if (!['issue', 'close', 'reopen', 'cancel'].includes(name) || !actions.includes(name))
        throw new BusinessRuleException(
          'purchase_order.action',
          `Cannot ${name} purchase order ${po.poNo ?? '(draft)'} now (status ${po.status})`,
        );
      if (name === 'issue') return this.view(manager, await this.issueIn(manager, po), []);
      po.status = name === 'close' ? 'closed' : name === 'cancel' ? 'cancelled' : 'issued';
      po.statusNote = note ?? null;
      return this.view(manager, await manager.save(po), []);
    });
  }

  /** Receives the goods still to come (or the quantities given). */
  receive(
    organisationId: string,
    id: string,
    dto: ConvertPurchaseOrderDto,
    actor: string,
  ): Promise<ReceiveView> {
    return this.run(organisationId, async (manager) => {
      const po = await this.find(manager, organisationId, id, true);
      const view = await this.view(manager, po, []);
      const picks = dto.lines ?? [];
      const lines = (
        dto.lines
          ? picks
          : view.lines
              .filter((l) => !l.isService)
              .map((l) => ({
                lineId: l.id,
                quantity: Number(l.quantity) - l.receivedQuantity,
              }))
      ).filter((p) => p.quantity > 1e-9);
      if (!lines.length)
        throw new BusinessRuleException(
          'purchase_order.received',
          'Everything on this order has been received',
        );
      for (const p of lines)
        if (!view.lines.some((l) => l.id === p.lineId))
          throw new BusinessRuleException(
            'purchase_order.line',
            `Line ${p.lineId} is not on this order`,
          );
      return this.receives.createIn(
        manager,
        organisationId,
        {
          entityId: po.entityId,
          purchaseOrderId: po.id,
          receiveDate: dto.date ?? todayInIndia(),
          lines: lines.map((p) => ({ purchaseOrderLineId: p.lineId, quantity: p.quantity })),
        },
        actor,
      );
    });
  }

  /**
   * A draft bill for what is still to bill: goods received and not yet billed (all ordered
   * goods when receipt is not required), services ordered and not yet billed.
   */
  bill(
    organisationId: string,
    id: string,
    dto: ConvertPurchaseOrderDto,
    actor: string,
  ): Promise<BillView> {
    return this.run(organisationId, async (manager) => {
      const po = await this.find(manager, organisationId, id, true);
      if (!dto.billNo)
        throw new BusinessRuleException('purchase_order.bill_no', "Enter the vendor's bill number");
      const view = await this.view(manager, po, []);
      if (po.status !== 'issued')
        throw new BusinessRuleException('purchase_order.not_issued', `This order is ${po.status}`);
      const settings = await this.bills.settings(manager, organisationId, po.entityId);
      const wanted = new Map((dto.lines ?? []).map((p) => [p.lineId, p.quantity]));
      const lines = view.lines
        .map((l) => {
          const cap =
            !l.isService && settings.requireReceipt ? l.receivedQuantity : Number(l.quantity);
          const left = Math.max(0, cap - l.billedQuantity);
          return { line: l, quantity: dto.lines ? (wanted.get(l.id) ?? 0) : left };
        })
        .filter((x) => x.quantity > 1e-9);
      if (!lines.length)
        throw new BusinessRuleException(
          'purchase_order.nothing_to_bill',
          settings.requireReceipt
            ? 'Nothing received is left to bill; receive the goods first'
            : 'Everything on this order has been billed',
        );
      return this.bills.createIn(
        manager,
        organisationId,
        {
          entityId: po.entityId,
          vendorId: po.vendorId,
          gstRegistrationId: po.gstRegistrationId,
          billNo: dto.billNo,
          billDate: dto.date ?? todayInIndia(),
          purchaseOrderId: po.id,
          referenceNo: po.poNo,
          gstTreatment: po.gstTreatment,
          placeOfSupply: po.placeOfSupply,
          reverseCharge: po.reverseCharge,
          lines: lines.map(({ line, quantity }) => ({
            ...toLineDto(line),
            quantity,
            discountPaise: Math.round((line.discountPaise * quantity) / Number(line.quantity)),
            purchaseOrderLineId: line.id,
          })),
        },
        actor,
        { source: 'purchase_order' },
      );
    });
  }

  // ---------- internals ----------

  private async build(
    manager: EntityManager,
    po: PurchaseOrder,
    dto: PurchaseOrderFieldsDto,
    isNew: boolean,
  ): Promise<{ lines: PurchaseOrderLine[]; gst: GstComputation }> {
    const date = dto.poDate ?? po.poDate;
    const expected = dto.expectedDate !== undefined ? dto.expectedDate : (po.expectedDate ?? null);
    const built = await this.purchases.build(manager, {
      organisationId: po.organisationId,
      entityId: po.entityId,
      vendorId: dto.vendorId ?? po.vendorId,
      gstRegistrationId: dto.gstRegistrationId ?? po.gstRegistrationId ?? null,
      date,
      vendorChanged: isNew || (dto.vendorId !== undefined && dto.vendorId !== po.vendorId),
      current: {
        gstTreatment: po.gstTreatment ?? null,
        placeOfSupply: po.placeOfSupply ?? null,
        reverseCharge: po.reverseCharge ?? null,
      },
      gstTreatment: dto.gstTreatment,
      placeOfSupply: dto.placeOfSupply,
      reverseCharge: dto.reverseCharge,
      overallDiscountPaise: dto.overallDiscountPaise ?? (isNew ? 0 : po.overallDiscountPaise),
      lines: dto.lines ?? [],
      errorCode: 'purchase_order.invalid',
      docLabel: 'purchase order',
      problems: expected && expected < date ? ['Expected delivery is before the order date'] : [],
    });
    const lines = built.lines.map((l) =>
      manager.create(PurchaseOrderLine, { ...l, organisationId: po.organisationId }),
    );
    const t = built.gst.totals;
    Object.assign(po, {
      vendorId: built.vendor.id,
      gstRegistrationId: built.registration.id,
      poDate: date,
      expectedDate: expected,
      referenceNo: dto.referenceNo !== undefined ? dto.referenceNo : (po.referenceNo ?? null),
      gstTreatment: built.treatment,
      placeOfSupply: built.gst.placeOfSupply,
      vendorGstin: built.vendor.gstin,
      reverseCharge: built.reverseCharge,
      supplyType: built.gst.supplyType,
      deliveryAddress:
        dto.deliveryAddress !== undefined ? dto.deliveryAddress : (po.deliveryAddress ?? null),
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
      notes: dto.notes !== undefined ? dto.notes : (po.notes ?? null),
      terms: dto.terms !== undefined ? dto.terms : (po.terms ?? null),
      externalRefs: dto.externalRefs ?? po.externalRefs ?? {},
    });
    return { lines, gst: built.gst };
  }

  private async issueIn(manager: EntityManager, po: PurchaseOrder): Promise<PurchaseOrder> {
    if (po.status !== 'draft')
      throw new BusinessRuleException('purchase_order.not_draft', 'This order is already issued');
    const org = po.organisationId;
    const entity = await manager.findOneOrFail(LegalEntity, {
      where: { id: po.entityId, organisationId: org },
    });
    await this.numbering.seedDefaults(manager, org, po.entityId);
    po.poNo = await this.numbering.allocate(
      manager,
      org,
      po.entityId,
      'purchase_order',
      po.poDate,
      entity.fyStartMonth,
    );
    po.status = 'issued';
    po.issuedAt = new Date();
    return manager.save(po);
  }

  /** Drafts, and issued orders with nothing received or billed yet, can be edited. */
  private async assertEditable(manager: EntityManager, po: PurchaseOrder): Promise<void> {
    if (po.status === 'draft') return;
    const progress = (await this.progress(manager, [po.id])).get(po.id) ?? [];
    if (po.status !== 'issued' || progress.some((l) => l.received > 0 || l.billed > 0))
      throw new BusinessRuleException(
        'purchase_order.locked',
        'Goods were received or billed on this order; it can no longer be edited',
      );
  }

  private async actions(manager: EntityManager, po: PurchaseOrder): Promise<string[]> {
    const progress = (await this.progress(manager, [po.id])).get(po.id) ?? [];
    const untouched = progress.every((l) => l.received === 0 && l.billed === 0);
    switch (po.status) {
      case 'draft':
        return ['edit', 'delete', 'issue'];
      case 'issued':
        return [
          ...(untouched ? ['edit', 'cancel'] : []),
          ...(progress.some((l) => l.isGoods && l.received < l.ordered) ? ['receive'] : []),
          'bill',
          'close',
        ];
      case 'closed':
        return ['reopen'];
      default:
        return [];
    }
  }

  /** Ordered, received (posted receipts) and billed (bills not void) per line, by PO. */
  private async progress(manager: EntityManager, ids: string[]) {
    const out = new Map<
      string,
      Array<{ lineId: string; isGoods: boolean; ordered: number; received: number; billed: number }>
    >();
    if (!ids.length) return out;
    const rows: Array<{
      po: string;
      id: string;
      goods: boolean;
      q: string;
      rec: string;
      bil: string;
    }> = await manager.query(
      `SELECT pl.purchase_order_id AS po, pl.id, NOT pl.is_service AS goods, pl.quantity AS q,
                COALESCE((SELECT sum(rl.quantity) FROM books.purchase_receive_lines rl
                            JOIN books.purchase_receives r ON r.id = rl.receive_id
                           WHERE rl.purchase_order_line_id = pl.id AND r.status = 'posted'), 0) AS rec,
                COALESCE((SELECT sum(bl.quantity) FROM books.bill_lines bl
                            JOIN books.bills b ON b.id = bl.bill_id
                           WHERE bl.purchase_order_line_id = pl.id AND b.status <> 'void'), 0) AS bil
           FROM books.purchase_order_lines pl WHERE pl.purchase_order_id = ANY($1)`,
      [ids],
    );
    for (const r of rows) {
      const list = out.get(r.po) ?? [];
      list.push({
        lineId: r.id,
        isGoods: r.goods,
        ordered: Number(r.q),
        received: Number(r.rec),
        billed: Number(r.bil),
      });
      out.set(r.po, list);
    }
    return out;
  }

  private async save(
    manager: EntityManager,
    po: PurchaseOrder,
    lines: PurchaseOrderLine[],
  ): Promise<PurchaseOrder> {
    const saved = await manager.save(po);
    await manager.delete(PurchaseOrderLine, {
      purchaseOrderId: saved.id,
      organisationId: saved.organisationId,
    });
    await manager.save(
      lines.map((l) =>
        manager.create(PurchaseOrderLine, { ...l, id: undefined, purchaseOrderId: saved.id }),
      ),
    );
    return saved;
  }

  private async view(
    manager: EntityManager,
    po: PurchaseOrder,
    issues: GstComputation['issues'],
  ): Promise<PurchaseOrderView> {
    const lines = await this.lines(manager, po);
    const progress = (await this.progress(manager, [po.id])).get(po.id) ?? [];
    const names = await vendorNames(manager, [po.vendorId]);
    const receives = await manager.query(
      `SELECT id, receive_no AS "receiveNo", receive_date::text AS "receiveDate", status,
              value_paise::bigint AS "valuePaise"
         FROM books.purchase_receives WHERE purchase_order_id = $1 ORDER BY receive_date, receive_no`,
      [po.id],
    );
    const bills = await manager.query(
      `SELECT id, bill_no AS "billNo", bill_date::text AS "billDate", status, total_paise AS "totalPaise"
         FROM books.bills WHERE purchase_order_id = $1 ORDER BY bill_date, created_at`,
      [po.id],
    );
    return {
      ...po,
      lines: lines.map((l) => {
        const p = progress.find((x) => x.lineId === l.id);
        return { ...l, receivedQuantity: p?.received ?? 0, billedQuantity: p?.billed ?? 0 };
      }),
      vendorName: names.get(po.vendorId) ?? '',
      displayStatus: purchaseOrderDisplayStatus(po.status, progress),
      receives: receives.map((r: Record<string, string>) => ({
        ...r,
        valuePaise: Number(r.valuePaise),
      })),
      bills: bills.map((b: Record<string, string>) => ({ ...b, totalPaise: Number(b.totalPaise) })),
      actions: await this.actions(manager, po),
      issues,
    };
  }

  private lines(manager: EntityManager, po: PurchaseOrder): Promise<PurchaseOrderLine[]> {
    return manager.find(PurchaseOrderLine, {
      where: { purchaseOrderId: po.id, organisationId: po.organisationId },
      order: { lineNo: 'ASC' },
    });
  }

  private async find(
    manager: EntityManager,
    organisationId: string,
    id: string,
    lock = false,
  ): Promise<PurchaseOrder> {
    const qb = manager
      .getRepository(PurchaseOrder)
      .createQueryBuilder('o')
      .where('o.id = :id AND o.organisationId = :organisationId', { id, organisationId });
    if (lock) qb.setLock('pessimistic_write');
    const po = await qb.getOne();
    if (!po) throw new NotFoundException(`Purchase order ${id} not found`);
    return po;
  }

  private run<T>(organisationId: string, work: (manager: EntityManager) => Promise<T>): Promise<T> {
    return this.orgContext.run(organisationId, work).catch((error) => {
      throw mapLedgerError(error);
    });
  }
}

function toLineDto(line: PurchaseOrderLine): PurchaseLineDto {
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
