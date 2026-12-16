import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { BusinessRuleException, PG, pgCode } from '../common/books-errors';
import { OrgContext } from '../common/org-context.service';
import { D2C_CHART_TEMPLATE } from './chart-template';
import { CreateAccountDto, ListAccountsQuery, UpdateAccountDto } from './dto/account.dto';
import { Account } from './entities/account.entity';
import { ACCOUNT_GROUP } from './entities/ledger.enums';

@Injectable()
export class AccountsService {
  constructor(private readonly orgContext: OrgContext) {}

  list(organisationId: string, query: ListAccountsQuery): Promise<Account[]> {
    return this.orgContext.run(organisationId, (manager) => {
      const qb = manager
        .getRepository(Account)
        .createQueryBuilder('a')
        .where('a.organisationId = :organisationId AND a.entityId = :entityId', {
          organisationId,
          entityId: query.entityId,
        });
      if (query.accountType) qb.andWhere('a.accountType = :type', { type: query.accountType });
      if (query.isActive !== undefined)
        qb.andWhere('a.isActive = :active', { active: query.isActive });
      if (query.search)
        qb.andWhere('(a.code ILIKE :s OR a.name ILIKE :s)', { s: `%${escapeLike(query.search)}%` });
      return qb.orderBy('a.code', 'ASC').getMany();
    });
  }

  get(organisationId: string, id: string): Promise<Account> {
    return this.orgContext.run(organisationId, (manager) => this.find(manager, organisationId, id));
  }

  create(organisationId: string, dto: CreateAccountDto, actor: string): Promise<Account> {
    return this.orgContext.run(organisationId, async (manager) => {
      await this.assertEntity(manager, organisationId, dto.entityId);
      if (dto.parentId) {
        const parent = await this.find(manager, organisationId, dto.parentId);
        this.assertParent(parent, dto.entityId, dto.accountType);
      }
      const account = manager.create(Account, {
        organisationId,
        entityId: dto.entityId,
        code: dto.code,
        name: dto.name,
        accountType: dto.accountType,
        parentId: dto.parentId ?? null,
        schedule3Line: dto.schedule3Line ?? null,
        isControl: dto.controlKind !== undefined,
        controlKind: dto.controlKind ?? null,
        currency: dto.currency ?? null,
        isBank: dto.accountType === 'bank',
        isActive: true,
        isSystem: false,
        systemKey: dto.systemKey ?? null,
        description: dto.description ?? null,
        createdBy: actor,
      });
      return this.save(manager, account);
    });
  }

  update(organisationId: string, id: string, dto: UpdateAccountDto): Promise<Account> {
    return this.orgContext.run(organisationId, async (manager) => {
      const account = await this.find(manager, organisationId, id);
      if (account.version !== dto.version)
        throw new ConflictException(`Account ${id} was changed by someone else; reload it`);
      if (account.isSystem && dto.accountType && dto.accountType !== account.accountType)
        throw new BusinessRuleException('account.system', 'System accounts cannot change type');
      if (dto.accountType && dto.accountType !== account.accountType)
        await this.assertNoPostings(manager, account, 'change type of');
      const type = dto.accountType ?? account.accountType;
      if (dto.parentId !== undefined && dto.parentId !== null) {
        const parent = await this.find(manager, organisationId, dto.parentId);
        this.assertParent(parent, account.entityId, type);
        await this.assertNoCycle(manager, organisationId, account.id, parent.id);
      }
      if (dto.isActive === false && account.isActive)
        await this.assertCanDeactivate(manager, account);
      Object.assign(account, {
        code: dto.code ?? account.code,
        name: dto.name ?? account.name,
        accountType: type,
        isBank: type === 'bank',
        parentId: dto.parentId === undefined ? account.parentId : dto.parentId,
        schedule3Line: dto.schedule3Line ?? account.schedule3Line,
        description: dto.description ?? account.description,
        isActive: dto.isActive ?? account.isActive,
      });
      return this.save(manager, account);
    });
  }

  remove(organisationId: string, id: string): Promise<void> {
    return this.orgContext.run(organisationId, async (manager) => {
      const account = await this.find(manager, organisationId, id);
      if (account.isSystem)
        throw new BusinessRuleException('account.system', 'System accounts cannot be deleted');
      await this.assertNoPostings(manager, account, 'delete');
      const [child] = await manager.query(
        `SELECT 1 FROM books.accounts WHERE organisation_id = $1 AND parent_id = $2 LIMIT 1`,
        [organisationId, id],
      );
      if (child)
        throw new BusinessRuleException(
          'account.has_children',
          'Move or delete sub-accounts first',
        );
      await this.assertNotInRules(manager, account);
      await manager.delete(Account, { id, organisationId });
    });
  }

  /** Seeds the D2C template for a new entity (parents first, as the template is ordered). */
  async seedTemplate(
    manager: EntityManager,
    organisationId: string,
    entityId: string,
    actor: string,
  ): Promise<number> {
    const idByCode = new Map<string, string>();
    for (const t of D2C_CHART_TEMPLATE) {
      const saved = await manager.save(
        manager.create(Account, {
          organisationId,
          entityId,
          code: t.code,
          name: t.name,
          accountType: t.type,
          parentId: t.parent ? (idByCode.get(t.parent) ?? null) : null,
          schedule3Line: t.schedule3,
          isControl: t.control !== undefined,
          controlKind: t.control ?? null,
          currency: null,
          isBank: t.isBank ?? false,
          isActive: true,
          isSystem: true,
          systemKey: t.systemKey ?? null,
          description: null,
          createdBy: actor,
        }),
      );
      idByCode.set(t.code, saved.id);
    }
    return idByCode.size;
  }

