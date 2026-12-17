import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { BusinessRuleException, BusinessRulesException, PG, pgCode } from '../common/books-errors';
import { OrgContext } from '../common/org-context.service';
import { Account } from '../ledger/entities/account.entity';
import { AccountType } from '../ledger/entities/ledger.enums';
import { LegalEntity } from '../legal-entities/legal-entity.entity';
import { CURRENCIES } from '../fx/fx-rules';
import { normaliseContact } from './contact-rules';
import { Contact } from './contacts.entities';
import { CreateContactDto, ListContactsQuery, UpdateContactDto } from './contacts.dto';

export interface ContactPage {
  items: Contact[];
  total: number;
  page: number;
  pageSize: number;
}

const FIELDS = [
  'isCustomer',
  'isVendor',
  'displayName',
  'companyName',
  'email',
  'phone',
  'gstTreatment',
  'gstin',
  'pan',
  'placeOfSupply',
  'billingAddress',
  'shippingAddress',
  'contactPersons',
  'paymentTermsDays',
  'creditLimitPaise',
  'creditHold',
  'receivableAccountId',
  'payableAccountId',
  'deducteeKind',
  'tdsSection',
  'msmeType',
  'udyamNumber',
  'bankAccountName',
  'bankAccountNumber',
  'bankIfsc',
  'bankName',
  'notes',
  'tags',
  'externalRefs',
] as const;

/** Customers and vendors (Zoho "Customers"/"Vendors"); Books-local until a masters service exists. */
@Injectable()
export class ContactsService {
  constructor(private readonly orgContext: OrgContext) {}

  list(organisationId: string, query: ListContactsQuery): Promise<ContactPage> {
    return this.orgContext.run(organisationId, async (manager) => {
      const page = query.page ?? 1;
      const pageSize = query.pageSize ?? 50;
      const qb = manager
        .getRepository(Contact)
        .createQueryBuilder('c')
        .where('c.organisationId = :organisationId AND c.entityId = :entityId', {
          organisationId,
          entityId: query.entityId,
        });
      if (query.kind === 'customer') qb.andWhere('c.isCustomer');
      if (query.kind === 'vendor') qb.andWhere('c.isVendor');
      if (query.gstTreatment) qb.andWhere('c.gstTreatment = :t', { t: query.gstTreatment });
      if (query.isActive !== undefined) qb.andWhere('c.isActive = :a', { a: query.isActive });
      if (query.search) {
        const s = `%${query.search.replace(/[%_\\]/g, '\\$&')}%`;
        qb.andWhere(
          '(c.displayName ILIKE :s OR c.companyName ILIKE :s OR c.gstin ILIKE :s OR c.pan ILIKE :s OR c.email ILIKE :s OR c.phone ILIKE :s)',
          { s },
        );
      }
      if (query.externalRef) {
        const at = query.externalRef.indexOf(':');
        qb.andWhere('c.externalRefs @> :ref::jsonb', {
          ref: JSON.stringify({
            [query.externalRef.slice(0, at)]: query.externalRef.slice(at + 1),
          }),
        });
      }
      const [items, total] = await qb
        .orderBy('lower(c.displayName)', 'ASC')
        .skip((page - 1) * pageSize)
        .take(pageSize)
        .getManyAndCount();
      return { items, total, page, pageSize };
    });
  }

  get(organisationId: string, id: string): Promise<Contact> {
    return this.orgContext.run(organisationId, (manager) => this.find(manager, organisationId, id));
  }

  create(organisationId: string, dto: CreateContactDto, actor: string): Promise<Contact> {
    return this.orgContext.run(organisationId, (manager) =>
      this.createIn(manager, organisationId, dto, actor),
    );
  }

  /** Creates inside the caller's transaction (imports, B3e). */
  async createIn(
    manager: EntityManager,
    organisationId: string,
    dto: CreateContactDto,
    actor: string,
  ): Promise<Contact> {
    await this.assertEntity(manager, organisationId, dto.entityId);
    const contact = manager.create(Contact, {
      organisationId,
      entityId: dto.entityId,
      isCustomer: dto.isCustomer ?? !dto.isVendor,
      isVendor: dto.isVendor ?? false,
      displayName: dto.displayName.trim(),
      companyName: dto.companyName ?? null,
      email: dto.email ?? null,
      phone: dto.phone ?? null,
      gstTreatment: dto.gstTreatment,
      gstin: dto.gstin ?? null,
      pan: dto.pan ?? null,
      placeOfSupply: dto.placeOfSupply ?? null,
      billingAddress: dto.billingAddress ?? null,
      shippingAddress: dto.shippingAddress ?? null,
      contactPersons: dto.contactPersons ?? [],
      paymentTermsDays: dto.paymentTermsDays ?? null,
      creditLimitPaise: dto.creditLimitPaise ?? null,
      creditHold: dto.creditHold ?? false,
      currency: dto.currency ?? 'INR',
      receivableAccountId: dto.receivableAccountId ?? null,
      payableAccountId: dto.payableAccountId ?? null,
      deducteeKind: dto.deducteeKind ?? null,
      tdsSection: dto.tdsSection ?? null,
      msmeType: dto.msmeType ?? null,
      udyamNumber: dto.udyamNumber ?? null,
      bankAccountName: dto.bankAccountName ?? null,
      bankAccountNumber: dto.bankAccountNumber ?? null,
      bankIfsc: dto.bankIfsc ?? null,
      bankName: dto.bankName ?? null,
      notes: dto.notes ?? null,
      tags: dto.tags ?? [],
      externalRefs: dto.externalRefs ?? {},
      source: dto.source ?? 'manual',
      isActive: true,
      createdBy: actor,
    });
    await this.validate(manager, contact);
    return this.save(manager, contact);
  }

