import { Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { DataSource, EntityManager, EntityTarget, In, IsNull } from 'typeorm';
import { AuditService } from '../../audit/audit.service';
import { StandardEntity } from '../../common/entity-columns';
import { omit } from '../../common/omit';
import {
  assertLocationInScope,
  assertVersion,
  Ctx,
  rethrowUnique,
} from '../../common/request-context';
import { Zone } from '../../setup/entities/zone.entity';
import { WarehousesService } from '../../setup/warehouses/warehouses.service';
import { BoxPreset } from '../entities/box-preset.entity';
import { Printer } from '../entities/printer.entity';
import { Scale } from '../entities/scale.entity';
import { Station } from '../entities/station.entity';
import {
  CreateBoxPresetDto,
  CreatePrinterDto,
  CreateScaleDto,
  CreateStationDto,
  UpdateBoxPresetDto,
  UpdatePrinterDto,
  UpdateScaleDto,
  UpdateStationDto,
} from './hardware.dto';

type Located = StandardEntity & { locationId: string | null; code: string | null };

/**
 * Stations, printers, scales and box presets (P6, spec §5.4 / §13). Plain setup records:
 * scoped to the actor's locations, optimistic-locked, audited like the rest of setup.
 */
@Injectable()
export class HardwareService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly audit: AuditService,
    private readonly warehouses: WarehousesService,
  ) {}

  // ---------------------------------------------------------------- printers / scales

  listPrinters(ctx: Ctx, locationId: string): Promise<Printer[]> {
    assertLocationInScope(ctx, locationId);
    return this.dataSource.getRepository(Printer).find({
      where: { organisationId: ctx.organisationId, locationId },
      order: { code: 'ASC' },
    });
  }

  async createPrinter(ctx: Ctx, dto: CreatePrinterDto): Promise<Printer> {
    await this.requireWarehouse(ctx, dto.locationId);
    return this.create(ctx, Printer, 'printer', dto);
  }

  updatePrinter(ctx: Ctx, id: string, dto: UpdatePrinterDto): Promise<Printer> {
    return this.update(ctx, Printer, 'printer', id, dto);
  }

  listScales(ctx: Ctx, locationId: string): Promise<Scale[]> {
    assertLocationInScope(ctx, locationId);
    return this.dataSource.getRepository(Scale).find({
      where: { organisationId: ctx.organisationId, locationId },
      order: { code: 'ASC' },
    });
  }

  async createScale(ctx: Ctx, dto: CreateScaleDto): Promise<Scale> {
    await this.requireWarehouse(ctx, dto.locationId);
    return this.create(ctx, Scale, 'scale', dto);
  }

  updateScale(ctx: Ctx, id: string, dto: UpdateScaleDto): Promise<Scale> {
    return this.update(ctx, Scale, 'scale', id, dto);
  }

  // ---------------------------------------------------------------- box presets

  /** Global presets plus, with a location, that warehouse's own. */
  listBoxPresets(ctx: Ctx, locationId?: string): Promise<BoxPreset[]> {
    if (locationId) assertLocationInScope(ctx, locationId);
    const org = ctx.organisationId;
    return this.dataSource.getRepository(BoxPreset).find({
      where: locationId
        ? [
            { organisationId: org, locationId: IsNull() },
            { organisationId: org, locationId },
          ]
        : { organisationId: org, locationId: IsNull() },
      order: { code: 'ASC' },
    });
  }

  async createBoxPreset(ctx: Ctx, dto: CreateBoxPresetDto): Promise<BoxPreset> {
    // A global preset affects every warehouse: only an actor scoped to all locations.
    if (dto.locationId) await this.requireWarehouse(ctx, dto.locationId);
    else if (ctx.actor.locationIds !== null)
      throw new UnprocessableEntityException(
        'Only users with all-location access can add global box presets',
      );
    return this.create(ctx, BoxPreset, 'box_preset', {
      ...dto,
      locationId: dto.locationId ?? null,
    });
  }

  updateBoxPreset(ctx: Ctx, id: string, dto: UpdateBoxPresetDto): Promise<BoxPreset> {
    return this.update(ctx, BoxPreset, 'box_preset', id, dto);
  }

  // ---------------------------------------------------------------- stations

  async listStations(ctx: Ctx, locationId: string) {
    assertLocationInScope(ctx, locationId);
    return this.dataSource.query(
      `SELECT s.id, s.location_id AS "locationId", s.code, s.name, s.kind, s.zone_id AS "zoneId",
              z.code AS "zoneCode", s.printer_id AS "printerId", p.code AS "printerCode",
              p.status AS "printerStatus", s.document_printer_id AS "documentPrinterId",
              dp.code AS "documentPrinterCode", s.scale_id AS "scaleId", sc.code AS "scaleCode",
              sc.status AS "scaleStatus", s.camera_mode AS "cameraMode", s.box_set AS "boxSet",
              s.status, s.last_activity_at AS "lastActivityAt",
              s.last_print_failure_at AS "lastPrintFailureAt", s.version,
              (SELECT count(*)::int FROM wms.floor_devices d
                WHERE d.station_id = s.id AND d.revoked_at IS NULL) AS "deviceCount"
         FROM wms.stations s
         LEFT JOIN wms.zones z ON z.id = s.zone_id
         LEFT JOIN wms.printers p ON p.id = s.printer_id
         LEFT JOIN wms.printers dp ON dp.id = s.document_printer_id
         LEFT JOIN wms.scales sc ON sc.id = s.scale_id
        WHERE s.organisation_id = $1 AND s.location_id = $2
        ORDER BY s.code`,
      [ctx.organisationId, locationId],
    );
  }

  async createStation(ctx: Ctx, dto: CreateStationDto): Promise<Station> {
    await this.requireWarehouse(ctx, dto.locationId);
    await this.checkStationLinks(this.dataSource.manager, ctx, dto.locationId, dto);
    return this.create(ctx, Station, 'station', {
      ...dto,
      name: dto.name ?? dto.code,
      boxSet: dto.boxSet ?? [],
    });
  }

  async updateStation(ctx: Ctx, id: string, dto: UpdateStationDto): Promise<Station> {
    return this.update(ctx, Station, 'station', id, dto, (m, station) =>
      this.checkStationLinks(m, ctx, station.locationId, dto),
    );
  }

  /** Zone, printers, scale and boxes must belong to the station's warehouse and fit their role. */
  private async checkStationLinks(
    m: EntityManager,
    ctx: Ctx,
    locationId: string,
    dto: Partial<CreateStationDto> | UpdateStationDto,
  ): Promise<void> {
    const org = ctx.organisationId;
    const sameSite = (
      what: string,
      row: { locationId: string | null } | null,
      id: string,
    ): void => {
      if (!row) throw new NotFoundException(`${what} ${id} not found`);
      if (row.locationId !== locationId)
        throw new UnprocessableEntityException(`${what} belongs to another warehouse`);
    };
    if (dto.zoneId)
      sameSite(
        'Zone',
        await m.getRepository(Zone).findOne({ where: { id: dto.zoneId, organisationId: org } }),
        dto.zoneId,
      );
    for (const [field, kind, label] of [
      ['printerId', 'thermal_4x6_zpl', 'Label printer'],
      ['documentPrinterId', 'laser_a4', 'Document printer'],
    ] as const) {
      const id = dto[field];
      if (!id) continue;
      const printer = await m
        .getRepository(Printer)
        .findOne({ where: { id, organisationId: org } });
      sameSite(label, printer, id);
      if (printer!.kind !== kind)
        throw new UnprocessableEntityException(`${label} must be a ${kind} printer`);
    }
    if (dto.scaleId)
      sameSite(
        'Scale',
        await m.getRepository(Scale).findOne({ where: { id: dto.scaleId, organisationId: org } }),
        dto.scaleId,
      );
    if (dto.boxSet?.length) {
      const boxes = await m.getRepository(BoxPreset).find({
        where: { id: In(dto.boxSet), organisationId: org, isActive: true },
      });
      const usable = boxes.filter((b) => b.locationId === null || b.locationId === locationId);
      if (usable.length !== new Set(dto.boxSet).size)
        throw new UnprocessableEntityException(
          'Every box must be an active preset for this warehouse',
        );
    }
  }

  // ---------------------------------------------------------------- shared create / update

  private async requireWarehouse(ctx: Ctx, locationId: string): Promise<void> {
    const location = await this.warehouses.requireLocation(ctx, locationId);
    if (location.kind !== 'warehouse')
      throw new UnprocessableEntityException(
        'Stations and hardware belong to warehouse locations only',
      );
  }

  private async create<T extends Located>(
    ctx: Ctx,
    target: EntityTarget<T>,
    kind: string,
    values: object,
  ): Promise<T> {
    try {
      return await this.dataSource.transaction(async (m) => {
        const repo = m.getRepository(target);
        const saved = await repo.save(
          repo.create({
            ...values,
            organisationId: ctx.organisationId,
            createdBy: ctx.actor.userId,
            updatedBy: ctx.actor.userId,
          } as unknown as T),
        );
        await this.audit.record(m, {
          organisationId: ctx.organisationId,
          locationId: saved.locationId,
          action: `${kind}.created`,
          subjectKind: kind,
          subjectId: saved.id,
          actorUserId: ctx.actor.userId,
          after: { ...saved } as Record<string, unknown>,
        });
        return saved;
      });
    } catch (error) {
      rethrowUnique(error, `${kind.replace('_', ' ')} ${(values as { code?: string }).code ?? ''}`);
    }
  }

  private async update<T extends Located>(
    ctx: Ctx,
    target: EntityTarget<T>,
    kind: string,
    id: string,
    dto: { version: number },
    check?: (m: EntityManager, row: T) => Promise<void>,
  ): Promise<T> {
    return this.dataSource.transaction(async (m) => {
      const repo = m.getRepository(target);
      const row = await repo.findOne({
        where: { id, organisationId: ctx.organisationId } as never,
        lock: { mode: 'pessimistic_write' },
      });
      if (!row) throw new NotFoundException(`${kind} ${id} not found`);
      // Global box presets (no location) can only be changed by all-location users.
      if (row.locationId) assertLocationInScope(ctx, row.locationId);
      else if (ctx.actor.locationIds !== null)
        throw new UnprocessableEntityException(
          'Only users with all-location access can change global presets',
        );
      assertVersion(row.version, dto.version, `${kind} ${row.code ?? row.id}`);
      if (check) await check(m, row);
      const before = { ...row };
      Object.assign(row, omit(dto, 'version'), { updatedBy: ctx.actor.userId });
      const saved = await repo.save(row);
      await this.audit.record(m, {
        organisationId: ctx.organisationId,
        locationId: row.locationId,
        action: `${kind}.updated`,
        subjectKind: kind,
        subjectId: id,
        actorUserId: ctx.actor.userId,
        before: before as Record<string, unknown>,
        after: { ...saved } as Record<string, unknown>,
      });
      return saved;
    });
  }
}
