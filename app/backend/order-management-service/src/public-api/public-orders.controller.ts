import {
  Body,
  Controller,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  Res,
  UseGuards,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Response } from 'express';
import { DataSource, Repository } from 'typeorm';
import { RequirePermission } from '../auth-scopes/require-permission.decorator';
import { Actor } from '../common/actor.decorator';
import { OrganisationId } from '../common/organisation-id.decorator';
import { CreateOrderDto } from '../orders/dto/create-order.dto';
import { Order } from '../orders/entities/order.entity';
import { OrdersService } from '../orders/orders.service';
import type { ChangeActor } from '../orders/status/order-status';
import { ApiKeyGuard } from './api-key.guard';
import { PublicCancelDto } from './dto';

/** Order as a brand's system sees it: no channel raw payload, no internal flags. */
export function publicOrderView(o: Order) {
  return {
    id: o.id,
    orderNo: o.orderNo,
    channel: o.channel,
    channelOrderId: o.channelOrderId,
    status: o.status,
    paymentMode: o.paymentMode,
    paymentStatus: o.paymentStatus,
    totalPaise: o.totalPaise,
    codToCollectPaise: o.codToCollectPaise,
    customerName: o.customerName,
    shippingAddress: o.shippingAddress,
    orderDate: o.orderDate,
    invoiceNo: o.invoiceNo ?? null,
    lines: (o.lines ?? []).map((l) => ({
      lineNo: l.lineNo,
      sku: l.sku,
      title: l.titleSnapshot,
      qty: l.qtyOrdered,
      unitPricePaise: l.unitPricePaise,
      status: l.status,
    })),
  };
}

/**
 * Public API for a brand's own systems (Build Spec 1 §11; ClickPost order-create / track API).
 * Authenticated by `x-api-key` with per-key scopes and rate limit; tenant comes from the key.
 */
@Controller('public/orders')
@UseGuards(ApiKeyGuard)
export class PublicOrdersController {
  constructor(
    private readonly orders: OrdersService,
    @InjectRepository(Order) private readonly repo: Repository<Order>,
    private readonly dataSource: DataSource,
  ) {}

  /** Idempotent on `channelOrderId`: a repeat returns the existing order with 200. */
  @Post()
  @RequirePermission('oms.orders.create')
  async create(
    @OrganisationId() organisationId: string,
    @Body() dto: CreateOrderDto,
    @Actor() actor: ChangeActor,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.orders.create(organisationId, { ...dto, channel: 'api' }, {
      ...actor,
      source: 'api',
    } as ChangeActor);
    res.status(result.duplicate ? 200 : 201);
    return { duplicate: result.duplicate, order: publicOrderView(result.order) };
  }

  @Get(':orderNo')
  @RequirePermission('oms.orders.read')
  async get(@OrganisationId() organisationId: string, @Param('orderNo') orderNo: string) {
    return publicOrderView(await this.byNo(organisationId, orderNo));
  }

  @Get(':orderNo/tracking')
  @RequirePermission('oms.shipments.read')
  async tracking(@OrganisationId() organisationId: string, @Param('orderNo') orderNo: string) {
    const order = await this.byNo(organisationId, orderNo);
    const shipments: Record<string, unknown>[] = await this.dataSource.query(
      `SELECT id, shipment_no AS "shipmentNo", awb, courier_code AS "courier", sub_courier AS "subCourier",
              status, expected_delivery_date AS "expectedDeliveryDate", delivered_at AS "deliveredAt",
              last_event_at AS "lastEventAt", last_event_status AS "lastEventStatus",
              last_event_location AS "lastEventLocation"
         FROM shipments WHERE organisation_id = $1 AND order_id = $2 AND direction = 'forward'
        ORDER BY created_at`,
      [organisationId, order.id],
    );
    const events: { shipment_id: string }[] = shipments.length
      ? await this.dataSource.query(
          `SELECT shipment_id, mapped_status AS "status", courier_status_text AS "description",
                  location, event_at AS "at"
             FROM shipment_tracking_events
            WHERE organisation_id = $1 AND shipment_id = ANY($2) ORDER BY event_at DESC`,
          [organisationId, shipments.map((s) => s.id)],
        )
      : [];
    return {
      orderNo: order.orderNo,
      status: order.status,
      shipments: shipments.map((s) => ({
        ...s,
        events: events
          .filter((e) => e.shipment_id === s.id)
          .map(({ shipment_id: _s, ...e }) => (void _s, e)),
      })),
    };
  }

  @Post(':orderNo/cancel')
  @HttpCode(200)
  @RequirePermission('oms.orders.cancel')
  async cancel(
    @OrganisationId() organisationId: string,
    @Param('orderNo') orderNo: string,
    @Body() dto: PublicCancelDto,
    @Actor() actor: ChangeActor,
  ) {
    const order = await this.byNo(organisationId, orderNo);
    await this.orders.cancel(
      organisationId,
      order.id,
      { reasonCode: dto.reasonCode ?? 'customer_request', note: dto.note },
      { ...actor, source: 'api' } as ChangeActor,
    );
    return publicOrderView(await this.byNo(organisationId, orderNo));
  }

  private async byNo(organisationId: string, orderNo: string): Promise<Order> {
    const order = await this.repo.findOne({
      where: [
        { organisationId, orderNo },
        { organisationId, channelOrderId: orderNo },
      ],
      relations: { lines: true },
      order: { lines: { lineNo: 'ASC' } },
    });
    if (!order) throw new NotFoundException(`Order ${orderNo} not found`);
    return order;
  }
}
