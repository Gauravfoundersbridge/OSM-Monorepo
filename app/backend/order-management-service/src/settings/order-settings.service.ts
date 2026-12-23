import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { Repository } from 'typeorm';
import {
  AllocationSettingsPatchDto,
  SlaSettingsPatchDto,
  NdrSettingsPatchDto,
  RefundsSettingsPatchDto,
  ReturnsSettingsPatchDto,
  RtoSettingsPatchDto,
} from './dto/order-settings.dto';
import {
  DEFAULT_ORDER_SETTINGS,
  EDITABLE_SETTINGS_SECTIONS,
  EditableSettingsSection,
  OrderSettings,
  SHAPE_VALIDATED_SECTIONS,
} from './order-settings.defaults';
import { deepMerge, validateSection } from './p9-sections';

const isShapeSection = (s: string): s is (typeof SHAPE_VALIDATED_SECTIONS)[number] =>
  (SHAPE_VALIDATED_SECTIONS as readonly string[]).includes(s);
import { OrderSettingsRow } from './order-settings.entity';

export interface OrderSettingsView extends OrderSettings {
  organisationId: string;
  /** 0 while the organisation has never saved settings. Send it back as If-Match. */
  version: number;
}

const PATCH_DTOS = {
  allocation: AllocationSettingsPatchDto,
  sla: SlaSettingsPatchDto,
  ndr: NdrSettingsPatchDto,
  returns: ReturnsSettingsPatchDto,
  refunds: RefundsSettingsPatchDto,
  rto: RtoSettingsPatchDto,
} as const;

/** Stored sections merged over the defaults, one level deep (nested objects replaced whole). */
export function mergeOrderSettings(stored: Record<string, unknown> | null): OrderSettings {
  const merged = { ...DEFAULT_ORDER_SETTINGS } as Record<string, unknown>;
  for (const section of EDITABLE_SETTINGS_SECTIONS) {
    const saved = stored?.[section];
    if (saved && typeof saved === 'object' && isShapeSection(section))
      merged[section] = deepMerge(DEFAULT_ORDER_SETTINGS[section], saved);
    else if (saved && typeof saved === 'object')
      merged[section] = {
        ...(DEFAULT_ORDER_SETTINGS[section] as object),
        ...(saved as object),
      };
  }
  return merged as unknown as OrderSettings;
}

/**
 * Order settings per organisation (Build Spec 1 §8.8). Other modules read settings only through
 * `get(orgId)` (allocation, SLA); writes go through `patch` with the row version as If-Match.
 */
@Injectable()
export class OrderSettingsService {
  constructor(
    @InjectRepository(OrderSettingsRow) private readonly rows: Repository<OrderSettingsRow>,
  ) {}

  /** Effective settings: saved sections over the defaults. */
  async get(organisationId: string): Promise<OrderSettings> {
    return (await this.view(organisationId)) as OrderSettings;
  }

  async view(organisationId: string): Promise<OrderSettingsView> {
    const row = await this.rows.findOne({ where: { organisationId } });
    return {
      organisationId,
      version: row?.version ?? 0,
      ...mergeOrderSettings(row?.settings ?? null),
    };
  }

  /**
   * Changes part of one section. `expectedVersion` must equal the stored version (0 before the
   * first save); otherwise 409 so a stale screen never overwrites someone else's change.
   */
  async patch(
    organisationId: string,
    section: string,
    body: Record<string, unknown>,
    expectedVersion: number,
    actor: string | null,
  ): Promise<OrderSettingsView> {
    if (!(EDITABLE_SETTINGS_SECTIONS as readonly string[]).includes(section))
      throw new BadRequestException(
        `Settings section "${section}" cannot be changed yet. Editable: ${EDITABLE_SETTINGS_SECTIONS.join(', ')}.`,
      );
    const key = section as EditableSettingsSection;
    if (isShapeSection(key)) {
      const { version: _v, ...changes } = body ?? {};
      void _v;
      const errors = validateSection(changes, DEFAULT_ORDER_SETTINGS[key]);
      if (key === 'confirmationAndRisk') {
        const bands = (changes as { bands?: { medium?: number; high?: number } }).bands;
        if (bands && (bands.medium ?? 0) >= (bands.high ?? 101))
          errors.push('bands.medium must be below bands.high.');
      }
      if (errors.length) throw new BadRequestException(errors);
      return this.save(organisationId, key, changes, expectedVersion, actor, true);
    }
    const dto = plainToInstance(PATCH_DTOS[key as keyof typeof PATCH_DTOS], body ?? {});
    const errors = await validate(dto, { whitelist: true, forbidNonWhitelisted: true });
    if (errors.length)
      throw new BadRequestException(
        errors.flatMap((e) =>
          e.constraints
            ? Object.values(e.constraints)
            : (e.children ?? []).flatMap((c) =>
                Object.values(c.constraints ?? {}).map((m) => `${e.property}.${m}`),
              ),
        ),
      );
    const { version: _ignored, ...changes } = dto as unknown as Record<string, unknown>;
    void _ignored;
    if (key === 'allocation' && changes.balancedWeights) {
      const w = changes.balancedWeights as Record<string, number>;
      const sum = w.cost + w.tat + w.delivered + w.rto;
      if (Math.abs(sum - 1) > 0.001)
        throw new BadRequestException(`Balanced weights must add up to 1 (they add up to ${sum}).`);
      changes.balancedWeights = { cost: w.cost, tat: w.tat, delivered: w.delivered, rto: w.rto };
    }

    return this.save(organisationId, key, changes, expectedVersion, actor, false);
  }

  private save(
    organisationId: string,
    key: EditableSettingsSection,
    changes: Record<string, unknown>,
    expectedVersion: number,
    actor: string | null,
    deep: boolean,
  ): Promise<OrderSettingsView> {
    return this.rows.manager.transaction(async (manager) => {
      const row = await manager
        .getRepository(OrderSettingsRow)
        .createQueryBuilder('s')
        .setLock('pessimistic_write')
        .where('s.organisation_id = :organisationId', { organisationId })
        .getOne();
      const current = row?.version ?? 0;
      if (current !== expectedVersion)
        throw new ConflictException(
          `Settings changed meanwhile (version ${current}, you sent ${expectedVersion}); reload and try again.`,
        );
      const stored = { ...(row?.settings ?? {}) };
      stored[key] = deep
        ? deepMerge((stored[key] as object) ?? {}, changes)
        : { ...((stored[key] as object) ?? {}), ...changes };
      if (row)
        await manager.query(
          `UPDATE order_settings SET settings = $2, version = version + 1, updated_by = $3,
             updated_at = now() WHERE organisation_id = $1 AND version = $4`,
          [organisationId, JSON.stringify(stored), actor, current],
        );
      else
        await manager
          .query(
            `INSERT INTO order_settings (organisation_id, settings, version, updated_by)
             VALUES ($1, $2, 1, $3)`,
            [organisationId, JSON.stringify(stored), actor],
          )
          .catch((error: { code?: string }) => {
            if (error.code === '23505')
              throw new ConflictException('Settings changed meanwhile; reload and try again.');
            throw error;
          });
      return {
        organisationId,
        version: current + 1,
        ...mergeOrderSettings(stored),
      };
    });
  }
}
