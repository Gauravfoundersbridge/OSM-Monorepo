import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { SHIPMENT_STATUS_LABELS, ShipmentStatus } from '@oms/oms-domain';
import { DataSource } from 'typeorm';
import { COURIER_PROVIDERS } from '../couriers/providers';
import { Order } from '../orders/entities/order.entity';
import { Shipment } from '../shipments/entities/shipment.entity';
import { ShipmentTrackingEvent } from '../shipments/entities/tracking.entity';
import { TrackingPageSettingsService } from '../settings/tracking-page-settings.service';

export interface PublicStep {
  key: string;
  label: string;
  done: boolean;
  at: string | null;
}

export interface PublicTrackingView {
  brand: {
    name: string;
    logoUrl: string | null;
    primaryColor: string;
    supportEmail: string | null;
    supportPhone: string | null;
    helpUrl: string | null;
  };
  shipment: {
    awb: string | null;
    orderNo: string;
    courierName: string | null;
    status: string;
    statusLabel: string;
    steps: PublicStep[];
    expectedDeliveryDate: string | null;
    deliveredAt: string | null;
    destinationCity: string | null;
    events: { at: string; status: string; location: string | null }[];
  };
}

const RANK: Partial<Record<ShipmentStatus, number>> = {
  created: 1,
  label_generated: 1,
  manifested: 1,
  picked_up: 2,
  in_transit: 3,
  ndr: 3,
  out_for_delivery: 4,
  delivered: 5,
};

/** Customer-facing words for a status (no courier jargon). */
const CUSTOMER_LABEL: Partial<Record<ShipmentStatus | 'ordered', string>> = {
  ordered: 'Order placed',
  created: 'Order confirmed, packing',
  label_generated: 'Ready to ship',
  manifested: 'Ready to ship',
  picked_up: 'Shipped',
  in_transit: 'In transit',
  out_for_delivery: 'Out for delivery',
  delivered: 'Delivered',
  ndr: 'Delivery attempt failed',
  rto_initiated: 'Returning to seller',
  rto_in_transit: 'Returning to seller',
  rto_delivered: 'Returned to seller',
  lost: 'Delayed – we are looking into it',
  damaged: 'Delayed – we are looking into it',
  cancelled: 'Shipment cancelled',
};

/**
 * Public tracking page data (`/track/{slug}/{awb or order no}`, Build Spec 1 §6.5). Shows the brand,
 * steps, timeline and expected date; never the customer's name, phone, email or street address —
 * only the destination city.
 */
