import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { BusinessRuleException, BusinessRulesException } from '../common/books-errors';
import { OrgContext } from '../common/org-context.service';
import { Contact, Item } from '../contacts/contacts.entities';
import { AccountsService } from '../ledger/accounts.service';
import { Account } from '../ledger/entities/account.entity';
import { Journal } from '../ledger/entities/journal.entity';
import {
  ACCOUNT_GROUP,
  AccountType,
  JournalSource,
  JournalType,
} from '../ledger/entities/ledger.enums';
import { JournalsService, mapLedgerError } from '../ledger/journals.service';
import { NumberingService } from '../ledger/numbering.service';
import { LegalEntity } from '../legal-entities/legal-entity.entity';
import { GstComputation, GstService } from '../tax/gst.service';
import { OUTSIDE_INDIA } from '../tax/gstin';
import { GstRegistration } from '../tax/tax.entities';
import { todayInIndia } from '../tax/tax-rates.service';
import {
  displayStatus,
  dueDateFrom,
  invoiceJournalLines,
  invoiceTreatment,
  lineGross,
  spreadDiscount,
} from './invoice-rules';
import {
  CreateInvoiceDto,
  INVOICE_TABS,
  InvoiceFieldsDto,
  InvoiceLineDto,
  InvoiceTab,
  ListInvoicesQuery,
  PostInvoiceDto,
  UpdateInvoiceDto,
} from './invoice.dto';
import { Invoice, InvoiceDisplayStatus, InvoiceLine } from './invoice.entities';

export interface InvoiceView extends Invoice {
  lines: InvoiceLine[];
  customerName: string;
  displayStatus: InvoiceDisplayStatus;
  journalNo: string | null;
  /** GST warnings and errors from the last save (drafts may save with them; posting may not). */
  issues: GstComputation['issues'];
}

export interface InvoiceRow extends Invoice {
  customerName: string;
  displayStatus: InvoiceDisplayStatus;
}

export interface InvoicePage {
  items: InvoiceRow[];
  total: number;
  page: number;
  pageSize: number;
  counts: Record<InvoiceTab, number>;
}

/** SQL for the display status (same rules as `displayStatus`). */
const STATUS_SQL = `CASE
  WHEN i.status <> 'posted' THEN i.status
  WHEN i.balance_paise = 0 THEN 'paid'
  WHEN i.due_date < $TODAY THEN 'overdue'
  WHEN i.balance_paise < i.total_paise THEN 'partially_paid'
  ELSE 'unpaid' END`;

/**
 * Sales invoices (Zoho "Invoices"; Spec 3 §5). Drafts are free to change; posting numbers
 * the invoice (gapless), checks credit and GST, and writes its one journal; a posted
 * invoice is corrected by voiding (reversal) or, from B3c, by a credit note.
 */
@Injectable()
export class InvoicesService {
  constructor(
    private readonly orgContext: OrgContext,
    private readonly gst: GstService,
    private readonly journals: JournalsService,
    private readonly numbering: NumberingService,
    private readonly accounts: AccountsService,
  ) {}

  // ---------- reads ----------

