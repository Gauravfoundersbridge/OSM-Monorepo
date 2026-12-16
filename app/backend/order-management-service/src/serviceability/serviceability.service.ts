import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import {
  ListResult,
  SortField,
  clampLimit,
  countFacet,
  fetchCursorPage,
  parseSort,
} from '../common/list';
import { Pincode } from '../master-data/entities/pincode.entity';
import type { ChangeActor } from '../orders/status/order-status';
import type { UploadedImportFile } from '../orders/import/import-jobs.service';
import {
  CreateOverrideDto,
  ListOverridesQuery,
  ListServiceabilityQuery,
  LookupServiceabilityQuery,
} from './dto/serviceability.dto';
import { Serviceability } from './entities/serviceability.entity';
import { ServiceabilityOverride } from './entities/serviceability-override.entity';
import { MAX_SERVICEABILITY_ROWS, CsvRowError, parseServiceabilityCsv } from './serviceability-csv';
import {
  AccountForCheck,
  CheckInput,
  ServiceabilityResult,
  decideServiceability,
} from './serviceability-rules';

export type { CheckInput, ServiceabilityResult } from './serviceability-rules';

const PINCODE = /^[1-9][0-9]{5}$/;
/** Rows per INSERT … ON CONFLICT statement during an import. */
const UPSERT_CHUNK = 5000;
const MAX_ERRORS = 1000;
const MAX_FILE_BYTES = 10 * 1024 * 1024;

const SORTS: Record<string, SortField<Serviceability>> = {
  pincode: { expression: 's.pincode', type: 'text', value: (row) => row.pincode },
  updated_at: {
    expression: 's.updated_at',
    type: 'timestamptz',
    value: (row) => row.updatedAt.toISOString(),
  },
};

export interface ServiceabilityView extends Serviceability {
  courierAccountLabel: string | null;
}

export interface OverrideView extends ServiceabilityOverride {
  courierAccountLabel: string | null;
}

export interface ImportResult {
  imported: number;
  updated: number;
  failed: number;
  errors: CsvRowError[];
}

export interface CoverageReport {
  pincodesKnown: number;
  servedByZero: number;
  servedByOne: number;
  servedByMany: number;
  byAccount: { courierAccountId: string; label: string; pincodes: number; cod: number }[];
}

export interface LookupResult {
  pincode: string;
  location: { city: string; state: string; zone: string } | null;
  couriers: ServiceabilityResult[];
}

interface AccountRow {
  id: string;
  label: string;
  provider: string;
  status: string;
  modes: string[] | null;
  max_weight_g: number | string | null;
  max_cod_paise: number | string | null;
}

const toNumber = (value: number | string | null): number | null =>
  value === null || value === undefined ? null : Number(value);

/**
 * Pincode coverage per courier account (P2-07; Build Spec 1 §8.6, §11). `courier_accounts` is
 * owned by the couriers area and read here with plain SQL. Every query is tenant scoped.
 */
@Injectable()
export class ServiceabilityService {
  constructor(
    @InjectRepository(Serviceability) private readonly rows: Repository<Serviceability>,
    @InjectRepository(ServiceabilityOverride)
    private readonly overrides: Repository<ServiceabilityOverride>,
    @InjectRepository(Pincode) private readonly pincodes: Repository<Pincode>,
  ) {}

  /**
   * Decides, for every courier account of the organisation, whether it can take a shipment to
   * the pincode (design note 04 §4). Keyed by courier account id. Used by the rate calculator.
   */
  async check(
    organisationId: string,
    input: CheckInput,
  ): Promise<Map<string, ServiceabilityResult>> {
    const pincode = (input.pincode ?? '').replace(/\s+/g, '');
    if (!PINCODE.test(pincode))
      throw new BadRequestException('A pincode is 6 digits and does not start with 0.');
    const [accounts, coverage, overrides] = await Promise.all([
      this.loadAccounts(organisationId),
      this.rows.find({ where: { organisationId, pincode } }),
      this.overrides
        .createQueryBuilder('o')
        .where('o.organisation_id = :organisationId', { organisationId })
        .andWhere('o.pincode = :pincode', { pincode })
        .andWhere('(o.expires_at IS NULL OR o.expires_at > now())')
        .getMany(),
    ]);
    const result = new Map<string, ServiceabilityResult>();
    for (const account of accounts) {
      const override = overrides.find((o) => o.courierAccountId === account.id);
      result.set(
        account.id,
        decideServiceability(account, coverage, override, { ...input, pincode }),
      );
    }
    return result;
  }

