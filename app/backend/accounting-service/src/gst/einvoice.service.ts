import { Injectable, NotFoundException } from '@nestjs/common';
import { EntityManager, In } from 'typeorm';
import { BusinessRuleException } from '../common/books-errors';
import { Address, Contact } from '../contacts/contacts.entities';
import { Invoice, InvoiceLine } from '../invoices/invoice.entities';
import { CreditNote, CreditNoteLine } from '../receivables/receivables.entities';
import { SalesDocument, SalesDocumentLine } from '../sales/sales-documents.entities';
import { GstRegistration } from '../tax/tax.entities';
import { financialYearOf } from '../tax/rules/effective';
import { ewayBillLimit, hsnDigitsRequired } from '../tax/rules/gst-rules';
import {
  CancelDto,
  EwayDto,
  ExtendDto,
  PartBDto,
  RecordEwayDto,
  RecordIrnDto,
} from './gst-compliance.dto';
import { EInvoice, EwayBill } from './gst-compliance.entities';
import { GstAdapter } from './gst-adapter';
import { GstSupport } from './gst-support.service';
import {
  buildEwayPayload,
  buildIrpPayload,
  canCancelEway,
  canCancelIrn,
  canExtend,
  DocLine,
  EDocument,
  EIssue,
  EwayInput,
  PartyDetails,
  validateEDocument,
  validateEway,
  validUntil,
  VEHICLE_NO,
} from './einvoice-rules';

const EINVOICE_TREATMENTS = [
  'b2b',
  'sez_with_payment',
  'sez_without_payment',
  'export_with_payment',
  'export_under_lut',
  'deemed_export',
];

export interface EDocRow {
  documentKind: 'invoice' | 'credit_note';
  documentId: string;
  documentNo: string;
  date: string;
  customer: string;
  customerGstin: string | null;
  totalPaise: number;
  status: 'pending' | 'generated' | 'failed' | 'cancelled';
  irn: string | null;
  ackNo: string | null;
  ackDate: Date | null;
  source: string | null;
  error: string | null;
  guidance: string | null;
  einvoiceId: string | null;
  /** IRN can still be cancelled (within 24 hours). */
  cancellableUntil: string | null;
}

export interface EwayCandidate {
  documentKind: 'invoice' | 'challan';
  documentId: string;
  documentNo: string;
  date: string;
  customer: string;
  valuePaise: number;
  required: boolean;
  ewayBill: EwayBill | null;
}

type DocRef = { documentKind: 'invoice' | 'credit_note'; documentId: string };

/**
 * E-invoices (IRN) and e-way bills (Spec 3 §8.1). Through the GstAdapter when a GSP is
 * connected (or the TEST stand-in); otherwise the JSON is downloaded for the government's
 * bulk tools and the numbers they return are recorded here.
 */
@Injectable()
export class EInvoiceService {
  constructor(
    private readonly support: GstSupport,
    private readonly adapter: GstAdapter,
  ) {}

  /** Whether IRNs can be generated directly; otherwise the JSON route is used. */
  status(): { mode: 'none' | 'mock'; direct: boolean; note: string } {
    const mode = this.adapter.mode;
    return {
      mode,
      direct: mode !== 'none',
      note:
        mode === 'mock'
          ? 'TEST mode: IRNs and e-way bills are made up by Books and are NOT valid. Never send these documents to customers.'
          : 'No GSP connected: download the JSON, upload it in the IRP / e-way bill bulk tool, and record the number it returns.',
    };
  }

  // ---------------------------------------------------------------- e-invoice list

