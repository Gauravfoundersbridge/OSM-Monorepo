import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { Location } from '../master-data/entities/location.entity';
import { ChannelRuleDto, StockRowDto } from './dto/allocation.dto';
import { LocationChannelRule } from './entities/allocation.entities';

export interface StockStubRow {
  locationId: string;
  locationName: string;
  skuId: string;
  skuCode: string;
  onHand: number;
  reserved: number;
  available: number;
}

export interface ChannelRuleView {
  channel: string;
  priority: number;
  states: string[];
  skuCodes: string[];
  isDefault: boolean;
}

/**
 * WMS stand-in stock editor (design note 06, "until WMS") and channel → location rules (§7.6,
 * addendum A5). Stock rows are per location × SKU; `reserved` is owned by the reservation flow and
 * never set here, and on-hand cannot go below what is reserved.
 */
@Injectable()
export class StockStubService {
  constructor(
    private readonly dataSource: DataSource,
    @InjectRepository(Location) private readonly locations: Repository<Location>,
    @InjectRepository(LocationChannelRule)
    private readonly channelRules: Repository<LocationChannelRule>,
  ) {}

  /** Every active location × SKU of the brand (zero rows included so the editor shows gaps). */
  async list(organisationId: string): Promise<StockStubRow[]> {
    const rows = await this.dataSource.query<
      {
        location_id: string;
        location_name: string;
        sku_id: string;
        sku_code: string;
        on_hand: number;
        reserved: number;
      }[]
    >(
      `SELECT l.id AS location_id, l.name AS location_name, k.id AS sku_id, k.code AS sku_code,
              COALESCE(w.on_hand, 0)::int AS on_hand, COALESCE(w.reserved, 0)::int AS reserved
         FROM locations l
         CROSS JOIN skus k
         LEFT JOIN wms_stub_stock w ON w.location_id = l.id AND w.sku_id = k.id
        WHERE l.organisation_id = $1 AND k.organisation_id = $1 AND l.is_active
        ORDER BY l.name, k.code
        LIMIT 20000`,
      [organisationId],
    );
    return rows.map((r) => ({
      locationId: r.location_id,
      locationName: r.location_name,
      skuId: r.sku_id,
      skuCode: r.sku_code,
      onHand: r.on_hand,
      reserved: r.reserved,
      available: r.on_hand - r.reserved,
    }));
  }

  async save(organisationId: string, rows: StockRowDto[]): Promise<StockStubRow[]> {
    if (!rows.length) return this.list(organisationId);
    await this.dataSource.transaction(async (manager) => {
      const locationIds = [...new Set(rows.map((r) => r.locationId))];
      const skuIds = [...new Set(rows.map((r) => r.skuId))];
      const [{ locs }] = await manager.query<{ locs: number }[]>(
        `SELECT count(*)::int AS locs FROM locations WHERE organisation_id = $1 AND id = ANY($2)`,
        [organisationId, locationIds],
      );
      const [{ skus }] = await manager.query<{ skus: number }[]>(
        `SELECT count(*)::int AS skus FROM skus WHERE organisation_id = $1 AND id = ANY($2)`,
        [organisationId, skuIds],
      );
      if (locs !== locationIds.length || skus !== skuIds.length)
        throw new BadRequestException('Every row must name a location and SKU of this brand.');
      for (const row of rows) {
        const [result] = await manager.query<{ reserved: number }[]>(
          `INSERT INTO wms_stub_stock (organisation_id, location_id, sku_id, on_hand, reserved)
           VALUES ($1, $2, $3, $4, 0)
           ON CONFLICT (location_id, sku_id) DO UPDATE SET on_hand = EXCLUDED.on_hand, updated_at = now()
           RETURNING reserved`,
          [organisationId, row.locationId, row.skuId, row.onHand],
        );
        if (result && row.onHand < result.reserved)
          throw new BadRequestException(
            `On hand cannot be below the ${result.reserved} units already reserved (deallocate those orders first).`,
          );
      }
    });
    return this.list(organisationId);
  }

  async channelRulesFor(organisationId: string, locationId: string): Promise<ChannelRuleView[]> {
    await this.location(organisationId, locationId);
    const rows = await this.channelRules.find({
      where: { organisationId, locationId },
      order: { channel: 'ASC', priority: 'ASC' },
    });
    return rows.map((r) => ({
      channel: r.channel,
      priority: r.priority,
      states: r.states ?? [],
      skuCodes: r.skuCodes ?? [],
      isDefault: r.isDefault,
    }));
  }

  /** Replaces this location's rules (one row per channel). */
  async saveChannelRules(
    organisationId: string,
    locationId: string,
    rules: ChannelRuleDto[],
  ): Promise<ChannelRuleView[]> {
    await this.location(organisationId, locationId);
    const channels = rules.map((r) => r.channel);
    if (new Set(channels).size !== channels.length)
      throw new BadRequestException('One rule per channel for a location.');
    await this.dataSource.transaction(async (manager) => {
      await manager.delete(LocationChannelRule, { organisationId, locationId });
      if (rules.length)
        await manager.insert(
          LocationChannelRule,
          rules.map((r) => ({
            organisationId,
            locationId,
            channel: r.channel,
            priority: r.priority,
            states: (r.states ?? []).map((s) => s.trim()).filter(Boolean),
            skuCodes: (r.skuCodes ?? []).map((s) => s.trim()).filter(Boolean),
            isDefault: r.isDefault ?? false,
          })),
        );
    });
    return this.channelRulesFor(organisationId, locationId);
  }

  private async location(organisationId: string, id: string) {
    const location = await this.locations.findOne({ where: { id, organisationId } });
    if (!location) throw new NotFoundException(`Location ${id} not found`);
    return location;
  }
}
