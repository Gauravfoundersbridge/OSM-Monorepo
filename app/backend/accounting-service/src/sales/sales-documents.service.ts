import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { BusinessRuleException, BusinessRulesException } from '../common/books-errors';
import { OrgContext } from '../common/org-context.service';
import { InvoiceLineDto } from '../invoices/invoice.dto';
import { InvoiceSource } from '../invoices/invoice.entities';
import { InvoicesService, InvoiceView } from '../invoices/invoices.service';
import { mapLedgerError } from '../ledger/journals.service';
import { NumberingService } from '../ledger/numbering.service';
import { LegalEntity } from '../legal-entities/legal-entity.entity';
import { GstIssue } from '../tax/gst-calculator';
import { todayInIndia } from '../tax/tax-rates.service';
import { SalesBuilder } from './sales-builder';
import {
  allowedActions,
  displayStatus,
  KIND_LABELS,
  linesToInvoice,
  SalesDocumentAction,
  SalesDocumentDisplayStatus,
  SalesDocumentKind,
  SERIES,
} from './sales-document-rules';
import {
  ConvertToInvoiceDto,
  CreateSalesDocumentDto,
  ListSalesDocumentsQuery,
  SalesDocumentFieldsDto,
  UpdateSalesDocumentDto,
} from './sales-documents.dto';
import { SalesDocument, SalesDocumentLine } from './sales-documents.entities';

export interface SalesDocumentLineView extends SalesDocumentLine {
  /** On invoices that are not void. */
  invoicedQuantity: number;
}

export interface LinkedInvoice {
  id: string;
  invoiceNo: string | null;
  invoiceDate: string;
  status: string;
  totalPaise: number;
}

export interface SalesDocumentView extends SalesDocument {
  lines: SalesDocumentLineView[];
  customerName: string;
  displayStatus: SalesDocumentDisplayStatus;
  actions: SalesDocumentAction[];
  invoices: LinkedInvoice[];
  sourceDocumentNo: string | null;
  convertedDocumentNo: string | null;
  issues: GstIssue[];
}

export interface SalesDocumentRow extends SalesDocument {
  customerName: string;
  displayStatus: SalesDocumentDisplayStatus;
}

export interface SalesDocumentPage {
  items: SalesDocumentRow[];
  total: number;
  page: number;
  pageSize: number;
  counts: Record<string, number>;
}

/** Display status in SQL, same rule as `displayStatus` (sales-document-rules.ts). */
const STATUS_SQL = `CASE
  WHEN d.kind = 'estimate' AND d.status = 'sent' AND d.expiry_date < $3::date THEN 'expired'
  WHEN d.kind = 'estimate' OR d.status NOT IN ('open', 'closed') THEN d.status
  WHEN p.any_inv AND p.all_inv THEN 'invoiced'
  WHEN d.status = 'closed' THEN 'closed'
  WHEN p.any_inv THEN 'partially_invoiced'
  WHEN d.kind = 'sales_order' THEN 'confirmed' ELSE 'delivered' END`;
const PROGRESS_SQL = `LEFT JOIN LATERAL (
  SELECT COALESCE(bool_or(x.inv > 0), false) AS any_inv, COALESCE(bool_and(x.inv >= x.quantity), false) AS all_inv
    FROM (SELECT l.quantity, COALESCE((SELECT sum(il.quantity) FROM books.invoice_lines il
                 JOIN books.invoices i ON i.id = il.invoice_id
                WHERE il.source_line_id = l.id AND i.status <> 'void'), 0) AS inv
            FROM books.sales_document_lines l WHERE l.document_id = d.id) x) p ON true`;

/**
 * Estimates, sales orders and delivery challans (Spec 3 §5): the paperwork before an
 * invoice. No accounting: they become invoices through InvoicesService, so GST, numbering
 * and posting rules stay in one place.
 */
@Injectable()
export class SalesDocumentsService {
  constructor(
    private readonly orgContext: OrgContext,
    private readonly numbering: NumberingService,
    private readonly sales: SalesBuilder,
    private readonly invoices: InvoicesService,
  ) {}

