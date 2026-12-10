import { Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { AuditService } from '../../audit/audit.service';
import { parseListQuery, toListResponse } from '../../common/pagination/list-query';
import {
  assertLocationInScope,
  assertVersion,
  Ctx,
  rethrowUnique,
  scopedLocations,
} from '../../common/request-context';
import { Location } from '../entities/location.entity';
import { WarehouseProfile } from '../entities/warehouse-profile.entity';
import { Zone } from '../entities/zone.entity';
import {
  CloneWarehouseDto,
  CreateWarehouseDto,
  ListWarehousesQuery,
  UpdateThresholdsDto,
  UpdateWarehouseDto,
} from './warehouses.dto';
import { omit } from '../../common/omit';

export interface WarehouseRow extends Location {
  zoneCount: number;
  binCount: number;
  blockedBinCount: number;
  skuCount: number;
  onHandQty: number;
}

/** Warehouses and locations (P2-BE-01, task.md §7.1). */
@Injectable()
export class WarehousesService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly audit: AuditService,
  ) {}

  async list(ctx: Ctx, query: ListWarehousesQuery) {
    const parsed = parseListQuery(query, ['code', 'name', 'kind', 'status'] as const);
    const qb = this.dataSource
      .getRepository(Location)
      .createQueryBuilder('l')
      .where('l.organisation_id = :org', { org: ctx.organisationId });
    const scope = scopedLocations(ctx);
    if (scope)
      qb.andWhere('l.id IN (:...scope)', {
        scope: scope.length ? scope : ['00000000-0000-0000-0000-000000000000'],
      });
    if (query.kind) qb.andWhere('l.kind = :kind', { kind: query.kind });
    if (query.status) qb.andWhere('l.status = :status', { status: query.status });
    if (parsed.q) qb.andWhere('(l.code ILIKE :q OR l.name ILIKE :q)', { q: `%${parsed.q}%` });
    qb.orderBy(`l.${parsed.sort.field}`, parsed.sort.direction).skip(parsed.skip).take(parsed.take);
    const [rows, total] = await qb.getManyAndCount();
    return toListResponse(await this.withStats(rows), total, parsed);
  }

  private async withStats(rows: Location[]): Promise<WarehouseRow[]> {
    if (rows.length === 0) return [];
    const ids = rows.map((r) => r.id);
    const stats: {
      id: string;
      zones: number;
      bins: number;
      blocked: number;
      skus: number;
      on_hand: string;
    }[] = await this.dataSource.query(
      `SELECT l.id,
            (SELECT count(*)::int FROM wms.zones z WHERE z.location_id = l.id) AS zones,
            (SELECT count(*)::int FROM wms.bins b WHERE b.location_id = l.id) AS bins,
            (SELECT count(*)::int FROM wms.bins b WHERE b.location_id = l.id AND b.status = 'blocked') AS blocked,
            (SELECT count(*)::int FROM wms.stock_summary s WHERE s.location_id = l.id AND s.on_hand_qty > 0) AS skus,
            (SELECT coalesce(sum(s.on_hand_qty), 0) FROM wms.stock_summary s WHERE s.location_id = l.id) AS on_hand
         FROM wms.locations l WHERE l.id = ANY($1)`,
      [ids],
    );
    const byId = new Map(stats.map((s) => [s.id, s]));
    return rows.map((row) => {
      const s = byId.get(row.id);
      return Object.assign(row, {
        zoneCount: s?.zones ?? 0,
        binCount: s?.bins ?? 0,
        blockedBinCount: s?.blocked ?? 0,
        skuCount: s?.skus ?? 0,
        onHandQty: Number(s?.on_hand ?? 0),
      });
    });
  }

  async get(ctx: Ctx, id: string) {
    assertLocationInScope(ctx, id);
    const location = await this.dataSource
      .getRepository(Location)
      .findOne({ where: { id, organisationId: ctx.organisationId } });
    if (!location) throw new NotFoundException(`Warehouse ${id} not found`);
    const profile = await this.dataSource
      .getRepository(WarehouseProfile)
      .findOne({ where: { locationId: id } });
    const [row] = await this.withStats([location]);
    return { ...row, profile };
  }

  async create(ctx: Ctx, dto: CreateWarehouseDto): Promise<Location> {
    try {
      return await this.dataSource.transaction(async (m) => {
        const location = await m.getRepository(Location).save(
          m.getRepository(Location).create({
            ...dto,
            address: dto.address ?? {},
            // In-transit and marketplace FC stock is never directly sellable from here.
            isSellable: dto.isSellable ?? dto.kind === 'warehouse',
            organisationId: ctx.organisationId,
            createdBy: ctx.actor.userId,
            updatedBy: ctx.actor.userId,
          }),
        );
        if (dto.kind === 'warehouse') await this.createProfile(m, ctx, location.id);
        await this.audit.record(
          m,
          this.auditOf(ctx, 'warehouse.created', location.id, null, location),
        );
        return location;
      });
    } catch (error) {
      rethrowUnique(error, `Location ${dto.code}`);
    }
  }

  private createProfile(
    m: EntityManager,
    ctx: Ctx,
    locationId: string,
    base?: Partial<WarehouseProfile>,
  ) {
    const repo = m.getRepository(WarehouseProfile);
    const copy = base
      ? omit(base, 'createdAt', 'updatedAt', 'version', 'locationId', 'receivingBinId')
      : {};
    return repo.save(
      repo.create({
        ...copy,
        locationId,
        organisationId: ctx.organisationId,
        createdBy: ctx.actor.userId,
        updatedBy: ctx.actor.userId,
      }),
    );
  }

  async update(ctx: Ctx, id: string, dto: UpdateWarehouseDto): Promise<Location> {
    return this.dataSource.transaction(async (m) => {
      const location = await this.lockLocation(m, ctx, id);
      assertVersion(location.version, dto.version, `Warehouse ${location.code}`);
      const before = { ...location };
      const changes = omit(dto, 'version');
      Object.assign(location, changes, { updatedBy: ctx.actor.userId });
      const saved = await m.getRepository(Location).save(location);
      await this.audit.record(m, this.auditOf(ctx, 'warehouse.updated', id, before, saved));
      return saved;
    });
  }

  /** Close stops new allocation; refused while picked/packed stock exists (task.md §7.1). */
  async setOpen(ctx: Ctx, id: string, open: boolean): Promise<Location> {
    return this.dataSource.transaction(async (m) => {
      const location = await this.lockLocation(m, ctx, id);
      if (!open) {
        const [{ busy }] = await m.query(
          `SELECT coalesce(sum(picked_qty + packed_qty), 0)::numeric AS busy FROM wms.stock_summary WHERE location_id = $1`,
          [id],
        );
        if (Number(busy) > 0)
          throw new UnprocessableEntityException(
            `Warehouse ${location.code} has ${busy} picked/packed units; finish outbound before closing`,
          );
      }
      const before = { status: location.status, isSellable: location.isSellable };
      location.status = open ? 'active' : 'closed';
      location.isSellable = open && location.kind === 'warehouse';
      if (!open) location.isDefaultShipFrom = false;
      location.updatedBy = ctx.actor.userId;
      const saved = await m.getRepository(Location).save(location);
      await m.query(
        `SELECT wms.refresh_stock_summary($1, $2, s.sku_id) FROM wms.stock_summary s WHERE s.location_id = $2`,
        [ctx.organisationId, id],
      );
      await this.audit.record(
        m,
        this.auditOf(ctx, open ? 'warehouse.opened' : 'warehouse.closed', id, before, {
          status: saved.status,
          isSellable: saved.isSellable,
        }),
      );
      return saved;
    });
  }

  /** Only one default ship-from per tenant; switched in one transaction. */
  async setDefaultShipFrom(ctx: Ctx, id: string): Promise<Location> {
    return this.dataSource.transaction(async (m) => {
      const location = await this.lockLocation(m, ctx, id);
      if (location.kind !== 'warehouse' || location.status !== 'active')
        throw new UnprocessableEntityException(
          'Only an active warehouse can be the default ship-from',
        );
      await m.update(
        Location,
        { organisationId: ctx.organisationId, isDefaultShipFrom: true },
        { isDefaultShipFrom: false },
      );
      location.isDefaultShipFrom = true;
      location.updatedBy = ctx.actor.userId;
      const saved = await m.getRepository(Location).save(location);
      await this.audit.record(
        m,
        this.auditOf(ctx, 'warehouse.default_ship_from', id, null, { code: saved.code }),
      );
      return saved;
    });
  }

  /**
   * Copies the profile (thresholds) and zones. Bin types and reason codes are tenant-wide, so
   * they are shared already. Never copies bins or stock (task.md §7.1).
   */
  async clone(ctx: Ctx, id: string, dto: CloneWarehouseDto): Promise<Location> {
    const source = await this.get(ctx, id);
    try {
      return await this.dataSource.transaction(async (m) => {
        const location = await m.getRepository(Location).save(
          m.getRepository(Location).create({
            code: dto.code,
            name: dto.name,
            kind: source.kind,
            subKind: source.subKind,
            address: {},
            timezone: source.timezone,
            isSellable: source.kind === 'warehouse',
            organisationId: ctx.organisationId,
            createdBy: ctx.actor.userId,
            updatedBy: ctx.actor.userId,
          }),
        );
        if (source.profile) await this.createProfile(m, ctx, location.id, source.profile);
        const zones = await m.getRepository(Zone).find({ where: { locationId: id } });
        await m.getRepository(Zone).save(
          zones.map((source) =>
            m.getRepository(Zone).create({
              ...omit(source, 'id', 'createdAt', 'updatedAt', 'version'),
              locationId: location.id,
              createdBy: ctx.actor.userId,
              updatedBy: ctx.actor.userId,
            }),
          ),
        );
        await this.audit.record(
          m,
          this.auditOf(
            ctx,
            'warehouse.cloned',
            location.id,
            { from: source.code },
            { code: location.code, zones: zones.length },
          ),
        );
        return location;
      });
    } catch (error) {
      rethrowUnique(error, `Location ${dto.code}`);
    }
  }

  async getThresholds(ctx: Ctx, locationId: string): Promise<WarehouseProfile> {
    assertLocationInScope(ctx, locationId);
    const profile = await this.dataSource
      .getRepository(WarehouseProfile)
      .findOne({ where: { locationId, organisationId: ctx.organisationId } });
    if (!profile) throw new NotFoundException(`No warehouse profile for location ${locationId}`);
    return profile;
  }

  async updateThresholds(
    ctx: Ctx,
    locationId: string,
    dto: UpdateThresholdsDto,
  ): Promise<WarehouseProfile> {
    assertLocationInScope(ctx, locationId);
    return this.dataSource.transaction(async (m) => {
      const profile = await m.getRepository(WarehouseProfile).findOne({
        where: { locationId, organisationId: ctx.organisationId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!profile) throw new NotFoundException(`No warehouse profile for location ${locationId}`);
      assertVersion(profile.version, dto.version, 'Thresholds');
      const before = { ...profile };
      const changes = omit(dto, 'version');
      Object.assign(profile, changes, { updatedBy: ctx.actor.userId });
      if (BigInt(profile.adjustmentOwnerApprovalPaise) < BigInt(profile.adjustmentApprovalPaise))
        throw new UnprocessableEntityException(
          'Owner approval threshold must be at least the manager threshold',
        );
      const saved = await m.getRepository(WarehouseProfile).save(profile);
      await this.audit.record(
        m,
        this.auditOf(ctx, 'thresholds.updated', locationId, before, saved),
      );
      return saved;
    });
  }

  /** Lookups used by other setup services. */
  async requireLocation(
    ctx: Ctx,
    id: string,
    m: EntityManager = this.dataSource.manager,
  ): Promise<Location> {
    assertLocationInScope(ctx, id);
    const location = await m
      .getRepository(Location)
      .findOne({ where: { id, organisationId: ctx.organisationId } });
    if (!location) throw new NotFoundException(`Location ${id} not found`);
    return location;
  }

  private async lockLocation(m: EntityManager, ctx: Ctx, id: string): Promise<Location> {
    assertLocationInScope(ctx, id);
    const location = await m.getRepository(Location).findOne({
      where: { id, organisationId: ctx.organisationId },
      lock: { mode: 'pessimistic_write' },
    });
    if (!location) throw new NotFoundException(`Warehouse ${id} not found`);
    return location;
  }

  private auditOf(ctx: Ctx, action: string, subjectId: string, before: unknown, after: unknown) {
    return {
      organisationId: ctx.organisationId,
      locationId: subjectId,
      action,
      subjectKind: 'location',
      subjectId,
      actorUserId: ctx.actor.userId,
      before: before as Record<string, unknown> | null,
      after: after as Record<string, unknown> | null,
    };
  }
}
