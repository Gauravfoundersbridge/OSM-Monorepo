import {
  BadGatewayException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, IsNull, Repository } from 'typeorm';
import { ListResult, clampLimit, fetchCursorPage, parseSort, SortField } from '../common/list';
import { CourierAccount } from '../couriers/courier-account.entity';
import { Location } from '../master-data/entities/location.entity';
import { todayIst } from '../rate-cards/rate-cards.service';
import { CourierAdapterRegistry } from '../shipping/adapters/courier-adapter.registry';
import { Manifest, Pickup, PickupStatus } from '../shipments/entities/manifest.entity';
import { Shipment } from '../shipments/entities/shipment.entity';
import type { ShipmentActor } from '../shipments/shipment-status';
import { CreatePickupDto, ListPickupsQuery, PickupTab } from './pickups.dto';

export interface PickupRow {
  id: string;
  locationId: string;
  locationName: string | null;
  courierAccountId: string;
  courierLabel: string | null;
  pickupDate: string;
  slot: string | null;
  expectedCount: number;
  pickedCount: number;
  courierPickupId: string | null;
  status: PickupStatus;
  requestedAt: Date;
  completedAt: Date | null;
  failureReason: string | null;
}

const OPEN: PickupStatus[] = ['requested', 'scheduled'];
const WAITING_FOR_PICKUP = ['label_generated', 'manifested'] as const;

const SORTS: Record<string, SortField<Pickup>> = {
  pickupDate: { expression: 'p.pickup_date', type: 'date', value: (p) => p.pickupDate },
  requestedAt: {
    expression: 'p.requested_at',
    type: 'timestamptz',
    value: (p) => p.requestedAt.toISOString(),
  },
};

/** Where a tab filter lands (`today` and `upcoming` are by date; `missed` includes failed). */
export function tabWhere(
  tab: PickupTab,
  today: string,
): { sql: string; params: Record<string, unknown> } | null {
  switch (tab) {
    case 'today':
      return { sql: 'p.pickup_date = :today', params: { today } };
    case 'upcoming':
      return {
        sql: "p.pickup_date > :today AND p.status IN ('requested', 'scheduled')",
        params: { today },
      };
    case 'completed':
      return { sql: "p.status IN ('completed', 'partial')", params: {} };
    case 'missed':
      return { sql: "p.status IN ('missed', 'failed')", params: {} };
    case 'cancelled':
      return { sql: "p.status = 'cancelled'", params: {} };
    default:
      return null;
  }
}

/**
 * Pickups (P3, Build Spec 1 §6.4 `/oms/shipments/pickups`): per location per courier per day,
 * requested through the courier adapter; the courier's pickup scans (P4) complete them.
 */
@Injectable()
export class PickupsService {
  constructor(
    private readonly dataSource: DataSource,
    @InjectRepository(Pickup) private readonly pickups: Repository<Pickup>,
    @InjectRepository(Shipment) private readonly shipments: Repository<Shipment>,
    @InjectRepository(CourierAccount) private readonly accounts: Repository<CourierAccount>,
    @InjectRepository(Location) private readonly locations: Repository<Location>,
    private readonly adapters: CourierAdapterRegistry,
  ) {}

  /** Open pickups from earlier days with nothing picked up become `missed` (courier health). */
  async markMissed(organisationId: string): Promise<void> {
    await this.pickups
      .createQueryBuilder()
      .update(Pickup)
      .set({ status: 'missed', failureReason: 'The courier did not pick up on the day.' })
      .where('organisation_id = :organisationId', { organisationId })
      .andWhere("status IN ('requested', 'scheduled')")
      .andWhere('pickup_date < :today', { today: todayIst() })
      .andWhere('picked_count = 0')
      .execute();
  }

