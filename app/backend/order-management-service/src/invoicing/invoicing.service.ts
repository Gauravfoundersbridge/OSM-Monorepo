import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import {
  computeGst,
  financialYear,
  formatInvoiceNo,
  gstinStateCode,
  isValidGstin,
} from '@oms/oms-domain';
import { Brackets, DataSource, EntityManager, Repository } from 'typeorm';
import { Location } from '../master-data/entities/location.entity';
import { Order } from '../orders/entities/order.entity';
import { OrderLine } from '../orders/entities/order-line.entity';
import type { ChangeActor } from '../orders/status/order-status';
import { addOutboxEvent } from '../outbox/outbox';
import { OrderSettingsService } from '../settings/order-settings.service';
import { invoicePdf } from './invoice-pdf';
import {
  Invoice,
  InvoiceLine,
  InvoiceParty,
  InvoiceSeries,
  InvoiceStatus,
} from './invoice.entities';

export const AGGREGATE_INVOICE = 'invoice';
/** A line whose recomputed tax differs from the channel's by more than this is flagged (§10: ₹1). */
export const TAX_MISMATCH_TOLERANCE_PAISE = 100;

export interface InvoiceListQuery {
  status?: InvoiceStatus;
  q?: string;
  from?: string;
  to?: string;
  orderId?: string;
  cursor?: string;
  limit?: number;
}

export type InvoiceView = Omit<Invoice, 'pdf'> & { orderNo: string | null };
export type InvoiceDetail = InvoiceView & { lines: InvoiceLine[] };

export interface InvoicePage {
  items: InvoiceView[];
  nextCursor: string | null;
  total: number;
}

export interface SeriesInput {
  locationId?: string | null;
  gstin: string;
  prefix: string;
}

const istDate = (d = new Date()) => new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 10);

/**
 * OMS invoicing (Build Spec 1 §6.6, §10 "Invoicing"; design note 10). One live invoice per order,
 * numbered from a gapless series per GSTIN and financial year (row lock on the series inside the
 * issuing transaction). GST is computed locally with Books' rules (`computeGst`) until the
 * modules are interlinked; the PDF is rendered once and stored, so an issued invoice never changes.
 */
@Injectable()
export class InvoicingService {
  constructor(
    private readonly dataSource: DataSource,
    @InjectRepository(Invoice) private readonly invoices: Repository<Invoice>,
    @InjectRepository(InvoiceSeries) private readonly series: Repository<InvoiceSeries>,
    @InjectRepository(Location) private readonly locations: Repository<Location>,
    private readonly settings: OrderSettingsService,
  ) {}

  // ------------------------------------------------------------------ issue

  /**
   * Issues the order's invoice, or returns the live one (idempotent). `manager` runs it inside the
   * caller's transaction; null opens its own. Throws 400 when no GSTIN can be found for the
   * ship-from location (the order gets the `no_gstin` exception first).
   */
  async issueForOrder(
    manager: EntityManager | null,
    organisationId: string,
    orderId: string,
    actor: ChangeActor,
    opts: { shipmentId?: string } = {},
  ): Promise<InvoiceView> {
    const run = (m: EntityManager) => this.issueWithin(m, organisationId, orderId, actor, opts);
    const id = manager ? await run(manager) : await this.dataSource.transaction(run);
    return manager ? this.viewWith(manager, organisationId, id) : this.get(organisationId, id);
  }