  /** `GET /shipping/serviceability`: every account for one pincode, usable ones first. */
  async lookup(organisationId: string, query: LookupServiceabilityQuery): Promise<LookupResult> {
    const [place, decisions] = await Promise.all([
      this.pincodes.findOne({ where: { pincode: query.pincode } }),
      this.check(organisationId, {
        pincode: query.pincode,
        paymentMode: query.cod ? 'cod' : 'prepaid',
        mode: query.mode,
        reverse: query.reverse,
        weightG: query.weight,
        codAmountPaise: query.codAmountPaise,
      }),
    ]);
    const couriers = [...decisions.values()].sort(
      (a, b) =>
        Number(b.serviceable) - Number(a.serviceable) ||
        Number(b.preferred) - Number(a.preferred) ||
        (a.tatDays ?? 99) - (b.tatDays ?? 99) ||
        a.label.localeCompare(b.label),
    );
    return {
      pincode: query.pincode,
      location: place ? { city: place.city, state: place.state, zone: place.zone } : null,
      couriers,
    };
  }

  async list(
    organisationId: string,
    query: ListServiceabilityQuery,
  ): Promise<ListResult<ServiceabilityView>> {
    const sort = parseSort(query.sort, SORTS, 'pincode');
    const builder = this.rows
      .createQueryBuilder('s')
      .where('s.organisation_id = :organisationId', { organisationId });
    if (query.pincode)
      builder.andWhere(
        query.pincode.length === 6 ? 's.pincode = :pincode' : 's.pincode LIKE :pincode',
        { pincode: query.pincode.length === 6 ? query.pincode : `${query.pincode}%` },
      );
    if (query.courierAccountId)
      builder.andWhere('s.courier_account_id = :accountId', { accountId: query.courierAccountId });
    if (query.cod !== undefined) builder.andWhere('s.cod = :cod', { cod: query.cod });
    const modeFacet = await countFacet(builder.clone(), 's.mode');
    if (query.mode) builder.andWhere('s.mode = :mode', { mode: query.mode });
    const total = await builder.clone().getCount();
    const page = await fetchCursorPage(builder, sort, {
      cursor: query.cursor,
      limit: clampLimit(query.limit),
      idColumn: 's.id',
    });
    const labels = await this.labels(
      organisationId,
      page.items.map((r) => r.courierAccountId),
    );
    return {
      items: page.items.map((r) => ({
        ...r,
        courierAccountLabel: labels.get(r.courierAccountId) ?? null,
      })),
      nextCursor: page.nextCursor,
      total,
      facets: { mode: modeFacet },
    };
  }

  /** CSV upload for one account (§8.6 "uploaded file"): upsert per (pincode, mode). */
  async importCsv(
    organisationId: string,
    courierAccountId: string,
    file: UploadedImportFile | undefined,
    source: 'file' | 'manual' | 'seed' = 'file',
  ): Promise<ImportResult> {
    if (!file?.buffer?.length)
      throw new BadRequestException('Attach the serviceability CSV as "file".');
    if (file.size > MAX_FILE_BYTES)
      throw new BadRequestException('The file is larger than 10 MB; split it.');
    const account = await this.findAccount(organisationId, courierAccountId);
    const parsed = parseServiceabilityCsv(file.buffer.toString('utf8'), account.modes ?? []);
    if (parsed.tooManyRows)
      throw new BadRequestException(
        `The file has more than ${MAX_SERVICEABILITY_ROWS.toLocaleString('en-IN')} rows; split it into smaller files.`,
      );

    let imported = 0;
    let updated = 0;
    if (parsed.rows.length) {
      await this.rows.manager.transaction(async (manager) => {
        for (let start = 0; start < parsed.rows.length; start += UPSERT_CHUNK) {
          const chunk = parsed.rows.slice(start, start + UPSERT_CHUNK);
          const result: { inserted: boolean }[] = await manager.query(
            `INSERT INTO "serviceability"
               ("organisation_id", "courier_account_id", "pincode", "mode", "cod", "prepaid", "reverse", "tat_days", "source", "updated_at")
             SELECT $1::uuid, $2::uuid, t.pincode, t.mode, t.cod, t.prepaid, t.reverse, t.tat_days, $9, now()
             FROM unnest($3::text[], $4::text[], $5::boolean[], $6::boolean[], $7::boolean[], $8::integer[])
               AS t(pincode, mode, cod, prepaid, reverse, tat_days)
             ON CONFLICT ("organisation_id", "courier_account_id", "pincode", "mode") DO UPDATE SET
               "cod" = EXCLUDED."cod", "prepaid" = EXCLUDED."prepaid", "reverse" = EXCLUDED."reverse",
               "tat_days" = EXCLUDED."tat_days", "source" = EXCLUDED."source", "updated_at" = now()
             RETURNING (xmax = 0) AS inserted`,
            [
              organisationId,
              account.id,
              chunk.map((r) => r.pincode),
              chunk.map((r) => r.mode),
              chunk.map((r) => r.cod),
              chunk.map((r) => r.prepaid),
              chunk.map((r) => r.reverse),
              chunk.map((r) => r.tatDays),
              source,
            ],
          );
          for (const row of result)
            if (row.inserted) imported++;
            else updated++;
        }
      });
    }
    const failedRows = new Set(parsed.errors.map((e) => e.row)).size;
    return { imported, updated, failed: failedRows, errors: parsed.errors.slice(0, MAX_ERRORS) };
  }

