import { assertRupeeParty } from '../fx/fx-guard';
import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { BusinessRuleException, BusinessRulesException } from '../common/books-errors';
import { OrgContext } from '../common/org-context.service';
import { InvoiceLineDto } from '../invoices/invoice.dto';
import { Invoice, InvoiceLine } from '../invoices/invoice.entities';
import { Journal } from '../ledger/entities/journal.entity';
import { JournalSource, JournalType } from '../ledger/entities/ledger.enums';
import { JournalsService, mapLedgerError } from '../ledger/journals.service';
import { NumberingService } from '../ledger/numbering.service';
import { LegalEntity } from '../legal-entities/legal-entity.entity';
import { SalesBuilder } from '../sales/sales-builder';
import { GstIssue } from '../tax/gst-calculator';
import { GstComputation } from '../tax/gst.service';
import {
  creditNoteGstr1Table,
  creditNoteJournalLines,
  gstCreditNoteDeadline,
} from './receivable-rules';
import {
  ApplyCreditDto,
  CreateCreditNoteDto,
  CreditNoteFieldsDto,
  ListCreditNotesQuery,
  RefundDto,
  UpdateCreditNoteDto,
} from './receivables.dto';
import { CreditNote, CreditNoteLine } from './receivables.entities';
import { GstSupport } from '../gst/gst-support.service';
import { ApplicationView, CreditDocument, ReceivablesService } from './receivables.service';

export type CreditNoteDisplayStatus = 'draft' | 'open' | 'closed' | 'void';

export interface CreditNoteView extends CreditNote {
  lines: CreditNoteLine[];
  customerName: string;
  displayStatus: CreditNoteDisplayStatus;
  journalNo: string | null;
  applications: ApplicationView[];
  issues: GstIssue[];
}

export interface CreditNoteRow extends CreditNote {
  customerName: string;
  displayStatus: CreditNoteDisplayStatus;
}

export interface CreditNotePage {
  items: CreditNoteRow[];
  total: number;
  page: number;
  pageSize: number;
  counts: Record<CreditNoteDisplayStatus | 'all', number>;
}

const STATUS_SQL = `CASE WHEN n.status <> 'posted' THEN n.status
  WHEN n.balance_paise > 0 THEN 'open' ELSE 'closed' END`;

export function creditNoteStatus(note: CreditNote): CreditNoteDisplayStatus {
  if (note.status !== 'posted') return note.status;
  return note.balancePaise > 0 ? 'open' : 'closed';
}

/**
 * Credit notes (Spec 3 §5): a sale turned around — returns, discounts after the sale, price
 * corrections. Usually against an invoice, whose GST treatment and place of supply it keeps;
 * on posting the credit goes onto that invoice, any rest stays open to apply or refund.
 */
@Injectable()
export class CreditNotesService {
  constructor(
    private readonly orgContext: OrgContext,
    private readonly journals: JournalsService,
    private readonly numbering: NumberingService,
    private readonly sales: SalesBuilder,
    private readonly receivables: ReceivablesService,
    private readonly gst: GstSupport,
  ) {}

  list(organisationId: string, query: ListCreditNotesQuery): Promise<CreditNotePage> {
    return this.run(organisationId, async (manager) => {
      const page = query.page ?? 1;
      const pageSize = query.pageSize ?? 50;
      const where = ['n.organisation_id = $1', 'n.entity_id = $2'];
      const params: unknown[] = [organisationId, query.entityId];
      const add = (sql: string, value: unknown) => {
        params.push(value);
        where.push(sql.replaceAll('?', `$${params.length}`));
      };
      if (query.customerId) add('n.customer_id = ?', query.customerId);
      if (query.invoiceId) add('n.invoice_id = ?', query.invoiceId);
      if (query.from) add('n.credit_note_date >= ?::date', query.from);
      if (query.to) add('n.credit_note_date <= ?::date', query.to);
      if (query.search)
        add(
          '(n.credit_note_no ILIKE ? OR n.original_invoice_no ILIKE ? OR c.display_name ILIKE ?)',
          `%${query.search.replace(/[%_\\]/g, '\\$&')}%`,
        );
      const base = `FROM books.credit_notes n JOIN books.contacts c ON c.id = n.customer_id WHERE ${where.join(' AND ')}`;
      const countRows: Array<{ s: CreditNoteDisplayStatus; n: string }> = await manager.query(
        `SELECT ${STATUS_SQL} AS s, count(*) AS n ${base} GROUP BY 1`,
        params,
      );
      const counts = { all: 0, draft: 0, open: 0, closed: 0, void: 0 };
      for (const r of countRows) {
        counts[r.s] = Number(r.n);
        counts.all += Number(r.n);
      }
      const tab = query.status ?? 'all';
      const filter = tab === 'all' ? '' : ` AND ${STATUS_SQL} = '${tab}'`;
      const rows: Array<{ id: string; name: string }> = await manager.query(
        `SELECT n.id, c.display_name AS name ${base}${filter}
          ORDER BY n.credit_note_date DESC, n.credit_note_no DESC NULLS FIRST, n.created_at DESC
          LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`,
        params,
      );
      const notes = rows.length
        ? await manager
            .getRepository(CreditNote)
            .createQueryBuilder('n')
            .where('n.id IN (:...ids)', { ids: rows.map((r) => r.id) })
            .getMany()
        : [];
      const byId = new Map(notes.map((n) => [n.id, n]));
      const items = rows.map((r) => {
        const note = byId.get(r.id)!;
        return { ...note, customerName: r.name, displayStatus: creditNoteStatus(note) };
      });
      return { items, total: counts[tab], page, pageSize, counts };
    });
  }