  private async issueWithin(
    manager: EntityManager,
    organisationId: string,
    orderId: string,
    actor: ChangeActor,
    opts: { shipmentId?: string },
  ): Promise<string> {
    // The order row lock serialises two issues for the same order.
    const locked = await manager.query(
      `SELECT id FROM orders WHERE id = $1 AND organisation_id = $2 FOR UPDATE`,
      [orderId, organisationId],
    );
    if (!locked.length) throw new NotFoundException(`Order ${orderId} not found`);
    const live = await manager.findOne(Invoice, {
      where: { organisationId, orderId, status: 'issued' },
    });
    if (live) return live.id;

    const order = await manager.findOneOrFail(Order, {
      where: { id: orderId, organisationId },
      relations: { lines: true },
      order: { lines: { lineNo: 'ASC' } },
    });
    if (order.status === 'cancelled')
      throw new ConflictException('A cancelled order cannot be invoiced.');

    const seller = await this.sellerFor(manager, order);
    if (!seller) {
      await this.addException(manager, order.id, 'no_gstin');
      throw new BadRequestException(
        'No GSTIN for the ship-from location: add a GSTIN to the location or an invoice series.',
      );
    }
    const settings = (await this.settings.get(organisationId)).invoicing;
    const now = new Date();
    const fy = financialYear(now);
    const s = await this.lockSeries(manager, organisationId, seller, fy);
    const seq = s.nextNo;
    await manager.query(
      `UPDATE invoice_series SET next_no = next_no + 1, updated_at = now() WHERE id = $1`,
      [s.id],
    );
    const invoiceNo = formatInvoiceNo(s.prefix, fy, seq);

    const lines = order.lines
      .map((l) => ({ l, qty: l.qtyOrdered - (l.qtyCancelled ?? 0) }))
      .filter((x) => x.qty > 0);
    if (!lines.length) throw new ConflictException('Every line is cancelled; nothing to invoice.');
    const lineDiscount = (l: OrderLine, qty: number) =>
      qty === l.qtyOrdered ? l.discountPaise : Math.round((l.discountPaise * qty) / l.qtyOrdered);
    const lineDiscounts = order.lines.reduce((sum, l) => sum + l.discountPaise, 0);
    const shippingState = order.shippingAddress?.state ?? '';
    const gst = computeGst({
      sellerGstin: seller.gstin,
      shippingState,
      lines: lines.map(({ l, qty }) => ({
        sku: l.sku,
        title: l.titleSnapshot,
        hsnCode: l.hsnCode,
        qty,
        unitPricePaise: l.unitPricePaise,
        discountPaise: lineDiscount(l, qty),
        taxRate: Number(l.taxRate) || 0,
      })),
      orderDiscountPaise: Math.max(0, order.discountPaise - lineDiscounts),
      chargesPaise: order.shippingChargedPaise + order.codChargePaise + order.giftwrapPaise,
    });

    // §10: our tax vs the channel's, per line; flagged, never overwritten.
    const taxMismatch = lines.some(({ l, qty }, i) => {
      const ours = gst.lines[i].cgstPaise + gst.lines[i].sgstPaise + gst.lines[i].igstPaise;
      const theirs =
        qty === l.qtyOrdered ? l.taxPaise : Math.round((l.taxPaise * qty) / l.qtyOrdered);
      return Math.abs(ours - theirs) > TAX_MISMATCH_TOLERANCE_PAISE;
    });

    const buyerGstin = order.isB2b ? buyerGstinOf(order) : null;
    const isB2b = !!buyerGstin;
    const billing = order.billingAddress ?? order.shippingAddress;
    const buyer: InvoiceParty = {
      name: order.customerName,
      gstin: buyerGstin,
      phone: null,
      line1: billing?.line1 ?? null,
      line2: billing?.line2 ?? null,
      city: billing?.city ?? null,
      state: billing?.state ?? null,
      pincode: billing?.pincode ?? null,
    };
    const shipTo: InvoiceParty = {
      name: order.customerName,
      line1: order.shippingAddress?.line1 ?? null,
      line2: order.shippingAddress?.line2 ?? null,
      city: order.shippingAddress?.city ?? null,
      state: order.shippingAddress?.state ?? null,
      pincode: order.shippingAddress?.pincode ?? null,
    };
    const invoiceDate = istDate(now);
    const pdf = invoicePdf({
      entityName: settings.entityName || seller.party.name,
      seller: seller.party,
      buyer,
      shipTo,
      invoiceNo,
      invoiceDate,
      orderNo: order.orderNo,
      placeOfSupplyState: gst.placeOfSupplyState,
      placeOfSupplyCode: gst.placeOfSupplyCode,
      supplyType: gst.supplyType,
      isB2b,
      lines: gst.lines,
      taxablePaise: gst.taxablePaise,
      cgstPaise: gst.cgstPaise,
      sgstPaise: gst.sgstPaise,
      igstPaise: gst.igstPaise,
      roundOffPaise: gst.roundOffPaise,
      totalPaise: gst.totalPaise,
      terms: settings.terms,
      signatory: settings.signatory,
    });

    const saved = await manager.save(
      manager.create(Invoice, {
        organisationId,
        orderId,
        shipmentId: opts.shipmentId ?? null,
        seriesId: s.id,
        locationId: seller.locationId,
        gstin: seller.gstin,
        invoiceNo,
        invoiceDate,
        placeOfSupplyState: gst.placeOfSupplyState || 'Unknown',
        placeOfSupplyCode: gst.placeOfSupplyCode,
        supplyType: gst.supplyType,
        isB2b,
        buyerGstin,
        buyer,
        seller: seller.party,
        subtotalPaise: gst.subtotalPaise,
        discountPaise: gst.discountPaise,
        taxablePaise: gst.taxablePaise,
        cgstPaise: gst.cgstPaise,
        sgstPaise: gst.sgstPaise,
        igstPaise: gst.igstPaise,
        cessPaise: gst.cessPaise,
        totalPaise: gst.totalPaise,
        roundOffPaise: gst.roundOffPaise,
        taxMismatch,
        einvoiceStatus: isB2b && settings.einvoiceApplicable ? 'pending' : 'not_applicable',
        ewayRequired: gst.totalPaise >= settings.ewayBillThresholdPaise,
        pdf,
        status: 'issued',
        issuedBy: actor.by ?? null,
        lines: gst.lines.map((g, i) =>
          manager.create(InvoiceLine, {
            orderLineId: lines[i]?.l.id ?? null,
            lineNo: g.lineNo,
            sku: g.sku,
            title: g.title.slice(0, 255),
            hsnCode: g.hsnCode,
            qty: g.qty,
            unitPricePaise: g.unitPricePaise,
            discountPaise: g.discountPaise,
            taxablePaise: g.taxablePaise,
            taxRate: g.taxRate,
            cgstPaise: g.cgstPaise,
            sgstPaise: g.sgstPaise,
            igstPaise: g.igstPaise,
            totalPaise: g.totalPaise,
          }),
        ),
      }),
    );

    // The split on the order lines is filled at invoicing (order-line entity, §9).
    for (const [i, { l }] of lines.entries())
      await manager.query(
        `UPDATE order_lines SET cgst_paise = $2, sgst_paise = $3, igst_paise = $4 WHERE id = $1`,
        [l.id, gst.lines[i].cgstPaise, gst.lines[i].sgstPaise, gst.lines[i].igstPaise],
      );
    await manager.query(
      `UPDATE orders SET invoice_id = $2, invoice_no = $3, updated_at = now() WHERE id = $1`,
      [orderId, saved.id, invoiceNo],
    );
    if (taxMismatch) await this.addException(manager, orderId, 'tax_mismatch');
    if (saved.einvoiceStatus === 'pending')
      await this.addException(manager, orderId, 'einvoice_pending');
    if (saved.ewayRequired) await this.addException(manager, orderId, 'eway_bill_pending');

    await addOutboxEvent(manager, {
      organisationId,
      eventType: 'oms.invoice.issued',
      aggregateType: AGGREGATE_INVOICE,
      aggregateId: saved.id,
      requestId: actor.requestId ?? null,
      payload: {
        invoiceId: saved.id,
        invoiceNo,
        invoiceDate,
        orderId,
        orderNo: order.orderNo,
        shipmentId: saved.shipmentId,
        gstin: seller.gstin,
        supplyType: gst.supplyType,
        isB2b,
        buyerGstin,
        taxablePaise: gst.taxablePaise,
        cgstPaise: gst.cgstPaise,
        sgstPaise: gst.sgstPaise,
        igstPaise: gst.igstPaise,
        totalPaise: gst.totalPaise,
        roundOffPaise: gst.roundOffPaise,
      },
    });
    return saved.id;
  }