  async list(organisationId: string, q: ListPickupsQuery): Promise<ListResult<PickupRow>> {
    await this.markMissed(organisationId);
    const today = todayIst();
    const base = () => {
      const b = this.pickups
        .createQueryBuilder('p')
        .where('p.organisation_id = :organisationId', { organisationId });
      if (q.locationId) b.andWhere('p.location_id = :locationId', { locationId: q.locationId });
      if (q.courierAccountId)
        b.andWhere('p.courier_account_id = :cid', { cid: q.courierAccountId });
      return b;
    };
    const tabs: Record<string, number> = { all: await base().getCount() };
    for (const tab of ['today', 'upcoming', 'completed', 'missed', 'cancelled'] as const) {
      const w = tabWhere(tab, today)!;
      tabs[tab] = await base().andWhere(w.sql, w.params).getCount();
    }
    const filtered = base();
    const w = tabWhere(q.tab ?? 'all', today);
    if (w) filtered.andWhere(w.sql, w.params);
    const total = await filtered.clone().getCount();
    const page = await fetchCursorPage(filtered, parseSort(q.sort, SORTS, '-pickupDate'), {
      cursor: q.cursor,
      limit: clampLimit(q.limit),
      idColumn: 'p.id',
    });
    return {
      items: await this.rows(organisationId, page.items),
      nextCursor: page.nextCursor,
      total,
      facets: { tabs },
    };
  }

  private async rows(organisationId: string, list: Pickup[]): Promise<PickupRow[]> {
    if (!list.length) return [];
    const [locations, accounts] = await Promise.all([
      this.locations.find({
        where: { organisationId, id: In([...new Set(list.map((p) => p.locationId))]) },
      }),
      this.accounts.find({
        where: { organisationId, id: In([...new Set(list.map((p) => p.courierAccountId))]) },
      }),
    ]);
    const loc = new Map(locations.map((l) => [l.id, l.name]));
    const acc = new Map(accounts.map((a) => [a.id, a.label]));
    return list.map((p) => ({
      id: p.id,
      locationId: p.locationId,
      locationName: loc.get(p.locationId) ?? null,
      courierAccountId: p.courierAccountId,
      courierLabel: acc.get(p.courierAccountId) ?? null,
      pickupDate: p.pickupDate,
      slot: p.slot,
      expectedCount: p.expectedCount,
      pickedCount: p.pickedCount,
      courierPickupId: p.courierPickupId,
      status: p.status,
      requestedAt: p.requestedAt,
      completedAt: p.completedAt,
      failureReason: p.failureReason,
    }));
  }

  async get(organisationId: string, id: string): Promise<PickupRow> {
    const p = await this.pickups.findOne({ where: { id, organisationId } });
    if (!p) throw new NotFoundException('Pickup not found.');
    return (await this.rows(organisationId, [p]))[0];
  }

  /** Requests a pickup; an open pickup for the same location, courier and day is reused. */
  async create(
    organisationId: string,
    dto: CreatePickupDto,
    actor: ShipmentActor,
  ): Promise<PickupRow> {
    const [location, account] = await Promise.all([
      this.locations.findOne({ where: { id: dto.locationId, organisationId } }),
      this.accounts.findOne({ where: { id: dto.courierAccountId, organisationId } }),
    ]);
    if (!location) throw new NotFoundException('Location not found.');
    if (!account) throw new NotFoundException('Courier account not found.');
    const pickupDate = dto.pickupDate ?? todayIst();
    if (pickupDate < todayIst())
      throw new ConflictException('A pickup cannot be requested for a past date.');
    const existing = await this.pickups.findOne({
      where: {
        organisationId,
        locationId: location.id,
        courierAccountId: account.id,
        pickupDate,
        status: In(OPEN),
      },
    });
    if (existing) {
      await this.attachShipments(organisationId, existing);
      return this.get(organisationId, existing.id);
    }
    const waiting = await this.shipments.count({
      where: {
        organisationId,
        shipFromLocationId: location.id,
        courierAccountId: account.id,
        status: In([...WAITING_FOR_PICKUP]),
      },
    });
    const pickupLocationName =
      account.registeredLocations.find((r) => r.locationId === location.id)?.courierCode ??
      location.code;
    let answer: { courierPickupId: string; status: 'requested' | 'scheduled' };
    try {
      const adapter = await this.adapters.forAccount(account);
      answer = await adapter.requestPickup(account, {
        pickupLocationName,
        pickupDate,
        slot: dto.slot ?? null,
        expectedCount: Math.max(1, waiting),
      });
    } catch (error) {
      throw new BadGatewayException(
        `The courier did not accept the pickup request: ${(error as Error).message}`,
      );
    }
    const pickup = await this.pickups.save(
      this.pickups.create({
        organisationId,
        locationId: location.id,
        courierAccountId: account.id,
        pickupDate,
        slot: dto.slot ?? null,
        expectedCount: waiting,
        pickedCount: 0,
        courierPickupId: answer.courierPickupId,
        status: answer.status,
        requestedAt: new Date(),
        requestedBy: actor.by ?? null,
      }),
    );
    await this.attachShipments(organisationId, pickup);
    return this.get(organisationId, pickup.id);
  }