  list(organisationId: string, query: ListInvoicesQuery): Promise<InvoicePage> {
    return this.run(organisationId, async (manager) => {
      const page = query.page ?? 1;
      const pageSize = query.pageSize ?? 50;
      const today = todayInIndia();
      const where: string[] = [
        'i.organisation_id = $1',
        'i.entity_id = $2',
        '$3::date IS NOT NULL',
      ];
      const params: unknown[] = [organisationId, query.entityId, today];
      const status = STATUS_SQL.replace('$TODAY', '$3::date');
      const add = (sql: string, value: unknown) => {
        params.push(value);
        where.push(sql.replace('?', `$${params.length}`));
      };
      if (query.customerId) add('i.customer_id = ?', query.customerId);
      if (query.from) add('i.invoice_date >= ?::date', query.from);
      if (query.to) add('i.invoice_date <= ?::date', query.to);
      if (query.search)
        add(
          `(i.invoice_no ILIKE ? OR i.reference_no ILIKE $${params.length + 1} OR c.display_name ILIKE $${params.length + 1})`,
          `%${query.search.replace(/[%_\\]/g, '\\$&')}%`,
        );
      const base = `FROM books.invoices i JOIN books.contacts c ON c.id = i.customer_id WHERE ${where.join(' AND ')}`;
      const countRows: Array<{ s: string; n: string }> = await manager.query(
        `SELECT ${status} AS s, count(*) AS n ${base} GROUP BY 1`,
        params,
      );
      const counts = Object.fromEntries(INVOICE_TABS.map((t) => [t, 0])) as Record<
        InvoiceTab,
        number
      >;
      for (const row of countRows) {
        counts[row.s as InvoiceTab] = Number(row.n);
        counts.all += Number(row.n);
      }
      const tab = query.status ?? 'all';
      const filter = tab === 'all' ? '' : ` AND ${status} = '${tab}'`;
      const ids: Array<{ id: string }> = await manager.query(
        `SELECT i.id ${base}${filter}
          ORDER BY i.invoice_date DESC, i.invoice_no DESC NULLS FIRST, i.created_at DESC
          LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`,
        params,
      );
      const invoices = ids.length
        ? await manager
            .getRepository(Invoice)
            .createQueryBuilder('i')
            .where('i.id IN (:...ids)', { ids: ids.map((r) => r.id) })
            .getMany()
        : [];
      const names = await this.customerNames(manager, invoices);
      const byId = new Map(invoices.map((i) => [i.id, i]));
      const items = ids
        .map((r) => byId.get(r.id)!)
        .map((i) => ({
          ...i,
          customerName: names.get(i.customerId) ?? '',
          displayStatus: displayStatus(i, today),
        }));
      return { items, total: tab === 'all' ? counts.all : counts[tab], page, pageSize, counts };
    });
  }

  get(organisationId: string, id: string): Promise<InvoiceView> {
    return this.run(organisationId, async (manager) =>
      this.view(manager, await this.find(manager, organisationId, id), []),
    );
  }

  // ---------- drafts ----------

  create(organisationId: string, dto: CreateInvoiceDto, actor: string): Promise<InvoiceView> {
    return this.run(organisationId, async (manager) => {
      const problems: string[] = [];
      if (!dto.customerId) problems.push('Choose a customer');
      if (!dto.invoiceDate) problems.push('Enter the invoice date');
      if (!dto.lines?.length) problems.push('Add at least one line');
      if (problems.length) throw new BusinessRulesException('invoice.invalid', problems);
      const entity = await this.entity(manager, organisationId, dto.entityId);
      const invoice = manager.create(Invoice, {
        organisationId,
        entityId: entity.id,
        status: 'draft',
        currency: 'INR',
        reverseCharge: false,
        source: 'manual',
        createdBy: actor,
      });
      const { lines, gst } = await this.build(manager, invoice, dto, true);
      const saved = await this.saveDraft(manager, invoice, lines);
      if (dto.post) return this.view(manager, await this.postIn(manager, saved, {}, actor), []);
      return this.view(manager, saved, gst.issues);
    });
  }

  update(organisationId: string, id: string, dto: UpdateInvoiceDto): Promise<InvoiceView> {
    return this.run(organisationId, async (manager) => {
      const invoice = await this.find(manager, organisationId, id, true);
      this.assertDraft(invoice);
      if (invoice.version !== dto.version)
        throw new ConflictException(`Invoice ${id} was changed by someone else; reload it`);
      const current = await this.lines(manager, invoice);
      const merged: InvoiceFieldsDto = { ...dto, lines: dto.lines ?? current.map(lineToDto) };
      const { lines, gst } = await this.build(manager, invoice, merged, false);
      return this.view(manager, await this.saveDraft(manager, invoice, lines), gst.issues);
    });
  }

  remove(organisationId: string, id: string): Promise<void> {
    return this.run(organisationId, async (manager) => {
      const invoice = await this.find(manager, organisationId, id, true);
      if (invoice.status !== 'draft')
        throw new BusinessRuleException(
          'invoice.not_draft',
          'Only drafts can be deleted; void a posted invoice instead',
        );
      await manager.delete(Invoice, { id, organisationId });
    });
  }