  /** Seller GSTIN: ship-from location, then the default location, then any active series. */
  private async sellerFor(
    manager: EntityManager,
    order: Order,
  ): Promise<{
    gstin: string;
    locationId: string | null;
    locationCode: string | null;
    party: InvoiceParty;
  } | null> {
    const repo = manager.getRepository(Location);
    const candidates: (Location | null)[] = [];
    if (order.shipFromLocationId)
      candidates.push(
        await repo.findOne({
          where: { id: order.shipFromLocationId, organisationId: order.organisationId },
        }),
      );
    candidates.push(
      await repo.findOne({ where: { organisationId: order.organisationId, isDefault: true } }),
    );
    for (const loc of candidates)
      if (loc?.gstin && isValidGstin(loc.gstin))
        return {
          gstin: loc.gstin.toUpperCase(),
          locationId: loc.id,
          locationCode: loc.code,
          party: {
            name: loc.name,
            gstin: loc.gstin.toUpperCase(),
            phone: loc.contactPhone ?? null,
            line1: loc.address?.line1 ?? null,
            line2: loc.address?.line2 ?? null,
            city: loc.address?.city ?? null,
            state: loc.address?.state ?? null,
            pincode: loc.pincode ?? loc.address?.pincode ?? null,
          },
        };
    const any = await manager.findOne(InvoiceSeries, {
      where: { organisationId: order.organisationId, isActive: true },
      order: { createdAt: 'ASC' },
    });
    if (!any) return null;
    const loc = any.locationId
      ? await repo.findOne({ where: { id: any.locationId, organisationId: order.organisationId } })
      : null;
    return {
      gstin: any.gstin,
      locationId: any.locationId,
      locationCode: loc?.code ?? null,
      party: {
        name: loc?.name ?? any.gstin,
        gstin: any.gstin,
        line1: loc?.address?.line1 ?? null,
        city: loc?.address?.city ?? null,
        state: loc?.address?.state ?? null,
        pincode: loc?.pincode ?? null,
      },
    };
  }

