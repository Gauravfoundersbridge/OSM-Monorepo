import { Injectable, NotFoundException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { BusinessRuleException, BusinessRulesException } from '../common/books-errors';
import { OrgContext } from '../common/org-context.service';
import { Contact } from '../contacts/contacts.entities';
import { ContactsService } from '../contacts/contacts.service';
import { LegalEntity } from '../legal-entities/legal-entity.entity';
import { Account } from '../ledger/entities/account.entity';
import { AccountType } from '../ledger/entities/ledger.enums';
import { mapLedgerError } from '../ledger/journals.service';
import { OpeningLineInput, OpeningService } from '../opening/opening.service';
import { GST_STATES } from '../tax/gstin';
import { ImportedLedger, TallyImport, TallyLedgerMap } from './tally.entities';
import {
  ExportVoucher,
  ledgersXml,
  nextCode,
  parseTallyMasters,
  partyOpening,
  suggest,
  tallyGroupOf,
  voucherTypeOf,
  vouchersXml,
} from './tally-rules';
import { decodeUpload } from './xml';

export interface MappingInput {
  name: string;
  action: ImportedLedger['action'];
  accountId?: string | null;
  contactId?: string | null;
  accountType?: string | null;
}

const CREATABLE = new Set([
  'bank',
  'cash',
  'other_current_asset',
  'fixed_asset',
  'other_asset',
  'other_current_liability',
  'long_term_liability',
  'equity',
  'income',
  'other_income',
  'cost_of_goods_sold',
  'expense',
  'other_expense',
]);

/**
 * TallyPrime import and export (B7, Spec 3 §12, §14). Import: masters XML → a preview with
 * a suggested place in Books for every ledger → the user's mapping → contacts and accounts
 * created, names remembered, and an opening-balance draft to review and post. Export: the
 * ledgers and the vouchers of a period as Tally XML.
 */
@Injectable()
export class TallyService {
  constructor(
    private readonly orgContext: OrgContext,
    private readonly contacts: ContactsService,
    private readonly opening: OpeningService,
  ) {}

  list(organisationId: string, entityId: string): Promise<TallyImport[]> {
    return this.run(organisationId, (manager) =>
      manager.find(TallyImport, {
        where: { organisationId, entityId },
        order: { createdAt: 'DESC' },
        select: [
          'id',
          'fileName',
          'companyName',
          'status',
          'summary',
          'openingId',
          'createdAt',
          'committedAt',
        ],
      }),
    );
  }

  get(organisationId: string, id: string): Promise<TallyImport> {
    return this.run(organisationId, (manager) => this.find(manager, organisationId, id));
  }

  /** Reads a masters export (text, or base64 for UTF-16 files) and suggests the mapping. */
  importMasters(
    organisationId: string,
    input: { entityId: string; fileName?: string; content?: string; contentBase64?: string },
    actor: string,
  ): Promise<TallyImport> {
    const text = input.contentBase64 ? decodeUpload(input.contentBase64) : (input.content ?? '');
    const parsed = parseTallyMasters(text);
    if (!parsed.ledgers.length)
      throw new BusinessRulesException('tally.unreadable', parsed.problems);
    return this.run(organisationId, async (manager) => {
      await this.entity(manager, organisationId, input.entityId);
      const accounts = await manager.find(Account, {
        where: { organisationId, entityId: input.entityId },
      });
      const contacts = await manager.find(Contact, {
        where: { organisationId, entityId: input.entityId },
      });
      const remembered = await manager.find(TallyLedgerMap, {
        where: { organisationId, entityId: input.entityId },
      });
      const byKey = new Map(accounts.filter((a) => a.systemKey).map((a) => [a.systemKey!, a]));
      const ledgers: ImportedLedger[] = parsed.ledgers.map((l) => {
        const base = {
          ...l,
          accountId: null as string | null,
          contactId: null as string | null,
          accountType: null as string | null,
          parentKey: null as string | null,
        };
        const saved = remembered.find((r) => r.tallyName.toLowerCase() === l.name.toLowerCase());
        if (saved?.contactId) {
          const c = contacts.find((x) => x.id === saved.contactId);
          return {
            ...base,
            action: c?.isVendor && !c.isCustomer ? 'vendor' : 'customer',
            contactId: saved.contactId,
          };
        }
        if (saved?.accountId) return { ...base, action: 'map', accountId: saved.accountId };
        const s = suggest(l);
        if (s.action === 'customer' || s.action === 'vendor') {
          const existing = contacts.find(
            (c) =>
              (l.gstin && c.gstin === l.gstin) ||
              c.displayName.toLowerCase() === l.name.toLowerCase(),
          );
          return { ...base, action: s.action, contactId: existing?.id ?? null };
        }
        const sameName = accounts.find((a) => a.name.toLowerCase() === l.name.toLowerCase());
        if (sameName) return { ...base, action: 'map', accountId: sameName.id };
        if (s.action === 'map') {
          const account = resolveKey(byKey, s.accountKey!);
          if (account) return { ...base, action: 'map', accountId: account.id };
          return { ...base, action: 'create', accountType: 'other_current_asset' };
        }
        if (s.action === 'create')
          return {
            ...base,
            action: 'create',
            accountType: s.accountType,
            parentKey: s.parentKey ?? null,
          };
        return { ...base, action: 'skip' };
      });
      return manager.save(
        manager.create(TallyImport, {
          organisationId,
          entityId: input.entityId,
          fileName: input.fileName ?? null,
          companyName: parsed.company,
          status: 'parsed',
          groups: parsed.groups,
          ledgers,
          summary: summaryOf(ledgers, parsed.problems),
          openingId: null,
          committedAt: null,
          committedBy: null,
          createdBy: actor,
        }),
      );
    });
  }

  /** Changes the mapping of some ledgers before committing. */
  saveMapping(organisationId: string, id: string, mappings: MappingInput[]): Promise<TallyImport> {
    return this.run(organisationId, async (manager) => {
      const imp = await this.find(manager, organisationId, id);
      if (imp.status !== 'parsed')
        throw new BusinessRuleException('tally.committed', 'This import is already done');
      imp.ledgers = applyMappings(imp.ledgers, mappings);
      imp.summary = summaryOf(imp.ledgers, (imp.summary.problems as string[]) ?? []);
      return manager.save(imp);
    });
  }

  /**
   * Creates the contacts and accounts, remembers every ledger's place, and turns the
   * opening balances into a draft (Accountant › Opening Balances) to review and post.
   */
  commit(
    organisationId: string,
    id: string,
    mappings: MappingInput[],
    actor: string,
  ): Promise<TallyImport> {
    return this.run(organisationId, async (manager) => {
      const imp = await this.find(manager, organisationId, id);
      if (imp.status !== 'parsed')
        throw new BusinessRuleException('tally.committed', 'This import is already done');
      const ledgers = applyMappings(imp.ledgers, mappings);
      const entity = await this.entity(manager, organisationId, imp.entityId);
      const problems: string[] = [];
      for (const l of ledgers) {
        if (l.action === 'map' && !l.accountId)
          problems.push(`${l.name}: choose the Books account`);
        if (l.action === 'create' && !CREATABLE.has(l.accountType ?? ''))
          problems.push(`${l.name}: choose the type of the new account`);
      }
      if (problems.length) throw new BusinessRulesException('tally.mapping', problems);
      const accounts = await manager.find(Account, {
        where: { organisationId, entityId: entity.id },
      });
      const codes = new Set(accounts.map((a) => a.code));
      const byKey = new Map(accounts.filter((a) => a.systemKey).map((a) => [a.systemKey!, a]));
      const ar = byKey.get('accounts_receivable');
      const ap = byKey.get('accounts_payable');
      const customerAdvances = byKey.get('customer_advances');
      const vendorAdvances = byKey.get('vendor_advances');
      if (!ar || !ap || !customerAdvances || !vendorAdvances)
        throw new BusinessRuleException(
          'tally.chart',
          'The D2C chart is missing receivable, payable or advance accounts',
        );
      const lines: OpeningLineInput[] = [];
      for (const l of ledgers) {
        if (l.action === 'skip') {
          l.result = 'Skipped';
          continue;
        }
        if (l.action === 'customer' || l.action === 'vendor') {
          const contact = l.contactId
            ? await manager.findOne(Contact, { where: { id: l.contactId, organisationId } })
            : await this.createContact(manager, organisationId, entity, l, actor);
          if (!contact)
            throw new BusinessRuleException('tally.contact', `${l.name}: contact not found`);
          if (l.action === 'customer' && !contact.isCustomer) contact.isCustomer = true;
          if (l.action === 'vendor' && !contact.isVendor) contact.isVendor = true;
          await manager.save(contact);
          l.contactId = contact.id;
          l.result ??= 'Linked to the existing contact';
          await this.remember(manager, organisationId, entity.id, l, actor);
          for (const p of partyOpening(l)) {
            if (!p.netPaise) continue;
            const customer = l.action === 'customer';
            // Customers owe (debit) on invoices; a credit is an advance. Vendors the other way.
            const onDocs = customer ? p.netPaise > 0 : p.netPaise < 0;
            lines.push({
              accountId: onDocs
                ? customer
                  ? ar.id
                  : ap.id
                : customer
                  ? customerAdvances.id
                  : vendorAdvances.id,
              debitPaise: Math.max(p.netPaise, 0),
              creditPaise: Math.max(-p.netPaise, 0),
              partyId: contact.id,
              docNo: onDocs ? p.docNo : null,
              docDate: onDocs ? p.docDate : null,
              dueDate:
                onDocs && p.docDate && p.creditDays ? addDaysIso(p.docDate, p.creditDays) : null,
              description: onDocs ? null : `Advance (Tally ledger ${l.name})`,
            });
          }
          continue;
        }
        let account: Account | undefined;
        if (l.action === 'map') account = accounts.find((a) => a.id === l.accountId);
        if (!account) {
          const type = l.accountType as AccountType;
          const code = nextCode(type, codes);
          codes.add(code);
          const parent = l.parentKey ? byKey.get(l.parentKey) : undefined;
          account = await manager.save(
            manager.create(Account, {
              organisationId,
              entityId: entity.id,
              code,
              name: await this.freeAccountName(manager, organisationId, entity.id, l.name),
              accountType: type,
              parentId: parent && parent.accountType === type ? parent.id : null,
              schedule3Line: null,
              isControl: false,
              controlKind: null,
              currency: null,
              isBank: type === AccountType.Bank,
              isActive: true,
              isSystem: false,
              systemKey: null,
              description: `From Tally ledger ${l.name} (${l.parent || l.group})`,
              createdBy: actor,
            }),
          );
          accounts.push(account);
          l.result = `Created account ${account.code} ${account.name}`;
        } else l.result ??= `Mapped to ${account.code} ${account.name}`;
        l.accountId = account.id;
        await this.remember(manager, organisationId, entity.id, l, actor);
        if (l.openingPaise)
          lines.push({
            accountId: account.id,
            debitPaise: Math.max(l.openingPaise, 0),
            creditPaise: Math.max(-l.openingPaise, 0),
            description: `Tally ledger ${l.name}`,
          });
      }
      if (lines.length) {
        const draft = await this.opening.createIn(
          manager,
          organisationId,
          {
            entityId: entity.id,
            source: 'tally',
            fileName: imp.fileName,
            notes: `From Tally${imp.companyName ? ` (${imp.companyName})` : ''}`,
            lines: mergeLines(lines),
          },
          actor,
        );
        imp.openingId = draft.id;
      }
      Object.assign(imp, {
        ledgers,
        status: 'committed',
        committedAt: new Date(),
        committedBy: actor,
        summary: summaryOf(ledgers, (imp.summary.problems as string[]) ?? []),
      });
      return manager.save(imp);
    });
  }

  /** Ledgers used by the period's vouchers, as Tally masters XML (import these first). */
  exportMasters(organisationId: string, entityId: string, from: string, to: string) {
    return this.run(organisationId, async (manager) => {
      const { ledgers } = await this.exportData(manager, organisationId, entityId, from, to);
      return {
        fileName: `tally-ledgers-${from}-to-${to}.xml`,
        text: ledgersXml(ledgers),
        count: ledgers.length,
      };
    });
  }

  /** The period's posted journals as Tally vouchers XML. */
  exportVouchers(organisationId: string, entityId: string, from: string, to: string) {
    return this.run(organisationId, async (manager) => {
      const { vouchers } = await this.exportData(manager, organisationId, entityId, from, to);
      return {
        fileName: `tally-vouchers-${from}-to-${to}.xml`,
        text: vouchersXml(vouchers),
        count: vouchers.length,
      };
    });
  }

  private async exportData(
    manager: EntityManager,
    organisationId: string,
    entityId: string,
    from: string,
    to: string,
  ) {
    if (from > to)
      throw new BusinessRuleException('tally.range', 'The start date is after the end date');
    await this.entity(manager, organisationId, entityId);
    const rows: Array<{
      journal_id: string;
      journal_no: string | null;
      reference_no: string | null;
      journal_date: string;
      type: string;
      source_kind: string;
      narration: string | null;
      account_id: string;
      account_name: string;
      account_type: string;
      party_id: string | null;
      party_name: string | null;
      net: string;
    }> = await manager.query(
      `SELECT j.id AS journal_id, j.journal_no, j.reference_no, j.journal_date::text AS journal_date, j.type,
              j.source_kind, j.narration, jl.account_id, a.name AS account_name, a.account_type,
              jl.party_id, c.display_name AS party_name,
              (jl.debit_base_paise - jl.credit_base_paise)::bigint AS net
         FROM books.journals j
         JOIN books.journal_lines jl ON jl.journal_id = j.id
         JOIN books.accounts a ON a.id = jl.account_id
         LEFT JOIN books.contacts c ON c.id = jl.party_id
        WHERE j.organisation_id = $1 AND j.entity_id = $2 AND j.status IN ('posted', 'reversed')
          AND j.journal_date BETWEEN $3 AND $4
        ORDER BY j.journal_date, j.journal_no, jl.line_no`,
      [organisationId, entityId, from, to],
    );
    const maps = await manager.find(TallyLedgerMap, { where: { organisationId, entityId } });
    const accountName = new Map(
      maps.filter((m) => m.accountId).map((m) => [m.accountId!, m.tallyName]),
    );
    const contactName = new Map(
      maps.filter((m) => m.contactId).map((m) => [m.contactId!, m.tallyName]),
    );
    const ledgers = new Map<string, { name: string; group: string }>();
    const used = new Map<string, string>(); // lower-case name → owner key
    const ledgerFor = (r: (typeof rows)[number]): string => {
      const partyLedger =
        r.party_id && ['accounts_receivable', 'accounts_payable'].includes(r.account_type);
      const owner = partyLedger ? `c:${r.party_id}` : `a:${r.account_id}`;
      const existing = ledgers.get(owner);
      if (existing) return existing.name;
      let name = partyLedger
        ? (contactName.get(r.party_id!) ?? r.party_name ?? 'Unknown party')
        : (accountName.get(r.account_id) ?? r.account_name);
      // Tally names are unique across groups: keep a contact and an account apart.
      if (used.has(name.toLowerCase()) && used.get(name.toLowerCase()) !== owner)
        name = `${name} (${partyLedger ? (r.account_type === 'accounts_receivable' ? 'customer' : 'vendor') : 'account'})`;
      used.set(name.toLowerCase(), owner);
      ledgers.set(owner, { name, group: tallyGroupOf(r.account_type) });
      return name;
    };
    const vouchers: ExportVoucher[] = [];
    let current: ExportVoucher | null = null;
    let currentId = '';
    for (const r of rows) {
      if (r.journal_id !== currentId) {
        currentId = r.journal_id;
        current = {
          date: r.journal_date,
          type: voucherTypeOf(r.type, r.source_kind),
          number: r.journal_no ?? r.reference_no ?? r.journal_id.slice(0, 8),
          narration: [
            r.narration,
            r.reference_no && r.reference_no !== r.journal_no ? `Ref ${r.reference_no}` : null,
          ]
            .filter(Boolean)
            .join(' · '),
          entries: [],
        };
        vouchers.push(current);
      }
      const name = ledgerFor(r);
      const same = current!.entries.find(
        (e) => e.ledger === name && Math.sign(e.netPaise) === Math.sign(Number(r.net)),
      );
      if (same) same.netPaise += Number(r.net);
      else current!.entries.push({ ledger: name, netPaise: Number(r.net) });
    }
    return { vouchers, ledgers: [...ledgers.values()] };
  }

  private async createContact(
    manager: EntityManager,
    organisationId: string,
    entity: LegalEntity,
    l: ImportedLedger,
    actor: string,
  ): Promise<Contact> {
    const stateCode = l.gstin?.slice(0, 2) ?? stateCodeOf(l.state);
    const base = {
      entityId: entity.id,
      displayName: await this.freeContactName(manager, organisationId, entity.id, l.name),
      companyName: l.name,
      isCustomer: l.action === 'customer',
      isVendor: l.action === 'vendor',
      email: l.email && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(l.email) ? l.email : undefined,
      phone: l.phone?.slice(0, 32) || undefined,
      placeOfSupply: stateCode ?? undefined,
      billingAddress: l.address.length
        ? {
            line1: l.address[0]?.slice(0, 200),
            line2: l.address.slice(1).join(', ').slice(0, 200) || undefined,
            stateCode: stateCode ?? undefined,
            pincode: l.pincode ?? undefined,
            country: 'India',
          }
        : undefined,
      source: 'import' as const,
      externalRefs: { 'tally.ledger': l.name.slice(0, 128) },
    };
    try {
      const created = await this.contacts.createIn(
        manager,
        organisationId,
        {
          ...base,
          gstTreatment: l.gstin
            ? 'registered'
            : l.action === 'customer'
              ? 'consumer'
              : 'unregistered',
          gstin: l.gstin ?? undefined,
          pan: l.pan && /^[A-Z]{5}[0-9]{4}[A-Z]$/.test(l.pan) ? l.pan : undefined,
        } as never,
        actor,
      );
      l.result = `Created ${l.action} ${created.displayName}`;
      return created;
    } catch (error) {
      if (!(error instanceof BusinessRulesException || error instanceof BusinessRuleException))
        throw error;
      // A GSTIN or PAN Books does not accept: keep the contact, without them, and say so.
      const created = await this.contacts.createIn(
        manager,
        organisationId,
        { ...base, gstTreatment: l.action === 'customer' ? 'consumer' : 'unregistered' } as never,
        actor,
      );
      l.result = `Created ${l.action} ${created.displayName} without GSTIN/PAN (${error.message.replace(/^[a-z_.]+: /, '')})`;
      return created;
    }
  }

  private async remember(
    manager: EntityManager,
    organisationId: string,
    entityId: string,
    l: ImportedLedger,
    actor: string,
  ) {
    const existing = await manager
      .getRepository(TallyLedgerMap)
      .createQueryBuilder('m')
      .where(
        'm.organisationId = :org AND m.entityId = :entityId AND lower(m.tallyName) = lower(:name)',
        {
          org: organisationId,
          entityId,
          name: l.name,
        },
      )
      .getOne();
    const row =
      existing ??
      manager.create(TallyLedgerMap, {
        organisationId,
        entityId,
        tallyName: l.name.slice(0, 200),
        createdBy: actor,
      });
    Object.assign(row, {
      tallyParent: l.parent || l.group || null,
      accountId: l.action === 'customer' || l.action === 'vendor' ? null : l.accountId,
      contactId: l.action === 'customer' || l.action === 'vendor' ? l.contactId : null,
    });
    await manager.save(row);
  }

  private async freeContactName(
    manager: EntityManager,
    organisationId: string,
    entityId: string,
    name: string,
  ) {
    return this.freeName(
      manager,
      `SELECT 1 FROM books.contacts WHERE organisation_id = $1 AND entity_id = $2 AND lower(display_name) = lower($3)`,
      organisationId,
      entityId,
      name,
    );
  }

  private async freeAccountName(
    manager: EntityManager,
    organisationId: string,
    entityId: string,
    name: string,
  ) {
    return this.freeName(
      manager,
      `SELECT 1 FROM books.accounts WHERE organisation_id = $1 AND entity_id = $2 AND lower(name) = lower($3)`,
      organisationId,
      entityId,
      name,
    );
  }

  private async freeName(
    manager: EntityManager,
    sql: string,
    organisationId: string,
    entityId: string,
    name: string,
  ): Promise<string> {
    const base = name.trim().slice(0, 190) || 'Tally ledger';
    for (let n = 1; ; n += 1) {
      const candidate = n === 1 ? base : `${base} (${n})`;
      const [taken] = await manager.query(sql, [organisationId, entityId, candidate]);
      if (!taken) return candidate;
    }
  }

  private async find(
    manager: EntityManager,
    organisationId: string,
    id: string,
  ): Promise<TallyImport> {
    const imp = await manager.findOne(TallyImport, { where: { id, organisationId } });
    if (!imp) throw new NotFoundException(`Tally import ${id} not found`);
    return imp;
  }

  private async entity(
    manager: EntityManager,
    organisationId: string,
    entityId: string,
  ): Promise<LegalEntity> {
    const entity = await manager.findOne(LegalEntity, { where: { id: entityId, organisationId } });
    if (!entity) throw new NotFoundException(`Legal entity ${entityId} not found`);
    return entity;
  }

  private run<T>(organisationId: string, work: (manager: EntityManager) => Promise<T>): Promise<T> {
    return this.orgContext.run(organisationId, work).catch((error) => {
      throw mapLedgerError(error);
    });
  }
}

function resolveKey(byKey: Map<string, Account>, key: string): Account | undefined {
  for (let k = key; k; k = k.includes('.') ? k.slice(0, k.lastIndexOf('.')) : '') {
    const hit = byKey.get(k);
    if (hit) return hit;
  }
  return undefined;
}

function applyMappings(ledgers: ImportedLedger[], mappings: MappingInput[]): ImportedLedger[] {
  return ledgers.map((l) => {
    const m = mappings.find((x) => x.name.toLowerCase() === l.name.toLowerCase());
    if (!m) return { ...l };
    return {
      ...l,
      action: m.action,
      accountId: m.action === 'map' ? (m.accountId ?? null) : null,
      contactId: m.action === 'customer' || m.action === 'vendor' ? (m.contactId ?? null) : null,
      accountType: m.action === 'create' ? (m.accountType ?? l.accountType) : null,
      parentKey:
        m.action === 'create' && (m.accountType ?? l.accountType) === l.accountType
          ? l.parentKey
          : null,
    };
  });
}

function summaryOf(ledgers: ImportedLedger[], problems: string[]) {
  const debit = ledgers.reduce((t, l) => t + Math.max(l.openingPaise, 0), 0);
  const credit = ledgers.reduce((t, l) => t + Math.max(-l.openingPaise, 0), 0);
  const count = (action: string) => ledgers.filter((l) => l.action === action).length;
  return {
    ledgers: ledgers.length,
    customers: count('customer'),
    vendors: count('vendor'),
    mapped: count('map'),
    created: count('create'),
    skipped: count('skip'),
    bills: ledgers.reduce((t, l) => t + l.bills.length, 0),
    debitPaise: debit,
    creditPaise: credit,
    differencePaise: debit - credit,
    problems,
  };
}

/** Same account, party and document: one line (Tally exports a party's bills separately). */
function mergeLines(lines: OpeningLineInput[]): OpeningLineInput[] {
  return lines.filter((l) => l.debitPaise > 0 || l.creditPaise > 0);
}

function stateCodeOf(name: string | null): string | null {
  if (!name) return null;
  const n = name.trim().toLowerCase().replace(/&/g, 'and');
  const hit = Object.entries(GST_STATES).find(
    ([, state]) => state.toLowerCase().replace(/&/g, 'and') === n,
  );
  return hit?.[0] ?? null;
}

function addDaysIso(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