  /**
   * Finds the account a posting rule names: by system key (falling back from
   * `a.b.c` to `a.b` to `a`), then by code. Inactive accounts never match. `exact` turns
   * off the fallback and includes inactive accounts (for lookups, not postings).
   */
  async resolve(
    manager: EntityManager,
    organisationId: string,
    entityId: string,
    ref: string,
    options: { exact?: boolean } = {},
  ): Promise<Account | null> {
    const candidates: string[] = [];
    for (let key = ref; key; key = key.includes('.') ? key.slice(0, key.lastIndexOf('.')) : '') {
      candidates.push(key);
      if (options.exact) break;
    }
    const qb = manager
      .getRepository(Account)
      .createQueryBuilder('a')
      .where('a.organisationId = :organisationId AND a.entityId = :entityId', {
        organisationId,
        entityId,
      })
      .andWhere('(a.systemKey IN (:...candidates) OR a.code = :ref)', { candidates, ref });
    if (!options.exact) qb.andWhere('a.isActive');
    const rows = await qb.getMany();
    for (const key of candidates) {
      const hit = rows.find((a) => a.systemKey === key);
      if (hit) return hit;
    }
    return rows.find((a) => a.code === ref) ?? null;
  }

  async find(manager: EntityManager, organisationId: string, id: string): Promise<Account> {
    const account = await manager.findOne(Account, { where: { id, organisationId } });
    if (!account) throw new NotFoundException(`Account ${id} not found`);
    return account;
  }

  private assertParent(parent: Account, entityId: string, type: Account['accountType']): void {
    if (parent.entityId !== entityId)
      throw new BusinessRuleException('account.parent_entity', 'Parent belongs to another entity');
    if (ACCOUNT_GROUP[parent.accountType] !== ACCOUNT_GROUP[type])
      throw new BusinessRuleException(
        'account.parent_group',
        `A ${ACCOUNT_GROUP[type]} account cannot sit under a ${ACCOUNT_GROUP[parent.accountType]} account`,
      );
  }

  private async assertNoCycle(
    manager: EntityManager,
    organisationId: string,
    id: string,
    newParentId: string,
  ): Promise<void> {
    const [row] = await manager.query(
      `WITH RECURSIVE up AS (
         SELECT id, parent_id FROM books.accounts WHERE id = $2 AND organisation_id = $1
         UNION ALL
         SELECT a.id, a.parent_id FROM books.accounts a JOIN up ON a.id = up.parent_id
       ) SELECT 1 AS hit FROM up WHERE id = $3 LIMIT 1`,
      [organisationId, newParentId, id],
    );
    if (row) throw new BusinessRuleException('account.cycle', 'An account cannot sit under itself');
  }

  private async assertNoPostings(
    manager: EntityManager,
    account: Account,
    verb: string,
  ): Promise<void> {
    const [line] = await manager.query(
      `SELECT 1 FROM books.journal_lines WHERE organisation_id = $1 AND entity_id = $2 AND account_id = $3 LIMIT 1`,
      [account.organisationId, account.entityId, account.id],
    );
    if (line)
      throw new BusinessRuleException(
        'account.has_postings',
        `Cannot ${verb} an account with entries`,
      );
  }

  private async assertCanDeactivate(manager: EntityManager, account: Account): Promise<void> {
    if (account.isSystem)
      throw new BusinessRuleException('account.system', 'System accounts cannot be deactivated');
    await this.assertNotInRules(manager, account);
  }

  /** An account referenced by an active posting rule cannot be removed (Spec 3 §4). */
  private async assertNotInRules(manager: EntityManager, account: Account): Promise<void> {
    const refs = [account.code, account.systemKey].filter((v): v is string => !!v);
    const [rule] = await manager.query(
      `SELECT name FROM books.posting_rules r, jsonb_array_elements(r.template -> 'lines') l
        WHERE r.organisation_id = $1 AND r.entity_id = $2 AND r.is_active
          AND l ->> 'account' = ANY($3::text[]) LIMIT 1`,
      [account.organisationId, account.entityId, refs],
    );
    if (rule)
      throw new BusinessRuleException(
        'account.in_posting_rule',
        `Account is used by active posting rule "${rule.name}"`,
      );
  }

  private async assertEntity(
    manager: EntityManager,
    organisationId: string,
    entityId: string,
  ): Promise<void> {
    const [row] = await manager.query(
      `SELECT 1 FROM books.legal_entities WHERE id = $1 AND organisation_id = $2`,
      [entityId, organisationId],
    );
    if (!row) throw new NotFoundException(`Legal entity ${entityId} not found`);
  }

  private async save(manager: EntityManager, account: Account): Promise<Account> {
    try {
      return await manager.save(account);
    } catch (error) {
      if (pgCode(error) === PG.uniqueViolation)
        throw new ConflictException(`Account code or system key already exists in this entity`);
      throw error;
    }
  }
}

export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`);
}
