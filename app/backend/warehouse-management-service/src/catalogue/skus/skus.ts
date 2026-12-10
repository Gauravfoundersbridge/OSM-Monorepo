import {
  Body,
  Controller,
  Get,
  Injectable,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Matches,
  Min,
  ValidateNested,
} from 'class-validator';
import { DataSource } from 'typeorm';
import { AuditService } from '../../audit/audit.service';
import { RequirePermission } from '../../common/decorators/access.decorators';
import { RequestCtx } from '../../common/decorators/ctx.decorator';
import { ListQueryDto, parseListQuery, toListResponse } from '../../common/pagination/list-query';
import { Ctx, rethrowUnique, scopedLocations } from '../../common/request-context';
import { BundleComponent } from '../entities/bundle-component.entity';
import { SkuBarcode } from '../entities/sku-barcode.entity';
import { ITEM_CLASSES, ItemClass, Sku } from '../entities/sku.entity';

// ---------- DTOs ----------
export class ListSkusQuery extends ListQueryDto {
  @IsOptional() @IsString() category?: string;
  @IsOptional() @IsIn(ITEM_CLASSES) item_class?: ItemClass;
  @IsOptional() @IsIn(['true', 'false']) batch_tracked?: string;
  @IsOptional() @IsIn(['true', 'false']) expiry_tracked?: string;
  @IsOptional() @IsIn(['true', 'false']) bundle?: string;
  @IsOptional() @IsIn(['A', 'B', 'C']) abc?: string;
  @IsOptional() @IsIn(['active', 'inactive']) status?: string;
}

export class BarcodeDto {
  @Matches(/^[0-9A-Za-z-]{4,48}$/) barcode!: string;
  @IsIn(['unit', 'inner', 'case', 'gtin']) kind!: 'unit' | 'inner' | 'case' | 'gtin';
  @Type(() => Number) @IsInt() @Min(1) qtyPer!: number;
}

export class ComponentDto {
  @Matches(/^[A-Z0-9-]{1,40}$/) componentCode!: string;
  @Type(() => Number) @IsInt() @Min(1) qty!: number;
}

/** Creates a SKU in the local read-model (D-04): used by seeding / until catalogue masters exist. */
export class CreateSkuDto {
  @Matches(/^[A-Z0-9-]{1,40}$/) code!: string;
  @IsString() @Length(1, 200) name!: string;
  @IsString() @Length(1, 80) category!: string;
  @IsOptional() @IsString() subCategory?: string;
  @IsOptional() @IsString() brand?: string;
  @IsOptional() @IsIn(ITEM_CLASSES) itemClass?: ItemClass;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) weightG?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) lengthMm?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) widthMm?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) heightMm?: number;
  @IsOptional() @Matches(/^[0-9]+$/) mrpPaise?: string;
  @IsOptional() @Matches(/^[0-9]+$/) standardCostPaise?: string;
  @IsOptional() @Matches(/^[0-9]{4,8}$/) hsnCode?: string;
  @IsOptional() @IsBoolean() isBatchTracked?: boolean;
  @IsOptional() @IsBoolean() isExpiryTracked?: boolean;
  @IsOptional() @IsBoolean() isSerialCaptured?: boolean;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) minShelfLifeDays?: number;
  @IsOptional() @IsIn(['A', 'B', 'C']) abcClass?: 'A' | 'B' | 'C';
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => BarcodeDto)
  barcodes?: BarcodeDto[];
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ComponentDto)
  components?: ComponentDto[];
}