  get(organisationId: string, id: string): Promise<CreditNoteView> {
    return this.run(organisationId, async (manager) => {
      const note = await this.find(manager, organisationId, id);
      return this.view(manager, note, this.deadlineIssues(note));
    });
  }

  create(organisationId: string, dto: CreateCreditNoteDto, actor: string): Promise<CreditNoteView> {
    return this.run(organisationId, async (manager) => {
      const problems: string[] = [];
      if (!dto.customerId && !dto.invoiceId) problems.push('Choose a customer or an invoice');
      if (!dto.creditNoteDate) problems.push('Enter the credit note date');
      if (!dto.reason) problems.push('Choose a reason');
      if (problems.length) throw new BusinessRulesException('credit_note.invalid', problems);
      await assertRupeeParty(
        manager,
        organisationId,
        { contactId: dto.customerId, invoiceId: dto.invoiceId },
        'credit notes',
      );
      const entity = await manager.findOne(LegalEntity, {
        where: { id: dto.entityId, organisationId },
      });
      if (!entity) throw new NotFoundException(`Legal entity ${dto.entityId} not found`);
      const note = manager.create(CreditNote, {
        organisationId,
        entityId: entity.id,
        status: 'draft',
        currency: 'INR',
        reverseCharge: false,
        appliedPaise: 0,
        refundedPaise: 0,
        createdBy: actor,
      });
      const { lines, issues } = await this.build(manager, note, dto, true);
      const saved = await this.save(manager, note, lines);
      if (dto.post) return this.view(manager, await this.postIn(manager, saved, actor), []);
      return this.view(manager, saved, issues);
    });
  }

  update(organisationId: string, id: string, dto: UpdateCreditNoteDto): Promise<CreditNoteView> {
    return this.run(organisationId, async (manager) => {
      const note = await this.find(manager, organisationId, id, true);
      this.assertDraft(note);
      if (note.version !== dto.version)
        throw new ConflictException(`Credit note ${id} was changed by someone else; reload it`);
      const current = await this.lines(manager, note);
      const merged: CreditNoteFieldsDto = {
        ...dto,
        lines:
          dto.lines ??
          (dto.invoiceId !== undefined && dto.invoiceId !== note.invoiceId
            ? undefined
            : current.map(lineToDto)),
      };
      const { lines, issues } = await this.build(manager, note, merged, false);
      return this.view(manager, await this.save(manager, note, lines), issues);
    });
  }

  remove(organisationId: string, id: string): Promise<void> {
    return this.run(organisationId, async (manager) => {
      const note = await this.find(manager, organisationId, id, true);
      if (note.status !== 'draft')
        throw new BusinessRuleException(
          'credit_note.not_draft',
          'Only drafts can be deleted; void a posted credit note instead',
        );
      await manager.delete(CreditNote, { id, organisationId });
    });
  }

  post(organisationId: string, id: string, actor: string): Promise<CreditNoteView> {
    return this.run(organisationId, async (manager) => {
      const note = await this.find(manager, organisationId, id, true);
      return this.view(manager, await this.postIn(manager, note, actor), []);
    });
  }

  apply(
    organisationId: string,
    id: string,
    dto: ApplyCreditDto,
    actor: string,
  ): Promise<CreditNoteView> {
    return this.withSource(organisationId, id, (manager, source) =>
      this.receivables.apply(manager, source, dto.allocations, dto.date, actor),
    );
  }

  refund(
    organisationId: string,
    id: string,
    dto: RefundDto,
    actor: string,
  ): Promise<CreditNoteView> {
    return this.withSource(organisationId, id, (manager, source) =>
      this.receivables.refund(manager, source, dto, actor),
    );
  }