@Injectable()
export class PublicTrackingService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly settings: TrackingPageSettingsService,
  ) {}

  async track(slug: string, ref: string): Promise<PublicTrackingView> {
    const page = await this.settings.findBySlug(slug.toLowerCase());
    const reference = ref.trim();
    if (!page || !reference || reference.length > 64)
      throw new NotFoundException('No shipment found for this tracking number.');
    const org = page.organisationId;
    const shipments = this.dataSource.getRepository(Shipment);
    let shipment = await shipments.findOne({ where: { organisationId: org, awb: reference } });
    let order: Order | null = null;
    if (!shipment) {
      order = await this.dataSource.getRepository(Order).findOne({
        where: [
          { organisationId: org, orderNo: reference },
          { organisationId: org, channelOrderNo: reference },
        ],
      });
      if (!order) throw new NotFoundException('No shipment found for this tracking number.');
      shipment = await shipments
        .createQueryBuilder('s')
        .where('s.organisation_id = :org AND s.order_id = :orderId', { org, orderId: order.id })
        .orderBy(`CASE WHEN s.status = 'cancelled' THEN 1 ELSE 0 END`, 'ASC')
        .addOrderBy('s.created_at', 'DESC')
        .getOne();
    } else {
      order = await this.dataSource
        .getRepository(Order)
        .findOne({ where: { id: shipment.orderId } });
    }
    const brand = {
      name: page.brandName,
      logoUrl: page.logoUrl,
      primaryColor: page.primaryColor,
      supportEmail: page.supportEmail,
      supportPhone: page.supportPhone,
      helpUrl: page.helpUrl,
    };
    if (!shipment) {
      return {
        brand,
        shipment: {
          awb: null,
          orderNo: order!.orderNo,
          courierName: null,
          status: 'ordered',
          statusLabel: CUSTOMER_LABEL.ordered!,
          steps: buildSteps('ordered', order!.orderDate ?? order!.createdAt, null),
          expectedDeliveryDate: null,
          deliveredAt: null,
          destinationCity: order!.shippingAddress?.city ?? null,
          events: [],
        },
      };
    }
    const events = await this.dataSource.getRepository(ShipmentTrackingEvent).find({
      where: { shipmentId: shipment.id },
      order: { eventAt: 'DESC' },
      take: 100,
    });
    return {
      brand,
      shipment: {
        awb: shipment.awb,
        orderNo: order?.orderNo ?? shipment.shipmentNo,
        courierName:
          COURIER_PROVIDERS.find((p) => p.code === shipment!.courierCode)?.name ??
          shipment.courierCode,
        status: shipment.status,
        statusLabel: CUSTOMER_LABEL[shipment.status] ?? SHIPMENT_STATUS_LABELS[shipment.status],
        steps: buildSteps(shipment.status, order?.orderDate ?? shipment.createdAt, shipment),
        expectedDeliveryDate: isFinished(shipment.status) ? null : shipment.expectedDeliveryDate,
        deliveredAt: shipment.deliveredAt?.toISOString() ?? null,
        destinationCity: shipment.destinationCity,
        events: events.map((e) => ({
          at: e.eventAt.toISOString(),
          status: publicEventText(e),
          location: e.location,
        })),
      },
    };
  }
}

function isFinished(status: string): boolean {
  return ['delivered', 'rto_delivered', 'cancelled', 'lost', 'damaged'].includes(status);
}

/** Courier text without the "Status – " prefix; mapped label when the courier sent none. */
function publicEventText(e: ShipmentTrackingEvent): string {
  const text = e.courierStatusText?.split(' – ').pop()?.trim();
  if (text) return text;
  return e.mappedStatus ? SHIPMENT_STATUS_LABELS[e.mappedStatus] : 'Update';
}

type StepSource = Pick<
  Shipment,
  | 'createdAt'
  | 'pickedUpAt'
  | 'deliveredAt'
  | 'statusChangedAt'
  | 'rtoInitiatedAt'
  | 'rtoDeliveredAt'
> | null;

export function buildSteps(
  status: ShipmentStatus | 'ordered',
  orderedAt: Date | string,
  s: StepSource,
): PublicStep[] {
  const iso = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString() : null);
  if (status === 'rto_initiated' || status === 'rto_in_transit' || status === 'rto_delivered') {
    return [
      { key: 'ordered', label: 'Order placed', done: true, at: iso(orderedAt) },
      { key: 'shipped', label: 'Shipped', done: true, at: iso(s?.pickedUpAt) },
      { key: 'returning', label: 'Returning to seller', done: true, at: iso(s?.rtoInitiatedAt) },
      {
        key: 'returned',
        label: 'Returned',
        done: status === 'rto_delivered',
        at: iso(s?.rtoDeliveredAt),
      },
    ];
  }
  const rank = status === 'ordered' ? 0 : (RANK[status] ?? 0);
  const ofdAt = status === 'out_for_delivery' ? s?.statusChangedAt : null;
  return [
    { key: 'ordered', label: 'Order placed', done: true, at: iso(orderedAt) },
    { key: 'packed', label: 'Packed', done: rank >= 1, at: iso(rank >= 1 ? s?.createdAt : null) },
    { key: 'shipped', label: 'Shipped', done: rank >= 2, at: iso(s?.pickedUpAt) },
    { key: 'in_transit', label: 'In transit', done: rank >= 3, at: null },
    { key: 'out_for_delivery', label: 'Out for delivery', done: rank >= 4, at: iso(ofdAt) },
    { key: 'delivered', label: 'Delivered', done: rank >= 5, at: iso(s?.deliveredAt) },
  ];
}
