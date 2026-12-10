import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { BusinessRulesException, PG, pgCode } from '../common/books-errors';
import { OrgContext } from '../common/org-context.service';
import { AccountsService } from '../ledger/accounts.service';
import { Account } from '../ledger/entities/account.entity';
import { ACCOUNT_GROUP, AccountType } from '../ledger/entities/ledger.enums';
import { LegalEntity } from '../legal-entities/legal-entity.entity';
import { TaxRatesService, todayInIndia } from '../tax/tax-rates.service';
import { checkItem } from './contact-rules';
import { Item } from './contacts.entities';
import { CreateItemDto, ListItemsQuery, UpdateItemDto } from './contacts.dto';

export interface ItemPage {
  items: Item[];
  total: number;
  page: number;
  pageSize: number;
}

const FIELDS = [
  'itemType',
  'name',
  'sku',
  'unit',
  'hsnSac',
  'taxCode',
  'isSellable',
  'salesPricePaise',
  'salesAccountId',
  'salesDescription',
  'isPurchasable',
  'purchasePricePaise',
  'purchaseAccountId',
  'purchaseDescription',
  'externalRefs',
] as const;

/** Accounts a purchase can go to: costs and expenses, stock, fixed assets. */
const PURCHASE_TYPES: AccountType[] = [
  AccountType.CostOfGoodsSold,
  AccountType.Expense,
  AccountType.OtherExpense,
  AccountType.Stock,
  AccountType.FixedAsset,
  AccountType.IntangibleAsset,
  AccountType.OtherCurrentAsset,
];

/** Goods and services (Zoho "Items"): default HSN/SAC, tax, prices and accounts for documents. */
@Injectable()
export class ItemsService {
  constructor(
    private readonly orgContext: OrgContext,
    private readonly accounts: AccountsService,
    private readonly taxRates: TaxRatesService,
  ) {}

  list(organisationId: string, query: ListItemsQuery): Promise<ItemPage> {
    return this.orgContext.run(organisationId, async (manager) => {
      const page = query.page ?? 1;
      const pageSize = query.pageSize ?? 50;
      const qb = manager
        .getRepository(Item)
        .createQueryBuilder('i')
        .where('i.organisationId = :organisationId AND i.entityId = :entityId', {
          organisationId,
          entityId: query.entityId,
        });
      if (query.itemType) qb.andWhere('i.itemType = :type', { type: query.itemType });
      if (query.use === 'sales') qb.andWhere('i.isSellable');
      if (query.use === 'purchases') qb.andWhere('i.isPurchasable');
      if (query.isActive !== undefined) qb.andWhere('i.isActive = :a', { a: query.isActive });
      if (query.search) {
        const s = `%${query.search.replace(/[%_\\]/g, '\\$&')}%`;
        qb.andWhere('(i.name ILIKE :s OR i.sku ILIKE :s OR i.hsnSac ILIKE :s)', { s });
      }
      if (query.externalRef) {
        const at = query.externalRef.indexOf(':');
        qb.andWhere('i.externalRefs @> :ref::jsonb', {
          ref: JSON.stringify({
            [query.externalRef.slice(0, at)]: query.externalRef.slice(at + 1),
          }),
        });
      }
      const [items, total] = await qb
        .orderBy('lower(i.name)', 'ASC')
        .skip((page - 1) * pageSize)
        .take(pageSize)
        .getManyAndCount();
      return { items, total, page, pageSize };
    });
  }

  get(organisationId: string, id: string): Promise<Item> {
    return this.orgContext.run(organisationId, (manager) => this.find(manager, organisationId, id));
  }

  create(organisationId: string, dto: CreateItemDto, actor: string): Promise<Item> {
    return this.orgContext.run(organisationId, (manager) =>
      this.createIn(manager, organisationId, dto, actor),
    );
  }

  /** Creates inside the caller's transaction (imports, B3e). */
  async createIn(
    manager: EntityManager,
    organisationId: string,
    dto: CreateItemDto,
    actor: string,
  ): Promise<Item> {
    await this.assertEntity(manager, organisationId, dto.entityId);
    const item = manager.create(Item, {
      organisationId,
      entityId: dto.entityId,
      itemType: dto.itemType,
      name: dto.name.trim(),
      sku: dto.sku?.trim() || null,
      unit: dto.unit?.trim() || null,
      hsnSac: dto.hsnSac?.trim() || null,
      taxCode: dto.taxCode ?? null,
      isSellable: dto.isSellable ?? true,
      salesPricePaise: dto.salesPricePaise ?? null,
      salesAccountId: dto.salesAccountId ?? null,
      salesDescription: dto.salesDescription ?? null,
      isPurchasable: dto.isPurchasable ?? false,
      purchasePricePaise: dto.purchasePricePaise ?? null,
      purchaseAccountId: dto.purchaseAccountId ?? null,
      purchaseDescription: dto.purchaseDescription ?? null,
      externalRefs: dto.externalRefs ?? {},
      source: dto.source ?? 'manual',
      isActive: true,
      createdBy: actor,
    });
    await this.prepare(manager, item);
    return this.save(manager, item);
  }

