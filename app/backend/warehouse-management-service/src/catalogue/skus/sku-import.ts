import { Body, Controller, Get, Header, Injectable, Post } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { IsBoolean, IsOptional, IsString, MaxLength, validateSync } from 'class-validator';
import { DataSource } from 'typeorm';
import { AuditService } from '../../audit/audit.service';
import { RequirePermission } from '../../common/decorators/access.decorators';
import { RequestCtx } from '../../common/decorators/ctx.decorator';
import { parseCsv } from '../../common/csv';
import { Ctx, rethrowUnique } from '../../common/request-context';
import { SkuBarcode } from '../entities/sku-barcode.entity';
import { Sku } from '../entities/sku.entity';
import { CreateSkuDto } from './skus';

export class ImportSkusDto {
  @IsString() @MaxLength(5_000_000) csv!: string;
  @IsOptional() @IsBoolean() dryRun?: boolean;
}

export interface SkuImportError {
  row: number;
  field: string;
  message: string;
}
export interface SkuImportResult {
  ok: boolean;
  dryRun: boolean;
  rows: number;
  created: number;
  errors: SkuImportError[];
}

/** Template columns, in order. Prices are in rupees; yes/no columns accept yes, y, true, 1. */
export const SKU_IMPORT_COLUMNS = [
  'code',
  'name',
  'category',
  'sub_category',
  'brand',
  'item_class',
  'uom',
  'weight_g',
  'length_mm',
  'width_mm',
  'height_mm',
  'mrp',
  'standard_cost',
  'hsn_code',
  'batch_tracked',
  'expiry_tracked',
  'serial_captured',
  'min_shelf_life_days',
  'abc_class',
  'barcode',
  'image_url',
] as const;

const SAMPLE_ROW =
  'SNK-200,Masala Chips 50g,Packaged foods,Chips,Crunchy,general,each,55,180,40,250,20,9.5,2005,yes,yes,no,60,B,8900000000017,';

const RUPEES = /^[0-9]+(\.[0-9]{1,2})?$/;
const MAX_ROWS = 5000;

/** "899.5" → "89950" without float rounding. */
export function rupeesToPaise(value: string): string {
  const [whole, fraction = ''] = value.split('.');
  return String(BigInt(whole) * 100n + BigInt((fraction + '00').slice(0, 2)));
}

/** DTO field → CSV column, for error messages. */
const FIELD_COLUMN: Record<string, string> = {
  subCategory: 'sub_category',
  itemClass: 'item_class',
  weightG: 'weight_g',
  lengthMm: 'length_mm',
  widthMm: 'width_mm',
  heightMm: 'height_mm',
  mrpPaise: 'mrp',
  standardCostPaise: 'standard_cost',
  hsnCode: 'hsn_code',
  isBatchTracked: 'batch_tracked',
  isExpiryTracked: 'expiry_tracked',
  isSerialCaptured: 'serial_captured',
  minShelfLifeDays: 'min_shelf_life_days',
  abcClass: 'abc_class',
  imageUrl: 'image_url',
  barcodes: 'barcode',
};

/**
 * Turns one CSV row into a CreateSkuDto, or field errors. Uses the same validation rules as
 * the Products form, so a row that imports is a row the form would have saved.
 */