  async listOverrides(
    organisationId: string,
    query: ListOverridesQuery,
  ): Promise<ListResult<OverrideView>> {
    const builder = this.overrides
      .createQueryBuilder('o')
      .where('o.organisation_id = :organisationId', { organisationId });
    if (query.pincode)
      builder.andWhere('o.pincode LIKE :pincode', { pincode: `${query.pincode}%` });
    if (query.courierAccountId)
      builder.andWhere('o.courier_account_id = :accountId', { accountId: query.courierAccountId });
    const actionFacet = await countFacet(builder.clone(), 'o.action');
    if (query.action) builder.andWhere('o.action = :action', { action: query.action });
    const total = await builder.clone().getCount();
    const sort = parseSort<ServiceabilityOverride>(
      '-created_at',
      {
        created_at: {
          expression: 'o.created_at',
          type: 'timestamptz',
          value: (row) => row.createdAt.toISOString(),
        },
      },
      '-created_at',
    );
    const page = await fetchCursorPage(builder, sort, {
      cursor: query.cursor,
      limit: clampLimit(query.limit),
      idColumn: 'o.id',
    });
    const labels = await this.labels(
      organisationId,
      page.items.map((r) => r.courierAccountId),
    );
    return {
      items: page.items.map((r) => ({
        ...r,
        courierAccountLabel: labels.get(r.courierAccountId) ?? null,
      })),
      nextCursor: page.nextCursor,
      total,
      facets: { action: actionFacet },
    };
  }

  /** One override per (pincode, account): a second one replaces the first. */
  async createOverride(
    organisationId: string,
    dto: CreateOverrideDto,
    actor?: ChangeActor,
  ): Promise<OverrideView> {
    const account = await this.findAccount(organisationId, dto.courierAccountId);
    const expiresAt = dto.expiresAt ? new Date(dto.expiresAt) : null;
    if (expiresAt && expiresAt.getTime() <= Date.now())
      throw new BadRequestException('expiresAt must be in the future.');
    const existing = await this.overrides.findOne({
      where: { organisationId, pincode: dto.pincode, courierAccountId: account.id },
    });
    const saved = await this.overrides.save(
      this.overrides.create({
        ...(existing ?? {}),
        organisationId,
        pincode: dto.pincode,
        courierAccountId: account.id,
        action: dto.action,
        reason: dto.reason.trim(),
        expiresAt,
        createdBy: actor?.by ?? existing?.createdBy ?? null,
      }),
    );
    return { ...saved, courierAccountLabel: account.label };
  }

  async deleteOverride(organisationId: string, id: string): Promise<{ id: string; deleted: true }> {
    const result = await this.overrides.delete({ id, organisationId });
    if (!result.affected) throw new NotFoundException('Override not found.');
    return { id, deleted: true };
  }

