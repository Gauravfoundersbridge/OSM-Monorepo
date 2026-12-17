import { Injectable, NotFoundException } from '@nestjs/common';
import { EntityManager, In } from 'typeorm';
import { BusinessRuleException } from '../common/books-errors';
import { OrgContext } from '../common/org-context.service';
import { Contact } from '../contacts/contacts.entities';
import { Invoice, InvoiceLine } from '../invoices/invoice.entities';
import { CreditNote, CreditNoteLine } from '../receivables/receivables.entities';
import { GstRegistration, TaxRate } from '../tax/tax.entities';
import { TaxKind } from '../tax/gst-calculator';
import { EInvoice, EwayBill, GstReturn } from './gst-compliance.entities';
import { Gstr1Document } from './gstr1-rules';

/** Lookups shared by the GST services (B6). */
@Injectable()
export class GstSupport {
  constructor(private readonly orgContext: OrgContext) {}

  run<T>(organisationId: string, work: (manager: EntityManager) => Promise<T>): Promise<T> {
    return this.orgContext.run(organisationId, work);
  }

  async registration(
    manager: EntityManager,
    organisationId: string,
    id: string,
  ): Promise<GstRegistration> {
    const reg = await manager.findOne(GstRegistration, { where: { id, organisationId } });
    if (!reg) throw new NotFoundException(`GST registration ${id} not found`);
    return reg;
  }

  /** Tax rate code → kind (gst, exempt, nil rated, non-GST) for an entity. */
  async taxKinds(
    manager: EntityManager,
    organisationId: string,
    entityId: string,
  ): Promise<Map<string, TaxKind>> {
    const rates = await manager.find(TaxRate, { where: { organisationId, entityId } });
    return new Map(rates.map((r) => [r.code, r.kind]));
  }

  /**
   * Refuses a change to a sales document dated in a month whose GSTR-1 was filed for the
   * document's GSTIN (Spec 3 §8.1: filing locks the period's sales documents).
   */
  async assertSalesOpen(
    manager: EntityManager,
    organisationId: string,
    gstRegistrationId: string,
    date: string,
    what: string,
  ): Promise<void> {
    const filed = await manager
      .getRepository(GstReturn)
      .createQueryBuilder('r')
      .where('r.organisationId = :organisationId AND r.gstRegistrationId = :gstRegistrationId', {
        organisationId,
        gstRegistrationId,
      })
      .andWhere(`r.returnType = 'gstr1' AND r.status = 'filed'`)
      .andWhere('r.periodFrom <= :date AND r.periodTo >= :date', { date })
      .getOne();
    if (filed)
      throw new BusinessRuleException(
        'gst.period_filed',
        `GSTR-1 for ${filed.period} was filed (ARN ${filed.arn}); ${what} dated ${date} cannot change. Correct it with a credit note in an open month.`,
      );
  }

  /**
   * A document with a live IRN or e-way bill cannot be voided in Books alone: the IRN is
   * cancelled first (within 24 hours), otherwise the correction is a credit note.
   */
  async assertNoLiveEDocuments(
    manager: EntityManager,
    organisationId: string,
    kind: 'invoice' | 'credit_note',
    id: string,
  ): Promise<void> {
    const irn = await manager.findOne(EInvoice, {
      where: { organisationId, documentKind: kind, documentId: id, status: 'generated' },
    });
    if (irn)
      throw new BusinessRuleException(
        'gst.irn_active',
        'This document has an IRN: cancel the IRN first (allowed for 24 hours), or issue a credit note',
      );
    if (kind === 'invoice') {
      const ewb = await manager.findOne(EwayBill, {
        where: { organisationId, documentKind: 'invoice', documentId: id, status: 'active' },
      });
      if (ewb)
        throw new BusinessRuleException(
          'gst.ewb_active',
          `E-way bill ${ewb.ewbNo} is active for this invoice: cancel it first`,
        );
    }
  }

  /** A B2B invoice above the e-invoice threshold is not sent before its IRN (Spec 3 §5). */
  async assertIrnBeforeSend(
    manager: EntityManager,
    organisationId: string,
    invoiceId: string,
  ): Promise<void> {
    const invoice = await manager.findOne(Invoice, { where: { id: invoiceId, organisationId } });
    if (!invoice?.einvoiceRequired || invoice.status !== 'posted') return;
    const irn = await manager.findOne(EInvoice, {
      where: {
        organisationId,
        documentKind: 'invoice',
        documentId: invoiceId,
        status: 'generated',
      },
    });
    if (!irn)
      throw new BusinessRuleException(
        'gst.irn_required',
        `${invoice.invoiceNo} needs an e-invoice (IRN) before it is sent: generate or record it under GST → E-invoices`,
      );
  }