  list(organisationId: string, query: ListSalesDocumentsQuery): Promise<SalesDocumentPage> {
    return this.run(organisationId, async (manager) => {
      const page = query.page ?? 1;
      const pageSize = query.pageSize ?? 50;
      const where = ['d.organisation_id = $1', 'd.entity_id = $2', 'd.kind = $4'];
      const params: unknown[] = [organisationId, query.entityId, todayInIndia(), query.kind];
      const add = (sql: string, value: unknown) => {
        params.push(value);
        where.push(sql.replaceAll('?', `$${params.length}`));
      };
      if (query.customerId) add('d.customer_id = ?', query.customerId);
      if (query.from) add('d.document_date >= ?::date', query.from);
      if (query.to) add('d.document_date <= ?::date', query.to);
      if (query.search)
        add(
          '(d.document_no ILIKE ? OR d.reference_no ILIKE ? OR c.display_name ILIKE ?)',
          `%${query.search.replace(/[%_\\]/g, '\\$&')}%`,
        );
      const base = `FROM books.sales_documents d JOIN books.contacts c ON c.id = d.customer_id
        ${PROGRESS_SQL} WHERE ${where.join(' AND ')}`;
      const countRows: Array<{ s: string; n: string }> = await manager.query(
        `SELECT ${STATUS_SQL} AS s, count(*) AS n ${base} GROUP BY 1`,
        params,
      );
      const counts: Record<string, number> = { all: 0 };
      for (const r of countRows) {
        counts[r.s] = Number(r.n);
        counts.all += Number(r.n);
      }
      const tab = query.status ?? 'all';
      if (tab !== 'all') params.push(tab);
      const filter = tab === 'all' ? '' : ` AND ${STATUS_SQL} = $${params.length}`;
      const rows: Array<{ id: string; name: string; s: SalesDocumentDisplayStatus }> =
        await manager.query(
          `SELECT d.id, c.display_name AS name, ${STATUS_SQL} AS s ${base}${filter}
            ORDER BY d.document_date DESC, d.document_no DESC NULLS FIRST, d.created_at DESC
            LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`,
          params,
        );
      const docs = rows.length
        ? await manager
            .getRepository(SalesDocument)
            .createQueryBuilder('d')
            .where('d.id IN (:...ids)', { ids: rows.map((r) => r.id) })
            .getMany()
        : [];
      const byId = new Map(docs.map((d) => [d.id, d]));
      const items = rows.map((r) => ({
        ...byId.get(r.id)!,
        customerName: r.name,
        displayStatus: r.s,
      }));
      return { items, total: counts[tab] ?? 0, page, pageSize, counts };
    });
  }

  get(organisationId: string, id: string): Promise<SalesDocumentView> {
    return this.run(organisationId, async (manager) =>
      this.view(manager, await this.find(manager, organisationId, id), []),
    );
  }

  create(
    organisationId: string,
    dto: CreateSalesDocumentDto,
    actor: string,
  ): Promise<SalesDocumentView> {
    return this.run(organisationId, async (manager) => {
      const problems: string[] = [];
      if (!dto.customerId) problems.push('Choose a customer');
      if (!dto.documentDate) problems.push('Enter the date');
      if (!dto.lines?.length) problems.push('Add at least one line');
      if (dto.kind === 'challan' && !dto.challanType) problems.push('Choose the challan type');
      if (problems.length) throw new BusinessRulesException(`${dto.kind}.invalid`, problems);
      const entity = await this.entity(manager, organisationId, dto.entityId);
      const doc = manager.create(SalesDocument, {
        organisationId,
        entityId: entity.id,
        kind: dto.kind,
        status: 'draft',
        currency: 'INR',
        createdBy: actor,
      });
      const { lines, issues } = await this.build(manager, doc, dto, true);
      let saved = await this.save(manager, doc, lines);
      if (dto.issue) saved = await this.issueIn(manager, saved, actor);
      return this.view(manager, saved, issues);
    });
  }

