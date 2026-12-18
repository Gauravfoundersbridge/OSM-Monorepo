import { Injectable, Logger, Optional } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { ShipmentStatus } from '@oms/oms-domain';
import { DataSource, EntityManager } from 'typeorm';
import { QueryDeepPartialEntity } from 'typeorm/query-builder/QueryPartialEntity';
import { Order } from '../orders/entities/order.entity';
import { Shipment } from '../shipments/entities/shipment.entity';
import { ShipmentTrackingEvent, TrackingSource } from '../shipments/entities/tracking.entity';
import { transitionShipment } from '../shipments/shipment-status';
import type { RawCourierScan } from '../shipping/adapters/courier-adapter';
import { TrackingPageSettingsService } from '../settings/tracking-page-settings.service';
import { computeDelayed, computeStuck, pathTo } from './derive';
import { triggersForReached } from './notifications/notification-policy';
import { ShipmentNotificationService } from './notifications/shipment-notification.service';
import { NDR_REASONS, mapScan } from './status-maps';
import { NdrScanFacts, NdrService } from '../ndr/ndr.service';

export interface IngestResult {
  shipmentId: string;
  received: number;
  inserted: number;
  duplicates: number;
  from: ShipmentStatus;
  to: ShipmentStatus;
  /** Scans whose status the machine refused (kept as events, status unchanged). */
  refused: { code: string; reason: string }[];
  notificationsQueued: number;
}

/** Courier scans → events → shipment status (Build Spec 1 §6.5). One transaction per shipment. */
@Injectable()
export class TrackingIngestService {
  private readonly logger = new Logger(TrackingIngestService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly notifications: ShipmentNotificationService,
    private readonly settings: TrackingPageSettingsService,
    /** Phase 6: opens / closes NDR cases from scans (absent in narrow unit tests). */
    @Optional() private readonly ndr?: NdrService,
  ) {}

  async ingest(
    shipmentId: string,
    organisationId: string,
    scans: RawCourierScan[],
    source: TrackingSource,
  ): Promise<IngestResult> {
    const settings = await this.settings.get(organisationId);
    const outcome = await this.dataSource.transaction((manager) =>
      this.ingestInTransaction(
        manager,
        shipmentId,
        organisationId,
        scans,
        source,
        settings.stuckAfterHours,
      ),
    );
    // Phase 6: prompt the customer / apply immediate NDR rules after the scans committed.
    if (outcome.ndrCaseId && this.ndr)
      await this.ndr.afterRaised(organisationId, outcome.ndrCaseId);
    if (outcome.toSend.length) {
      const shipment = await this.dataSource.manager.findOneByOrFail(Shipment, { id: shipmentId });
      const order = await this.dataSource.manager.findOneBy(Order, { id: shipment.orderId });
      const base = process.env.PUBLIC_TRACKING_BASE_URL ?? 'http://localhost:3000';
      await this.notifications
        .dispatch(shipment, outcome.toSend, {
          orderNo: order?.orderNo ?? null,
          awb: shipment.awb,
          courier: shipment.courierCode,
          status: shipment.status,
          expectedDeliveryDate: shipment.expectedDeliveryDate,
          trackingUrl: `${base}/track/${settings.slug}/${shipment.awb ?? shipment.shipmentNo}`,
        })
        .catch((error: unknown) =>
          this.logger.error(`Notification dispatch failed: ${String(error)}`),
        );
    }
    return outcome.result;
  }