  clone(organisationId: string, id: string, actor: string): Promise<InvoiceView> {
    return this.run(organisationId, async (manager) => {
      const source = await this.find(manager, organisationId, id);
      const lines = await this.lines(manager, source);
      const invoice = manager.create(Invoice, {
        organisationId,
        entityId: source.entityId,
        status: 'draft',
        currency: source.currency,
        reverseCharge: false,
        source: 'manual',
        clonedFromId: source.id,
        createdBy: actor,
      });
      const built = await this.build(
        manager,
        invoice,
        {
          customerId: source.customerId,
          gstRegistrationId: source.gstRegistrationId,
          invoiceDate: todayInIndia(),
          referenceNo: source.referenceNo,
          gstTreatment: source.gstTreatment,
          placeOfSupply: source.placeOfSupply,
          reverseCharge: source.reverseCharge,
          overallDiscountPaise: source.overallDiscountPaise,
          customerNotes: source.customerNotes,
          terms: source.terms,
          lines: lines.map(lineToDto),
        },
        true,
      );
      return this.view(
        manager,
        await this.saveDraft(manager, invoice, built.lines),
        built.gst.issues,
      );
    });
  }

  // ---------- posting and after ----------

  post(
    organisationId: string,
    id: string,
    dto: PostInvoiceDto,
    actor: string,
  ): Promise<InvoiceView> {
    return this.run(organisationId, async (manager) => {
      const invoice = await this.find(manager, organisationId, id, true);
      return this.view(manager, await this.postIn(manager, invoice, dto, actor), []);
    });
  }

  void(organisationId: string, id: string, reason: string, actor: string): Promise<InvoiceView> {
    return this.run(organisationId, async (manager) => {
      const invoice = await this.find(manager, organisationId, id, true);
      if (invoice.status !== 'posted')
        throw new BusinessRuleException('invoice.not_posted', `This invoice is ${invoice.status}`);
      if (invoice.balancePaise !== invoice.totalPaise)
        throw new BusinessRuleException(
          'invoice.has_payments',
          'Payments or credits are applied; remove them before voiding',
        );
      await this.journals.reverseIn(
        manager,
        invoice.organisationId,
        invoice.journalId!,
        { reason: `Invoice ${invoice.invoiceNo} voided: ${reason}`, date: invoice.invoiceDate },
        actor,
      );
      Object.assign(invoice, {
        status: 'void',
        balancePaise: 0,
        voidedAt: new Date(),
        voidedBy: actor,
        voidReason: reason,
      });
      return this.view(manager, await manager.save(invoice), []);
    });
  }

  markSent(organisationId: string, id: string): Promise<InvoiceView> {
    return this.run(organisationId, async (manager) => {
      const invoice = await this.find(manager, organisationId, id, true);
      if (invoice.status !== 'posted')
        throw new BusinessRuleException('invoice.not_posted', 'Post the invoice before sending it');
      invoice.sentAt = invoice.sentAt ?? new Date();
      return this.view(manager, await manager.save(invoice), []);
    });
  }

  // ---------- internals ----------