  update(
    organisationId: string,
    id: string,
    dto: UpdateSalesDocumentDto,
  ): Promise<SalesDocumentView> {
    return this.run(organisationId, async (manager) => {
      const doc = await this.find(manager, organisationId, id, true);
      await this.assertAction(manager, doc, 'edit');
      if (doc.version !== dto.version)
        throw new ConflictException(`${KIND_LABELS[doc.kind]} ${id} was changed; reload it`);
      const current = await this.lines(manager, doc);
      const { lines, issues } = await this.build(
        manager,
        doc,
        { ...dto, lines: dto.lines ?? current.map(lineToDto) },
        false,
      );
      return this.view(manager, await this.save(manager, doc, lines), issues);
    });
  }

  remove(organisationId: string, id: string): Promise<void> {
    return this.run(organisationId, async (manager) => {
      const doc = await this.find(manager, organisationId, id, true);
      await this.assertAction(manager, doc, 'delete');
      await manager.delete(SalesDocument, { id, organisationId });
    });
  }

  /** Numbers a draft: estimate sent, order confirmed, challan issued. */
  issue(organisationId: string, id: string, actor: string): Promise<SalesDocumentView> {
    return this.change(organisationId, id, 'issue', async (manager, doc) =>
      this.issueIn(manager, doc, actor),
    );
  }

  accept(organisationId: string, id: string): Promise<SalesDocumentView> {
    return this.setStatus(organisationId, id, 'accept', 'accepted');
  }
  decline(organisationId: string, id: string, note?: string): Promise<SalesDocumentView> {
    return this.setStatus(organisationId, id, 'decline', 'declined', note);
  }
  close(organisationId: string, id: string, note?: string): Promise<SalesDocumentView> {
    return this.setStatus(organisationId, id, 'close', 'closed', note);
  }
  reopen(organisationId: string, id: string): Promise<SalesDocumentView> {
    return this.setStatus(organisationId, id, 'reopen', 'open');
  }
  cancel(organisationId: string, id: string, note?: string): Promise<SalesDocumentView> {
    return this.setStatus(organisationId, id, 'cancel', 'cancelled', note);
  }
  markReturned(organisationId: string, id: string, note?: string): Promise<SalesDocumentView> {
    return this.setStatus(organisationId, id, 'mark_returned', 'returned', note);
  }

  /**
   * Makes an invoice: an estimate in full; a sales order or challan in full or in part,
   * each invoice line linked to its order/challan line.
   */
  convertToInvoice(
    organisationId: string,
    id: string,
    dto: ConvertToInvoiceDto,
    actor: string,
  ): Promise<InvoiceView> {
    return this.run(organisationId, async (manager) => {
      const doc = await this.find(manager, organisationId, id, true);
      await this.assertAction(manager, doc, 'convert_to_invoice');
      const lines = await this.progress(manager, doc, await this.lines(manager, doc));
      let invoiceLines: InvoiceLineDto[];
      let overallDiscountPaise = 0;
      if (doc.kind === 'estimate') {
        invoiceLines = lines.map(lineToDto);
        overallDiscountPaise = doc.overallDiscountPaise;
      } else {
        const chosen = linesToInvoice(lines, dto.lines);
        if (chosen.problems.length)
          throw new BusinessRulesException(`${doc.kind}.convert`, chosen.problems);
        invoiceLines = chosen.lines.map((c) => {
          const line = lines.find((l) => l.id === c.lineId)!;
          // The share of the line's discounts (including the overall one) for this quantity.
          const share = c.quantity / line.quantity;
          return {
            ...lineToDto(line),
            quantity: c.quantity,
            discountPaise: Math.round((line.discountPaise + line.overallDiscountPaise) * share),
            sourceLineId: line.id,
          };
        });
      }
      const invoice = await this.invoices.createIn(
        manager,
        organisationId,
        {
          entityId: doc.entityId,
          customerId: doc.customerId,
          gstRegistrationId: doc.gstRegistrationId,
          invoiceDate: dto.invoiceDate ?? todayInIndia(),
          paymentTermsDays: doc.paymentTermsDays ?? undefined,
          referenceNo: doc.referenceNo ?? doc.documentNo,
          gstTreatment: doc.gstTreatment,
          placeOfSupply: doc.placeOfSupply,
          overallDiscountPaise,
          customerNotes: doc.customerNotes,
          terms: doc.terms,
          lines: invoiceLines,
          post: dto.post,
        },
        actor,
        { source: invoiceSource(doc.kind), sourceDocumentId: doc.id },
      );
      if (doc.kind === 'estimate') {
        Object.assign(doc, { status: 'converted', convertedInvoiceId: invoice.id });
        await manager.save(doc);
      }
      return invoice;
    });
  }

