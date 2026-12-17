import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { BusinessRuleException, BusinessRulesException } from '../common/books-errors';
import { Contact } from '../contacts/contacts.entities';
import { ContactsService } from '../contacts/contacts.service';
import { Invoice, InvoiceLine } from '../invoices/invoice.entities';
import { LegalEntity } from '../legal-entities/legal-entity.entity';
import { AccountsService } from '../ledger/accounts.service';
import { Journal } from '../ledger/entities/journal.entity';
import { NumberingService } from '../ledger/numbering.service';
import { EventDocumentsPort } from '../posting/posting.service';
import { EventEnvelope } from '../posting/template';
import { CreateReceiveDto } from '../purchases/purchases.dto';
import { ReceivesService } from '../purchases/receives.service';
import { CreditNote, CreditNoteLine, CreditNoteReason } from '../receivables/receivables.entities';
import { GstRegistration } from '../tax/tax.entities';
import { b2cLargeLimit, ewayBillLimit } from '../tax/rules/gst-rules';
import { OrderInvoiced, SaleLine, SaleReversal, SaleTotals } from './event-contracts';

const CHANNEL_NAMES: Record<string, string> = {
  website: 'Website customers',
  amazon: 'Amazon customers',
  flipkart: 'Flipkart customers',
};

/**
 * Books documents behind automatic postings (B7, ADR-B019). An OMS order is a GST
 * invoice Books must report (GSTR-1, e-invoice), so after its rule posts the journal the
 * invoice is recorded from the event's own figures, pointing at that journal; reversals
 * become credit notes against it. Accounts stay the rule's (editable); amounts and
 * numbers stay the sender's. A warehouse GRN is a Goods Received note that posts itself.
 */
@Injectable()
export class EventDocumentsService implements EventDocumentsPort {
  constructor(
    private readonly accounts: AccountsService,
    private readonly numbering: NumberingService,
    private readonly contacts: ContactsService,
    private readonly receives: ReceivesService,
  ) {}

  handles(eventType: string): boolean {
    return eventType === 'wms.grn.posted';
  }

  /** `wms.grn.posted`: `data` is the B4 receive body (`16-b4-purchases.md`). */
  async handle(
    manager: EntityManager,
    organisationId: string,
    event: EventEnvelope,
    actor: string,
  ): Promise<Journal> {
    const dto = {
      ...(event.data as unknown as CreateReceiveDto),
      entityId: event.entity_id,
      source: 'wms',
    } as CreateReceiveDto;
    if (!dto.externalId) dto.externalId = event.aggregate?.id ?? event.id;
    const receive = await this.receives.createIn(manager, organisationId, dto, actor);
    if (!receive.journalId)
      throw new BusinessRuleException('grn.no_journal', 'The goods receipt posted no journal');
    return manager.findOneOrFail(Journal, { where: { id: receive.journalId, organisationId } });
  }

  async afterPost(
    manager: EntityManager,
    organisationId: string,
    event: EventEnvelope,
    journal: Journal,
    actor: string,
  ): Promise<void> {
    switch (event.type) {
      case 'oms.order.invoiced':
        return this.invoice(manager, organisationId, event, journal, actor);
      case 'oms.order.cancelled':
        return this.creditNote(manager, organisationId, event, journal, actor, 'cancellation');
      case 'oms.shipment.rto_delivered':
      case 'wms.return.received':
        return this.creditNote(manager, organisationId, event, journal, actor, 'sales_return');
    }
  }

