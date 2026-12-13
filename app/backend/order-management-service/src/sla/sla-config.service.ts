import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DAY_KEYS, isValidTimezone, parseTime } from '@oms/oms-domain';
import type { BusinessHours, LocationCalendar } from '@oms/oms-domain';
import { DataSource, In, Repository } from 'typeorm';
import { CourierAccount } from '../couriers/courier-account.entity';
import { Location } from '../master-data/entities/location.entity';
import { LocationCalendarDto, LocationCutoffInputDto, SlaDefinitionInputDto } from './dto/sla.dto';
import { LocationCutoff, SlaDefinition } from './entities/sla.entities';

export interface SlaDefinitionView {
  id: string;
  channel: string | null;
  locationId: string | null;
  kind: string;
  hours: number;
  businessHoursOnly: boolean;
}

export interface LocationCalendarView extends LocationCalendar {
  locationId: string;
  priority: number;
}

export interface LocationCutoffView {
  id: string;
  courierAccountId: string | null;
  courierName: string | null;
  cutoffTime: string;
  days: number[];
}

const definitionView = (d: SlaDefinition): SlaDefinitionView => ({
  id: d.id,
  channel: d.channel,
  locationId: d.locationId,
  kind: d.kind,
  hours: d.hours,
  businessHoursOnly: d.businessHoursOnly,
});

/** Checks `{ mon: ['09:00','19:00'], …, sun: null }`; unknown days and bad times are 400. */
export function validateBusinessHours(value: Record<string, unknown>): BusinessHours {
  const result: BusinessHours = {};
  for (const [key, hours] of Object.entries(value)) {
    if (!(DAY_KEYS as readonly string[]).includes(key))
      throw new BadRequestException(`Unknown day "${key}"; use ${DAY_KEYS.join(', ')}.`);
    if (hours === null) {
      result[key as keyof BusinessHours] = null;
      continue;
    }
    const pair = hours as unknown[];
    const valid =
      Array.isArray(pair) &&
      pair.length === 2 &&
      pair.every((t) => typeof t === 'string' && /^([01]\d|2[0-3]):[0-5]\d$|^24:00$/.test(t));
    if (!valid || parseTime(pair[1] as string) <= parseTime(pair[0] as string))
      throw new BadRequestException(
        `Business hours for ${key} must be ["HH:mm", "HH:mm"] with closing after opening, or null.`,
      );
    result[key as keyof BusinessHours] = [pair[0] as string, pair[1] as string];
  }
  for (const key of DAY_KEYS) if (!(key in result)) result[key] = null;
  return result;
}

/**
 * SLA configuration (Build Spec 1 §8.8 SLA, §9 `sla_definitions`): definitions per channel and
 * location, the location calendar (timezone, business hours, holidays, priority) and pickup
 * cut-offs per location per courier. Every read and write is scoped to the organisation.
 */
@Injectable()
export class SlaConfigService {
  constructor(
    @InjectRepository(SlaDefinition) private readonly definitions: Repository<SlaDefinition>,
    @InjectRepository(LocationCutoff) private readonly cutoffs: Repository<LocationCutoff>,
    @InjectRepository(Location) private readonly locations: Repository<Location>,
    @InjectRepository(CourierAccount) private readonly accounts: Repository<CourierAccount>,
    private readonly dataSource: DataSource,
  ) {}

  async listDefinitions(organisationId: string): Promise<SlaDefinitionView[]> {
    const rows = await this.definitions.find({
      where: { organisationId },
      order: { kind: 'ASC', channel: 'ASC', locationId: 'ASC' },
    });
    return rows.map(definitionView);
  }

  /** Replaces every definition of the organisation (one row per channel × location × kind). */
  async replaceDefinitions(
    organisationId: string,
    rows: SlaDefinitionInputDto[],
    actor: string | null,
  ): Promise<SlaDefinitionView[]> {
    const seen = new Set<string>();
    for (const row of rows) {
      const key = `${row.channel ?? ''}|${row.locationId ?? ''}|${row.kind}`;
      if (seen.has(key))
        throw new BadRequestException(
          `Two definitions for ${row.kind} on the same channel and location (${row.channel ?? 'any channel'}, ${row.locationId ?? 'any location'}).`,
        );
      seen.add(key);
    }
    await this.assertLocations(
      organisationId,
      rows.map((r) => r.locationId).filter((id): id is string => !!id),
    );
    await this.dataSource.transaction(async (manager) => {
      await manager.delete(SlaDefinition, { organisationId });
      if (rows.length)
        await manager.insert(
          SlaDefinition,
          rows.map((r) => ({
            organisationId,
            channel: r.channel?.trim() || null,
            locationId: r.locationId ?? null,
            kind: r.kind,
            hours: r.hours,
            businessHoursOnly: r.businessHoursOnly ?? true,
            updatedBy: actor,
          })),
        );
    });
    return this.listDefinitions(organisationId);
  }