  /** Fills defaults from the customer and items, spreads discounts, computes GST and totals. */
  private async build(
    manager: EntityManager,
    invoice: Invoice,
    dto: InvoiceFieldsDto,
    isNew: boolean,
  ): Promise<{ lines: InvoiceLine[]; gst: GstComputation }> {
    const org = invoice.organisationId;
    const problems: string[] = [];
    const customerChanged =
      isNew || (dto.customerId !== undefined && dto.customerId !== invoice.customerId);
    const customerId = dto.customerId ?? invoice.customerId;
    const customer = await manager.findOne(Contact, {
      where: { id: customerId, organisationId: org },
    });
    if (!customer || customer.entityId !== invoice.entityId)
      throw new BusinessRuleException('invoice.customer', 'Customer not found in this company');
    if (!customer.isCustomer) problems.push(`${customer.displayName} is not marked as a customer`);
    if (!customer.isActive && customerChanged) problems.push(`${customer.displayName} is inactive`);

    const registrationId = dto.gstRegistrationId ?? invoice.gstRegistrationId;
    const registration = registrationId
      ? await manager.findOne(GstRegistration, {
          where: { id: registrationId, organisationId: org },
        })
      : await this.gst.primary(manager, org, invoice.entityId);
    if (!registration || registration.entityId !== invoice.entityId)
      throw new BusinessRuleException(
        'invoice.registration',
        'GST registration not found in this company',
      );

    const date = dto.invoiceDate ?? invoice.invoiceDate;
    const lutValid =
      !!registration.lutValidFrom &&
      registration.lutValidFrom <= date &&
      (!registration.lutValidTo || date <= registration.lutValidTo);
    const treatment =
      dto.gstTreatment ??
      (customerChanged || !invoice.gstTreatment
        ? invoiceTreatment(customer.gstTreatment, { withPayment: !lutValid })
        : invoice.gstTreatment);
    const exporting = treatment.startsWith('export');
    const placeOfSupply =
      dto.placeOfSupply ??
      (exporting
        ? OUTSIDE_INDIA
        : customerChanged || !invoice.placeOfSupply
          ? (customer.shippingAddress?.stateCode ??
            customer.placeOfSupply ??
            registration.stateCode)
          : invoice.placeOfSupply);
    const terms =
      dto.paymentTermsDays !== undefined
        ? dto.paymentTermsDays
        : customerChanged
          ? customer.paymentTermsDays
          : invoice.paymentTermsDays;
    const dueDate =
      dto.dueDate ??
      (dto.invoiceDate || dto.paymentTermsDays !== undefined || customerChanged || !invoice.dueDate
        ? dueDateFrom(date, terms)
        : invoice.dueDate);
    if (dueDate < date) problems.push('Due date is before the invoice date');

    // Lines: item defaults, gross, discounts, overall discount spread.
    const inputs = dto.lines ?? [];
    const itemIds = [...new Set(inputs.map((l) => l.itemId).filter((x): x is string => !!x))];
    const items = itemIds.length
      ? await manager
          .getRepository(Item)
          .createQueryBuilder('it')
          .where('it.organisationId = :org AND it.id IN (:...ids)', { org, ids: itemIds })
          .getMany()
      : [];
    const salesDefault = await this.accounts.resolve(
      manager,
      org,
      invoice.entityId,
      'sales_revenue',
    );
    const lines: InvoiceLine[] = inputs.map((input, index) => {
      const n = index + 1;
      const item = input.itemId ? items.find((i) => i.id === input.itemId) : undefined;
      if (input.itemId && (!item || item.entityId !== invoice.entityId))
        problems.push(`Line ${n}: item not found`);
      else if (item && !item.isSellable) problems.push(`Line ${n}: ${item.name} is not sold`);
      const taxCode = (input.taxCode ?? item?.taxCode ?? '').toUpperCase();
      if (!taxCode) problems.push(`Line ${n}: choose a GST rate`);
      const unitPrice = input.unitPricePaise ?? item?.salesPricePaise ?? 0;
      const gross = lineGross(input.quantity, unitPrice);
      const discount = input.discountPaise ?? 0;
      if (discount > gross) problems.push(`Line ${n}: discount is more than the line value`);
      return manager.create(InvoiceLine, {
        organisationId: org,
        lineNo: n,
        itemId: item?.id ?? null,
        description: input.description ?? item?.salesDescription ?? item?.name ?? null,
        hsnSac: (input.hsnSac ?? item?.hsnSac ?? null) || null,
        isService: input.isService ?? item?.itemType === 'service',
        quantity: input.quantity,
        unit: input.unit ?? item?.unit ?? null,
        unitPricePaise: unitPrice,
        discountPaise: discount,
        overallDiscountPaise: 0,
        taxablePaise: Math.max(0, gross - discount),
        taxCode,
        rateBp: 0,
        cgstPaise: 0,
        sgstPaise: 0,
        igstPaise: 0,
        cessPaise: 0,
        amountPaise: 0,
        accountId: input.accountId ?? item?.salesAccountId ?? salesDefault?.id ?? '',
      });
    });
    if (!lines.length) problems.push('Add at least one line');
    problems.push(...(await this.checkIncomeAccounts(manager, invoice.entityId, org, lines)));

    const overall = dto.overallDiscountPaise ?? (isNew ? 0 : (invoice.overallDiscountPaise ?? 0));
    const afterLineDiscounts = lines.map((l) => l.taxablePaise);
    const beforeOverall = afterLineDiscounts.reduce((a, b) => a + b, 0);
    if (overall > beforeOverall) problems.push('Overall discount is more than the invoice value');
    const parts = spreadDiscount(afterLineDiscounts, Math.min(overall, beforeOverall));
    lines.forEach((l, i) => {
      l.overallDiscountPaise = parts[i];
      l.taxablePaise -= parts[i];
    });
    if (problems.length) throw new BusinessRulesException('invoice.invalid', problems);

    const gst = await this.gst.computeIn(manager, org, {
      entityId: invoice.entityId,
      gstRegistrationId: registration.id,
      date,
      direction: 'sale',
      treatment,
      counterpartyGstin: customer.gstin ?? undefined,
      placeOfSupply,
      reverseCharge: dto.reverseCharge ?? invoice.reverseCharge,
      lines: lines.map((l) => ({
        description: l.description ?? undefined,
        hsnSac: l.hsnSac ?? undefined,
        isService: l.isService,
        quantity: l.quantity,
        taxableValuePaise: l.taxablePaise,
        taxCode: l.taxCode,
      })),
    });
    gst.lines.forEach((r, i) => {
      Object.assign(lines[i], {
        rateBp: r.rateBp,
        cgstPaise: r.cgstPaise,
        sgstPaise: r.sgstPaise,
        igstPaise: r.igstPaise,
        cessPaise: r.cessPaise,
        amountPaise: r.totalPaise,
      });
    });

    const t = gst.totals;
    Object.assign(invoice, {
      customerId: customer.id,
      gstRegistrationId: registration.id,
      invoiceDate: date,
      dueDate,
      paymentTermsDays: terms ?? null,
      referenceNo: dto.referenceNo !== undefined ? dto.referenceNo : (invoice.referenceNo ?? null),
      gstTreatment: treatment,
      placeOfSupply: gst.placeOfSupply,
      customerGstin: customer.gstin,
      reverseCharge: dto.reverseCharge ?? invoice.reverseCharge,
      supplyType: gst.supplyType,
      gstr1Table: gst.gstr1Table,
      billingAddress:
        customerChanged || !invoice.billingAddress
          ? customer.billingAddress
          : invoice.billingAddress,
      shippingAddress:
        customerChanged || !invoice.shippingAddress
          ? customer.shippingAddress
          : invoice.shippingAddress,
      subtotalPaise: lines.reduce((a, l) => a + lineGross(l.quantity, l.unitPricePaise), 0),
      discountPaise: lines.reduce((a, l) => a + l.discountPaise, 0),
      overallDiscountPaise: Math.min(overall, beforeOverall),
      taxablePaise: t.taxablePaise,
      cgstPaise: t.cgstPaise,
      sgstPaise: t.sgstPaise,
      igstPaise: t.igstPaise,
      cessPaise: t.cessPaise,
      roundOffPaise: t.roundOffPaise,
      totalPaise: t.totalPaise,
      balancePaise: invoice.status === 'posted' ? invoice.balancePaise : t.totalPaise,
      einvoiceRequired: gst.einvoiceRequired,
      ewayBillRequired: gst.ewayBillRequired,
      customerNotes:
        dto.customerNotes !== undefined ? dto.customerNotes : (invoice.customerNotes ?? null),
      terms: dto.terms !== undefined ? dto.terms : (invoice.terms ?? null),
    });
    return { lines, gst };
  }