  /** Turns an estimate into a draft sales order with the same lines. */
  convertToSalesOrder(
    organisationId: string,
    id: string,
    actor: string,
  ): Promise<SalesDocumentView> {
    return this.run(organisationId, async (manager) => {
      const estimate = await this.find(manager, organisationId, id, true);
      await this.assertAction(manager, estimate, 'convert_to_sales_order');
      const order = manager.create(SalesDocument, {
        organisationId,
        entityId: estimate.entityId,
        kind: 'sales_order',
        status: 'draft',
        currency: 'INR',
        sourceDocumentId: estimate.id,
        createdBy: actor,
      });
      const { lines, issues } = await this.build(
        manager,
        order,
        {
          customerId: estimate.customerId,
          gstRegistrationId: estimate.gstRegistrationId,
          documentDate: todayInIndia(),
          referenceNo: estimate.referenceNo,
          gstTreatment: estimate.gstTreatment,
          placeOfSupply: estimate.placeOfSupply,
          paymentTermsDays: estimate.paymentTermsDays,
          overallDiscountPaise: estimate.overallDiscountPaise,
          customerNotes: estimate.customerNotes,
          terms: estimate.terms,
          lines: (await this.lines(manager, estimate)).map(lineToDto),
        },
        true,
      );
      const saved = await this.save(manager, order, lines);
      Object.assign(estimate, { status: 'converted', convertedDocumentId: saved.id });
      await manager.save(estimate);
      return this.view(manager, saved, issues);
    });
  }

  // ---------- internals ----------

  private async build(
    manager: EntityManager,
    doc: SalesDocument,
    dto: SalesDocumentFieldsDto,
    isNew: boolean,
  ): Promise<{ lines: SalesDocumentLine[]; issues: GstIssue[] }> {
    const date = dto.documentDate ?? doc.documentDate;
    const expiryDate =
      doc.kind === 'estimate'
        ? dto.expiryDate !== undefined
          ? dto.expiryDate
          : (doc.expiryDate ?? null)
        : null;
    const problems: string[] = [];
    if (expiryDate && expiryDate < date) problems.push('Valid until is before the estimate date');
    const customerChanged =
      isNew || (dto.customerId !== undefined && dto.customerId !== doc.customerId);
    const built = await this.sales.build(manager, {
      organisationId: doc.organisationId,
      entityId: doc.entityId,
      customerId: dto.customerId ?? doc.customerId,
      gstRegistrationId: dto.gstRegistrationId ?? doc.gstRegistrationId ?? null,
      date,
      customerChanged,
      current: {
        gstTreatment: doc.gstTreatment ?? null,
        placeOfSupply: doc.placeOfSupply ?? null,
      },
      gstTreatment: dto.gstTreatment,
      placeOfSupply: dto.placeOfSupply,
      reverseCharge: false,
      overallDiscountPaise:
        dto.overallDiscountPaise ?? (isNew ? 0 : (doc.overallDiscountPaise ?? 0)),
      lines: dto.lines ?? [],
      defaultAccountKey: 'sales_revenue',
      useItemAccount: true,
      errorCode: `${doc.kind}.invalid`,
      docLabel: KIND_LABELS[doc.kind].toLowerCase(),
      problems,
    });
    const { gst } = built;
    const t = gst.totals;
    Object.assign(doc, {
      customerId: built.customer.id,
      gstRegistrationId: built.registration.id,
      documentDate: date,
      expiryDate,
      expectedDate:
        doc.kind === 'estimate'
          ? null
          : dto.expectedDate !== undefined
            ? dto.expectedDate
            : (doc.expectedDate ?? null),
      challanType: doc.kind === 'challan' ? (dto.challanType ?? doc.challanType) : null,
      referenceNo: dto.referenceNo !== undefined ? dto.referenceNo : (doc.referenceNo ?? null),
      gstTreatment: built.treatment,
      placeOfSupply: gst.placeOfSupply,
      customerGstin: built.customer.gstin,
      supplyType: gst.supplyType,
      billingAddress:
        customerChanged || !doc.billingAddress ? built.customer.billingAddress : doc.billingAddress,
      shippingAddress:
        customerChanged || !doc.shippingAddress
          ? built.customer.shippingAddress
          : doc.shippingAddress,
      paymentTermsDays:
        dto.paymentTermsDays !== undefined
          ? dto.paymentTermsDays
          : customerChanged
            ? built.customer.paymentTermsDays
            : doc.paymentTermsDays,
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
      customerNotes:
        dto.customerNotes !== undefined ? dto.customerNotes : (doc.customerNotes ?? null),
      terms: dto.terms !== undefined ? dto.terms : (doc.terms ?? null),
    });
    const lines = built.lines.map((l) =>
      manager.create(SalesDocumentLine, { ...l, organisationId: doc.organisationId }),
    );
    return { lines, issues: gst.issues };
  }

