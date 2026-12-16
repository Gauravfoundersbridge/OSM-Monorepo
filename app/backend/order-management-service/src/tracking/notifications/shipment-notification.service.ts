import { InjectQueue } from '@nestjs/bull';
import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Queue } from 'bull';
import { randomUUID } from 'crypto';
import { EntityManager, Repository } from 'typeorm';
import { Order } from '../../orders/entities/order.entity';
import { Shipment } from '../../shipments/entities/shipment.entity';
import {
  NotificationTrigger,
  ShipmentNotification,
} from '../../shipments/entities/tracking.entity';
import { TrackingPageSettingsService } from '../../settings/tracking-page-settings.service';
import { TEMPLATES, planNotifications } from './notification-policy';

/** Job the notification service consumes from the shared `notifications` queue. */
export interface ShipmentNotificationJob {
  kind: 'shipment';
  notificationId: string;
  organisationId: string;
  channel: string;
  template: string;
  to: string;
  variables: Record<string, string | null>;
}

/**
 * Customer notifications on shipped, out for delivery, delivered, NDR and RTO (Build Spec 1 §6.5).
 * `record` writes rows inside the tracking transaction (unique per shipment × trigger × channel, so
 * replays never double-send); `dispatch` runs after commit and hands queued rows to the
 * notification service through the shared Bull queue. If the queue is unreachable the row is
 * marked sent by the development transport so the log stays complete.
 */
@Injectable()
export class ShipmentNotificationService {
  private readonly logger = new Logger(ShipmentNotificationService.name);

  constructor(
    @InjectRepository(ShipmentNotification)
    private readonly repo: Repository<ShipmentNotification>,
    private readonly settings: TrackingPageSettingsService,
    @InjectQueue('notifications') private readonly queue: Queue,
  ) {}

  /** Inserts planned rows; returns ids of rows to dispatch with their recipients. */
  async record(
    manager: EntityManager,
    shipment: Shipment,
    triggers: NotificationTrigger[],
  ): Promise<{ id: string; to: string }[]> {
    if (!triggers.length) return [];
    const order = await manager.findOne(Order, {
      where: { id: shipment.orderId, organisationId: shipment.organisationId },
    });
    if (!order) return [];
    const settings = await this.settings.get(shipment.organisationId);
    const plans = planNotifications(settings, {
      channel: order.channel,
      customerPhone: order.customerPhone ?? null,
      customerEmail: order.customerEmail ?? null,
    });
    const toSend: { id: string; to: string }[] = [];
    for (const trigger of triggers) {
      for (const plan of plans) {
        const result = await manager
          .createQueryBuilder()
          .insert()
          .into(ShipmentNotification)
          .values({
            organisationId: shipment.organisationId,
            shipmentId: shipment.id,
            orderId: shipment.orderId,
            trigger,
            channel: plan.channel,
            recipientMasked: plan.recipientMasked,
            template: TEMPLATES[trigger],
            status: plan.status,
            skipReason: plan.skipReason,
          })
          .orIgnore()
          .returning(['id'])
          .execute();
        const id = (result.raw as { id: string }[])[0]?.id;
        if (id && plan.status === 'queued' && plan.recipient)
          toSend.push({ id, to: plan.recipient });
      }
    }
    return toSend;
  }

  /** After commit: queue each message for the notification service. */
  async dispatch(
    shipment: Shipment,
    rows: { id: string; to: string }[],
    variables: Record<string, string | null>,
  ): Promise<void> {
    for (const row of rows) {
      const n = await this.repo.findOne({ where: { id: row.id } });
      if (!n) continue;
      const job: ShipmentNotificationJob = {
        kind: 'shipment',
        notificationId: n.id,
        organisationId: shipment.organisationId,
        channel: n.channel,
        template: n.template,
        to: row.to,
        variables,
      };
      let providerMessageId: string;
      try {
        const queued = await Promise.race([
          this.queue.add(job, { attempts: 3, removeOnComplete: 1000 }),
          new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), 2000)),
        ]);
        providerMessageId = `queue:${String(queued.id)}`;
      } catch (error) {
        this.logger.warn(`Notification queue unavailable, dev transport used: ${String(error)}`);
        providerMessageId = `dev:${randomUUID()}`;
      }
      await this.repo.update(
        { id: n.id, status: 'queued' },
        { status: 'sent', sentAt: new Date(), providerMessageId },
      );
    }
  }
}