export function rowToSku(
  r: Record<string, string>,
  canSetCost: boolean,
): { dto?: CreateSkuDto; errors: { field: string; message: string }[] } {
  const errors: { field: string; message: string }[] = [];
  const v = (k: string): string | undefined => {
    const x = (r[k] ?? '').trim();
    return x === '' ? undefined : x;
  };
  const int = (k: string): number | string | undefined => {
    const x = v(k);
    return x === undefined ? undefined : /^[0-9]+$/.test(x) ? Number(x) : x;
  };
  const bool = (k: string): boolean | undefined => {
    const x = v(k)?.toLowerCase();
    if (x === undefined) return undefined;
    if (['yes', 'y', 'true', '1'].includes(x)) return true;
    if (['no', 'n', 'false', '0'].includes(x)) return false;
    errors.push({ field: k, message: 'use yes or no' });
    return undefined;
  };
  const money = (k: string): string | undefined => {
    const x = v(k);
    if (x === undefined) return undefined;
    if (!RUPEES.test(x)) {
      errors.push({ field: k, message: 'rupees with up to 2 decimals, e.g. 899.50' });
      return undefined;
    }
    return rupeesToPaise(x);
  };
  if (!canSetCost && v('standard_cost') !== undefined)
    errors.push({ field: 'standard_cost', message: 'you do not have access to cost values' });
  const barcode = v('barcode');
  const plain = {
    code: v('code')?.toUpperCase(),
    name: v('name'),
    category: v('category'),
    subCategory: v('sub_category'),
    brand: v('brand'),
    itemClass: v('item_class')?.toLowerCase() ?? 'general',
    uom: v('uom')?.toLowerCase() ?? 'each',
    weightG: int('weight_g'),
    lengthMm: int('length_mm'),
    widthMm: int('width_mm'),
    heightMm: int('height_mm'),
    mrpPaise: money('mrp'),
    standardCostPaise: canSetCost ? money('standard_cost') : undefined,
    hsnCode: v('hsn_code'),
    isBatchTracked: bool('batch_tracked'),
    isExpiryTracked: bool('expiry_tracked'),
    isSerialCaptured: bool('serial_captured'),
    minShelfLifeDays: int('min_shelf_life_days'),
    abcClass: v('abc_class')?.toUpperCase(),
    imageUrl: v('image_url'),
    barcodes: barcode ? [{ barcode, kind: 'unit', qtyPer: 1 }] : [],
  };
  const dto = plainToInstance(CreateSkuDto, plain);
  for (const e of validateSync(dto)) {
    const field = FIELD_COLUMN[e.property] ?? e.property;
    if (e.property === 'barcodes') errors.push({ field, message: '4-48 of A-Z, 0-9 or -' });
    else if (plain[e.property as keyof typeof plain] === undefined)
      errors.push({ field, message: 'is required' });
    else errors.push({ field, message: Object.values(e.constraints ?? {})[0] ?? 'is not valid' });
  }
  return errors.length ? { errors } : { dto, errors };
}

/**
 * Product CSV import (Unicommerce-style "Import products"; addition beyond Spec 2, pending
 * founder sign-off). All-or-nothing: every row is checked first, and any error means nothing
 * is written. Creates new SKUs only; edits go through the Products form.
 */