  update(organisationId: string, id: string, dto: UpdateItemDto): Promise<Item> {
    return this.orgContext.run(organisationId, async (manager) => {
      const item = await this.find(manager, organisationId, id);
      if (item.version !== dto.version)
        throw new ConflictException(`Item ${id} was changed by someone else; reload it`);
      const target = item as unknown as Record<string, unknown>;
      const input = dto as unknown as Record<string, unknown>;
      for (const field of FIELDS) if (input[field] !== undefined) target[field] = input[field];
      if (dto.isActive !== undefined) item.isActive = dto.isActive;
      await this.prepare(manager, item);
      return this.save(manager, item);
    });
  }

  /** Deletes an item; once documents use it (B3b) it can only be deactivated. */
  remove(organisationId: string, id: string): Promise<void> {
    return this.orgContext.run(organisationId, async (manager) => {
      await this.find(manager, organisationId, id);
      await manager.delete(Item, { id, organisationId });
    });
  }

  /** Fills default accounts and checks codes, tax and accounts; all problems in one answer. */
  private async prepare(manager: EntityManager, item: Item): Promise<void> {
    item.sku = item.sku?.trim() || null;
    item.hsnSac = item.hsnSac?.trim() || null;
    item.taxCode = item.taxCode?.trim().toUpperCase() || null;
    const problems = checkItem(item);
    const org = item.organisationId;

    if (item.isSellable && !item.salesAccountId)
      item.salesAccountId =
        (await this.accounts.resolve(manager, org, item.entityId, 'sales_revenue'))?.id ?? null;
    if (item.isPurchasable && !item.purchaseAccountId)
      item.purchaseAccountId =
        (await this.accounts.resolve(manager, org, item.entityId, 'cogs'))?.id ?? null;
    if (!item.isSellable) item.salesAccountId = null;
    if (!item.isPurchasable) item.purchaseAccountId = null;

    if (item.isSellable)
      problems.push(...(await this.checkAccount(manager, item, item.salesAccountId, 'sales')));
    if (item.isPurchasable)
      problems.push(
        ...(await this.checkAccount(manager, item, item.purchaseAccountId, 'purchases')),
      );

    if (item.taxCode) {
      await this.taxRates.seedDefaults(manager, org, item.entityId);
      try {
        await this.taxRates.rateOn(manager, org, item.entityId, item.taxCode, todayInIndia());
      } catch {
        problems.push(`Tax ${item.taxCode} is not an active tax of this company`);
      }
    }
    if (problems.length) throw new BusinessRulesException('item.invalid', problems);
  }

  private async checkAccount(
    manager: EntityManager,
    item: Item,
    accountId: string | null,
    use: 'sales' | 'purchases',
  ): Promise<string[]> {
    const label = use === 'sales' ? 'Sales account' : 'Purchase account';
    if (!accountId) return [`${label} is missing`];
    const account = await manager.findOne(Account, {
      where: { id: accountId, organisationId: item.organisationId },
    });
    if (!account || account.entityId !== item.entityId)
      return [`${label} not found in this company`];
    if (!account.isActive) return [`${label} ${account.code} is inactive`];
    const type = account.accountType as AccountType;
    if (use === 'sales' && ACCOUNT_GROUP[type] !== 'income')
      return [`${label} must be an income account`];
    if (use === 'purchases' && !PURCHASE_TYPES.includes(type))
      return [`${label} must be a cost, expense, stock or asset account`];
    return [];
  }

  private async find(manager: EntityManager, organisationId: string, id: string): Promise<Item> {
    const item = await manager.findOne(Item, { where: { id, organisationId } });
    if (!item) throw new NotFoundException(`Item ${id} not found`);
    return item;
  }

  private async save(manager: EntityManager, item: Item): Promise<Item> {
    try {
      return await manager.save(item);
    } catch (error) {
      if (pgCode(error) === PG.uniqueViolation)
        throw new ConflictException(
          `An item with this name${item.sku ? ' or SKU' : ''} already exists`,
        );
      throw error;
    }
  }

  private async assertEntity(
    manager: EntityManager,
    organisationId: string,
    entityId: string,
  ): Promise<void> {
    const entity = await manager.findOne(LegalEntity, { where: { id: entityId, organisationId } });
    if (!entity) throw new NotFoundException(`Legal entity ${entityId} not found`);
  }
}