  private async postIn(
    manager: EntityManager,
    invoice: Invoice,
    dto: PostInvoiceDto,
    actor: string,
  ): Promise<Invoice> {
    this.assertDraft(invoice);
    const org = invoice.organisationId;
    const customer = await manager.findOneOrFail(Contact, {
      where: { id: invoice.customerId, organisationId: org },
    });
    if (!customer.isActive)
      throw new BusinessRuleException(
        'invoice.customer_inactive',
        `${customer.displayName} is inactive`,
      );
    if (customer.creditHold)
      throw new BusinessRuleException(
        'invoice.credit_hold',
        `${customer.displayName} is on credit hold; release the hold to post new invoices`,
      );

    // Recompute with today's data so the posted figures are exactly what is checked.
    const current = await this.lines(manager, invoice);
    const { lines, gst } = await this.build(
      manager,
      invoice,
      { lines: current.map(lineToDto) },
      false,
    );
    const errors = gst.issues.filter((i) => i.level === 'error');
    if (errors.length)
      throw new BusinessRulesException(
        'invoice.gst',
        errors.map((e) => (e.line ? `Line ${e.line}: ${e.message}` : e.message)),
      );
    if (invoice.totalPaise <= 0)
      throw new BusinessRuleException('invoice.zero', 'An invoice needs a total above zero');

    if (customer.creditLimitPaise !== null && !dto.overrideCreditLimit) {
      const [{ open }] = await manager.query(
        `SELECT COALESCE(sum(balance_paise), 0) AS open FROM books.invoices
          WHERE organisation_id = $1 AND customer_id = $2 AND status = 'posted'`,
        [org, customer.id],
      );
      const after = Number(open) + invoice.totalPaise;
      if (after > customer.creditLimitPaise)
        throw new BusinessRuleException(
          'invoice.credit_limit',
          `This takes ${customer.displayName} to ₹${(after / 100).toFixed(2)} outstanding, above the credit limit of ₹${(customer.creditLimitPaise / 100).toFixed(2)}`,
        );
    }

    const entity = await this.entity(manager, org, invoice.entityId);
    await this.numbering.seedDefaults(manager, org, invoice.entityId);
    const invoiceNo = await this.numbering.allocate(
      manager,
      org,
      invoice.entityId,
      'invoice',
      invoice.invoiceDate,
      entity.fyStartMonth,
    );
    const receivable = customer.receivableAccountId
      ? { id: customer.receivableAccountId }
      : await this.accounts.resolve(manager, org, invoice.entityId, 'accounts_receivable');
    if (!receivable)
      throw new BusinessRuleException(
        'invoice.account',
        'No Accounts receivable account in the chart',
      );
    const taxAccount = new Map(gst.accounts.map((a) => [a.systemKey, a.accountId]));
    const journalLines = invoiceJournalLines({
      invoiceId: invoice.id,
      customerId: customer.id,
      gstRegistrationId: invoice.gstRegistrationId,
      receivableAccountId: receivable.id,
      totalPaise: invoice.totalPaise,
      income: lines.map((l) => ({
        accountId: l.accountId,
        taxablePaise: l.taxablePaise,
        taxCode: l.taxCode,
      })),
      tax: gst.postingLines.map((p) => ({
        accountId: taxAccount.get(p.systemKey)!,
        debitPaise: p.debitPaise,
        creditPaise: p.creditPaise,
        head: p.head,
      })),
    });
    const journal = await this.journals.postNew(
      manager,
      org,
      {
        entityId: invoice.entityId,
        journalDate: invoice.invoiceDate,
        narration: `Invoice ${invoiceNo} to ${customer.displayName}`,
        referenceNo: invoiceNo,
        type: JournalType.Sales,
        sourceKind: JournalSource.Invoice,
        sourceId: invoice.id,
        lines: journalLines,
      },
      actor,
      {},
    );
    Object.assign(invoice, {
      status: 'posted',
      invoiceNo,
      journalId: journal.id,
      balancePaise: invoice.totalPaise,
      postedAt: new Date(),
      postedBy: actor,
    });
    return this.saveDraft(manager, invoice, lines, true);
  }