  void(organisationId: string, id: string, reason: string, actor: string): Promise<CreditNoteView> {
    return this.withSource(organisationId, id, async (manager, source) => {
      if (source.doc.status !== 'posted')
        throw new BusinessRuleException(
          'credit_note.not_posted',
          `This credit note is ${source.doc.status}`,
        );
      const doc = source.doc as CreditNote;
      await this.gst.assertSalesOpen(
        manager,
        organisationId,
        doc.gstRegistrationId,
        doc.creditNoteDate,
        `credit note ${doc.creditNoteNo}`,
      );
      await this.gst.assertNoLiveEDocuments(manager, organisationId, 'credit_note', doc.id);
      await this.receivables.voidSource(manager, source, reason, actor);
      Object.assign(source.doc, {
        status: 'void',
        appliedPaise: 0,
        refundedPaise: 0,
        balancePaise: 0,
        voidedAt: new Date(),
        voidedBy: actor,
        voidReason: reason,
      });
      await manager.save(source.doc);
    });
  }

  // ---------- internals ----------

  private async build(
    manager: EntityManager,
    note: CreditNote,
    dto: CreditNoteFieldsDto,
    isNew: boolean,
  ): Promise<{ lines: CreditNoteLine[]; issues: GstIssue[]; gst: GstComputation }> {
    const org = note.organisationId;
    const date = dto.creditNoteDate ?? note.creditNoteDate;
    const reason = dto.reason ?? note.reason;
    const invoiceId = dto.invoiceId !== undefined ? dto.invoiceId : note.invoiceId;
    const problems: string[] = [];
    let invoice: Invoice | null = null;
    if (invoiceId) {
      invoice = await manager.findOne(Invoice, { where: { id: invoiceId, organisationId: org } });
      if (!invoice || invoice.entityId !== note.entityId)
        throw new BusinessRuleException('credit_note.invoice', 'Invoice not found in this company');
      if (invoice.status !== 'posted')
        problems.push(
          `A credit note needs a posted invoice; ${invoice.invoiceNo ?? 'this one'} is ${invoice.status}`,
        );
      if (dto.customerId && dto.customerId !== invoice.customerId)
        problems.push('The customer must be the invoice’s customer');
      if (date < invoice.invoiceDate) problems.push('The credit note is dated before the invoice');
    }
    const customerId = invoice?.customerId ?? dto.customerId ?? note.customerId;
    let lineInputs = dto.lines;
    if (!lineInputs && invoice)
      lineInputs = (await this.invoiceLines(manager, invoice)).map(invoiceLineToDto);

    const built = await this.sales.build(manager, {
      organisationId: org,
      entityId: note.entityId,
      customerId,
      gstRegistrationId:
        invoice?.gstRegistrationId ?? dto.gstRegistrationId ?? note.gstRegistrationId ?? null,
      date,
      customerChanged: isNew || customerId !== note.customerId,
      current: {
        gstTreatment: note.gstTreatment ?? null,
        placeOfSupply: note.placeOfSupply ?? null,
      },
      gstTreatment: invoice?.gstTreatment ?? dto.gstTreatment,
      placeOfSupply: invoice?.placeOfSupply ?? dto.placeOfSupply,
      reverseCharge: invoice?.reverseCharge ?? false,
      overallDiscountPaise:
        dto.overallDiscountPaise ?? (isNew ? 0 : (note.overallDiscountPaise ?? 0)),
      lines: lineInputs ?? [],
      defaultAccountKey: reason === 'sales_return' ? 'sales_returns' : 'sales_revenue',
      useItemAccount: reason !== 'sales_return',
      allowInactive: true,
      errorCode: 'credit_note.invalid',
      docLabel: 'credit note',
      problems,
    });
    const { gst } = built;
    const t = gst.totals;
    Object.assign(note, {
      customerId: built.customer.id,
      invoiceId: invoice?.id ?? null,
      gstRegistrationId: built.registration.id,
      creditNoteDate: date,
      reason,
      referenceNo: dto.referenceNo !== undefined ? dto.referenceNo : (note.referenceNo ?? null),
      gstTreatment: built.treatment,
      placeOfSupply: gst.placeOfSupply,
      customerGstin: invoice?.customerGstin ?? built.customer.gstin,
      reverseCharge: invoice?.reverseCharge ?? false,
      supplyType: gst.supplyType,
      gstr1Table: creditNoteGstr1Table(invoice?.gstr1Table ?? gst.gstr1Table),
      originalInvoiceNo: invoice?.invoiceNo ?? null,
      originalInvoiceDate: invoice?.invoiceDate ?? null,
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
      balancePaise: note.status === 'posted' ? note.balancePaise : t.totalPaise,
      einvoiceRequired: gst.einvoiceRequired,
      notes: dto.notes !== undefined ? dto.notes : (note.notes ?? null),
    });
    const lines = built.lines.map((l) =>
      manager.create(CreditNoteLine, { ...l, organisationId: org }),
    );
    const issues = [...gst.issues, ...this.deadlineIssues(note)];
    if (!invoice && built.treatment === 'b2b')
      issues.push({
        level: 'warning',
        code: 'credit_note.no_invoice',
        message:
          'GSTR-1 reports a credit note to a registered customer against the original invoice; pick the invoice if there is one',
      });
    return { lines, issues, gst };
  }