  /**
   * Coverage report (§8.6): pincodes served by zero, one or many accounts. Known pincodes are the
   * pincode master plus any pincode present in this organisation's coverage rows.
   */
  async coverage(organisationId: string): Promise<CoverageReport> {
    const [totals] = (await this.rows.query(
      `WITH known AS (
         SELECT "pincode" FROM "pincodes"
         UNION
         SELECT "pincode" FROM "serviceability" WHERE "organisation_id" = $1
       ), served AS (
         SELECT "pincode", COUNT(DISTINCT "courier_account_id") AS n
         FROM "serviceability" WHERE "organisation_id" = $1
         GROUP BY "pincode"
       )
       SELECT COUNT(*)::int AS known,
              COUNT(*) FILTER (WHERE COALESCE(s.n, 0) = 0)::int AS zero,
              COUNT(*) FILTER (WHERE s.n = 1)::int AS one,
              COUNT(*) FILTER (WHERE s.n > 1)::int AS many
       FROM known k LEFT JOIN served s ON s."pincode" = k."pincode"`,
      [organisationId],
    )) as { known: number; zero: number; one: number; many: number }[];
    const byAccount = (await this.rows.query(
      `SELECT a."id", a."label",
              COUNT(DISTINCT s."pincode")::int AS pincodes,
              COUNT(DISTINCT s."pincode") FILTER (WHERE s."cod")::int AS cod
       FROM "courier_accounts" a
       LEFT JOIN "serviceability" s ON s."courier_account_id" = a."id" AND s."organisation_id" = $1
       WHERE a."organisation_id" = $1 AND a."kind" <> 'aggregator'
       GROUP BY a."id", a."label"
       ORDER BY a."label"`,
      [organisationId],
    )) as { id: string; label: string; pincodes: number; cod: number }[];
    return {
      pincodesKnown: Number(totals?.known ?? 0),
      servedByZero: Number(totals?.zero ?? 0),
      servedByOne: Number(totals?.one ?? 0),
      servedByMany: Number(totals?.many ?? 0),
      byAccount: byAccount.map((a) => ({
        courierAccountId: a.id,
        label: a.label,
        pincodes: Number(a.pincodes),
        cod: Number(a.cod),
      })),
    };
  }

  /** Courier serviceability APIs arrive with the connectors (P3 Delhivery, P8 the rest). */
  async syncServiceability(
    organisationId: string,
    courierAccountId: string,
  ): Promise<{ status: 'not_available'; message: string }> {
    const account = await this.findAccount(organisationId, courierAccountId);
    return {
      status: 'not_available',
      message: `Automatic sync is not available yet for ${account.label}. Upload the courier's serviceability file instead.`,
    };
  }

  private async loadAccounts(
    organisationId: string,
  ): Promise<(AccountForCheck & { modes: string[] })[]> {
    const rows = (await this.rows.query(
      `SELECT "id", "label", "provider", "status", "modes", "max_weight_g", "max_cod_paise"
       FROM "courier_accounts" WHERE "organisation_id" = $1 AND "kind" <> 'aggregator'
       ORDER BY "label"`,
      [organisationId],
    )) as AccountRow[];
    return rows.map((r) => ({
      id: r.id,
      label: r.label,
      provider: r.provider,
      status: r.status,
      modes: r.modes ?? [],
      maxWeightG: toNumber(r.max_weight_g),
      maxCodPaise: toNumber(r.max_cod_paise),
    }));
  }

  private async findAccount(
    organisationId: string,
    id: string,
  ): Promise<{ id: string; label: string; modes: string[] | null }> {
    const [row] = (await this.rows.query(
      `SELECT "id", "label", "modes" FROM "courier_accounts" WHERE "organisation_id" = $1 AND "id" = $2`,
      [organisationId, id],
    )) as { id: string; label: string; modes: string[] | null }[];
    if (!row) throw new NotFoundException('Courier account not found.');
    return row;
  }

  private async labels(organisationId: string, ids: string[]): Promise<Map<string, string>> {
    const unique = [...new Set(ids)];
    if (!unique.length) return new Map();
    const rows = (await this.rows.query(
      `SELECT "id", "label" FROM "courier_accounts" WHERE "organisation_id" = $1 AND "id" = ANY($2::uuid[])`,
      [organisationId, unique],
    )) as { id: string; label: string }[];
    return new Map(rows.map((r) => [r.id, r.label]));
  }
}