  /** The active series for the GSTIN and year, created on demand, locked FOR UPDATE. */
  private async lockSeries(
    manager: EntityManager,
    organisationId: string,
    seller: { gstin: string; locationId: string | null; locationCode: string | null },
    fy: string,
  ): Promise<InvoiceSeries> {
    const select = () =>
      manager
        .getRepository(InvoiceSeries)
        .createQueryBuilder('s')
        .setLock('pessimistic_write')
        .where('s.organisation_id = :organisationId', { organisationId })
        .andWhere('s.gstin = :gstin', { gstin: seller.gstin })
        .andWhere('s.financial_year = :fy', { fy })
        .andWhere('s.is_active')
        .getOne();
    const found = await select();
    if (found) return found;
    // A series from an earlier year keeps its prefix; else the location code, else INV.
    const earlier = await manager.findOne(InvoiceSeries, {
      where: { organisationId, gstin: seller.gstin },
      order: { createdAt: 'DESC' },
    });
    const prefix =
      earlier?.prefix ??
      (seller.locationCode
        ?.replace(/[^A-Za-z0-9]/g, '')
        .slice(0, 2)
        .toUpperCase() ||
        'INV');
    await manager.query(
      `INSERT INTO invoice_series (organisation_id, location_id, gstin, state_code, prefix, financial_year)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (organisation_id, gstin, financial_year) WHERE is_active DO NOTHING`,
      [
        organisationId,
        seller.locationId,
        seller.gstin,
        gstinStateCode(seller.gstin) ?? seller.gstin.slice(0, 2),
        prefix,
        fy,
      ],
    );
    const created = await select();
    if (!created) throw new ConflictException('Invoice series could not be created; try again.');
    return created;
  }

  private async addException(manager: EntityManager, orderId: string, code: string) {
    await manager.query(
      `UPDATE orders SET exceptions = array_append(exceptions, $2::text)
       WHERE id = $1 AND NOT ($2::text = ANY(exceptions))`,
      [orderId, code],
    );
  }

  // ------------------------------------------------------------------ cancel