  /** Links waiting shipments and that day's manifests to the pickup and refreshes the count. */
  private async attachShipments(organisationId: string, pickup: Pickup): Promise<void> {
    const where = {
      organisationId,
      shipFromLocationId: pickup.locationId,
      courierAccountId: pickup.courierAccountId,
      status: In([...WAITING_FOR_PICKUP]),
    };
    await this.shipments.update({ ...where, pickupId: IsNull() }, { pickupId: pickup.id });
    await this.dataSource.manager.update(
      Manifest,
      {
        organisationId,
        locationId: pickup.locationId,
        courierAccountId: pickup.courierAccountId,
        pickupDate: pickup.pickupDate,
        pickupId: IsNull(),
      },
      { pickupId: pickup.id },
    );
    const expected = await this.shipments.count({ where: { organisationId, pickupId: pickup.id } });
    await this.pickups.update({ id: pickup.id }, { expectedCount: expected });
  }

  async cancel(organisationId: string, id: string): Promise<PickupRow> {
    const p = await this.pickups.findOne({ where: { id, organisationId } });
    if (!p) throw new NotFoundException('Pickup not found.');
    if (!OPEN.includes(p.status))
      throw new ConflictException(`The pickup is ${p.status}; it cannot be cancelled.`);
    await this.dataSource.transaction(async (manager) => {
      await manager.update(Pickup, { id }, { status: 'cancelled' });
      await manager.update(
        Shipment,
        { organisationId, pickupId: id, status: In([...WAITING_FOR_PICKUP]) },
        { pickupId: null },
      );
    });
    return this.get(organisationId, id);
  }

  /** Bulk "request pickup": one pickup per location + courier for today. */
  async requestForShipments(organisationId: string, ids: string[], actor: ShipmentActor) {
    const list = await this.shipments.find({ where: { organisationId, id: In(ids) } });
    const byId = new Map(list.map((s) => [s.id, s]));
    const results: { id: string; ok: boolean; error?: string }[] = [];
    const done = new Map<string, string | Error>();
    for (const id of ids) {
      const s = byId.get(id);
      if (!s) {
        results.push({ id, ok: false, error: 'Shipment not found.' });
        continue;
      }
      if (!(WAITING_FOR_PICKUP as readonly string[]).includes(s.status)) {
        results.push({
          id,
          ok: false,
          error: `The shipment is ${s.status.replace(/_/g, ' ')}; generate the label first.`,
        });
        continue;
      }
      const key = `${s.shipFromLocationId}|${s.courierAccountId}`;
      if (!done.has(key)) {
        try {
          const row = await this.create(
            organisationId,
            { locationId: s.shipFromLocationId, courierAccountId: s.courierAccountId },
            actor,
          );
          done.set(key, row.id);
        } catch (error) {
          done.set(key, error as Error);
        }
      }
      const outcome = done.get(key);
      results.push(
        outcome instanceof Error ? { id, ok: false, error: outcome.message } : { id, ok: true },
      );
    }
    return results;
  }
}