  private deadlineIssues(note: CreditNote): GstIssue[] {
    if (!note.originalInvoiceDate || note.status === 'void') return [];
    const tax = note.cgstPaise + note.sgstPaise + note.igstPaise + note.cessPaise;
    const deadline = gstCreditNoteDeadline(note.originalInvoiceDate);
    if (tax > 0 && note.creditNoteDate > deadline)
      return [
        {
          level: 'warning',
          code: 'credit_note.gst_deadline',
          message: `Output GST can be reduced only by credit notes issued by ${deadline} for this invoice (CGST s.34); check with the CA`,
        },
      ];
    return [];
  }

  private async postIn(
    manager: EntityManager,
    note: CreditNote,
    actor: string,
  ): Promise<CreditNote> {
    this.assertDraft(note);
    const org = note.organisationId;
    await this.gst.assertSalesOpen(
      manager,
      org,
      note.gstRegistrationId,
      note.creditNoteDate,
      'a credit note',
    );
    const current = await this.lines(manager, note);
    const { lines, gst } = await this.build(
      manager,
      note,
      { lines: current.map(lineToDto) },
      false,
    );
    const errors = gst.issues.filter((i) => i.level === 'error');
    if (errors.length)
      throw new BusinessRulesException(
        'credit_note.gst',
        errors.map((e) => (e.line ? `Line ${e.line}: ${e.message}` : e.message)),
      );
    if (note.totalPaise <= 0)
      throw new BusinessRuleException('credit_note.zero', 'A credit note needs a total above zero');

    let invoice: Invoice | null = null;
    if (note.invoiceId) {
      invoice = await manager
        .getRepository(Invoice)
        .createQueryBuilder('i')
        .setLock('pessimistic_write')
        .where('i.id = :id AND i.organisationId = :org', { id: note.invoiceId, org })
        .getOne();
      const [{ credited }] = await manager.query(
        `SELECT COALESCE(sum(total_paise), 0) AS credited FROM books.credit_notes
          WHERE organisation_id = $1 AND invoice_id = $2 AND status = 'posted'`,
        [org, note.invoiceId],
      );
      const after = Number(credited) + note.totalPaise;
      if (after > invoice!.totalPaise)
        throw new BusinessRuleException(
          'credit_note.over_invoice',
          `Credit notes would total ₹${(after / 100).toFixed(2)}, more than ${invoice!.invoiceNo} (₹${(invoice!.totalPaise / 100).toFixed(2)})`,
        );
    }

    const entity = await manager.findOneOrFail(LegalEntity, {
      where: { id: note.entityId, organisationId: org },
    });
    await this.numbering.seedDefaults(manager, org, note.entityId);
    const creditNoteNo = await this.numbering.allocate(
      manager,
      org,
      note.entityId,
      'credit_note',
      note.creditNoteDate,
      entity.fyStartMonth,
    );
    const customer = await this.receivables.customer(manager, org, note.entityId, note.customerId);
    const receivable = invoice
      ? await this.receivables.openItemAccount(manager, invoice.journalId!, 'invoice', invoice.id)
      : await this.sales.receivableFor(manager, customer);
    const applied = invoice ? Math.min(note.totalPaise, invoice.balancePaise) : 0;
    const taxAccount = new Map(gst.accounts.map((a) => [a.systemKey, a.accountId]));
    const journal = await this.journals.postNew(
      manager,
      org,
      {
        entityId: note.entityId,
        journalDate: note.creditNoteDate,
        narration: `Credit note ${creditNoteNo} to ${customer.displayName}${invoice ? ` against ${invoice.invoiceNo}` : ''}`,
        referenceNo: creditNoteNo,
        type: JournalType.Sales,
        sourceKind: JournalSource.CreditNote,
        sourceId: note.id,
        lines: creditNoteJournalLines({
          creditNoteId: note.id,
          customerId: customer.id,
          gstRegistrationId: note.gstRegistrationId,
          receivableAccountId: receivable,
          totalPaise: note.totalPaise,
          appliedToInvoice: applied > 0 ? { invoiceId: invoice!.id, amountPaise: applied } : null,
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
        }),
      },
      actor,
      {},
    );
    Object.assign(note, {
      status: 'posted',
      creditNoteNo,
      journalId: journal.id,
      appliedPaise: applied,
      refundedPaise: 0,
      balancePaise: note.totalPaise - applied,
      postedAt: new Date(),
      postedBy: actor,
    });
    const saved = await this.save(manager, note, lines, true);
    if (applied > 0)
      await this.receivables.recordInline(
        manager,
        { kind: 'credit_note', doc: saved },
        [{ invoiceId: invoice!.id, amountPaise: applied }],
        note.creditNoteDate,
        actor,
      );
    return saved;
  }