  /** Books raised a credit note for the invoice (`books.credit_note.posted`); internal only. */
  async cancelByCreditNote(
    organisationId: string,
    invoiceId: string,
    creditNoteId: string,
    actor: ChangeActor = { source: 'system' },
  ): Promise<InvoiceView> {
    await this.dataSource.transaction(async (manager) => {
      const inv = await manager
        .getRepository(Invoice)
        .createQueryBuilder('i')
        .setLock('pessimistic_write')
        .where('i.id = :invoiceId AND i.organisation_id = :organisationId', {
          invoiceId,
          organisationId,
        })
        .getOne();
      if (!inv) throw new NotFoundException(`Invoice ${invoiceId} not found`);
      if (inv.status === 'cancelled') return;
      await manager.update(
        Invoice,
        { id: inv.id },
        { status: 'cancelled', booksCreditNoteId: creditNoteId, cancelledAt: new Date() },
      );
      await manager.query(
        `UPDATE orders SET invoice_id = NULL, invoice_no = NULL WHERE id = $1 AND invoice_id = $2`,
        [inv.orderId, inv.id],
      );
      await addOutboxEvent(manager, {
        organisationId,
        eventType: 'oms.invoice.cancelled',
        aggregateType: AGGREGATE_INVOICE,
        aggregateId: inv.id,
        requestId: actor.requestId ?? null,
        payload: {
          invoiceId: inv.id,
          invoiceNo: inv.invoiceNo,
          orderId: inv.orderId,
          creditNoteId,
        },
      });
    });
    return this.get(organisationId, invoiceId);
  }

  // ------------------------------------------------------------------ read