  private async issueIn(
    manager: EntityManager,
    doc: SalesDocument,
    actor: string,
  ): Promise<SalesDocument> {
    const entity = await this.entity(manager, doc.organisationId, doc.entityId);
    await this.numbering.seedDefaults(manager, doc.organisationId, doc.entityId);
    const documentNo = await this.numbering.allocate(
      manager,
      doc.organisationId,
      doc.entityId,
      SERIES[doc.kind],
      doc.documentDate,
      entity.fyStartMonth,
    );
    Object.assign(doc, {
      documentNo,
      status: doc.kind === 'estimate' ? 'sent' : 'open',
      issuedAt: new Date(),
      issuedBy: actor,
    });
    return manager.save(doc);
  }

  private setStatus(
    organisationId: string,
    id: string,
    action: SalesDocumentAction,
    status: SalesDocument['status'],
    note?: string,
  ): Promise<SalesDocumentView> {
    return this.change(organisationId, id, action, async (manager, doc) => {
      Object.assign(doc, { status, statusNote: note?.trim() || doc.statusNote });
      return manager.save(doc);
    });
  }

  private change(
    organisationId: string,
    id: string,
    action: SalesDocumentAction,
    work: (manager: EntityManager, doc: SalesDocument) => Promise<SalesDocument>,
  ): Promise<SalesDocumentView> {
    return this.run(organisationId, async (manager) => {
      const doc = await this.find(manager, organisationId, id, true);
      await this.assertAction(manager, doc, action);
      return this.view(manager, await work(manager, doc), []);
    });
  }

  private async assertAction(
    manager: EntityManager,
    doc: SalesDocument,
    action: SalesDocumentAction,
  ): Promise<void> {
    const lines = await this.progress(manager, doc, await this.lines(manager, doc));
    const invoices = await this.linkedInvoices(manager, doc);
    const allowed = allowedActions(
      doc,
      lines,
      invoices.some((i) => i.status !== 'void'),
    );
    if (!allowed.includes(action))
      throw new BusinessRuleException(
        `${doc.kind}.not_allowed`,
        `${KIND_LABELS[doc.kind]} ${doc.documentNo ?? '(draft)'} is ${displayStatus(doc, lines, todayInIndia()).replace('_', ' ')}; it cannot be ${ACTION_WORDS[action]} now`,
      );
  }

  private async progress(
    manager: EntityManager,
    doc: SalesDocument,
    lines: SalesDocumentLine[],
  ): Promise<SalesDocumentLineView[]> {
    if (doc.kind === 'estimate' || !lines.length)
      return lines.map((l) => ({ ...l, invoicedQuantity: 0 }));
    const rows: Array<{ id: string; invoiced: string }> = await manager.query(
      `SELECT il.source_line_id AS id, sum(il.quantity) AS invoiced
         FROM books.invoice_lines il JOIN books.invoices i ON i.id = il.invoice_id
        WHERE il.source_line_id = ANY($1) AND i.status <> 'void'
        GROUP BY il.source_line_id`,
      [lines.map((l) => l.id)],
    );
    const by = new Map(rows.map((r) => [r.id, Number(r.invoiced)]));
    return lines.map((l) => ({ ...l, invoicedQuantity: by.get(l.id) ?? 0 }));
  }