  private async invoice(
    manager: EntityManager,
    org: string,
    event: EventEnvelope,
    journal: Journal,
    actor: string,
  ): Promise<void> {
    const data = event.data as unknown as OrderInvoiced;
    const problems = saleProblems(data.lines, data.totals);
    if (!data.invoice_no) problems.push('invoice_no is missing');
    if (!data.invoice_id) problems.push('invoice_id is missing');
    if (problems.length) throw new BusinessRulesException('oms.invoice', problems);
    const registration = await this.registration(manager, org, event.entity_id, data.seller_gstin);
    const taken = await manager.findOne(Invoice, {
      where: { organisationId: org, entityId: event.entity_id, invoiceNo: data.invoice_no },
    });
    if (taken)
      throw new BusinessRuleException(
        'oms.invoice_no',
        `Invoice number ${data.invoice_no} is already used in Books`,
      );
    const b2b = !!data.buyer?.gstin;
    const customer = b2b
      ? await this.buyer(manager, org, event.entity_id, data, actor)
      : await this.channelCustomer(manager, org, event.entity_id, data.platform, actor);
    const supplyType = data.place_of_supply === registration.stateCode ? 'intra' : 'inter';
    const t = data.totals;
    const goodsLines = data.lines.filter((l) => !l.is_shipping);
    const invoice = await manager.save(
      manager.create(Invoice, {
        organisationId: org,
        entityId: event.entity_id,
        gstRegistrationId: registration.id,
        customerId: customer.id,
        invoiceNo: data.invoice_no,
        invoiceDate: data.invoice_date,
        dueDate: data.invoice_date,
        paymentTermsDays: null,
        referenceNo: data.order_no ?? data.order_id,
        status: 'posted',
        gstTreatment: b2b ? 'b2b' : 'b2c',
        placeOfSupply: data.place_of_supply,
        customerGstin: b2b ? data.buyer.gstin!.toUpperCase() : null,
        reverseCharge: false,
        supplyType,
        gstr1Table: b2b
          ? '4A'
          : supplyType === 'inter' && t.total_paise > b2cLargeLimit(data.invoice_date)
            ? '5A'
            : '7',
        billingAddress: null,
        shippingAddress: null,
        currency: 'INR',
        ...amounts(data.lines, t),
        balancePaise: 0,
        collectedVia: data.payment_mode,
        externalId: data.invoice_id,
        orderRef: data.order_id,
        einvoiceRequired:
          b2b && !!registration.einvoiceFrom && data.invoice_date >= registration.einvoiceFrom,
        ewayBillRequired:
          goodsLines.length > 0 && t.total_paise >= ewayBillLimit(data.invoice_date),
        customerNotes: null,
        terms: null,
        source: 'oms',
        sourceDocumentId: null,
        recurringProfileId: null,
        remindersStopped: true,
        remindersStopReason: 'Collected through the sales channel',
        clonedFromId: null,
        journalId: journal.id,
        postedAt: new Date(),
        postedBy: actor,
        sentAt: null,
        createdBy: actor,
      }),
    );
    await manager.save(
      await this.lines(manager, org, event.entity_id, data.channel, data.lines, (l, i) =>
        manager.create(InvoiceLine, {
          ...l,
          organisationId: org,
          invoiceId: invoice.id,
          lineNo: i + 1,
          sourceLineId: null,
        }),
      ),
    );
  }

  private async creditNote(
    manager: EntityManager,
    org: string,
    event: EventEnvelope,
    journal: Journal,
    actor: string,
    reason: CreditNoteReason,
  ): Promise<void> {
    const data = event.data as unknown as SaleReversal;
    const problems = saleProblems(data.lines, data.totals);
    if (problems.length) throw new BusinessRulesException('oms.credit_note', problems);
    const invoice = await manager.findOne(Invoice, {
      where: {
        organisationId: org,
        entityId: event.entity_id,
        source: 'oms',
        externalId: data.invoice_id,
      },
    });
    if (!invoice)
      throw new BusinessRuleException(
        'oms.invoice_missing',
        `OMS invoice ${data.invoice_id} is not in Books yet; post its oms.order.invoiced first, then replay`,
      );
    const [{ credited }] = await manager.query(
      `SELECT COALESCE(sum(total_paise), 0)::bigint AS credited FROM books.credit_notes
        WHERE organisation_id = $1 AND invoice_id = $2 AND status = 'posted'`,
      [org, invoice.id],
    );
    if (Number(credited) + data.totals.total_paise > invoice.totalPaise)
      throw new BusinessRuleException(
        'oms.over_credited',
        `${invoice.invoiceNo} is ₹${(invoice.totalPaise / 100).toFixed(2)}; credit notes would reach ₹${((Number(credited) + data.totals.total_paise) / 100).toFixed(2)}`,
      );
    const entity = await manager.findOneOrFail(LegalEntity, {
      where: { id: event.entity_id, organisationId: org },
    });
    await this.numbering.seedDefaults(manager, org, entity.id);
    const creditNoteNo = await this.numbering.allocate(
      manager,
      org,
      entity.id,
      'credit_note',
      data.reversal_date,
      entity.fyStartMonth,
    );
    const note = await manager.save(
      manager.create(CreditNote, {
        organisationId: org,
        entityId: entity.id,
        gstRegistrationId: invoice.gstRegistrationId,
        customerId: invoice.customerId,
        invoiceId: invoice.id,
        creditNoteNo,
        creditNoteDate: data.reversal_date,
        status: 'posted',
        reason,
        referenceNo: data.order_id,
        gstTreatment: invoice.gstTreatment,
        placeOfSupply: invoice.placeOfSupply,
        customerGstin: invoice.customerGstin,
        reverseCharge: false,
        supplyType: invoice.supplyType,
        gstr1Table: invoice.gstr1Table,
        originalInvoiceNo: invoice.invoiceNo,
        originalInvoiceDate: invoice.invoiceDate,
        currency: 'INR',
        ...amounts(data.lines, data.totals),
        appliedPaise: data.totals.total_paise,
        refundedPaise: 0,
        balancePaise: 0,
        einvoiceRequired: invoice.einvoiceRequired,
        externalId: data.reversal_id,
        notes: `${event.type} for order ${data.order_id}`,
        journalId: journal.id,
        postedAt: new Date(),
        postedBy: actor,
        createdBy: actor,
      }),
    );
    await manager.save(
      await this.lines(manager, org, entity.id, data.channel, data.lines, (l, i) =>
        manager.create(CreditNoteLine, {
          ...l,
          organisationId: org,
          creditNoteId: note.id,
          lineNo: i + 1,
        }),
      ),
    );
  }