  update(organisationId: string, id: string, dto: UpdateContactDto): Promise<Contact> {
    return this.orgContext.run(organisationId, async (manager) => {
      const contact = await this.find(manager, organisationId, id);
      if (contact.version !== dto.version)
        throw new ConflictException(`Contact ${id} was changed by someone else; reload it`);
      const target = contact as unknown as Record<string, unknown>;
      const input = dto as unknown as Record<string, unknown>;
      for (const field of FIELDS) if (input[field] !== undefined) target[field] = input[field];
      if (dto.currency !== undefined && dto.currency !== contact.currency) {
        const [used] = await manager.query(
          `SELECT 1 FROM books.journal_lines WHERE organisation_id = $1 AND party_id = $2 LIMIT 1`,
          [organisationId, contact.id],
        );
        if (used)
          throw new BusinessRuleException(
            'contact.currency_in_use',
            `${contact.displayName} has transactions in ${contact.currency}; make a new contact for ${dto.currency}`,
          );
        contact.currency = dto.currency;
      }
      if (dto.isActive !== undefined) contact.isActive = dto.isActive;
      // A changed GSTIN or treatment re-derives the place of supply unless one was given.
      if ((dto.gstin !== undefined || dto.gstTreatment) && dto.placeOfSupply === undefined)
        contact.placeOfSupply = null;
      await this.validate(manager, contact);
      return this.save(manager, contact);
    });
  }

  /** Deletes a contact that no journal refers to; otherwise deactivate it instead. */
  remove(organisationId: string, id: string): Promise<void> {
    return this.orgContext.run(organisationId, async (manager) => {
      const contact = await this.find(manager, organisationId, id);
      const [used] = await manager.query(
        `SELECT 1 FROM books.journal_lines WHERE organisation_id = $1 AND party_id = $2 LIMIT 1`,
        [organisationId, contact.id],
      );
      if (used)
        throw new BusinessRuleException(
          'contact.in_use',
          'This contact has transactions; mark it inactive instead',
        );
      await manager.delete(Contact, { id, organisationId });
    });
  }

  private async validate(manager: EntityManager, contact: Contact): Promise<void> {
    const { contact: normal, problems } = normaliseContact(contact);
    Object.assign(contact, normal);
    if (contact.currency !== 'INR' && !CURRENCIES[contact.currency])
      problems.push(`${contact.currency} is not a currency Books handles`);
    if (contact.currency !== 'INR' && contact.gstin)
      problems.push('A party with a GSTIN is in India: its documents are in INR');
    if (contact.receivableAccountId)
      problems.push(
        ...(await this.checkAccount(
          manager,
          contact,
          contact.receivableAccountId,
          [AccountType.AccountsReceivable],
          'Receivable account',
        )),
      );
    if (contact.payableAccountId)
      problems.push(
        ...(await this.checkAccount(
          manager,
          contact,
          contact.payableAccountId,
          [AccountType.AccountsPayable],
          'Payable account',
        )),
      );
    if (problems.length) throw new BusinessRulesException('contact.invalid', problems);
  }

  private async checkAccount(
    manager: EntityManager,
    contact: Contact,
    accountId: string,
    types: AccountType[],
    label: string,
  ): Promise<string[]> {
    const account = await manager.findOne(Account, {
      where: { id: accountId, organisationId: contact.organisationId },
    });
    if (!account || account.entityId !== contact.entityId)
      return [`${label} not found in this company`];
    if (!account.isActive) return [`${label} ${account.code} is inactive`];
    if (!types.includes(account.accountType as AccountType))
      return [`${label} must be of type ${types.join(' or ')}`];
    return [];
  }

  private async find(manager: EntityManager, organisationId: string, id: string): Promise<Contact> {
    const contact = await manager.findOne(Contact, { where: { id, organisationId } });
    if (!contact) throw new NotFoundException(`Contact ${id} not found`);
    return contact;
  }

  private async save(manager: EntityManager, contact: Contact): Promise<Contact> {
    try {
      return await manager.save(contact);
    } catch (error) {
      if (pgCode(error) === PG.uniqueViolation)
        throw new ConflictException(`A contact named "${contact.displayName}" already exists`);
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