  list(
    organisationId: string,
    entityId: string,
    from: string,
    to: string,
    status?: string,
  ): Promise<EDocRow[]> {
    return this.support.run(organisationId, async (manager) => {
      const regs = await manager.find(GstRegistration, { where: { organisationId, entityId } });
      const needs = (regId: string, date: string, treatment: string) => {
        const reg = regs.find((r) => r.id === regId);
        return (
          !!reg?.einvoiceFrom && reg.einvoiceFrom <= date && EINVOICE_TREATMENTS.includes(treatment)
        );
      };
      const invoices = (
        await manager
          .getRepository(Invoice)
          .createQueryBuilder('i')
          .where(
            `i.organisationId = :organisationId AND i.entityId = :entityId AND i.status = 'posted'`,
            { organisationId, entityId },
          )
          .andWhere('i.invoiceDate BETWEEN :from AND :to', { from, to })
          .orderBy('i.invoiceDate')
          .addOrderBy('i.invoiceNo')
          .getMany()
      ).filter(
        (i) => i.einvoiceRequired || needs(i.gstRegistrationId, i.invoiceDate, i.gstTreatment),
      );
      const credits = (
        await manager
          .getRepository(CreditNote)
          .createQueryBuilder('c')
          .where(
            `c.organisationId = :organisationId AND c.entityId = :entityId AND c.status = 'posted'`,
            { organisationId, entityId },
          )
          .andWhere('c.creditNoteDate BETWEEN :from AND :to', { from, to })
          .getMany()
      ).filter((c) => needs(c.gstRegistrationId, c.creditNoteDate, c.gstTreatment));
      const ids = [...invoices.map((i) => i.id), ...credits.map((c) => c.id)];
      const einvs = ids.length
        ? await manager.find(EInvoice, {
            where: { organisationId, documentId: In(ids) },
            order: { createdAt: 'DESC' },
          })
        : [];
      const names = await this.names(manager, organisationId, [
        ...invoices.map((i) => i.customerId),
        ...credits.map((c) => c.customerId),
      ]);
      const row = (
        kind: DocRef['documentKind'],
        id: string,
        no: string,
        date: string,
        customerId: string,
        gstin: string | null,
        total: number,
      ): EDocRow => {
        const mine = einvs.filter((e) => e.documentId === id);
        const live = mine.find((e) => e.status === 'generated');
        const latest = live ?? mine[0];
        const st: EDocRow['status'] = live
          ? 'generated'
          : latest?.status === 'cancelled'
            ? 'cancelled'
            : latest?.status === 'failed'
              ? 'failed'
              : 'pending';
        return {
          documentKind: kind,
          documentId: id,
          documentNo: no,
          date,
          customer: names.get(customerId) ?? '',
          customerGstin: gstin,
          totalPaise: total,
          status: st,
          irn: latest?.irn ?? null,
          ackNo: latest?.ackNo ?? null,
          ackDate: latest?.ackDate ?? null,
          source: latest?.source ?? null,
          error: latest?.status === 'failed' ? latest.errorMessage : null,
          guidance: latest?.status === 'failed' ? latest.guidance : null,
          einvoiceId: latest?.id ?? null,
          cancellableUntil: live?.ackDate
            ? new Date(live.ackDate.getTime() + 24 * 3600 * 1000).toISOString()
            : null,
        };
      };
      const rows = [
        ...invoices.map((i) =>
          row(
            'invoice',
            i.id,
            i.invoiceNo!,
            i.invoiceDate,
            i.customerId,
            i.customerGstin,
            i.totalPaise,
          ),
        ),
        ...credits.map((c) =>
          row(
            'credit_note',
            c.id,
            c.creditNoteNo!,
            c.creditNoteDate,
            c.customerId,
            c.customerGstin,
            c.totalPaise,
          ),
        ),
      ].sort((a, b) => a.date.localeCompare(b.date) || a.documentNo.localeCompare(b.documentNo));
      return status ? rows.filter((r) => r.status === status) : rows;
    });
  }

  private async names(
    manager: EntityManager,
    organisationId: string,
    ids: string[],
  ): Promise<Map<string, string>> {
    if (!ids.length) return new Map();
    const rows = await manager.find(Contact, {
      where: { organisationId, id: In([...new Set(ids)]) },
    });
    return new Map(rows.map((c) => [c.id, c.companyName || c.displayName]));
  }

  // ---------------------------------------------------------------- building

  private seller(reg: GstRegistration): PartyDetails {
    return {
      gstin: reg.gstin,
      legalName: reg.legalName,
      tradeName: reg.tradeName,
      line1: reg.address?.line1 ?? null,
      line2: reg.address?.line2 ?? null,
      city: reg.address?.city ?? null,
      pincode: reg.address?.pincode ?? null,
      stateCode: reg.stateCode,
    };
  }

  private party(
    contact: Contact,
    gstin: string | null,
    address: Address | null,
    stateCode: string | null,
  ): PartyDetails {
    return {
      gstin,
      legalName: contact.companyName || contact.displayName,
      tradeName: contact.displayName,
      line1: address?.line1 ?? null,
      line2: address?.line2 ?? null,
      city: address?.city ?? null,
      pincode: address?.pincode ?? null,
      stateCode: address?.stateCode || (gstin ? gstin.slice(0, 2) : stateCode),
    };
  }