  async list(organisationId: string, query: InvoiceListQuery): Promise<InvoicePage> {
    const limit = Math.min(Math.max(query.limit ?? 50, 1), 200);
    const offset = query.cursor
      ? Math.max(0, Number(Buffer.from(query.cursor, 'base64url').toString()) || 0)
      : 0;
    const qb = this.invoices
      .createQueryBuilder('i')
      .leftJoin(Order, 'o', 'o.id = i.order_id')
      .addSelect('o.order_no', 'order_no')
      .where('i.organisation_id = :organisationId', { organisationId });
    if (query.status) qb.andWhere('i.status = :status', { status: query.status });
    if (query.orderId) qb.andWhere('i.order_id = :orderId', { orderId: query.orderId });
    if (query.from) qb.andWhere('i.invoice_date >= :from', { from: query.from });
    if (query.to) qb.andWhere('i.invoice_date <= :to', { to: query.to });
    if (query.q?.trim()) {
      const q = `%${query.q.trim().replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
      qb.andWhere(
        new Brackets((w) =>
          w
            .where('i.invoice_no ILIKE :q', { q })
            .orWhere('o.order_no ILIKE :q', { q })
            .orWhere('i.buyer_gstin ILIKE :q', { q }),
        ),
      );
    }
    const total = await qb.getCount();
    const { entities, raw } = await qb
      .orderBy('i.invoice_date', 'DESC')
      .addOrderBy('i.issued_at', 'DESC')
      .addOrderBy('i.id', 'DESC')
      .offset(offset)
      .limit(limit)
      .getRawAndEntities();
    const items = entities.map((e, idx) =>
      Object.assign(e, { orderNo: (raw[idx] as { order_no?: string })?.order_no ?? null }),
    );
    const next = offset + items.length;
    return {
      items,
      nextCursor: next < total ? Buffer.from(String(next)).toString('base64url') : null,
      total,
    };
  }

  async get(organisationId: string, id: string): Promise<InvoiceDetail> {
    return this.viewWith(this.dataSource.manager, organisationId, id);
  }

  private async viewWith(
    manager: EntityManager,
    organisationId: string,
    id: string,
  ): Promise<InvoiceDetail> {
    const inv = await manager.findOne(Invoice, { where: { id, organisationId } });
    if (!inv) throw new NotFoundException(`Invoice ${id} not found`);
    const [lines, order] = await Promise.all([
      manager.find(InvoiceLine, { where: { invoiceId: id }, order: { lineNo: 'ASC' } }),
      manager.findOne(Order, { where: { id: inv.orderId }, select: { id: true, orderNo: true } }),
    ]);
    return Object.assign(inv, { orderNo: order?.orderNo ?? null, lines });
  }

  async forOrder(organisationId: string, orderId: string): Promise<InvoiceView[]> {
    const found = await this.invoices.manager.query(
      `SELECT 1 FROM orders WHERE id = $1 AND organisation_id = $2`,
      [orderId, organisationId],
    );
    if (!found.length) throw new NotFoundException(`Order ${orderId} not found`);
    return (await this.list(organisationId, { orderId, limit: 200 })).items;
  }

  async pdf(organisationId: string, id: string): Promise<{ invoiceNo: string; content: Buffer }> {
    const inv = await this.invoices
      .createQueryBuilder('i')
      .addSelect('i.pdf')
      .where('i.id = :id AND i.organisation_id = :organisationId', { id, organisationId })
      .getOne();
    if (!inv) throw new NotFoundException(`Invoice ${id} not found`);
    if (!inv.pdf) throw new NotFoundException('This invoice has no PDF.');
    return { invoiceNo: inv.invoiceNo, content: inv.pdf };
  }

  // ------------------------------------------------------------------ series

  listSeries(organisationId: string): Promise<InvoiceSeries[]> {
    return this.series.find({
      where: { organisationId },
      order: { isActive: 'DESC', financialYear: 'DESC', createdAt: 'ASC' },
    });
  }

  async createSeries(organisationId: string, input: SeriesInput): Promise<InvoiceSeries> {
    const gstin = input.gstin.trim().toUpperCase();
    if (!isValidGstin(gstin)) throw new BadRequestException(`${input.gstin} is not a valid GSTIN.`);
    const prefix = normalisePrefix(input.prefix);
    if (input.locationId) {
      const loc = await this.locations.findOne({
        where: { id: input.locationId, organisationId },
      });
      if (!loc) throw new BadRequestException('Unknown location.');
    }
    const fy = financialYear(new Date());
    const clash = await this.series.findOne({
      where: { organisationId, gstin, financialYear: fy, isActive: true },
    });
    if (clash)
      throw new ConflictException(
        `GSTIN ${gstin} already has an active series for ${fy} (${clash.prefix}). Deactivate it first.`,
      );
    return this.series.save(
      this.series.create({
        organisationId,
        locationId: input.locationId ?? null,
        gstin,
        stateCode: gstinStateCode(gstin) as string,
        prefix,
        financialYear: fy,
        nextNo: 1,
        isActive: true,
      }),
    );
  }

  async patchSeries(
    organisationId: string,
    id: string,
    input: { prefix?: string; isActive?: boolean },
  ): Promise<InvoiceSeries> {
    const s = await this.series.findOne({ where: { id, organisationId } });
    if (!s) throw new NotFoundException(`Invoice series ${id} not found`);
    const changes: Partial<InvoiceSeries> = { updatedAt: new Date() };
    if (input.prefix !== undefined) {
      // A prefix change mid-year would break the gapless run of numbers people already see.
      if (s.nextNo > 1 && normalisePrefix(input.prefix) !== s.prefix)
        throw new ConflictException(
          'Invoices were already issued from this series; start a new series to change the prefix.',
        );
      changes.prefix = normalisePrefix(input.prefix);
    }
    if (input.isActive !== undefined) {
      if (input.isActive && !s.isActive) {
        const clash = await this.series.findOne({
          where: { organisationId, gstin: s.gstin, financialYear: s.financialYear, isActive: true },
        });
        if (clash) throw new ConflictException('Another series is active for this GSTIN and year.');
      }
      changes.isActive = input.isActive;
    }
    await this.series.update({ id, organisationId }, changes);
    return this.series.findOneOrFail({ where: { id, organisationId } });
  }
}

function normalisePrefix(prefix: string): string {
  const p = (prefix ?? '').trim().toUpperCase();
  if (!/^[A-Z0-9]{1,6}$/.test(p))
    throw new BadRequestException('Prefix must be 1–6 letters or digits.');
  return p;
}

function buyerGstinOf(order: Order): string | null {
  const fromBilling = (order.billingAddress as unknown as { gstin?: string } | null)?.gstin;
  const fromRaw = (order.channelRaw as { buyerGstin?: string } | null)?.buyerGstin;
  const gstin = (fromBilling ?? fromRaw ?? '').trim().toUpperCase();
  return gstin && isValidGstin(gstin) ? gstin : null;
}