  private withSource(
    organisationId: string,
    id: string,
    work: (manager: EntityManager, source: CreditDocument) => Promise<void>,
  ): Promise<CreditNoteView> {
    return this.run(organisationId, async (manager) => {
      const note = await this.find(manager, organisationId, id, true);
      await work(manager, { kind: 'credit_note', doc: note });
      return this.view(manager, await this.find(manager, organisationId, id), []);
    });
  }

  private async save(
    manager: EntityManager,
    note: CreditNote,
    lines: CreditNoteLine[],
    keepLines = false,
  ): Promise<CreditNote> {
    const saved = await manager.save(note);
    if (!keepLines) {
      await manager.delete(CreditNoteLine, {
        creditNoteId: saved.id,
        organisationId: saved.organisationId,
      });
      await manager.save(
        lines.map((l) =>
          manager.create(CreditNoteLine, { ...l, id: undefined, creditNoteId: saved.id }),
        ),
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
    note: CreditNote,
    issues: GstIssue[],
  ): Promise<CreditNoteView> {
    const [row] = await manager.query(`SELECT display_name FROM books.contacts WHERE id = $1`, [
      note.customerId,
    ]);
    const journal = note.journalId
      ? await manager.findOne(Journal, {
          where: { id: note.journalId, organisationId: note.organisationId },
        })
      : null;
    const apps = note.creditNoteNo
      ? await this.receivables.applicationsOf(manager, { kind: 'credit_note', doc: note })
      : [];
    return {
      ...note,
      lines: await this.lines(manager, note),
      customerName: row?.display_name ?? '',
      displayStatus: creditNoteStatus(note),
      journalNo: journal?.journalNo ?? null,
      applications: await this.receivables.views(manager, apps),
      issues,
    };
  }

  private lines(manager: EntityManager, note: CreditNote): Promise<CreditNoteLine[]> {
    return manager.find(CreditNoteLine, {
      where: { creditNoteId: note.id, organisationId: note.organisationId },
      order: { lineNo: 'ASC' },
    });
  }

  private invoiceLines(manager: EntityManager, invoice: Invoice): Promise<InvoiceLine[]> {
    return manager.find(InvoiceLine, {
      where: { invoiceId: invoice.id, organisationId: invoice.organisationId },
      order: { lineNo: 'ASC' },
    });
  }

  private assertDraft(note: CreditNote): void {
    if (note.status !== 'draft')
      throw new BusinessRuleException(
        'credit_note.not_draft',
        `This credit note is ${note.status}; posted credit notes cannot be changed`,
      );
  }

  private async find(
    manager: EntityManager,
    organisationId: string,
    id: string,
    lock = false,
  ): Promise<CreditNote> {
    const qb = manager
      .getRepository(CreditNote)
      .createQueryBuilder('n')
      .where('n.id = :id AND n.organisationId = :organisationId', { id, organisationId });
    if (lock) qb.setLock('pessimistic_write');
    const note = await qb.getOne();
    if (!note) throw new NotFoundException(`Credit note ${id} not found`);
    return note;
  }

  private run<T>(organisationId: string, work: (manager: EntityManager) => Promise<T>): Promise<T> {
    return this.orgContext.run(organisationId, work).catch((error) => {
      throw mapLedgerError(error);
    });
  }
}

/** Lines of the original invoice as credit note lines (account left to the reason's default). */
function invoiceLineToDto(line: InvoiceLine): InvoiceLineDto {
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
  };
}

function lineToDto(line: CreditNoteLine): InvoiceLineDto {
  return { ...invoiceLineToDto(line as unknown as InvoiceLine), accountId: line.accountId };
}
