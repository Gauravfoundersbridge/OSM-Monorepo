import { EInvoice } from '../gst/gst-compliance.entities';
import { Injectable, NotFoundException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { OrgContext } from '../common/org-context.service';
import { Address, Contact } from '../contacts/contacts.entities';
import { Invoice, InvoiceLine } from '../invoices/invoice.entities';
import { LegalEntity } from '../legal-entities/legal-entity.entity';
import { CreditNote, CreditNoteLine, PaymentReceived } from '../receivables/receivables.entities';
import { CHALLAN_TYPES } from '../sales/sales-document-rules';
import { SalesDocument, SalesDocumentLine } from '../sales/sales-documents.entities';
import { GstTreatment } from '../tax/gst-calculator';
import { GstRegistration } from '../tax/tax.entities';
import {
  documentPdf,
  formatDateIn,
  PrintDocument,
  PrintLine,
  PrintParty,
  receiptPdf,
  stateLabel,
} from './pdf-layouts';
import { PdfService } from './pdf.service';

export type PrintableKind =
  | 'invoice'
  | 'credit_note'
  | 'estimate'
  | 'sales_order'
  | 'challan'
  | 'payment_receipt'
  /** Estimate, sales order or challan: whichever the document is. */
  | 'sales_document';

export interface PrintedFile {
  bytes: Buffer;
  fileName: string;
  documentNo: string;
}

const CHALLAN_PURPOSE: Record<(typeof CHALLAN_TYPES)[number], string> = {
  supply_on_approval: 'supply on approval',
  job_work: 'job work',
  stock_transfer: 'transfer to our own branch',
  exhibition: 'an exhibition or fair',
  supply_of_liquid_gas: 'supply of liquid gas (quantity not known at removal)',
  other: 'purposes other than sale',
};

const MODE_WORDS: Record<string, string> = {
  bank_transfer: 'Bank transfer',
  upi: 'UPI',
  cheque: 'Cheque',
  cash: 'Cash',
  card: 'Card',
  gateway: 'Payment gateway',
  other: 'Other',
};

/** Makes the PDF of a Books document (B3e). Everything comes from the saved document. */
@Injectable()
export class PrintService {
  constructor(
    private readonly orgContext: OrgContext,
    private readonly pdf: PdfService,
  ) {}

  print(organisationId: string, kind: PrintableKind, id: string): Promise<PrintedFile> {
    return this.orgContext.run(organisationId, async (manager) => {
      const { definition, documentNo } = await this.definition(manager, organisationId, kind, id);
      return {
        bytes: await this.pdf.render(definition),
        fileName: `${documentNo.replace(/[^A-Za-z0-9-]+/g, '-')}.pdf`,
        documentNo,
      };
    });
  }

  /** The document definition (used by sending to attach the same PDF). */
  async definition(
    manager: EntityManager,
    org: string,
    kind: PrintableKind,
    id: string,
  ): Promise<{ definition: Record<string, unknown>; documentNo: string }> {
    switch (kind) {
      case 'invoice':
        return this.invoice(manager, org, id);
      case 'credit_note':
        return this.creditNote(manager, org, id);
      case 'payment_receipt':
        return this.receipt(manager, org, id);
      default:
        return this.salesDocument(manager, org, kind, id);
    }
  }

  // ---------- one per kind ----------

  private async invoice(manager: EntityManager, org: string, id: string) {
    const inv = await manager.findOne(Invoice, { where: { id, organisationId: org } });
    if (!inv) throw new NotFoundException(`Invoice ${id} not found`);
    const lines = await manager.find(InvoiceLine, {
      where: { invoiceId: id, organisationId: org },
      order: { lineNo: 'ASC' },
    });
    const { seller, buyer } = await this.parties(
      manager,
      org,
      inv.entityId,
      inv.gstRegistrationId,
      inv.customerId,
      inv.billingAddress,
    );
    const number = inv.invoiceNo ?? 'DRAFT';
    const paid = inv.status === 'posted' ? inv.totalPaise - inv.balancePaise : 0;
    const doc: PrintDocument = {
      title: 'TAX INVOICE',
      number,
      date: inv.invoiceDate,
      facts: [
        ['Due date', formatDateIn(inv.dueDate)],
        ['Terms', inv.paymentTermsDays ? `Net ${inv.paymentTermsDays}` : 'Due on receipt'],
        ...(inv.referenceNo ? ([['Reference', inv.referenceNo]] as Array<[string, string]>) : []),
      ],
      seller,
      buyer: { ...buyer, gstin: inv.customerGstin ?? buyer.gstin },
      shipTo: differentShipTo(inv.billingAddress, inv.shippingAddress),
      placeOfSupply: stateLabel(inv.placeOfSupply),
      reverseCharge: inv.reverseCharge,
      lines: lines.map(printLine),
      totals: {
        ...totalsOf(inv),
        after:
          inv.status === 'posted'
            ? [
                ...(paid ? ([['Payments and credits', -paid]] as Array<[string, number]>) : []),
                ['Balance due', inv.balancePaise],
              ]
            : [],
      },
      notes: inv.customerNotes,
      terms: inv.terms,
      footnote: treatmentNote(inv.gstTreatment),
      watermark: inv.status === 'draft' ? 'DRAFT' : inv.status === 'void' ? 'VOID' : null,
      einvoice: await this.einvoice(manager, org, 'invoice', inv.id),
    };
    return { definition: documentPdf(doc), documentNo: number };
  }

  private async einvoice(
    manager: EntityManager,
    org: string,
    kind: 'invoice' | 'credit_note',
    id: string,
  ): Promise<PrintDocument['einvoice']> {
    const e = await manager.findOne(EInvoice, {
      where: { organisationId: org, documentKind: kind, documentId: id, status: 'generated' },
    });
    if (!e?.irn || !e.ackNo || !e.ackDate) return null;
    const at = new Date(e.ackDate.getTime() + 5.5 * 3600 * 1000).toISOString();
    return {
      irn: e.irn,
      ackNo: e.ackNo,
      ackDate: `${formatDateIn(at.slice(0, 10))} ${at.slice(11, 16)}`,
      signedQr: e.signedQr,
      test: e.source === 'test',
    };
  }

  private async creditNote(manager: EntityManager, org: string, id: string) {
    const cn = await manager.findOne(CreditNote, { where: { id, organisationId: org } });
    if (!cn) throw new NotFoundException(`Credit note ${id} not found`);
    const lines = await manager.find(CreditNoteLine, {
      where: { creditNoteId: id, organisationId: org },
      order: { lineNo: 'ASC' },
    });
    const { seller, buyer } = await this.parties(
      manager,
      org,
      cn.entityId,
      cn.gstRegistrationId,
      cn.customerId,
      null,
    );
    const number = cn.creditNoteNo ?? 'DRAFT';
    const doc: PrintDocument = {
      title: 'CREDIT NOTE',
      number,
      date: cn.creditNoteDate,
      facts: [
        ...(cn.originalInvoiceNo
          ? ([
              ['Against invoice', cn.originalInvoiceNo],
              ['Invoice date', formatDateIn(cn.originalInvoiceDate)],
            ] as Array<[string, string]>)
          : []),
        ['Reason', cn.reason.replace(/_/g, ' ')],
      ],
      seller,
      buyer: { ...buyer, gstin: cn.customerGstin ?? buyer.gstin },
      placeOfSupply: stateLabel(cn.placeOfSupply),
      reverseCharge: cn.reverseCharge,
      lines: lines.map(printLine),
      totals: {
        ...totalsOf(cn),
        after: cn.status === 'posted' ? [['Credit remaining', cn.balancePaise]] : [],
      },
      notes: cn.notes,
      watermark: cn.status === 'draft' ? 'DRAFT' : cn.status === 'void' ? 'VOID' : null,
      einvoice: await this.einvoice(manager, org, 'credit_note', cn.id),
    };
    return { definition: documentPdf(doc), documentNo: number };
  }

  private async salesDocument(
    manager: EntityManager,
    org: string,
    kind: PrintableKind,
    id: string,
  ) {
    const d = await manager.findOne(SalesDocument, { where: { id, organisationId: org } });
    if (!d || (kind !== 'sales_document' && d.kind !== kind))
      throw new NotFoundException(`Document ${id} not found`);
    const lines = await manager.find(SalesDocumentLine, {
      where: { documentId: id, organisationId: org },
      order: { lineNo: 'ASC' },
    });
    const { seller, buyer } = await this.parties(
      manager,
      org,
      d.entityId,
      d.gstRegistrationId,
      d.customerId,
      d.billingAddress,
    );
    const number = d.documentNo ?? 'DRAFT';
    const facts: Array<[string, string]> = [];
    if (d.kind === 'estimate' && d.expiryDate)
      facts.push(['Valid until', formatDateIn(d.expiryDate)]);
    if (d.kind === 'sales_order' && d.expectedDate)
      facts.push(['Expected shipment', formatDateIn(d.expectedDate)]);
    if (d.kind === 'challan' && d.expectedDate)
      facts.push(['Expected return', formatDateIn(d.expectedDate)]);
    if (d.referenceNo)
      facts.push([d.kind === 'sales_order' ? 'Customer PO' : 'Reference', d.referenceNo]);
    const doc: PrintDocument = {
      title:
        d.kind === 'estimate'
          ? 'ESTIMATE'
          : d.kind === 'sales_order'
            ? 'SALES ORDER'
            : 'DELIVERY CHALLAN',
      number,
      date: d.documentDate,
      facts,
      seller,
      buyer: { ...buyer, gstin: d.customerGstin ?? buyer.gstin },
      shipTo: differentShipTo(d.billingAddress, d.shippingAddress),
      placeOfSupply: stateLabel(d.placeOfSupply),
      reverseCharge: false,
      lines: lines.map(printLine),
      totals: totalsOf(d),
      notes: d.customerNotes,
      terms: d.terms,
      footnote:
        d.kind === 'challan' && d.challanType
          ? `Delivery challan under CGST Rule 55 for ${CHALLAN_PURPOSE[d.challanType]}. This is not a tax invoice; tax is shown for information.`
          : d.kind === 'estimate'
            ? 'This is an estimate, not a tax invoice.'
            : null,
      watermark:
        d.status === 'draft'
          ? 'DRAFT'
          : ['cancelled', 'declined'].includes(d.status)
            ? d.status.toUpperCase()
            : null,
    };
    return { definition: documentPdf(doc), documentNo: number };
  }

  private async receipt(manager: EntityManager, org: string, id: string) {
    const p = await manager.findOne(PaymentReceived, { where: { id, organisationId: org } });
    if (!p) throw new NotFoundException(`Payment ${id} not found`);
    const { seller, buyer } = await this.parties(
      manager,
      org,
      p.entityId,
      null,
      p.customerId,
      null,
    );
    const apps: Array<{ invoice_no: string; invoice_date: string; amount: string }> =
      await manager.query(
        `SELECT i.invoice_no, i.invoice_date::text AS invoice_date, sum(a.amount_paise) AS amount
         FROM books.receivable_applications a JOIN books.invoices i ON i.id = a.invoice_id
        WHERE a.payment_id = $1 AND a.status = 'active' AND a.target_kind = 'invoice'
        GROUP BY i.invoice_no, i.invoice_date ORDER BY i.invoice_date`,
        [p.id],
      );
    return {
      definition: receiptPdf({
        seller,
        buyer,
        number: p.paymentNo,
        date: p.paymentDate,
        mode: MODE_WORDS[p.mode] ?? p.mode,
        reference: p.referenceNo ?? p.chequeNo,
        amountPaise: p.amountPaise,
        tdsPaise: p.tdsPaise,
        bankChargesPaise: p.bankChargesPaise,
        applied: apps.map((a) => ({
          invoiceNo: a.invoice_no,
          invoiceDate: a.invoice_date,
          amountPaise: Number(a.amount),
        })),
        unusedPaise: p.unappliedPaise,
        watermark: p.status === 'void' ? 'VOID' : null,
      }),
      documentNo: p.paymentNo,
    };
  }

  // ---------- shared ----------

  /** Seller from the company and the GSTIN used; buyer from the customer and the bill-to. */
  async parties(
    manager: EntityManager,
    org: string,
    entityId: string,
    registrationId: string | null,
    customerId: string,
    billTo: Address | null,
  ): Promise<{ seller: PrintParty; buyer: PrintParty }> {
    const entity = await manager.findOneOrFail(LegalEntity, {
      where: { id: entityId, organisationId: org },
    });
    const registration = registrationId
      ? await manager.findOne(GstRegistration, {
          where: { id: registrationId, organisationId: org },
        })
      : await manager.findOne(GstRegistration, {
          where: { entityId, organisationId: org, isPrimary: true },
        });
    const customer = await manager.findOneOrFail(Contact, {
      where: { id: customerId, organisationId: org },
    });
    return {
      seller: {
        name: entity.name,
        legalName: entity.legalName,
        gstin: registration?.gstin ?? null,
        pan: entity.pan,
        address: registration?.address ?? null,
        stateCode: registration?.stateCode ?? entity.stateCode,
      },
      buyer: {
        name: customer.displayName,
        legalName: customer.companyName,
        gstin: customer.gstin,
        address: billTo ?? customer.billingAddress,
        stateCode: (billTo ?? customer.billingAddress)?.stateCode ?? customer.placeOfSupply,
        email: customer.email,
        phone: customer.phone,
      },
    };
  }
}

function printLine(l: InvoiceLine | CreditNoteLine | SalesDocumentLine): PrintLine {
  return {
    no: l.lineNo,
    description: l.description ?? '',
    hsnSac: l.hsnSac,
    quantity: l.quantity,
    unit: l.unit,
    ratePaise: l.unitPricePaise,
    discountPaise: l.discountPaise + l.overallDiscountPaise,
    taxablePaise: l.taxablePaise,
    rateBp: l.rateBp,
    cgstPaise: l.cgstPaise,
    sgstPaise: l.sgstPaise,
    igstPaise: l.igstPaise,
    cessPaise: l.cessPaise,
    amountPaise: l.amountPaise,
  };
}

function totalsOf(d: {
  subtotalPaise: number;
  discountPaise: number;
  overallDiscountPaise: number;
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  cessPaise: number;
  roundOffPaise: number;
  totalPaise: number;
}) {
  return {
    subtotalPaise: d.subtotalPaise,
    discountPaise: d.discountPaise + d.overallDiscountPaise,
    taxablePaise: d.taxablePaise,
    cgstPaise: d.cgstPaise,
    sgstPaise: d.sgstPaise,
    igstPaise: d.igstPaise,
    cessPaise: d.cessPaise,
    roundOffPaise: d.roundOffPaise,
    totalPaise: d.totalPaise,
  };
}

function differentShipTo(bill: Address | null, ship: Address | null): Address | null {
  if (!ship) return null;
  return JSON.stringify(ship) === JSON.stringify(bill) ? null : ship;
}

function treatmentNote(treatment: GstTreatment): string | null {
  switch (treatment) {
    case 'export_under_lut':
      return 'Supply meant for export under LUT without payment of integrated tax.';
    case 'export_with_payment':
      return 'Supply meant for export on payment of integrated tax.';
    case 'sez_without_payment':
      return 'Supply to SEZ unit or developer for authorised operations under LUT without payment of integrated tax.';
    case 'sez_with_payment':
      return 'Supply to SEZ unit or developer for authorised operations on payment of integrated tax.';
    case 'deemed_export':
      return 'Deemed export supply.';
    default:
      return null;
  }
}