  private async lines<T>(
    manager: EntityManager,
    org: string,
    entityId: string,
    channel: string,
    lines: SaleLine[],
    make: (fields: Record<string, unknown>, index: number) => T,
  ): Promise<T[]> {
    const goods = await this.accounts.resolve(manager, org, entityId, `sales_revenue.${channel}`);
    const shipping = await this.accounts.resolve(manager, org, entityId, 'shipping_income');
    if (!goods || !shipping)
      throw new BusinessRuleException(
        'oms.account',
        'No Sales or Shipping charges account in the chart',
      );
    const out: T[] = [];
    for (const [i, l] of lines.entries()) {
      const [item] = l.sku
        ? await manager.query(
            `SELECT id FROM books.items WHERE organisation_id = $1 AND entity_id = $2
               AND (sku = $3 OR external_refs ->> 'wms.skuId' = $3) LIMIT 1`,
            [org, entityId, l.sku],
          )
        : [];
      const tax = l.cgst_paise + l.sgst_paise + l.igst_paise + (l.cess_paise ?? 0);
      out.push(
        make(
          {
            itemId: item?.id ?? null,
            description: l.description,
            hsnSac: l.hsn,
            isService: !!l.is_shipping,
            quantity: l.quantity,
            unit: null,
            unitPricePaise: l.unit_price_paise,
            discountPaise: l.discount_paise ?? 0,
            overallDiscountPaise: 0,
            taxablePaise: l.taxable_paise,
            taxCode: `GST${l.rate_bp / 100}`,
            rateBp: l.rate_bp,
            cgstPaise: l.cgst_paise,
            sgstPaise: l.sgst_paise,
            igstPaise: l.igst_paise,
            cessPaise: l.cess_paise ?? 0,
            amountPaise: l.taxable_paise + tax,
            accountId: l.is_shipping ? shipping.id : goods.id,
          },
          i,
        ),
      );
    }
    return out;
  }

  private async registration(
    manager: EntityManager,
    org: string,
    entityId: string,
    gstin: string,
  ): Promise<GstRegistration> {
    const registration = await manager.findOne(GstRegistration, {
      where: { organisationId: org, entityId, gstin: (gstin ?? '').toUpperCase() },
    });
    if (!registration)
      throw new BusinessRuleException(
        'oms.registration',
        `No GST registration ${gstin} in this company (Tax › GST Registrations)`,
      );
    return registration;
  }

  /** B2B buyer: found by GSTIN, or created as a customer from the order. */
  private async buyer(
    manager: EntityManager,
    org: string,
    entityId: string,
    data: OrderInvoiced,
    actor: string,
  ): Promise<Contact> {
    const gstin = data.buyer.gstin!.toUpperCase();
    const found = await manager.findOne(Contact, {
      where: { organisationId: org, entityId, gstin, isCustomer: true },
    });
    if (found) return found;
    return this.contacts.createIn(
      manager,
      org,
      {
        entityId,
        displayName: await this.freeName(manager, org, entityId, data.buyer.name || gstin),
        gstTreatment: 'registered',
        gstin,
        placeOfSupply: data.buyer.state_code ?? gstin.slice(0, 2),
        email: data.buyer.email,
        phone: data.buyer.phone,
        isCustomer: true,
        source: 'oms',
        externalRefs: { 'oms.buyerGstin': gstin },
      } as never,
      actor,
    );
  }