  private async ingestInTransaction(
    manager: EntityManager,
    shipmentId: string,
    organisationId: string,
    scans: RawCourierScan[],
    source: TrackingSource,
    stuckAfterHours: number,
  ): Promise<{
    result: IngestResult;
    toSend: { id: string; to: string }[];
    ndrCaseId: string | null;
  }> {
    const shipment = await manager
      .getRepository(Shipment)
      .createQueryBuilder('s')
      .setLock('pessimistic_write')
      .where('s.id = :shipmentId AND s.organisation_id = :organisationId', {
        shipmentId,
        organisationId,
      })
      .getOneOrFail();
    const startStatus = shipment.status;
    const ordered = [...scans].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
    const reached: ShipmentStatus[] = [];
    const refused: IngestResult['refused'] = [];
    let inserted = 0;
    let attempts = shipment.attempts;
    let lastEventAt = shipment.lastEventAt;
    let lastEventStatus = shipment.lastEventStatus;
    let lastEventLocation = shipment.lastEventLocation;
    let expectedDeliveryDate = shipment.expectedDeliveryDate;
    let ndrScan: NdrScanFacts | null = null;

    for (const scan of ordered) {
      const at = new Date(scan.at);
      const mapped = mapScan(shipment.courierCode, scan.code, scan.text);
      const insert = await manager
        .createQueryBuilder()
        .insert()
        .into(ShipmentTrackingEvent)
        .values({
          organisationId,
          shipmentId: shipment.id,
          awb: scan.awb || shipment.awb || shipment.shipmentNo,
          courierStatusCode: scan.code.slice(0, 64),
          courierStatusText: scan.text?.slice(0, 255) ?? null,
          mappedStatus: mapped.status,
          clickpostStatusCode: mapped.clickpostCode,
          ndrReason: ndrBucket(scan.ndrReason, mapped.ndrReason),
          location: scan.location?.slice(0, 120) ?? null,
          eventAt: at,
          source,
          raw: (scan.raw ?? {}) as never,
        })
        .orIgnore()
        .returning(['id'])
        .execute();
      if (!(insert.raw as unknown[]).length) continue; // duplicate scan
      inserted++;
      if (mapped.attempt) attempts++;
      if (mapped.status === 'ndr' && (!ndrScan || at >= ndrScan.at))
        ndrScan = {
          reasonCode: ndrBucket(scan.ndrReason, mapped.ndrReason),
          // The courier's own reason (code + text) stays readable on the NDR case.
          raw: [scan.ndrReason, scan.text].filter(Boolean).join(' — ').slice(0, 500) || scan.code,
          at,
          location: scan.location?.slice(0, 120) ?? null,
        };
      if (scan.expectedDeliveryDate) expectedDeliveryDate = scan.expectedDeliveryDate;

      // Older than what we already applied: keep the event, do not move the status back.
      if (lastEventAt && at < lastEventAt) continue;
      lastEventAt = at;
      lastEventStatus = (scan.text || scan.code).slice(0, 120);
      lastEventLocation = scan.location?.slice(0, 120) ?? lastEventLocation;

      if (!mapped.status || mapped.status === shipment.status) continue;
      const path = pathTo(shipment.status, mapped.status);
      if (!path) {
        refused.push({
          code: scan.code,
          reason: `Cannot move from ${shipment.status} to ${mapped.status}`,
        });
        continue;
      }
      for (const action of path) {
        const before = shipment.status;
        const changes: QueryDeepPartialEntity<Shipment> = {};
        await transitionShipment(manager, shipment, action, {
          actor: { source: 'courier', by: null },
          note: `${scan.text || scan.code}${scan.location ? ` (${scan.location})` : ''}`.slice(
            0,
            500,
          ),
          changes: this.stampsFor(action, at, scan, changes),
        });
        if (shipment.status !== before) reached.push(shipment.status);
      }
    }

    const now = new Date();
    const stuckFlag = computeStuck(shipment.status, lastEventAt, stuckAfterHours, now);
    const delayed = computeDelayed(shipment.status, expectedDeliveryDate, now);
    await manager.update(
      Shipment,
      { id: shipment.id },
      {
        attempts,
        lastEventAt,
        lastEventStatus,
        lastEventLocation,
        expectedDeliveryDate,
        isStuck: stuckFlag,
        isDelayed: delayed,
        ...(source === 'poll' ? { lastPolledAt: now } : {}),
      },
    );
    const fresh = await manager.findOneByOrFail(Shipment, { id: shipment.id });
    const toSend = await this.notifications.record(manager, fresh, triggersForReached(reached));
    const ndrCaseId = this.ndr
      ? await this.ndr.onTracking(manager, fresh, reached, inserted ? ndrScan : null)
      : null;
    return {
      toSend,
      ndrCaseId,
      result: {
        shipmentId: shipment.id,
        received: scans.length,
        inserted,
        duplicates: scans.length - inserted,
        from: startStatus,
        to: shipment.status,
        refused,
        notificationsQueued: toSend.length,
      },
    };
  }

  /** Timestamps written with the transition (first delivered stores POD). */
  private stampsFor(
    action: string,
    at: Date,
    scan: RawCourierScan,
    changes: QueryDeepPartialEntity<Shipment>,
  ): QueryDeepPartialEntity<Shipment> {
    switch (action) {
      case 'pick_up':
        changes.pickedUpAt = at;
        break;
      case 'deliver':
        changes.deliveredAt = at;
        changes.pod = {
          receiverName: scan.pod?.receiverName ?? null,
          relation: scan.pod?.relation ?? null,
          otpVerified: scan.pod?.otpVerified ?? false,
          deliveredAt: at.toISOString(),
          location: scan.location ?? null,
        };
        break;
      case 'initiate_rto':
        changes.rtoInitiatedAt = at;
        break;
      case 'rto_deliver':
        changes.rtoDeliveredAt = at;
        break;
    }
    return changes;
  }
}

/**
 * NDR bucket to store (design note 09): the adapter's reason when it is already one of our
 * buckets (ClickPost sends bucket codes), else the status map's bucket from the courier code /
 * text. A courier's raw reason ("011 Consignee not available") never becomes the reason code.
 */
export function ndrBucket(
  scanReason: string | null | undefined,
  mapped: string | null,
): string | null {
  if (scanReason && (NDR_REASONS as readonly string[]).includes(scanReason)) return scanReason;
  return mapped ?? (scanReason ? 'other' : null);
}