  private line(l: InvoiceLine | CreditNoteLine | SalesDocumentLine): DocLine {
    return {
      description: l.description ?? '',
      hsnSac: l.hsnSac,
      isService: l.isService,
      quantity: l.quantity,
      unit: l.unit,
      unitPricePaise: l.unitPricePaise,
      discountPaise: l.discountPaise + l.overallDiscountPaise,
      taxablePaise: l.taxablePaise,
      rateBp: l.rateBp,
      igstPaise: l.igstPaise,
      cgstPaise: l.cgstPaise,
      sgstPaise: l.sgstPaise,
      cessPaise: l.cessPaise,
    };
  }

  /** An invoice or credit note in the shape the IRP needs. */
  private async eDocument(
    manager: EntityManager,
    organisationId: string,
    ref: DocRef,
  ): Promise<{ doc: EDocument; reg: GstRegistration; entityId: string }> {
    if (ref.documentKind === 'invoice') {
      const i = await manager.findOne(Invoice, { where: { id: ref.documentId, organisationId } });
      if (!i) throw new NotFoundException(`Invoice ${ref.documentId} not found`);
      if (i.status !== 'posted')
        throw new BusinessRuleException(
          'einv.not_posted',
          `Invoice is ${i.status}; only posted invoices get an IRN`,
        );
      const reg = await this.support.registration(manager, organisationId, i.gstRegistrationId);
      const customer = await manager.findOneOrFail(Contact, {
        where: { id: i.customerId, organisationId },
      });
      const lines = await manager.find(InvoiceLine, {
        where: { organisationId, invoiceId: i.id },
        order: { lineNo: 'ASC' },
      });
      const ship =
        i.shippingAddress &&
        (i.shippingAddress.pincode !== i.billingAddress?.pincode ||
          i.shippingAddress.line1 !== i.billingAddress?.line1)
          ? i.shippingAddress
          : null;
      return {
        reg,
        entityId: i.entityId,
        doc: {
          kind: 'invoice',
          number: i.invoiceNo!,
          date: i.invoiceDate,
          treatment: i.gstTreatment,
          reverseCharge: i.reverseCharge,
          placeOfSupply: i.placeOfSupply,
          seller: this.seller(reg),
          buyer: this.party(customer, i.customerGstin, i.billingAddress, i.placeOfSupply),
          shipTo: ship ? this.party(customer, null, ship, i.placeOfSupply) : null,
          lines: lines.map((l) => this.line(l)),
          roundOffPaise: i.roundOffPaise,
          totalPaise: i.totalPaise,
        },
      };
    }
    const c = await manager.findOne(CreditNote, { where: { id: ref.documentId, organisationId } });
    if (!c) throw new NotFoundException(`Credit note ${ref.documentId} not found`);
    if (c.status !== 'posted')
      throw new BusinessRuleException(
        'einv.not_posted',
        `Credit note is ${c.status}; only posted credit notes get an IRN`,
      );
    const reg = await this.support.registration(manager, organisationId, c.gstRegistrationId);
    const customer = await manager.findOneOrFail(Contact, {
      where: { id: c.customerId, organisationId },
    });
    const lines = await manager.find(CreditNoteLine, {
      where: { organisationId, creditNoteId: c.id },
      order: { lineNo: 'ASC' },
    });
    const original = c.invoiceId
      ? await manager.findOne(Invoice, { where: { id: c.invoiceId, organisationId } })
      : null;
    return {
      reg,
      entityId: c.entityId,
      doc: {
        kind: 'credit_note',
        number: c.creditNoteNo!,
        date: c.creditNoteDate,
        treatment: c.gstTreatment,
        reverseCharge: c.reverseCharge,
        placeOfSupply: c.placeOfSupply,
        seller: this.seller(reg),
        buyer: this.party(customer, c.customerGstin, customer.billingAddress, c.placeOfSupply),
        lines: lines.map((l) => this.line(l)),
        roundOffPaise: c.roundOffPaise,
        totalPaise: c.totalPaise,
        original: original?.invoiceNo
          ? { number: original.invoiceNo, date: original.invoiceDate }
          : c.originalInvoiceNo
            ? { number: c.originalInvoiceNo, date: c.originalInvoiceDate ?? c.creditNoteDate }
            : null,
      },
    };
  }