@Injectable()
export class SkuImportService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly audit: AuditService,
  ) {}

  template(): string {
    return `${SKU_IMPORT_COLUMNS.join(',')}\r\n${SAMPLE_ROW}\r\n`;
  }

  async import(ctx: Ctx, dto: ImportSkusDto): Promise<SkuImportResult> {
    const dryRun = Boolean(dto.dryRun);
    const { headers, rows } = parseCsv(dto.csv);
    const errors: SkuImportError[] = [];
    for (const required of ['code', 'name', 'category'])
      if (!headers.includes(required))
        errors.push({ row: 1, field: required, message: `missing column "${required}"` });
    const unknown = headers.filter(
      (h) => h && !(SKU_IMPORT_COLUMNS as readonly string[]).includes(h),
    );
    for (const h of unknown)
      errors.push({ row: 1, field: h, message: `unknown column "${h}" (see the template)` });
    if (rows.length === 0) errors.push({ row: 1, field: '', message: 'no data rows' });
    if (rows.length > MAX_ROWS)
      errors.push({ row: 1, field: '', message: `at most ${MAX_ROWS} rows per import` });
    if (errors.length) return { ok: false, dryRun, rows: rows.length, created: 0, errors };

    const canSetCost = ctx.actor.permissions.includes('wms.valuation.read');
    const dtos: { row: number; dto: CreateSkuDto }[] = [];
    rows.forEach((r, index) => {
      const row = index + 2; // header is row 1
      const parsed = rowToSku(r, canSetCost);
      parsed.errors.forEach((e) => errors.push({ row, ...e }));
      if (parsed.dto) dtos.push({ row, dto: parsed.dto });
    });

    const codes = dtos.map((d) => d.dto.code);
    const barcodes = dtos.flatMap((d) => (d.dto.barcodes ?? []).map((b) => b.barcode));
    const takenCodes = new Set<string>(
      (
        (await this.dataSource.query(
          `SELECT code FROM wms.skus WHERE organisation_id = $1 AND code = ANY($2)`,
          [ctx.organisationId, codes],
        )) as { code: string }[]
      ).map((x) => x.code),
    );
    const takenBarcodes = new Set<string>(
      (
        (await this.dataSource.query(
          `SELECT barcode FROM wms.sku_barcodes WHERE organisation_id = $1 AND barcode = ANY($2)`,
          [ctx.organisationId, barcodes],
        )) as { barcode: string }[]
      ).map((x) => x.barcode),
    );
    const seenCodes = new Set<string>();
    const seenBarcodes = new Set<string>();
    for (const { row, dto: d } of dtos) {
      if (takenCodes.has(d.code))
        errors.push({ row, field: 'code', message: `${d.code} already exists` });
      else if (seenCodes.has(d.code))
        errors.push({ row, field: 'code', message: 'duplicated in this file' });
      seenCodes.add(d.code);
      for (const b of d.barcodes ?? []) {
        if (takenBarcodes.has(b.barcode))
          errors.push({ row, field: 'barcode', message: `${b.barcode} is already used` });
        else if (seenBarcodes.has(b.barcode))
          errors.push({ row, field: 'barcode', message: 'duplicated in this file' });
        seenBarcodes.add(b.barcode);
      }
    }
    errors.sort((a, b) => a.row - b.row);
    if (errors.length || dryRun)
      return {
        ok: errors.length === 0,
        dryRun,
        rows: rows.length,
        created: 0,
        errors: errors.slice(0, 500),
      };

    try {
      await this.dataSource.transaction(async (m) => {
        for (const { dto: d } of dtos) {
          const { barcodes: codesForSku = [], components: _unused, ...fields } = d;
          void _unused;
          const sku = await m.getRepository(Sku).save(
            m.getRepository(Sku).create({
              ...fields,
              isBatchTracked: fields.isBatchTracked || fields.isExpiryTracked || false,
              isBundle: false,
              organisationId: ctx.organisationId,
              createdBy: ctx.actor.userId,
              updatedBy: ctx.actor.userId,
            }),
          );
          if (codesForSku.length)
            await m.getRepository(SkuBarcode).insert(
              codesForSku.map((b) => ({
                ...b,
                skuId: sku.id,
                organisationId: ctx.organisationId,
                createdBy: ctx.actor.userId,
              })),
            );
        }
        await this.audit.record(m, {
          organisationId: ctx.organisationId,
          action: 'skus.imported',
          subjectKind: 'sku',
          subjectId: ctx.organisationId,
          actorUserId: ctx.actor.userId,
          after: { created: dtos.length, codes: codes.slice(0, 50) },
        });
      });
    } catch (error) {
      rethrowUnique(error, 'SKU or barcode in this file');
    }
    return { ok: true, dryRun: false, rows: rows.length, created: dtos.length, errors: [] };
  }
}

@Controller('wms/catalogue/skus')
export class SkuImportController {
  constructor(private readonly imports: SkuImportService) {}

  @Get('import-template')
  @RequirePermission('wms.setup.manage')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="sku-import-template.csv"')
  template(): string {
    return this.imports.template();
  }

  @Post('import')
  @RequirePermission('wms.setup.manage')
  import(@RequestCtx() ctx: Ctx, @Body() dto: ImportSkusDto) {
    return this.imports.import(ctx, dto);
  }
}
