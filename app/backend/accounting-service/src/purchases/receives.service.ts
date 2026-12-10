import { Injectable, NotFoundException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { BusinessRuleException, BusinessRulesException } from '../common/books-errors';
import { OrgContext } from '../common/org-context.service';
import { Item } from '../contacts/contacts.entities';
import { Journal } from '../ledger/entities/journal.entity';
import { JournalSource, JournalType } from '../ledger/entities/ledger.enums';
import { JournalsService, mapLedgerError } from '../ledger/journals.service';
import { NumberingService } from '../ledger/numbering.service';
import { LegalEntity } from '../legal-entities/legal-entity.entity';
import { roundPaise } from '../tax/rules/effective';
import { vendorNames } from './bills.service';
import { PayablesService } from './payables.service';
import { PurchaseBuilder } from './purchase-builder';
import { receiveJournalLines } from './purchase-rules';
import { CreateReceiveDto, ListReceivesQuery } from './purchases.dto';
import {
  PurchaseOrder,
  PurchaseOrderLine,
  PurchaseReceive,
  PurchaseReceiveLine,
} from './purchases.entities';

export interface ReceiveLineView extends PurchaseReceiveLine {
  itemName: string;
  /** Matched to posted bills so far. */
  billedQuantity: number;
}

export interface ReceiveView extends PurchaseReceive {
  lines: ReceiveLineView[];
  vendorName: string;
  purchaseOrderNo: string | null;
  journalNo: string | null;
  /** True when this call found the warehouse receipt already booked (nothing new was written). */
  alreadyRecorded?: boolean;
}

export interface ReceivePage {
  items: Array<PurchaseReceive & { vendorName: string; purchaseOrderNo: string | null }>;
  total: number;
  page: number;
  pageSize: number;
}

/**
 * Goods received (Zoho "Purchase Receives"; the warehouse's GRN). Posted when saved: Dr
 * Inventory, Cr GRNI at cost (the PO's net price), cleared when the bill is posted. The
 * warehouse (WMS) calls the same endpoint with `source: 'wms'` and its GRN id as
 * `externalId`, so a receipt sent twice is booked once.
 */
@Injectable()
export class ReceivesService {
  constructor(
    private readonly orgContext: OrgContext,
    private readonly journals: JournalsService,
    private readonly numbering: NumberingService,
    private readonly purchases: PurchaseBuilder,
    private readonly payables: PayablesService,
  ) {}

  list(organisationId: string, query: ListReceivesQuery): Promise<ReceivePage> {
    return this.run(organisationId, async (manager) => {
      const page = query.page ?? 1;
      const pageSize = query.pageSize ?? 50;
      const qb = manager
        .getRepository(PurchaseReceive)
        .createQueryBuilder('r')
        .where('r.organisationId = :org AND r.entityId = :entityId', {
          org: organisationId,
          entityId: query.entityId,
        });
      if (query.vendorId) qb.andWhere('r.vendorId = :vendorId', { vendorId: query.vendorId });
      if (query.purchaseOrderId)
        qb.andWhere('r.purchaseOrderId = :po', { po: query.purchaseOrderId });
      if (query.status) qb.andWhere('r.status = :status', { status: query.status });
      if (query.unbilled === 'true')
        qb.andWhere(`r.status = 'posted' AND EXISTS (
          SELECT 1 FROM books.purchase_receive_lines rl WHERE rl.receive_id = r.id
             AND rl.quantity > COALESCE((SELECT sum(m.quantity) FROM books.bill_receive_matches m
                                         WHERE m.receive_line_id = rl.id), 0))`);
      if (query.search)
        qb.andWhere('(r.receiveNo ILIKE :s OR r.externalId ILIKE :s)', {
          s: `%${query.search.replace(/[%_\\]/g, '\\$&')}%`,
        });
      const [rows, total] = await qb
        .orderBy('r.receiveDate', 'DESC')
        .addOrderBy('r.receiveNo', 'DESC')
        .skip((page - 1) * pageSize)
        .take(pageSize)
        .getManyAndCount();
      const names = await vendorNames(
        manager,
        rows.map((r) => r.vendorId),
      );
      const poNos = await this.poNumbers(
        manager,
        rows.map((r) => r.purchaseOrderId),
      );
      return {
        items: rows.map((r) => ({
          ...r,
          vendorName: names.get(r.vendorId) ?? '',
          purchaseOrderNo: r.purchaseOrderId ? (poNos.get(r.purchaseOrderId) ?? null) : null,
        })),
        total,
        page,
        pageSize,
      };
    });
  }

  get(organisationId: string, id: string): Promise<ReceiveView> {
    return this.run(organisationId, async (manager) =>
      this.view(manager, await this.find(manager, organisationId, id)),
    );
  }

  create(organisationId: string, dto: CreateReceiveDto, actor: string): Promise<ReceiveView> {
    return this.run(organisationId, (manager) =>
      this.createIn(manager, organisationId, dto, actor),
    );
  }

  async createIn(
    manager: EntityManager,
    organisationId: string,
    dto: CreateReceiveDto,
    actor: string,
  ): Promise<ReceiveView> {
    const source = dto.source ?? 'manual';
    if (dto.externalId) {
      // Serialise on the warehouse's receipt id, then look for it: sent twice, booked once.
      await manager.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [
        `receive:${dto.entityId}:${source}:${dto.externalId}`,
      ]);
      const existing = await manager.findOne(PurchaseReceive, {
        where: { organisationId, entityId: dto.entityId, source, externalId: dto.externalId },
      });
      if (existing) return { ...(await this.view(manager, existing)), alreadyRecorded: true };
    }

    const problems: string[] = [];
    let po: PurchaseOrder | null = null;
    if (dto.purchaseOrderId) {
      po = await manager.findOne(PurchaseOrder, {
        where: { id: dto.purchaseOrderId, organisationId },
      });
      if (!po || po.entityId !== dto.entityId)
        throw new BusinessRuleException(
          'receive.purchase_order',
          'Purchase order not found in this company',
        );
      if (po.status !== 'issued')
        problems.push(
          `Purchase order ${po.poNo ?? '(draft)'} is ${po.status}; only issued orders are received`,
        );
      if (dto.vendorId && dto.vendorId !== po.vendorId)
        problems.push('The vendor is not the order’s vendor');
      if (dto.receiveDate < po.poDate)
        problems.push('Goods cannot be received before the order date');
    }
    const vendorId = po?.vendorId ?? dto.vendorId;
    if (!vendorId)
      throw new BusinessRuleException('receive.vendor', 'Choose a vendor or a purchase order');
    const vendor = await this.payables.vendor(manager, organisationId, dto.entityId, vendorId);
    const inventory = await this.purchases.systemAccount(
      manager,
      { organisationId, entityId: dto.entityId },
      'inventory',
      'Inventory',
    );

    const lines: PurchaseReceiveLine[] = [];
    const receivingNow = new Map<string, number>();
    for (const [i, l] of dto.lines.entries()) {
      const n = i + 1;
      let poLine: PurchaseOrderLine | null = null;
      if (l.purchaseOrderLineId) {
        poLine = await manager.findOne(PurchaseOrderLine, {
          where: { id: l.purchaseOrderLineId, organisationId },
        });
        if (!poLine || (po && poLine.purchaseOrderId !== po.id)) {
          problems.push(`Line ${n}: order line not found${po ? ` on ${po.poNo}` : ''}`);
          continue;
        }
        if (!po) {
          problems.push(`Line ${n}: give the purchase order to receive against its lines`);
          continue;
        }
      }
      const item = await this.findItem(
        manager,
        organisationId,
        dto.entityId,
        poLine?.itemId ?? l.itemId,
        l.sku,
      );
      if (!item) {
        problems.push(`Line ${n}: item not found${l.sku ? ` for SKU ${l.sku}` : ''}`);
        continue;
      }
      if (item.itemType !== 'goods')
        problems.push(`Line ${n}: ${item.name} is a service; only goods are received`);
      if (poLine && poLine.itemId && poLine.itemId !== item.id)
        problems.push(`Line ${n}: the order line is for a different item`);
      if (poLine) {
        const [{ received }] = await manager.query(
          `SELECT COALESCE(sum(rl.quantity), 0) AS received FROM books.purchase_receive_lines rl
             JOIN books.purchase_receives r ON r.id = rl.receive_id
            WHERE rl.purchase_order_line_id = $1 AND r.status = 'posted'`,
          [poLine.id],
        );
        const now = (receivingNow.get(poLine.id) ?? 0) + l.quantity;
        receivingNow.set(poLine.id, now);
        const left = Number(poLine.quantity) - Number(received);
        if (now > left + 1e-9)
          problems.push(
            `Line ${n} (${item.name}): ${round4(left)} left to receive on the order, not ${round4(now)}`,
          );
      }
      const unitCost =
        l.unitCostPaise ??
        (poLine
          ? Math.round(poLine.taxablePaise / Number(poLine.quantity))
          : (item.purchasePricePaise ?? 0));
      lines.push(
        manager.create(PurchaseReceiveLine, {
          organisationId,
          lineNo: n,
          purchaseOrderLineId: poLine?.id ?? null,
          itemId: item.id,
          description: l.description ?? poLine?.description ?? item.name,
          quantity: l.quantity,
          unit: poLine?.unit ?? item.unit ?? null,
          unitCostPaise: unitCost,
          valuePaise: roundPaise(l.quantity * unitCost),
          accountId: inventory,
          externalRefs: l.externalRefs ?? {},
        }),
      );
    }
    if (problems.length) throw new BusinessRulesException('receive.invalid', problems);

    const entity = await manager.findOneOrFail(LegalEntity, {
      where: { id: dto.entityId, organisationId },
    });
    await this.numbering.seedDefaults(manager, organisationId, dto.entityId);
    const receiveNo = await this.numbering.allocate(
      manager,
      organisationId,
      dto.entityId,
      'purchase_receive',
      dto.receiveDate,
      entity.fyStartMonth,
    );
    const id = (await manager.query(`SELECT gen_random_uuid() AS id`))[0].id as string;
    const journal = await this.journals.postNew(
      manager,
      organisationId,
      {
        entityId: dto.entityId,
        journalDate: dto.receiveDate,
        narration: `Goods received ${receiveNo} from ${vendor.displayName}${po ? ` against ${po.poNo}` : ''}`,
        referenceNo: receiveNo,
        type: JournalType.Purchase,
        sourceKind: JournalSource.PurchaseReceive,
        sourceId: id,
        lines: receiveJournalLines({
          receiveId: id,
          vendorId: vendor.id,
          grniAccountId: await this.purchases.systemAccount(
            manager,
            { organisationId, entityId: dto.entityId },
            'grni',
            'GRNI',
          ),
          lines,
        }),
      },
      actor,
      { automatic: source === 'wms' },
    );
    const receive = await manager.save(
      manager.create(PurchaseReceive, {
        id,
        organisationId,
        entityId: dto.entityId,
        vendorId: vendor.id,
        purchaseOrderId: po?.id ?? null,
        receiveNo,
        receiveDate: dto.receiveDate,
        status: 'posted',
        source,
        externalId: dto.externalId ?? null,
        externalRefs: dto.externalRefs ?? {},
        valuePaise: lines.reduce((a, l) => a + l.valuePaise, 0),
        notes: dto.notes ?? null,
        journalId: journal.id,
        createdBy: actor,
      }),
    );
    await manager.save(lines.map((l) => Object.assign(l, { receiveId: receive.id })));
    return this.view(manager, receive);
  }

  void(organisationId: string, id: string, reason: string, actor: string): Promise<ReceiveView> {
    return this.run(organisationId, async (manager) => {
      const receive = await this.find(manager, organisationId, id, true);
      if (receive.status !== 'posted')
        throw new BusinessRuleException('receive.not_posted', 'This receipt is already void');
      const [{ n }] = await manager.query(
        `SELECT (SELECT count(*) FROM books.bill_receive_matches WHERE receive_id = $1)
              + (SELECT count(*) FROM books.landed_cost_allocations WHERE receive_id = $1) AS n`,
        [receive.id],
      );
      if (Number(n) > 0)
        throw new BusinessRuleException(
          'receive.billed',
          'Bills already use these goods (or their landed cost); void those bills first',
        );
      await this.journals.reverseIn(
        manager,
        organisationId,
        receive.journalId,
        {
          reason: `Goods received ${receive.receiveNo} voided: ${reason}`,
          date: receive.receiveDate,
        },
        actor,
      );
      Object.assign(receive, {
        status: 'void',
        voidedAt: new Date(),
        voidedBy: actor,
        voidReason: reason,
      });
      return this.view(manager, await manager.save(receive));
    });
  }

  /** By id, else by SKU or the warehouse's SKU id ("wms.skuId"). */
  private async findItem(
    manager: EntityManager,
    org: string,
    entityId: string,
    itemId: string | null | undefined,
    sku: string | undefined,
  ): Promise<Item | null> {
    if (itemId) {
      const item = await manager.findOne(Item, { where: { id: itemId, organisationId: org } });
      return item && item.entityId === entityId ? item : null;
    }
    if (!sku) return null;
    return manager
      .getRepository(Item)
      .createQueryBuilder('i')
      .where('i.organisationId = :org AND i.entityId = :entityId', { org, entityId })
      .andWhere(`(i.sku = :sku OR i.externalRefs ->> 'wms.skuId' = :sku)`, { sku })
      .getOne();
  }

  async view(manager: EntityManager, receive: PurchaseReceive): Promise<ReceiveView> {
    const lines = await manager.find(PurchaseReceiveLine, {
      where: { receiveId: receive.id, organisationId: receive.organisationId },
      order: { lineNo: 'ASC' },
    });
    const billed: Array<{ receive_line_id: string; q: string }> = lines.length
      ? await manager.query(
          `SELECT receive_line_id, sum(quantity) AS q FROM books.bill_receive_matches
            WHERE receive_line_id = ANY($1) GROUP BY receive_line_id`,
          [lines.map((l) => l.id)],
        )
      : [];
    const items = lines.length
      ? await manager
          .getRepository(Item)
          .createQueryBuilder('i')
          .select(['i.id', 'i.name'])
          .where('i.id IN (:...ids)', { ids: [...new Set(lines.map((l) => l.itemId))] })
          .getMany()
      : [];
    const names = await vendorNames(manager, [receive.vendorId]);
    const poNos = await this.poNumbers(manager, [receive.purchaseOrderId]);
    const journal = await manager.findOne(Journal, {
      where: { id: receive.journalId, organisationId: receive.organisationId },
    });
    return {
      ...receive,
      lines: lines.map((l) => ({
        ...l,
        itemName: items.find((i) => i.id === l.itemId)?.name ?? '',
        billedQuantity: Number(billed.find((b) => b.receive_line_id === l.id)?.q ?? 0),
      })),
      vendorName: names.get(receive.vendorId) ?? '',
      purchaseOrderNo: receive.purchaseOrderId
        ? (poNos.get(receive.purchaseOrderId) ?? null)
        : null,
      journalNo: journal?.journalNo ?? null,
    };
  }

  private async poNumbers(
    manager: EntityManager,
    ids: Array<string | null>,
  ): Promise<Map<string, string>> {
    const unique = [...new Set(ids.filter((x): x is string => !!x))];
    if (!unique.length) return new Map();
    const rows = await manager
      .getRepository(PurchaseOrder)
      .createQueryBuilder('o')
      .select(['o.id', 'o.poNo'])
      .where('o.id IN (:...ids)', { ids: unique })
      .getMany();
    return new Map(rows.map((o) => [o.id, o.poNo ?? '']));
  }

  private async find(
    manager: EntityManager,
    organisationId: string,
    id: string,
    lock = false,
  ): Promise<PurchaseReceive> {
    const qb = manager
      .getRepository(PurchaseReceive)
      .createQueryBuilder('r')
      .where('r.id = :id AND r.organisationId = :organisationId', { id, organisationId });
    if (lock) qb.setLock('pessimistic_write');
    const receive = await qb.getOne();
    if (!receive) throw new NotFoundException(`Goods receipt ${id} not found`);
    return receive;
  }

  private run<T>(organisationId: string, work: (manager: EntityManager) => Promise<T>): Promise<T> {
    return this.orgContext.run(organisationId, work).catch((error) => {
      throw mapLedgerError(error);
    });
  }
}

function round4(n: number): string {
  return String(Math.round(n * 10000) / 10000);
}