  /** One customer per channel for consumer orders ("Website customers", "Amazon customers"). */
  private async channelCustomer(
    manager: EntityManager,
    org: string,
    entityId: string,
    platform: string,
    actor: string,
  ): Promise<Contact> {
    const code = (platform || 'website').toLowerCase();
    const [found] = await manager.query(
      `SELECT id FROM books.contacts WHERE organisation_id = $1 AND entity_id = $2
         AND external_refs ->> 'oms.channel' = $3 LIMIT 1`,
      [org, entityId, code],
    );
    if (found)
      return manager.findOneOrFail(Contact, { where: { id: found.id, organisationId: org } });
    const name =
      CHANNEL_NAMES[code] ??
      `${code[0].toUpperCase()}${code.slice(1).replace(/_/g, ' ')} customers`;
    return this.contacts.createIn(
      manager,
      org,
      {
        entityId,
        displayName: await this.freeName(manager, org, entityId, name),
        gstTreatment: 'consumer',
        isCustomer: true,
        source: 'oms',
        notes: 'Consumer orders from OMS. Collected through the channel, not invoice by invoice.',
        externalRefs: { 'oms.channel': code },
      } as never,
      actor,
    );
  }

  private async freeName(
    manager: EntityManager,
    org: string,
    entityId: string,
    name: string,
  ): Promise<string> {
    const base = name.trim().slice(0, 190);
    for (let n = 1; ; n += 1) {
      const candidate = n === 1 ? base : `${base} (${n})`;
      const [taken] = await manager.query(
        `SELECT 1 FROM books.contacts WHERE organisation_id = $1 AND entity_id = $2 AND lower(display_name) = lower($3)`,
        [org, entityId, candidate],
      );
      if (!taken) return candidate;
    }
  }
}

/** Figures of the event agree with themselves, so the document and journal match. */
export function saleProblems(
  lines: SaleLine[] | undefined,
  totals: SaleTotals | undefined,
): string[] {
  if (!Array.isArray(lines) || !lines.length) return ['lines are missing'];
  if (!totals) return ['totals are missing'];
  const problems: string[] = [];
  const sum = (pick: (l: SaleLine) => number) => lines.reduce((t, l) => t + pick(l), 0);
  const goods = sum((l) => (l.is_shipping ? 0 : l.taxable_paise));
  const shipping = sum((l) => (l.is_shipping ? l.taxable_paise : 0));
  if (goods !== totals.goods_taxable_paise)
    problems.push(`goods lines add up to ${goods} paise, totals say ${totals.goods_taxable_paise}`);
  if (shipping !== (totals.shipping_taxable_paise ?? 0))
    problems.push(
      `shipping lines add up to ${shipping} paise, totals say ${totals.shipping_taxable_paise}`,
    );
  for (const head of ['cgst', 'sgst', 'igst', 'cess'] as const) {
    const lineSum = sum((l) => (l[`${head}_paise`] as number | undefined) ?? 0);
    if (lineSum !== (totals[`${head}_paise`] ?? 0))
      problems.push(
        `${head.toUpperCase()} on the lines is ${lineSum} paise, totals say ${totals[`${head}_paise`] ?? 0}`,
      );
  }
  const total =
    totals.goods_taxable_paise +
    (totals.shipping_taxable_paise ?? 0) +
    totals.cgst_paise +
    totals.sgst_paise +
    totals.igst_paise +
    (totals.cess_paise ?? 0) +
    (totals.round_off_paise ?? 0);
  if (total !== totals.total_paise)
    problems.push(`total_paise ${totals.total_paise} is not taxable + GST + round off (${total})`);
  for (const [i, l] of lines.entries()) {
    if (!/^\d{4,8}$/.test(l.hsn ?? ''))
      problems.push(`line ${i + 1}: HSN/SAC "${l.hsn}" is not 4–8 digits`);
    if (![0, 300, 500, 1200, 1800, 2800, 4000, 25, 10, 150].includes(l.rate_bp))
      problems.push(`line ${i + 1}: GST rate ${l.rate_bp / 100}% is not a GST rate`);
  }
  return problems;
}

function amounts(lines: SaleLine[], t: SaleTotals) {
  return {
    subtotalPaise: lines.reduce((s, l) => s + Math.round(l.quantity * l.unit_price_paise), 0),
    discountPaise: lines.reduce((s, l) => s + (l.discount_paise ?? 0), 0),
    overallDiscountPaise: 0,
    taxablePaise: t.goods_taxable_paise + (t.shipping_taxable_paise ?? 0),
    cgstPaise: t.cgst_paise,
    sgstPaise: t.sgst_paise,
    igstPaise: t.igst_paise,
    cessPaise: t.cess_paise ?? 0,
    roundOffPaise: t.round_off_paise ?? 0,
    totalPaise: t.total_paise,
  };
}