  private linkedInvoices(manager: EntityManager, doc: SalesDocument): Promise<LinkedInvoice[]> {
    return manager
      .query(
        `SELECT id, invoice_no, invoice_date::text AS invoice_date, status, total_paise FROM books.invoices
          WHERE organisation_id = $1 AND source_document_id = $2
          ORDER BY invoice_date, created_at`,
        [doc.organisationId, doc.id],
      )
      .then((rows: Array<Record<string, string>>) =>
        rows.map((r) => ({
          id: r.id,
          invoiceNo: r.invoice_no,
          invoiceDate: r.invoice_date,
          status: r.status,
          totalPaise: Number(r.total_paise),
        })),
      );
  }

  private async save(
    manager: EntityManager,
    doc: SalesDocument,
    lines: SalesDocumentLine[],
  ): Promise<SalesDocument> {
    const saved = await manager.save(doc);
    await manager.delete(SalesDocumentLine, {
      documentId: saved.id,
      organisationId: saved.organisationId,
    });
    await manager.save(
      lines.map((l) =>
        manager.create(SalesDocumentLine, { ...l, id: undefined, documentId: saved.id }),
      ),
    );
    return saved;
  }

  private async view(
    manager: EntityManager,
    doc: SalesDocument,
    issues: GstIssue[],
  ): Promise<SalesDocumentView> {
    const lines = await this.progress(manager, doc, await this.lines(manager, doc));
    const invoices = await this.linkedInvoices(manager, doc);
    const [names] = await manager.query(
      `SELECT (SELECT display_name FROM books.contacts WHERE id = $1) AS customer,
              (SELECT document_no FROM books.sales_documents WHERE id = $2) AS source,
              (SELECT document_no FROM books.sales_documents WHERE id = $3) AS converted`,
      [doc.customerId, doc.sourceDocumentId, doc.convertedDocumentId],
    );
    return {
      ...doc,
      lines,
      customerName: names?.customer ?? '',
      displayStatus: displayStatus(doc, lines, todayInIndia()),
      actions: allowedActions(
        doc,
        lines,
        invoices.some((i) => i.status !== 'void'),
      ),
      invoices,
      sourceDocumentNo: names?.source ?? null,
      convertedDocumentNo: names?.converted ?? null,
      issues,
    };
  }

  private lines(manager: EntityManager, doc: SalesDocument): Promise<SalesDocumentLine[]> {
    return manager.find(SalesDocumentLine, {
      where: { documentId: doc.id, organisationId: doc.organisationId },
      order: { lineNo: 'ASC' },
    });
  }

  private async find(
    manager: EntityManager,
    organisationId: string,
    id: string,
    lock = false,
  ): Promise<SalesDocument> {
    const qb = manager
      .getRepository(SalesDocument)
      .createQueryBuilder('d')
      .where('d.id = :id AND d.organisationId = :organisationId', { id, organisationId });
    if (lock) qb.setLock('pessimistic_write');
    const doc = await qb.getOne();
    if (!doc) throw new NotFoundException(`Document ${id} not found`);
    return doc;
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

const ACTION_WORDS: Record<SalesDocumentAction, string> = {
  edit: 'changed',
  delete: 'deleted',
  issue: 'issued',
  accept: 'accepted',
  decline: 'declined',
  convert_to_invoice: 'invoiced',
  convert_to_sales_order: 'turned into a sales order',
  close: 'closed',
  reopen: 'reopened',
  cancel: 'cancelled',
  mark_returned: 'marked returned',
};

function invoiceSource(kind: SalesDocumentKind): InvoiceSource {
  return kind === 'estimate' ? 'estimate' : kind === 'sales_order' ? 'sales_order' : 'challan';
}

function lineToDto(line: SalesDocumentLine): InvoiceLineDto {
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