  private async checkIncomeAccounts(
    manager: EntityManager,
    entityId: string,
    org: string,
    lines: InvoiceLine[],
  ): Promise<string[]> {
    const ids = [...new Set(lines.map((l) => l.accountId).filter(Boolean))];
    const accounts = ids.length
      ? await manager
          .getRepository(Account)
          .createQueryBuilder('a')
          .where('a.organisationId = :org AND a.id IN (:...ids)', { org, ids })
          .getMany()
      : [];
    const problems: string[] = [];
    lines.forEach((l) => {
      const account = accounts.find((a) => a.id === l.accountId);
      if (!account || account.entityId !== entityId)
        problems.push(`Line ${l.lineNo}: income account not found`);
      else if (!account.isActive)
        problems.push(`Line ${l.lineNo}: account ${account.code} is inactive`);
      else if (ACCOUNT_GROUP[account.accountType as AccountType] !== 'income')
        problems.push(`Line ${l.lineNo}: ${account.code} is not an income account`);
    });
    return problems;
  }

  private async saveDraft(
    manager: EntityManager,
    invoice: Invoice,
    lines: InvoiceLine[],
    keepLines = false,
  ): Promise<Invoice> {
    const saved = await manager.save(invoice);
    if (!keepLines) {
      await manager.delete(InvoiceLine, {
        invoiceId: saved.id,
        organisationId: saved.organisationId,
      });
      for (const line of lines) line.invoiceId = saved.id;
      await manager.save(lines.map((l) => manager.create(InvoiceLine, { ...l, id: undefined })));
    } else {
      // Posting recomputed the same lines: update their tax figures in place.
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
            taxablePaise: fresh.taxablePaise,
            overallDiscountPaise: fresh.overallDiscountPaise,
          });
      }
      await manager.save(existing);
    }
    return saved;
  }

  private async view(
    manager: EntityManager,
    invoice: Invoice,
    issues: GstComputation['issues'],
  ): Promise<InvoiceView> {
    const lines = await this.lines(manager, invoice);
    const names = await this.customerNames(manager, [invoice]);
    const journal = invoice.journalId
      ? await manager.findOne(Journal, {
          where: { id: invoice.journalId, organisationId: invoice.organisationId },
        })
      : null;
    return {
      ...invoice,
      lines,
      customerName: names.get(invoice.customerId) ?? '',
      displayStatus: displayStatus(invoice, todayInIndia()),
      journalNo: journal?.journalNo ?? null,
      issues,
    };
  }

  private lines(manager: EntityManager, invoice: Invoice): Promise<InvoiceLine[]> {
    return manager.find(InvoiceLine, {
      where: { invoiceId: invoice.id, organisationId: invoice.organisationId },
      order: { lineNo: 'ASC' },
    });
  }

  private async customerNames(
    manager: EntityManager,
    invoices: Invoice[],
  ): Promise<Map<string, string>> {
    const ids = [...new Set(invoices.map((i) => i.customerId))];
    if (!ids.length) return new Map();
    const rows = await manager
      .getRepository(Contact)
      .createQueryBuilder('c')
      .select(['c.id', 'c.displayName'])
      .where('c.id IN (:...ids)', { ids })
      .getMany();
    return new Map(rows.map((c) => [c.id, c.displayName]));
  }

  private async find(
    manager: EntityManager,
    organisationId: string,
    id: string,
    lock = false,
  ): Promise<Invoice> {
    const qb = manager
      .getRepository(Invoice)
      .createQueryBuilder('i')
      .where('i.id = :id AND i.organisationId = :organisationId', { id, organisationId });
    if (lock) qb.setLock('pessimistic_write');
    const invoice = await qb.getOne();
    if (!invoice) throw new NotFoundException(`Invoice ${id} not found`);
    return invoice;
  }

  private assertDraft(invoice: Invoice): void {
    if (invoice.status !== 'draft')
      throw new BusinessRuleException(
        'invoice.not_draft',
        `Invoice ${invoice.invoiceNo ?? invoice.id} is ${invoice.status}; posted invoices change only through a credit note or void`,
      );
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

  /** Organisation transaction with ledger trigger errors (locked period…) mapped to 422. */
  private run<T>(organisationId: string, work: (manager: EntityManager) => Promise<T>): Promise<T> {
    return this.orgContext.run(organisationId, work).catch((error) => {
      throw mapLedgerError(error);
    });
  }
}

/** A saved line back to its input form (for re-computing, posting and cloning). */
function lineToDto(line: InvoiceLine): InvoiceLineDto {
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
  };
}