// ---------- service ----------
@Injectable()
export class SkusService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly audit: AuditService,
  ) {}

  /** SKU list with stock totals across the actor's locations (P2-BE-10). */
  async list(ctx: Ctx, query: ListSkusQuery) {
    const parsed = parseListQuery(query, [
      'code',
      'name',
      'category',
      'on_hand',
      'available',
    ] as const);
    const params: unknown[] = [ctx.organisationId, scopedLocations(ctx)];
    const where = ['s.organisation_id = $1'];
    const add = (sql: string, value: unknown): void => {
      params.push(value);
      where.push(sql.replace('?', `$${params.length}`));
    };
    if (query.category) add('s.category = ?', query.category);
    if (query.item_class) add('s.item_class = ?', query.item_class);
    if (query.batch_tracked) add('s.is_batch_tracked = ?', query.batch_tracked === 'true');
    if (query.expiry_tracked) add('s.is_expiry_tracked = ?', query.expiry_tracked === 'true');
    if (query.bundle) add('s.is_bundle = ?', query.bundle === 'true');
    if (query.abc) add('s.abc_class = ?', query.abc);
    if (query.status) add('s.status = ?', query.status);
    if (parsed.q) {
      params.push(`%${parsed.q}%`, parsed.q);
      const like = `$${params.length - 1}`;
      const exact = `$${params.length}`;
      where.push(
        `(s.code ILIKE ${like} OR s.name ILIKE ${like} OR EXISTS (SELECT 1 FROM wms.sku_barcodes x WHERE x.sku_id = s.id AND x.barcode = ${exact}))`,
      );
    }
    const order = {
      code: 's.code',
      name: 's.name',
      category: 's.category, s.code',
      on_hand: 'on_hand',
      available: 'available',
    }[parsed.sort.field];
    const stock = `LEFT JOIN LATERAL (
        SELECT coalesce(sum(ss.on_hand_qty), 0)::float AS on_hand,
               coalesce(sum(ss.sellable_available_qty - ss.reserved_unpinned_qty), 0)::float AS available,
               coalesce(sum(ss.reserved_unpinned_qty + ss.reserved_qty), 0)::float AS reserved
          FROM wms.stock_summary ss WHERE ss.sku_id = s.id AND ($2::uuid[] IS NULL OR ss.location_id = ANY($2))) st ON true`;
    const [{ total }] = await this.dataSource.query(
      // $2 (location scope) only matters for the stock columns; reference it so the params line up.
      `SELECT count(*)::int AS total FROM wms.skus s WHERE ($2::uuid[] IS NULL OR $2 IS NOT NULL) AND ${where.join(' AND ')}`,
      params,
    );
    const rows = await this.dataSource.query(
      `SELECT s.id, s.code, s.name, s.category, s.sub_category AS "subCategory", s.brand, s.item_class AS "itemClass",
              s.uom, s.weight_g AS "weightG", s.mrp_paise AS "mrpPaise", s.standard_cost_paise AS "standardCostPaise",
              s.is_batch_tracked AS "isBatchTracked", s.is_expiry_tracked AS "isExpiryTracked",
              s.is_serial_captured AS "isSerialCaptured", s.is_bundle AS "isBundle", s.abc_class AS "abcClass", s.status,
              (SELECT x.barcode FROM wms.sku_barcodes x WHERE x.sku_id = s.id AND x.kind = 'unit' LIMIT 1) AS "unitBarcode",
              st.on_hand AS "onHandQty", st.available AS "availableQty", st.reserved AS "reservedQty"
         FROM wms.skus s ${stock}
        WHERE ${where.join(' AND ')}
        ORDER BY ${order} ${parsed.sort.direction}, s.code LIMIT ${parsed.take} OFFSET ${parsed.skip}`,
      params,
    );
    return toListResponse(rows, total, parsed);
  }

  async categories(ctx: Ctx): Promise<{ category: string; count: number }[]> {
    return this.dataSource.query(
      `SELECT category, count(*)::int AS count FROM wms.skus WHERE organisation_id = $1 GROUP BY 1 ORDER BY 1`,
      [ctx.organisationId],
    );
  }

  async get(ctx: Ctx, id: string) {
    const sku = await this.dataSource
      .getRepository(Sku)
      .findOne({ where: { id, organisationId: ctx.organisationId } });
    if (!sku) throw new NotFoundException(`SKU ${id} not found`);
    const scope = scopedLocations(ctx);
    const [barcodes, components, stock, batches] = await Promise.all([
      this.dataSource
        .getRepository(SkuBarcode)
        .find({ where: { skuId: id }, order: { qtyPer: 'ASC' } }),
      this.dataSource.query(
        `SELECT c.qty, s.id, s.code, s.name FROM wms.bundle_components c JOIN wms.skus s ON s.id = c.component_sku_id
          WHERE c.bundle_sku_id = $1 ORDER BY s.code`,
        [id],
      ),
      this.dataSource.query(
        `SELECT l.id AS "locationId", l.code AS "locationCode", l.name AS "locationName", l.kind AS "locationKind",
                ss.on_hand_qty::float AS "onHand", ss.available_qty::float AS available,
                ss.sellable_available_qty::float AS "sellableAvailable", ss.reserved_unpinned_qty::float AS "reservedUnpinned",
                ss.reserved_qty::float AS reserved, ss.qc_hold_qty::float AS "qcHold", ss.received_qty::float AS received,
                ss.damaged_qty::float AS damaged, ss.returned_qty::float AS returned, ss.in_transit_qty::float AS "inTransit",
                greatest(ss.sellable_available_qty - ss.reserved_unpinned_qty, 0)::float AS "availableForSale",
                ss.last_movement_at AS "lastMovementAt"
           FROM wms.stock_summary ss JOIN wms.locations l ON l.id = ss.location_id
          WHERE ss.sku_id = $1 AND ss.on_hand_qty > 0 AND ($2::uuid[] IS NULL OR ss.location_id = ANY($2))
          ORDER BY l.code`,
        [id, scope],
      ),
      this.dataSource.query(
        `SELECT b.id, b.batch_no AS "batchNo", b.manufactured_on AS "manufacturedOn", b.expires_on AS "expiresOn",
                b.received_on AS "receivedOn", b.status, b.unit_cost_paise AS "unitCostPaise",
                coalesce((SELECT sum(i.qty) FROM wms.inventory_items i WHERE i.batch_id = b.id
                          AND ($2::uuid[] IS NULL OR i.location_id = ANY($2))), 0)::float AS "onHand"
           FROM wms.batches b WHERE b.sku_id = $1 ORDER BY b.expires_on NULLS LAST, b.batch_no`,
        [id, scope],
      ),
    ]);
    return { ...sku, barcodes, components, stock, batches };
  }

  async byBarcode(ctx: Ctx, barcode: string) {
    const [row] = await this.dataSource.query(
      `SELECT s.id, s.code, s.name, x.kind, x.qty_per AS "qtyPer" FROM wms.sku_barcodes x JOIN wms.skus s ON s.id = x.sku_id
        WHERE x.organisation_id = $1 AND x.barcode = $2`,
      [ctx.organisationId, barcode],
    );
    if (!row) throw new NotFoundException(`Barcode ${barcode} is not known`);
    return row;
  }

  async create(ctx: Ctx, dto: CreateSkuDto): Promise<Sku> {
    try {
      return await this.dataSource.transaction(async (m) => {
        const { barcodes = [], components = [], ...fields } = dto;
        const sku = await m.getRepository(Sku).save(
          m.getRepository(Sku).create({
            ...fields,
            isBatchTracked: fields.isBatchTracked || fields.isExpiryTracked || false,
            isBundle: components.length > 0,
            organisationId: ctx.organisationId,
            createdBy: ctx.actor.userId,
            updatedBy: ctx.actor.userId,
          }),
        );
        if (barcodes.length)
          await m.getRepository(SkuBarcode).insert(
            barcodes.map((b) => ({
              ...b,
              skuId: sku.id,
              organisationId: ctx.organisationId,
              createdBy: ctx.actor.userId,
            })),
          );
        for (const c of components) {
          const component = await m
            .getRepository(Sku)
            .findOne({ where: { code: c.componentCode, organisationId: ctx.organisationId } });
          if (!component) throw new NotFoundException(`Component SKU ${c.componentCode} not found`);
          await m.getRepository(BundleComponent).insert({
            bundleSkuId: sku.id,
            componentSkuId: component.id,
            qty: c.qty,
            organisationId: ctx.organisationId,
            createdBy: ctx.actor.userId,
          });
        }
        await this.audit.record(m, {
          organisationId: ctx.organisationId,
          action: 'sku.created',
          subjectKind: 'sku',
          subjectId: sku.id,
          actorUserId: ctx.actor.userId,
          after: { code: sku.code, name: sku.name },
        });
        return sku;
      });
    } catch (error) {
      rethrowUnique(error, `SKU or barcode for ${dto.code}`);
    }
  }
}

// ---------- controller ----------
@Controller('wms/catalogue')
export class SkusController {
  constructor(private readonly skus: SkusService) {}

  @Get('skus')
  @RequirePermission('wms.read')
  list(@RequestCtx() ctx: Ctx, @Query() query: ListSkusQuery) {
    return this.skus.list(ctx, query);
  }

  @Get('categories')
  @RequirePermission('wms.read')
  categories(@RequestCtx() ctx: Ctx) {
    return this.skus.categories(ctx);
  }

  @Get('skus/:id')
  @RequirePermission('wms.read')
  get(@RequestCtx() ctx: Ctx, @Param('id', ParseUUIDPipe) id: string) {
    return this.skus.get(ctx, id);
  }

  @Get('barcodes/:code')
  @RequirePermission('wms.read')
  barcode(@RequestCtx() ctx: Ctx, @Param('code') code: string) {
    return this.skus.byBarcode(ctx, code);
  }

  @Post('skus')
  @RequirePermission('wms.setup.manage')
  create(@RequestCtx() ctx: Ctx, @Body() dto: CreateSkuDto) {
    return this.skus.create(ctx, dto);
  }
}
