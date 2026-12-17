import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { BusinessRuleException, BusinessRulesException } from '../common/books-errors';
import { OrgContext } from '../common/org-context.service';
import { Contact } from '../contacts/contacts.entities';
import { AccountsService } from '../ledger/accounts.service';
import { Journal } from '../ledger/entities/journal.entity';
import { JournalSource, JournalType } from '../ledger/entities/ledger.enums';
import { JournalsService, mapLedgerError } from '../ledger/journals.service';
import { NumberingService } from '../ledger/numbering.service';
import { LegalEntity } from '../legal-entities/legal-entity.entity';
import { GstComputation } from '../tax/gst.service';
import { SalesBuilder } from '../sales/sales-builder';
import { WriteOffDto } from '../receivables/receivables.dto';
import { GstSupport } from '../gst/gst-support.service';
import { FxService } from '../fx/fx.service';
import { toForeign } from '../fx/fx-rules';
import { ApplicationView, ReceivablesService } from '../receivables/receivables.service';
import { todayInIndia } from '../tax/tax-rates.service';
import { displayStatus, dueDateFrom, invoiceJournalLines } from './invoice-rules';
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
import { Invoice, InvoiceDisplayStatus, InvoiceLine, InvoiceSource } from './invoice.entities';

export interface InvoiceView extends Invoice {
  lines: InvoiceLine[];
  customerName: string;
  displayStatus: InvoiceDisplayStatus;
  journalNo: string | null;
  /** Payments, credit notes and write-offs on this invoice (undone ones included). */
  applications: ApplicationView[];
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
    private readonly journals: JournalsService,
    private readonly numbering: NumberingService,
    private readonly accounts: AccountsService,
    private readonly sales: SalesBuilder,
    private readonly receivables: ReceivablesService,
    private readonly gst: GstSupport,
    private readonly fx: FxService,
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
    return this.run(organisationId, (manager) =>
      this.createIn(manager, organisationId, dto, actor, { source: 'manual' }),
    );
  }

  /**
   * Creates (and with `dto.post` posts) an invoice inside the caller's transaction. Used by
   * conversions from estimates, sales orders and challans and by recurring invoices (B3d).
   */
  async createIn(
    manager: EntityManager,
    organisationId: string,
    dto: CreateInvoiceDto,
    actor: string,
    origin: InvoiceOrigin,
  ): Promise<InvoiceView> {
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
      source: origin.source,
      sourceDocumentId: origin.sourceDocumentId ?? null,
      recurringProfileId: origin.recurringProfileId ?? null,
      createdBy: actor,
    });
    const customer = await manager.findOne(Contact, {
      where: { id: dto.customerId, organisationId },
    });
    if (customer && customer.currency !== 'INR' && origin.source !== 'manual')
      throw new BusinessRuleException(
        'fx.not_supported',
        `${customer.displayName} deals in ${customer.currency}; make the invoice directly in ${customer.currency}`,
      );
    const prepared = await this.fx.prepare(
      manager,
      organisationId,
      customer,
      dto.invoiceDate!,
      dto.exchangeRate,
      dto.lines!,
      dto.overallDiscountPaise,
    );
    const { lines, gst } = await this.build(
      manager,
      invoice,
      { ...dto, lines: prepared.lines, overallDiscountPaise: prepared.overallDiscountPaise },
      true,
    );
    this.fx.stamp(invoice, lines, prepared);
    const saved = await this.saveDraft(manager, invoice, lines);
    if (dto.post)
      return this.view(
        manager,
        await this.postIn(
          manager,
          saved,
          { overrideCreditLimit: origin.overrideCreditLimit },
          actor,
        ),
        [],
      );
    return this.view(manager, saved, gst.issues);
  }

  /** Posts a draft inside the caller's transaction (recurring invoices). */
  async postDraftIn(manager: EntityManager, organisationId: string, id: string, actor: string) {
    const invoice = await this.find(manager, organisationId, id, true);
    return this.postIn(manager, invoice, {}, actor);
  }

  update(organisationId: string, id: string, dto: UpdateInvoiceDto): Promise<InvoiceView> {
    return this.run(organisationId, async (manager) => {
      const invoice = await this.find(manager, organisationId, id, true);
      this.assertDraft(invoice);
      if (invoice.version !== dto.version)
        throw new ConflictException(`Invoice ${id} was changed by someone else; reload it`);
      const current = await this.lines(manager, invoice);
      const customer = await manager.findOne(Contact, {
        where: { id: dto.customerId ?? invoice.customerId, organisationId },
      });
      const foreign = !!customer && customer.currency !== 'INR';
      const wasForeign = invoice.currency !== 'INR';
      // A foreign draft is rebuilt from its prices in that currency, at the (new) rate.
      const inputs =
        dto.lines ??
        (foreign && wasForeign
          ? this.fx.asForeign(current.map(lineToDto), current, invoice.exchangeRate)
          : current.map(lineToDto));
      const keepRate =
        foreign && wasForeign && invoice.currency === customer!.currency && !dto.invoiceDate;
      const prepared = await this.fx.prepare(
        manager,
        organisationId,
        customer,
        dto.invoiceDate ?? invoice.invoiceDate,
        dto.exchangeRate ?? (keepRate ? invoice.exchangeRate : undefined),
        inputs,
        dto.overallDiscountPaise ??
          (foreign && wasForeign
            ? toForeign(invoice.overallDiscountPaise, invoice.exchangeRate)
            : undefined),
      );
      const merged: InvoiceFieldsDto = {
        ...dto,
        lines: prepared.lines,
        overallDiscountPaise: prepared.overallDiscountPaise ?? dto.overallDiscountPaise,
      };
      const { lines, gst } = await this.build(manager, invoice, merged, false);
      this.fx.stamp(invoice, lines, prepared);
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
          lines: lines.map((l) => ({ ...lineToDto(l), sourceLineId: undefined })),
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
      await this.gst.assertSalesOpen(
        manager,
        organisationId,
        invoice.gstRegistrationId,
        invoice.invoiceDate,
        `invoice ${invoice.invoiceNo}`,
      );
      await this.gst.assertNoLiveEDocuments(manager, organisationId, 'invoice', invoice.id);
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

  async writeOff(
    organisationId: string,
    id: string,
    dto: WriteOffDto,
    actor: string,
  ): Promise<InvoiceView> {
    await this.receivables.writeOff(organisationId, id, dto.date, dto.reason, actor);
    return this.get(organisationId, id);
  }

  markSent(organisationId: string, id: string): Promise<InvoiceView> {
    return this.run(organisationId, async (manager) => {
      const invoice = await this.find(manager, organisationId, id, true);
      if (invoice.status !== 'posted')
        throw new BusinessRuleException('invoice.not_posted', 'Post the invoice before sending it');
      await this.gst.assertIrnBeforeSend(manager, organisationId, invoice.id);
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
    const customerChanged =
      isNew || (dto.customerId !== undefined && dto.customerId !== invoice.customerId);
    const date = dto.invoiceDate ?? invoice.invoiceDate;
    const customer = await manager.findOne(Contact, {
      where: { id: dto.customerId ?? invoice.customerId, organisationId: invoice.organisationId },
    });
    const terms =
      dto.paymentTermsDays !== undefined
        ? dto.paymentTermsDays
        : customerChanged
          ? (customer?.paymentTermsDays ?? null)
          : invoice.paymentTermsDays;
    const dueDate =
      dto.dueDate ??
      (dto.invoiceDate || dto.paymentTermsDays !== undefined || customerChanged || !invoice.dueDate
        ? dueDateFrom(date, terms)
        : invoice.dueDate);
    const built = await this.sales.build(manager, {
      organisationId: invoice.organisationId,
      entityId: invoice.entityId,
      customerId: dto.customerId ?? invoice.customerId,
      gstRegistrationId: dto.gstRegistrationId ?? invoice.gstRegistrationId ?? null,
      date,
      customerChanged,
      current: {
        gstTreatment: invoice.gstTreatment ?? null,
        placeOfSupply: invoice.placeOfSupply ?? null,
      },
      gstTreatment: dto.gstTreatment,
      placeOfSupply: dto.placeOfSupply,
      reverseCharge: dto.reverseCharge ?? invoice.reverseCharge,
      overallDiscountPaise:
        dto.overallDiscountPaise ?? (isNew ? 0 : (invoice.overallDiscountPaise ?? 0)),
      lines: dto.lines ?? [],
      defaultAccountKey: 'sales_revenue',
      useItemAccount: true,
      errorCode: 'invoice.invalid',
      docLabel: 'invoice',
      problems: dueDate < date ? ['Due date is before the invoice date'] : [],
    });
    const { gst } = built;
    const inputs = dto.lines ?? [];
    const lines = built.lines.map((l, i) =>
      manager.create(InvoiceLine, {
        ...l,
        organisationId: invoice.organisationId,
        sourceLineId: inputs[i]?.sourceLineId ?? null,
      }),
    );
    await this.checkSourceLines(manager, invoice, lines);
    const t = gst.totals;
    Object.assign(invoice, {
      customerId: built.customer.id,
      gstRegistrationId: built.registration.id,
      invoiceDate: date,
      dueDate,
      paymentTermsDays: terms ?? null,
      referenceNo: dto.referenceNo !== undefined ? dto.referenceNo : (invoice.referenceNo ?? null),
      gstTreatment: built.treatment,
      placeOfSupply: gst.placeOfSupply,
      customerGstin: built.customer.gstin,
      reverseCharge: dto.reverseCharge ?? invoice.reverseCharge,
      supplyType: gst.supplyType,
      gstr1Table: gst.gstr1Table,
      billingAddress:
        customerChanged || !invoice.billingAddress
          ? built.customer.billingAddress
          : invoice.billingAddress,
      shippingAddress:
        customerChanged || !invoice.shippingAddress
          ? built.customer.shippingAddress
          : invoice.shippingAddress,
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
    await this.gst.assertSalesOpen(
      manager,
      org,
      invoice.gstRegistrationId,
      invoice.invoiceDate,
      'an invoice',
    );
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
    if (invoice.currency !== 'INR') {
      invoice.fcTotalPaise = toForeign(invoice.totalPaise, invoice.exchangeRate);
      invoice.fcBalancePaise = invoice.fcTotalPaise;
    }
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

  /**
   * Lines linked to a sales order or challan must come from that document and stay within
   * what is left on each line (other invoices not void count; this one does not).
   */
  private async checkSourceLines(
    manager: EntityManager,
    invoice: Invoice,
    lines: InvoiceLine[],
  ): Promise<void> {
    const linked = lines.filter((l) => l.sourceLineId);
    if (!linked.length) return;
    const ids = [...new Set(linked.map((l) => l.sourceLineId!))];
    const rows: Array<{ id: string; line_no: number; quantity: string; invoiced: string }> =
      await manager.query(
        `SELECT s.id, s.line_no, s.quantity,
                COALESCE((SELECT sum(il.quantity) FROM books.invoice_lines il
                            JOIN books.invoices i ON i.id = il.invoice_id
                           WHERE il.source_line_id = s.id AND i.status <> 'void'
                             AND i.id IS DISTINCT FROM $3::uuid), 0) AS invoiced
           FROM books.sales_document_lines s
          WHERE s.id = ANY($1) AND s.document_id = $2`,
        [ids, invoice.sourceDocumentId, invoice.id ?? null],
      );
    const problems: string[] = [];
    for (const id of ids) {
      const row = rows.find((r) => r.id === id);
      const mine = linked
        .filter((l) => l.sourceLineId === id)
        .reduce((a, l) => a + Number(l.quantity), 0);
      if (!row) problems.push('A line is linked to a document this invoice was not made from');
      else if (Number(row.invoiced) + mine > Number(row.quantity) + 1e-9)
        problems.push(
          `Line ${row.line_no} of the order: ${Number(row.quantity) - Number(row.invoiced)} left to invoice, not ${mine}`,
        );
    }
    if (problems.length) throw new BusinessRulesException('invoice.source_lines', problems);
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
      applications: invoice.invoiceNo
        ? await this.receivables.applicationsOfInvoice(manager, invoice.organisationId, invoice.id)
        : [],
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

/** Where an invoice comes from (B3d). */
export interface InvoiceOrigin {
  source: InvoiceSource;
  sourceDocumentId?: string | null;
  recurringProfileId?: string | null;
  overrideCreditLimit?: boolean;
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
    sourceLineId: line.sourceLineId ?? undefined,
  };
}