  private async live(
    manager: EntityManager,
    organisationId: string,
    ref: DocRef,
  ): Promise<EInvoice | null> {
    return manager.findOne(EInvoice, {
      where: {
        organisationId,
        documentKind: ref.documentKind,
        documentId: ref.documentId,
        status: 'generated',
      },
    });
  }

  /** The IRP JSON (for the bulk tool) and what would fail. */
  payload(
    organisationId: string,
    ref: DocRef,
  ): Promise<{ fileName: string; payload: Record<string, unknown>; issues: EIssue[] }> {
    return this.support.run(organisationId, async (manager) => {
      const { doc, reg } = await this.eDocument(manager, organisationId, ref);
      return {
        fileName: `IRN_${doc.number.replace(/[^A-Za-z0-9-]/g, '_')}.json`,
        payload: buildIrpPayload(doc),
        issues: validateEDocument(doc, hsnDigitsRequired(doc.date, reg.aatoAbove5Cr)),
      };
    });
  }

  /**
   * Generates the IRN through the adapter. A document that would fail is not sent: the
   * attempt is kept as failed with what to fix.
   */
  generate(organisationId: string, ref: DocRef, actor: string): Promise<EInvoice> {
    return this.support.run(organisationId, async (manager) => {
      const { doc, reg, entityId } = await this.eDocument(manager, organisationId, ref);
      if (await this.live(manager, organisationId, ref))
        throw new BusinessRuleException('einv.exists', `${doc.number} already has an IRN`);
      if (!EINVOICE_TREATMENTS.includes(doc.treatment))
        throw new BusinessRuleException('einv.b2c', 'B2C documents do not get an IRN');
      const payload = buildIrpPayload(doc);
      const issues = validateEDocument(doc, hsnDigitsRequired(doc.date, reg.aatoAbove5Cr));
      const base = {
        organisationId,
        entityId,
        documentKind: ref.documentKind,
        documentId: ref.documentId,
        documentNo: doc.number,
        payload,
        createdBy: actor,
      };
      if (issues.length)
        return manager.save(
          manager.create(EInvoice, {
            ...base,
            status: 'failed',
            source: this.adapter.mode === 'mock' ? 'test' : 'gsp',
            errorCode: issues[0].code,
            errorMessage: issues.map((i) => i.message).join('; '),
            guidance: issues.map((i) => i.guidance).join(' '),
          }),
        );
      const result = await this.adapter.generateIrn(
        { sellerGstin: reg.gstin, fy: financialYearOf(doc.date) },
        payload,
      );
      return manager.save(
        manager.create(EInvoice, {
          ...base,
          status: 'generated',
          source: this.adapter.source,
          irn: result.irn,
          ackNo: result.ackNo,
          ackDate: result.ackDate,
          signedQr: result.signedQr,
          signedInvoice: result.signedInvoice,
          gspRequestId: result.requestId,
        }),
      );
    });
  }

  async generateMany(
    organisationId: string,
    refs: DocRef[],
    actor: string,
  ): Promise<Array<DocRef & { status: string; message: string | null }>> {
    const out: Array<DocRef & { status: string; message: string | null }> = [];
    for (const ref of refs) {
      try {
        const e = await this.generate(organisationId, ref, actor);
        out.push({
          ...ref,
          status: e.status,
          message: e.status === 'failed' ? e.errorMessage : null,
        });
      } catch (error) {
        out.push({ ...ref, status: 'refused', message: (error as Error).message });
      }
    }
    return out;
  }

  /** Records an IRN generated outside Books (IRP portal or bulk tool). */
  record(organisationId: string, dto: RecordIrnDto, actor: string): Promise<EInvoice> {
    return this.support.run(organisationId, async (manager) => {
      const { doc, entityId } = await this.eDocument(manager, organisationId, dto);
      if (await this.live(manager, organisationId, dto))
        throw new BusinessRuleException('einv.exists', `${doc.number} already has an IRN`);
      const ackDate = new Date(dto.ackDate);
      if (Number.isNaN(ackDate.getTime()))
        throw new BusinessRuleException('einv.ack_date', 'Acknowledgement date is not a date');
      if (
        await manager.findOne(EInvoice, { where: { organisationId, irn: dto.irn.toLowerCase() } })
      )
        throw new BusinessRuleException(
          'einv.irn_used',
          'This IRN is already recorded on another document',
        );
      return manager.save(
        manager.create(EInvoice, {
          organisationId,
          entityId,
          documentKind: dto.documentKind,
          documentId: dto.documentId,
          documentNo: doc.number,
          status: 'generated',
          source: 'manual',
          irn: dto.irn.toLowerCase(),
          ackNo: dto.ackNo,
          ackDate,
          signedQr: dto.signedQr ?? null,
          payload: buildIrpPayload(doc),
          createdBy: actor,
        }),
      );
    });
  }