  async getCalendar(organisationId: string, locationId: string): Promise<LocationCalendarView> {
    return calendarView(await this.location(organisationId, locationId));
  }

  async putCalendar(
    organisationId: string,
    locationId: string,
    dto: LocationCalendarDto,
    actor: string | null,
  ): Promise<LocationCalendarView> {
    const location = await this.location(organisationId, locationId);
    if (!isValidTimezone(dto.timezone))
      throw new BadRequestException(`Unknown timezone "${dto.timezone}" (e.g. Asia/Kolkata).`);
    const businessHours = validateBusinessHours(dto.businessHours);
    await this.locations.update(
      { id: location.id, organisationId },
      {
        timezone: dto.timezone,
        businessHours,
        holidays: [...dto.holidays].sort(),
        priority: dto.priority ?? location.priority,
        updatedBy: actor,
      },
    );
    return this.getCalendar(organisationId, locationId);
  }

  async listCutoffs(organisationId: string, locationId: string): Promise<LocationCutoffView[]> {
    await this.location(organisationId, locationId);
    const rows = await this.cutoffs.find({
      where: { organisationId, locationId },
      order: { cutoffTime: 'ASC' },
    });
    const ids = [...new Set(rows.map((r) => r.courierAccountId).filter((v): v is string => !!v))];
    const accounts = ids.length
      ? await this.accounts.find({ where: { organisationId, id: In(ids) } })
      : [];
    const names = new Map(accounts.map((a) => [a.id, a.label]));
    return rows.map((r) => ({
      id: r.id,
      courierAccountId: r.courierAccountId,
      courierName: r.courierAccountId ? (names.get(r.courierAccountId) ?? null) : null,
      cutoffTime: r.cutoffTime,
      days: [...r.days].map(Number).sort((a, b) => a - b),
    }));
  }

  async replaceCutoffs(
    organisationId: string,
    locationId: string,
    rows: LocationCutoffInputDto[],
  ): Promise<LocationCutoffView[]> {
    await this.location(organisationId, locationId);
    const ids = [...new Set(rows.map((r) => r.courierAccountId).filter((v): v is string => !!v))];
    if (ids.length) {
      const found = await this.accounts.count({ where: { organisationId, id: In(ids) } });
      if (found !== ids.length)
        throw new BadRequestException('A courier account in the cut-offs does not exist.');
    }
    for (const row of rows)
      if (!row.days.length)
        throw new BadRequestException(`Cut-off ${row.cutoffTime} needs at least one day.`);
    await this.dataSource.transaction(async (manager) => {
      await manager.delete(LocationCutoff, { organisationId, locationId });
      if (rows.length)
        await manager.insert(
          LocationCutoff,
          rows.map((r) => ({
            organisationId,
            locationId,
            courierAccountId: r.courierAccountId ?? null,
            cutoffTime: r.cutoffTime,
            days: [...new Set(r.days)].sort((a, b) => a - b),
          })),
        );
    });
    return this.listCutoffs(organisationId, locationId);
  }

  private async location(organisationId: string, id: string): Promise<Location> {
    const location = await this.locations.findOne({ where: { id, organisationId } });
    if (!location) throw new NotFoundException(`Location ${id} not found`);
    return location;
  }

  private async assertLocations(organisationId: string, ids: string[]): Promise<void> {
    const unique = [...new Set(ids)];
    if (!unique.length) return;
    const found = await this.locations.count({ where: { organisationId, id: In(unique) } });
    if (found !== unique.length)
      throw new BadRequestException('A location in the SLA definitions does not exist.');
  }
}

export function calendarView(location: Location): LocationCalendarView {
  return {
    locationId: location.id,
    timezone: location.timezone,
    businessHours: location.businessHours,
    holidays: (location.holidays ?? []).map(toDateString),
    priority: location.priority,
  };
}

/** `date` values arrive as `YYYY-MM-DD` text or as a local-midnight Date depending on the driver. */
export function toDateString(value: unknown): string {
  if (value instanceof Date) {
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
  }
  return String(value).slice(0, 10);
}