  /** Numbered invoices and credit notes of a GSTIN between two dates, as GSTR-1 reads them. */
  async salesDocuments(
    manager: EntityManager,
    organisationId: string,
    registration: GstRegistration,
    from: string,
    to: string,
  ): Promise<Gstr1Document[]> {
    const kinds = await this.taxKinds(manager, organisationId, registration.entityId);
    const invoices = await manager
      .getRepository(Invoice)
      .createQueryBuilder('i')
      .where('i.organisationId = :organisationId AND i.gstRegistrationId = :reg', {
        organisationId,
        reg: registration.id,
      })
      .andWhere('i.invoiceNo IS NOT NULL AND i.invoiceDate BETWEEN :from AND :to', { from, to })
      // Opening balances (B7) are balances brought forward, not supplies of the period.
      .andWhere("i.source <> 'opening'")
      .orderBy('i.invoiceDate')
      .addOrderBy('i.invoiceNo')
      .getMany();
    const credits = await manager
      .getRepository(CreditNote)
      .createQueryBuilder('c')
      .where('c.organisationId = :organisationId AND c.gstRegistrationId = :reg', {
        organisationId,
        reg: registration.id,
      })
      .andWhere('c.creditNoteNo IS NOT NULL AND c.creditNoteDate BETWEEN :from AND :to', {
        from,
        to,
      })
      .orderBy('c.creditNoteDate')
      .addOrderBy('c.creditNoteNo')
      .getMany();
    const invoiceLines = invoices.length
      ? await manager.find(InvoiceLine, {
          where: { organisationId, invoiceId: In(invoices.map((i) => i.id)) },
          order: { lineNo: 'ASC' },
        })
      : [];
    const creditLines = credits.length
      ? await manager.find(CreditNoteLine, {
          where: { organisationId, creditNoteId: In(credits.map((c) => c.id)) },
          order: { lineNo: 'ASC' },
        })
      : [];
    const contactIds = [
      ...new Set([...invoices.map((i) => i.customerId), ...credits.map((c) => c.customerId)]),
    ];
    const contacts = contactIds.length
      ? await manager.find(Contact, { where: { organisationId, id: In(contactIds) } })
      : [];
    const name = new Map(contacts.map((c) => [c.id, c.companyName || c.displayName]));
    const originalIds = credits.map((c) => c.invoiceId).filter((x): x is string => !!x);
    const originals = originalIds.length
      ? await manager.find(Invoice, { where: { organisationId, id: In(originalIds) } })
      : [];
    const original = new Map(originals.map((o) => [o.id, o]));

    type AnyLine = InvoiceLine | CreditNoteLine;
    const line = (l: AnyLine) => ({
      hsnSac: l.hsnSac,
      description: l.description,
      isService: l.isService,
      quantity: l.quantity,
      unit: l.unit,
      kind: kinds.get(l.taxCode) ?? 'gst',
      rateBp: l.rateBp,
      taxablePaise: l.taxablePaise,
      igstPaise: l.igstPaise,
      cgstPaise: l.cgstPaise,
      sgstPaise: l.sgstPaise,
      cessPaise: l.cessPaise,
    });
    const docs: Gstr1Document[] = invoices.map((i) => ({
      id: i.id,
      kind: 'invoice',
      number: i.invoiceNo!,
      date: i.invoiceDate,
      status: i.status === 'void' ? 'void' : 'posted',
      treatment: i.gstTreatment,
      reverseCharge: i.reverseCharge,
      placeOfSupply: i.placeOfSupply,
      counterpartyGstin: i.customerGstin,
      counterpartyName: name.get(i.customerId) ?? '',
      supplyType: i.supplyType ?? (i.placeOfSupply === registration.stateCode ? 'intra' : 'inter'),
      gstr1Table: i.gstr1Table,
      totalPaise: i.totalPaise,
      lines: invoiceLines.filter((l) => l.invoiceId === i.id).map(line),
    }));
    for (const c of credits) {
      const o = c.invoiceId ? original.get(c.invoiceId) : undefined;
      docs.push({
        id: c.id,
        kind: 'credit_note',
        number: c.creditNoteNo!,
        date: c.creditNoteDate,
        status: c.status === 'void' ? 'void' : 'posted',
        treatment: c.gstTreatment,
        reverseCharge: c.reverseCharge,
        placeOfSupply: c.placeOfSupply,
        counterpartyGstin: c.customerGstin,
        counterpartyName: name.get(c.customerId) ?? '',
        supplyType:
          c.supplyType ?? (c.placeOfSupply === registration.stateCode ? 'intra' : 'inter'),
        gstr1Table: c.gstr1Table,
        totalPaise: c.totalPaise,
        original: o
          ? { number: o.invoiceNo ?? '', date: o.invoiceDate, gstr1Table: o.gstr1Table }
          : c.originalInvoiceNo
            ? {
                number: c.originalInvoiceNo,
                date: c.originalInvoiceDate ?? c.creditNoteDate,
                gstr1Table: null,
              }
            : null,
        lines: creditLines.filter((l) => l.creditNoteId === c.id).map(line),
      });
    }
    return docs;
  }
}