  /** Cancels an IRN within 24 hours (no live e-way bill). The document is then voided by hand. */
  cancel(organisationId: string, id: string, dto: CancelDto, actor: string): Promise<EInvoice> {
    return this.support.run(organisationId, async (manager) => {
      const e = await manager.findOne(EInvoice, {
        where: { id, organisationId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!e) throw new NotFoundException(`E-invoice ${id} not found`);
      if (e.status !== 'generated')
        throw new BusinessRuleException('einv.not_live', `This IRN is ${e.status}`);
      const ewb =
        e.documentKind === 'invoice'
          ? await manager.findOne(EwayBill, {
              where: {
                organisationId,
                documentKind: 'invoice',
                documentId: e.documentId,
                status: 'active',
              },
            })
          : null;
      const refusal = canCancelIrn(e.ackDate!, new Date(), !!ewb);
      if (refusal) throw new BusinessRuleException('einv.cancel', refusal);
      if (e.source !== 'manual') {
        const { reg } = await this.eDocument(manager, organisationId, e);
        await this.adapter.cancelIrn(
          { sellerGstin: reg.gstin, fy: '' },
          e.irn!,
          dto.reasonCode,
          dto.remarks,
        );
      }
      Object.assign(e, {
        status: 'cancelled',
        cancelledAt: new Date(),
        cancelReasonCode: dto.reasonCode,
        cancelRemarks: dto.remarks,
      });
      void actor;
      return manager.save(e);
    });
  }

  // ---------------------------------------------------------------- e-way bills

  candidates(
    organisationId: string,
    entityId: string,
    from: string,
    to: string,
  ): Promise<EwayCandidate[]> {
    return this.support.run(organisationId, async (manager) => {
      const invoices = await manager
        .getRepository(Invoice)
        .createQueryBuilder('i')
        .where(
          `i.organisationId = :organisationId AND i.entityId = :entityId AND i.status = 'posted'`,
          { organisationId, entityId },
        )
        .andWhere('i.invoiceDate BETWEEN :from AND :to', { from, to })
        .getMany();
      const challans = await manager
        .getRepository(SalesDocument)
        .createQueryBuilder('d')
        .where(
          `d.organisationId = :organisationId AND d.entityId = :entityId AND d.kind = 'challan'`,
          { organisationId, entityId },
        )
        .andWhere(`d.documentNo IS NOT NULL AND d.status NOT IN ('draft', 'cancelled')`)
        .andWhere('d.documentDate BETWEEN :from AND :to', { from, to })
        .getMany();
      const ids = [...invoices.map((i) => i.id), ...challans.map((c) => c.id)];
      const bills = ids.length
        ? await manager.find(EwayBill, {
            where: { organisationId, documentId: In(ids) },
            order: { createdAt: 'DESC' },
          })
        : [];
      const names = await this.names(manager, organisationId, [
        ...invoices.map((i) => i.customerId),
        ...challans.map((c) => c.customerId),
      ]);
      const pick = (id: string) =>
        bills.find((b) => b.documentId === id && b.status === 'active') ??
        bills.find((b) => b.documentId === id) ??
        null;
      const rows: EwayCandidate[] = [
        ...invoices
          .filter((i) => i.ewayBillRequired || pick(i.id))
          .map((i) => ({
            documentKind: 'invoice' as const,
            documentId: i.id,
            documentNo: i.invoiceNo!,
            date: i.invoiceDate,
            customer: names.get(i.customerId) ?? '',
            valuePaise: i.totalPaise,
            required: i.ewayBillRequired,
            ewayBill: pick(i.id),
          })),
        ...challans
          .filter((c) => c.totalPaise > ewayBillLimit(c.documentDate) || pick(c.id))
          .map((c) => ({
            documentKind: 'challan' as const,
            documentId: c.id,
            documentNo: c.documentNo!,
            date: c.documentDate,
            customer: names.get(c.customerId) ?? '',
            valuePaise: c.totalPaise,
            required: c.totalPaise > ewayBillLimit(c.documentDate),
            ewayBill: pick(c.id),
          })),
      ];
      return rows.sort((a, b) => a.date.localeCompare(b.date));
    });
  }

  private async ewayInput(
    manager: EntityManager,
    organisationId: string,
    dto: EwayDto,
  ): Promise<{ input: EwayInput; reg: GstRegistration; entityId: string }> {
    let header: {
      no: string | null;
      date: string;
      regId: string;
      customerId: string;
      gstin: string | null;
      billing: Address | null;
      shipping: Address | null;
      pos: string;
      total: number;
      entityId: string;
      status: string;
    };
    let lines: Array<InvoiceLine | SalesDocumentLine>;
    if (dto.documentKind === 'invoice') {
      const i = await manager.findOne(Invoice, { where: { id: dto.documentId, organisationId } });
      if (!i) throw new NotFoundException(`Invoice ${dto.documentId} not found`);
      header = {
        no: i.invoiceNo,
        date: i.invoiceDate,
        regId: i.gstRegistrationId,
        customerId: i.customerId,
        gstin: i.customerGstin,
        billing: i.billingAddress,
        shipping: i.shippingAddress,
        pos: i.placeOfSupply,
        total: i.totalPaise,
        entityId: i.entityId,
        status: i.status,
      };
      lines = await manager.find(InvoiceLine, {
        where: { organisationId, invoiceId: i.id },
        order: { lineNo: 'ASC' },
      });
      if (i.status !== 'posted')
        throw new BusinessRuleException('ewb.not_posted', `Invoice is ${i.status}`);
    } else {
      const c = await manager.findOne(SalesDocument, {
        where: { id: dto.documentId, organisationId, kind: 'challan' },
      });
      if (!c) throw new NotFoundException(`Delivery challan ${dto.documentId} not found`);
      if (!c.documentNo || ['draft', 'cancelled'].includes(c.status))
        throw new BusinessRuleException('ewb.not_issued', `Challan is ${c.status}`);
      header = {
        no: c.documentNo,
        date: c.documentDate,
        regId: c.gstRegistrationId,
        customerId: c.customerId,
        gstin: c.customerGstin,
        billing: c.billingAddress,
        shipping: c.shippingAddress,
        pos: c.placeOfSupply,
        total: c.totalPaise,
        entityId: c.entityId,
        status: c.status,
      };
      lines = await manager.find(SalesDocumentLine, {
        where: { organisationId, documentId: c.id },
        order: { lineNo: 'ASC' },
      });
    }
    const reg = await this.support.registration(manager, organisationId, header.regId);
    const customer = await manager.findOneOrFail(Contact, {
      where: { id: header.customerId, organisationId },
    });
    const buyer = this.party(customer, header.gstin, header.billing, header.pos);
    const ship = header.shipping ? this.party(customer, null, header.shipping, header.pos) : null;
    return {
      reg,
      entityId: header.entityId,
      input: {
        documentKind: dto.documentKind,
        number: header.no!,
        date: header.date,
        seller: this.seller(reg),
        buyer,
        shipTo: ship && ship.pincode !== buyer.pincode ? ship : null,
        lines: lines.filter((l) => !l.isService).map((l) => this.line(l)),
        totalPaise: header.total,
        distanceKm: dto.distanceKm,
        transportMode: dto.transportMode,
        vehicleType: dto.vehicleType ?? 'regular',
        vehicleNo: dto.vehicleNo ? dto.vehicleNo.replace(/[\s-]/g, '').toUpperCase() : null,
        transporterId: dto.transporterId?.toUpperCase() ?? null,
        transporterName: dto.transporterName ?? null,
        transportDocNo: dto.transportDocNo ?? null,
        transportDocDate: dto.transportDocDate ?? null,
      },
    };
  }

  private ewbBase(
    input: EwayInput,
    organisationId: string,
    entityId: string,
    dto: EwayDto,
    actor: string,
  ) {
    return {
      organisationId,
      entityId,
      documentKind: dto.documentKind,
      documentId: dto.documentId,
      documentNo: input.number,
      fromPincode: input.seller.pincode ?? null,
      toPincode: (input.shipTo ?? input.buyer).pincode ?? null,
      distanceKm: input.distanceKm,
      transportMode: input.transportMode,
      vehicleType: input.vehicleType,
      vehicleNo: input.vehicleNo ?? null,
      transporterId: input.transporterId ?? null,
      transporterName: input.transporterName ?? null,
      transportDocNo: input.transportDocNo ?? null,
      transportDocDate: input.transportDocDate ?? null,
      partBHistory: [],
      extensions: [],
      payload: buildEwayPayload(input),
      createdBy: actor,
    };
  }

  ewayPayload(
    organisationId: string,
    dto: EwayDto,
  ): Promise<{ fileName: string; payload: Record<string, unknown>; issues: EIssue[] }> {
    return this.support.run(organisationId, async (manager) => {
      const { input } = await this.ewayInput(manager, organisationId, dto);
      return {
        fileName: `EWB_${input.number.replace(/[^A-Za-z0-9-]/g, '_')}.json`,
        payload: buildEwayPayload(input),
        issues: validateEway(input),
      };
    });
  }

  generateEway(organisationId: string, dto: EwayDto, actor: string): Promise<EwayBill> {
    return this.support.run(organisationId, async (manager) => {
      const { input, reg, entityId } = await this.ewayInput(manager, organisationId, dto);
      await this.assertNoActiveEway(manager, organisationId, dto);
      const issues = validateEway(input);
      const base = this.ewbBase(input, organisationId, entityId, dto, actor);
      if (issues.length)
        return manager.save(
          manager.create(EwayBill, {
            ...base,
            status: 'failed',
            source: this.adapter.mode === 'mock' ? 'test' : 'gsp',
            errorMessage: issues.map((i) => i.message).join('; '),
            guidance: issues.map((i) => i.guidance).join(' '),
          }),
        );
      const r = await this.adapter.generateEwb(
        { sellerGstin: reg.gstin, fy: financialYearOf(input.date) },
        base.payload,
      );
      return manager.save(
        manager.create(EwayBill, {
          ...base,
          status: 'active',
          source: this.adapter.source,
          ewbNo: r.ewbNo,
          ewbDate: r.ewbDate,
          validUntil: r.validUntil,
        }),
      );
    });
  }

  private async assertNoActiveEway(manager: EntityManager, organisationId: string, dto: EwayDto) {
    const active = await manager.findOne(EwayBill, {
      where: {
        organisationId,
        documentKind: dto.documentKind,
        documentId: dto.documentId,
        status: 'active',
      },
    });
    if (active)
      throw new BusinessRuleException(
        'ewb.exists',
        `E-way bill ${active.ewbNo} is active for this document`,
      );
  }

  recordEway(organisationId: string, dto: RecordEwayDto, actor: string): Promise<EwayBill> {
    return this.support.run(organisationId, async (manager) => {
      const { input, entityId } = await this.ewayInput(manager, organisationId, dto);
      await this.assertNoActiveEway(manager, organisationId, dto);
      const ewbDate = new Date(dto.ewbDate);
      if (Number.isNaN(ewbDate.getTime()))
        throw new BusinessRuleException('ewb.date', 'E-way bill date is not a date');
      const until = dto.validUntil
        ? new Date(dto.validUntil)
        : input.vehicleNo || input.transportMode !== 'road'
          ? validUntil(ewbDate, input.distanceKm, input.vehicleType)
          : null;
      return manager.save(
        manager.create(EwayBill, {
          ...this.ewbBase(input, organisationId, entityId, dto, actor),
          status: 'active',
          source: 'manual',
          ewbNo: dto.ewbNo,
          ewbDate,
          validUntil: until,
        }),
      );
    });
  }

  private async activeEway(
    manager: EntityManager,
    organisationId: string,
    id: string,
  ): Promise<EwayBill> {
    const e = await manager.findOne(EwayBill, {
      where: { id, organisationId },
      lock: { mode: 'pessimistic_write' },
    });
    if (!e) throw new NotFoundException(`E-way bill ${id} not found`);
    if (e.status !== 'active')
      throw new BusinessRuleException('ewb.not_active', `This e-way bill is ${e.status}`);
    return e;
  }

  private async callAdapter(
    manager: EntityManager,
    organisationId: string,
    e: EwayBill,
    call: (gstin: string) => Promise<unknown>,
  ) {
    if (e.source === 'manual') return;
    const ref =
      e.documentKind === 'invoice'
        ? (await manager.findOneOrFail(Invoice, { where: { id: e.documentId, organisationId } }))
            .gstRegistrationId
        : (
            await manager.findOneOrFail(SalesDocument, {
              where: { id: e.documentId, organisationId },
            })
          ).gstRegistrationId;
    const reg = await this.support.registration(manager, organisationId, ref);
    await call(reg.gstin);
  }

  /** Part B: vehicle or transporter (also when the goods change vehicle on the way). */
  partB(organisationId: string, id: string, dto: PartBDto, actor: string): Promise<EwayBill> {
    return this.support.run(organisationId, async (manager) => {
      const e = await this.activeEway(manager, organisationId, id);
      const vehicleNo = dto.vehicleNo ? dto.vehicleNo.replace(/[\s-]/g, '').toUpperCase() : null;
      if (!vehicleNo && !dto.transporterId)
        throw new BusinessRuleException(
          'ewb.part_b',
          'Give the vehicle number or the transporter ID',
        );
      if (vehicleNo && !VEHICLE_NO.test(vehicleNo))
        throw new BusinessRuleException(
          'ewb.vehicle_no',
          `Vehicle number ${dto.vehicleNo} is not valid`,
        );
      if (e.validUntil && e.validUntil < new Date())
        throw new BusinessRuleException(
          'ewb.expired',
          'This e-way bill has expired: extend it first',
        );
      await this.callAdapter(manager, organisationId, e, (gstin) =>
        this.adapter.updatePartB({ sellerGstin: gstin, fy: '' }, e.ewbNo!),
      );
      const now = new Date();
      e.partBHistory = [
        ...e.partBHistory,
        {
          at: now.toISOString(),
          vehicleNo,
          transporterId: dto.transporterId ?? null,
          fromPlace: dto.fromPlace,
          reason: dto.reason,
          by: actor,
        },
      ];
      if (vehicleNo) e.vehicleNo = vehicleNo;
      if (dto.transporterId) e.transporterId = dto.transporterId.toUpperCase();
      // Validity starts when the vehicle is first given.
      if (!e.validUntil && vehicleNo) e.validUntil = validUntil(now, e.distanceKm, e.vehicleType);
      return manager.save(e);
    });
  }

  extend(organisationId: string, id: string, dto: ExtendDto, actor: string): Promise<EwayBill> {
    return this.support.run(organisationId, async (manager) => {
      const e = await this.activeEway(manager, organisationId, id);
      if (!e.validUntil)
        throw new BusinessRuleException('ewb.no_validity', 'Add the vehicle (Part B) first');
      const now = new Date();
      const refusal = canExtend(e.validUntil, now);
      if (refusal) throw new BusinessRuleException('ewb.extend', refusal);
      await this.callAdapter(manager, organisationId, e, (gstin) =>
        this.adapter.extendEwb({ sellerGstin: gstin, fy: '' }, e.ewbNo!),
      );
      const until = validUntil(now, dto.remainingKm, e.vehicleType);
      e.extensions = [
        ...e.extensions,
        {
          at: now.toISOString(),
          reason: `${dto.reason} (from ${dto.fromPlace}, ${dto.remainingKm} km; ${actor})`,
          validUntil: until.toISOString(),
        },
      ];
      e.validUntil = until;
      return manager.save(e);
    });
  }

  cancelEway(organisationId: string, id: string, dto: CancelDto): Promise<EwayBill> {
    return this.support.run(organisationId, async (manager) => {
      const e = await this.activeEway(manager, organisationId, id);
      const refusal = canCancelEway(e.ewbDate!, new Date());
      if (refusal) throw new BusinessRuleException('ewb.cancel', refusal);
      await this.callAdapter(manager, organisationId, e, (gstin) =>
        this.adapter.cancelEwb({ sellerGstin: gstin, fy: '' }, e.ewbNo!),
      );
      Object.assign(e, {
        status: 'cancelled',
        cancelledAt: new Date(),
        cancelReasonCode: dto.reasonCode,
        cancelRemarks: dto.remarks,
      });
      return manager.save(e);
    });
  }

  listEway(
    organisationId: string,
    entityId: string,
    from?: string,
    to?: string,
  ): Promise<EwayBill[]> {
    return this.support.run(organisationId, async (manager) => {
      const qb = manager
        .getRepository(EwayBill)
        .createQueryBuilder('e')
        .where('e.organisationId = :organisationId AND e.entityId = :entityId', {
          organisationId,
          entityId,
        })
        .orderBy('e.createdAt', 'DESC');
      if (from) qb.andWhere('e.createdAt >= :from', { from });
      if (to) qb.andWhere(`e.createdAt < (:to::date + 1)`, { to });
      return qb.getMany();
    });
  }
}
