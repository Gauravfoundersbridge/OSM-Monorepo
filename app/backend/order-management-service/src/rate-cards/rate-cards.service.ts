import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { RateSlab, validateSlabs, ZoneRule } from '@oms/oms-domain';
import { EntityManager, In, Repository } from 'typeorm';
import {
  ListResult,
  SortField,
  clampLimit,
  countFacet,
  fetchCursorPage,
  parseSort,
} from '../common/list';
import { CourierAccountsService } from '../couriers/courier-accounts.service';
import { isUniqueViolation } from '../master-data/unique-violation';
import type { ChangeActor } from '../orders/status/order-status';
import {
  CloneRateCardDto,
  CreateRateCardDto,
  ListRateCardsQuery,
  RateSlabDto,
  UpdateRateCardDto,
  ZoneRuleDto,
} from './dto/rate-card.dto';
import { parseRateCardFile, RateCardCsvError } from './rate-card-csv';
import { RateCard, RateCardSlab, ZoneRuleRow } from './rate-card.entity';

export const STANDARD_ZONES = ['A', 'B', 'C', 'D', 'E'];
export const MAX_RATE_CARD_FILE_BYTES = 2 * 1024 * 1024;

export interface RateCardDetail extends RateCard {
  slabs: RateSlab[];
  zoneRules: ZoneRule[];
}

/** A card with its slabs and zone rules, as the rate calculator needs it. */
export interface EffectiveRateCard {
  card: RateCard;
  slabs: RateSlab[];
  rules: ZoneRule[];
}

const CARD_SORTS: Record<string, SortField<RateCard>> = {
  version: { expression: 'c.version', type: 'integer', value: (row) => row.version },
  effective_from: {
    expression: 'c.effective_from',
    type: 'date',
    value: (row) => row.effectiveFrom,
  },
  created_at: {
    expression: 'c.created_at',
    type: 'timestamptz',
    value: (row) => row.createdAt.toISOString(),
  },
};

/** Calendar day in India (rate card dates are IST days). */
export function todayIst(now = new Date()): string {
  return new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10);
}

function addDays(day: string, days: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function toSlab(row: RateCardSlab): RateSlab {
  return {
    mode: row.mode,
    zone: row.zone,
    slabFromG: row.slabFromG,
    slabToG: row.slabToG,
    chargePaise: row.chargePaise,
    additionalPerG: row.additionalPerG,
    additionalChargePaise: row.additionalChargePaise,
    tatDays: row.tatDays,
  };
}

function toRule(row: ZoneRuleRow): ZoneRule {
  return {
    zone: row.zone,
    kind: row.ruleKind,
    priority: row.priority,
    ...(row.params ? { params: row.params } : {}),
  };
}

function slabProblems(problems: string[]): BadRequestException {
  const error = new BadRequestException(problems);
  error.message = `The slab grid has ${problems.length} problem(s): ${problems.slice(0, 3).join(' ')}`;
  return error;
}

/**
 * Versioned rate cards (P2-05; Build Spec 1 §8.5, ClickPost rate cards). Drafts are edited;
 * activating a draft archives the account's previous active card and closes its
 * `effective_to`, so only one card per account is active. Active and archived cards are read-only.
 */
@Injectable()
export class RateCardsService {
  constructor(
    @InjectRepository(RateCard) private readonly cards: Repository<RateCard>,
    @InjectRepository(RateCardSlab) private readonly slabs: Repository<RateCardSlab>,
    @InjectRepository(ZoneRuleRow) private readonly rules: Repository<ZoneRuleRow>,
    private readonly accounts: CourierAccountsService,
  ) {}

  async list(organisationId: string, query: ListRateCardsQuery): Promise<ListResult<RateCard>> {
    const sort = parseSort(query.sort, CARD_SORTS, '-created_at');
    const builder = this.cards
      .createQueryBuilder('c')
      .where('c.organisation_id = :organisationId', { organisationId });
    if (query.courierAccountId)
      builder.andWhere('c.courier_account_id = :accountId', { accountId: query.courierAccountId });
    const status = await countFacet(builder.clone(), 'c.status');
    if (query.status) builder.andWhere('c.status = :status', { status: query.status });
    const total = await builder.clone().getCount();
    const page = await fetchCursorPage(builder, sort, {
      cursor: query.cursor,
      limit: clampLimit(query.limit),
      idColumn: 'c.id',
    });
    return { ...page, total, facets: { status } };
  }

  async get(organisationId: string, id: string): Promise<RateCardDetail> {
    const card = await this.cards.findOne({ where: { id, organisationId } });
    if (!card) throw new NotFoundException('Rate card not found.');
    return this.detail(this.cards.manager, card);
  }

  async create(
    organisationId: string,
    dto: CreateRateCardDto,
    actor?: ChangeActor,
  ): Promise<RateCardDetail> {
    const account = await this.accounts.findAccount(organisationId, dto.courierAccountId);
    if (dto.effectiveTo && dto.effectiveTo < dto.effectiveFrom)
      throw new BadRequestException('effectiveTo must be on or after effectiveFrom.');
    return this.withVersionRetry(() =>
      this.cards.manager.transaction(async (m) => {
        const cards = m.getRepository(RateCard);
        const card = await cards.save(
          cards.create({
            organisationId,
            courierAccountId: account.id,
            name: dto.name.trim(),
            version: await this.nextVersion(m, organisationId, account.id),
            effectiveFrom: dto.effectiveFrom,
            effectiveTo: dto.effectiveTo ?? null,
            zoneScheme: dto.zoneScheme ?? 'standard',
            volumetricDivisor: dto.volumetricDivisor ?? account.volumetricDivisor,
            fuelSurchargePct: dto.fuelSurchargePct ?? 0,
            codFeeFixedPaise: dto.codFeeFixedPaise ?? 0,
            codFeePct: dto.codFeePct ?? 0,
            codFeeRule: dto.codFeeRule ?? 'higher',
            rtoRule: dto.rtoRule ?? 'same',
            rtoFixedPaise: dto.rtoFixedPaise ?? 0,
            reversePickupPaise: dto.reversePickupPaise ?? 0,
            minChargeableG: dto.minChargeableG ?? 0,
            gstPct: dto.gstPct ?? 18,
            status: 'draft',
            activatedAt: null,
            rowVersion: 1,
            createdBy: actor?.by ?? null,
            updatedBy: actor?.by ?? null,
          }),
        );
        return { ...card, slabs: [], zoneRules: [] };
      }),
    );
  }

  /** Header and fee terms; drafts only. */
  async update(
    organisationId: string,
    id: string,
    dto: UpdateRateCardDto,
    expectedVersion: number | undefined,
    actor?: ChangeActor,
  ): Promise<RateCardDetail> {
    return this.editDraft(organisationId, id, expectedVersion, actor, async (_m, card) => {
      const changes: Partial<UpdateRateCardDto> = { ...dto };
      delete changes.version;
      for (const [key, value] of Object.entries(changes))
        if (value !== undefined) (card as unknown as Record<string, unknown>)[key] = value;
      if (typeof card.name === 'string') card.name = card.name.trim();
      if (card.effectiveTo && card.effectiveTo < card.effectiveFrom)
        throw new BadRequestException('effectiveTo must be on or after effectiveFrom.');
    });
  }

  /** Replaces the whole slab grid (drafts only), after the domain checks (§8.5). */
  async replaceSlabs(
    organisationId: string,
    id: string,
    slabs: RateSlabDto[],
    expectedVersion: number | undefined,
    actor?: ChangeActor,
  ): Promise<RateCardDetail> {
    return this.editDraft(organisationId, id, expectedVersion, actor, async (m, card) => {
      const problems = this.slabGridProblems(card, slabs);
      if (problems.length) throw slabProblems(problems);
      await this.writeSlabs(m, card, slabs);
    });
  }

  /** Custom zone rules (drafts with zoneScheme = custom only). */
  async replaceZones(
    organisationId: string,
    id: string,
    rules: ZoneRuleDto[],
    expectedVersion: number | undefined,
    actor?: ChangeActor,
  ): Promise<RateCardDetail> {
    return this.editDraft(organisationId, id, expectedVersion, actor, async (m, card) => {
      if (card.zoneScheme !== 'custom')
        throw new BadRequestException(
          'This card uses the standard zones (A–E). Set zoneScheme to custom before adding zone rules.',
        );
      rules.forEach((rule, index) => checkRuleParams(rule, index));
      await this.writeRules(m, card, rules);
    });
  }

  /** CSV upload of the slab grid (replaces it). Nothing is written when any row has an error. */
  async importCsv(
    organisationId: string,
    id: string,
    file: { buffer: Buffer; size: number } | undefined,
    actor?: ChangeActor,
  ): Promise<{ imported: number; errors: RateCardCsvError[] }> {
    if (!file?.buffer?.length)
      throw new BadRequestException('Attach the rate card CSV or Excel (.xlsx) file as "file".');
    if (file.size > MAX_RATE_CARD_FILE_BYTES)
      throw new BadRequestException('The file is larger than 2 MB.');
    const parsed = parseRateCardFile(file.buffer);
    if (parsed.errors.length) return { imported: 0, errors: parsed.errors };
    let imported = 0;
    let problems: string[] = [];
    await this.editDraft(organisationId, id, undefined, actor, async (m, card) => {
      problems = this.slabGridProblems(card, parsed.slabs);
      if (problems.length) return false;
      await this.writeSlabs(m, card, parsed.slabs);
      imported = parsed.slabs.length;
      return true;
    });
    return {
      imported,
      errors: problems.map((message) => ({ row: 0, field: null, message })),
    };
  }

  /**
   * Activates a draft. The account's current active card is archived with `effective_to` the
   * day before this card starts (never before its own start), all in one transaction.
   */
  async activate(organisationId: string, id: string, actor?: ChangeActor): Promise<RateCardDetail> {
    try {
      return await this.cards.manager.transaction(async (m) => {
        const cards = m.getRepository(RateCard);
        const card = await cards.findOne({
          where: { id, organisationId },
          lock: { mode: 'pessimistic_write' },
        });
        if (!card) throw new NotFoundException('Rate card not found.');
        if (card.status === 'active') return this.detail(m, card);
        if (card.status === 'archived')
          throw new ConflictException(
            'An archived rate card cannot be activated again. Clone it to make a new draft.',
          );
        const slabRows = await m
          .getRepository(RateCardSlab)
          .find({ where: { rateCardId: id, organisationId } });
        if (slabRows.length === 0)
          throw new BadRequestException('Add weight slabs before activating this rate card.');
        const problems = this.slabGridProblems(card, slabRows.map(toSlab));
        if (problems.length) throw slabProblems(problems);

        const previous = await cards.find({
          where: { organisationId, courierAccountId: card.courierAccountId, status: 'active' },
          lock: { mode: 'pessimistic_write' },
        });
        for (const old of previous) {
          let end = addDays(card.effectiveFrom, -1);
          if (end < old.effectiveFrom) end = old.effectiveFrom;
          if (old.effectiveTo && old.effectiveTo < end) end = old.effectiveTo;
          old.status = 'archived';
          old.effectiveTo = end;
          old.rowVersion += 1;
          old.updatedBy = actor?.by ?? null;
          await cards.save(old);
        }
        card.status = 'active';
        card.activatedAt = new Date();
        card.rowVersion += 1;
        card.updatedBy = actor?.by ?? null;
        await cards.save(card);
        return this.detail(m, card);
      });
    } catch (error) {
      if (isUniqueViolation(error))
        throw new ConflictException(
          'Another rate card for this account was activated at the same time. Reload and try again.',
        );
      throw error;
    }
  }

  /** Copies terms, slabs and zone rules into a new draft (same or another account). */
  async clone(
    organisationId: string,
    id: string,
    dto: CloneRateCardDto,
    actor?: ChangeActor,
  ): Promise<RateCardDetail> {
    const source = await this.get(organisationId, id);
    const account = await this.accounts.findAccount(
      organisationId,
      dto.courierAccountId ?? source.courierAccountId,
    );
    const today = todayIst();
    const effectiveFrom =
      dto.effectiveFrom ?? (source.effectiveFrom > today ? source.effectiveFrom : today);
    return this.withVersionRetry(() =>
      this.cards.manager.transaction(async (m) => {
        const cards = m.getRepository(RateCard);
        const card = await cards.save(
          cards.create({
            zoneScheme: source.zoneScheme,
            volumetricDivisor: source.volumetricDivisor,
            fuelSurchargePct: source.fuelSurchargePct,
            codFeeFixedPaise: source.codFeeFixedPaise,
            codFeePct: source.codFeePct,
            codFeeRule: source.codFeeRule,
            rtoRule: source.rtoRule,
            rtoFixedPaise: source.rtoFixedPaise,
            reversePickupPaise: source.reversePickupPaise,
            minChargeableG: source.minChargeableG,
            gstPct: source.gstPct,
            organisationId,
            courierAccountId: account.id,
            name: dto.name?.trim() ?? source.name,
            version: await this.nextVersion(m, organisationId, account.id),
            effectiveFrom,
            effectiveTo: null,
            status: 'draft',
            activatedAt: null,
            rowVersion: 1,
            createdBy: actor?.by ?? null,
            updatedBy: actor?.by ?? null,
          }),
        );
        await this.writeSlabs(m, card, source.slabs);
        await this.writeRules(m, card, source.zoneRules);
        return this.detail(m, card);
      }),
    );
  }

  /**
   * The card that prices shipments today for each account: an active or archived card whose
   * dates cover `day`, preferring the active one (a future-dated activation leaves the archived
   * card in force until the new one starts).
   */
  async findEffective(
    organisationId: string,
    accountIds: string[],
    day = todayIst(),
  ): Promise<Map<string, EffectiveRateCard>> {
    const result = new Map<string, EffectiveRateCard>();
    if (accountIds.length === 0) return result;
    const candidates = await this.cards.find({
      where: {
        organisationId,
        courierAccountId: In(accountIds),
        status: In(['active', 'archived']),
      },
    });
    const chosen = new Map<string, RateCard>();
    for (const card of candidates) {
      if (card.effectiveFrom > day || (card.effectiveTo && card.effectiveTo < day)) continue;
      const best = chosen.get(card.courierAccountId);
      const rank = (c: RateCard) => (c.status === 'active' ? 1_000_000 : 0) + c.version;
      if (!best || rank(card) > rank(best)) chosen.set(card.courierAccountId, card);
    }
    if (chosen.size === 0) return result;
    const ids = [...chosen.values()].map((c) => c.id);
    const [slabRows, ruleRows] = await Promise.all([
      this.slabs.find({ where: { organisationId, rateCardId: In(ids) } }),
      this.rules.find({ where: { organisationId, rateCardId: In(ids) } }),
    ]);
    for (const card of chosen.values())
      result.set(card.courierAccountId, {
        card,
        slabs: slabRows.filter((s) => s.rateCardId === card.id).map(toSlab),
        rules: ruleRows.filter((r) => r.rateCardId === card.id).map(toRule),
      });
    return result;
  }

  private slabGridProblems(card: RateCard, slabs: RateSlab[]): string[] {
    const problems = validateSlabs(slabs);
    if (card.zoneScheme === 'standard') {
      const odd = [...new Set(slabs.map((s) => s.zone))].filter((z) => !STANDARD_ZONES.includes(z));
      if (odd.length)
        problems.push(
          `Zones ${odd.join(', ')} are not standard zones (A–E). Use A–E or set zoneScheme to custom.`,
        );
    }
    return problems;
  }

  private async writeRules(
    m: EntityManager,
    card: RateCard,
    rules: { zone: string; kind: string; priority?: number; params?: Record<string, unknown> }[],
  ): Promise<void> {
    const repo = m.getRepository(ZoneRuleRow);
    await repo.delete({ rateCardId: card.id, organisationId: card.organisationId });
    if (rules.length)
      await repo.save(
        rules.map((rule, index) =>
          repo.create({
            organisationId: card.organisationId,
            rateCardId: card.id,
            zone: rule.zone,
            ruleKind: rule.kind as ZoneRuleRow['ruleKind'],
            priority: rule.priority ?? index + 1,
            params: rule.params ?? null,
          }),
        ),
      );
  }

  private async writeSlabs(m: EntityManager, card: RateCard, slabs: RateSlab[]): Promise<void> {
    const repo = m.getRepository(RateCardSlab);
    await repo.delete({ rateCardId: card.id, organisationId: card.organisationId });
    if (slabs.length)
      await repo.insert(
        slabs.map((s) => ({
          organisationId: card.organisationId,
          rateCardId: card.id,
          mode: s.mode,
          zone: s.zone,
          slabFromG: s.slabFromG,
          slabToG: s.slabToG,
          chargePaise: s.chargePaise,
          additionalPerG: s.additionalPerG ?? null,
          additionalChargePaise: s.additionalChargePaise ?? null,
          tatDays: s.tatDays ?? null,
        })),
      );
  }

  /**
   * One draft edit in a transaction: lock the card, refuse non-drafts and stale versions, run
   * `apply` (returning false skips the write), bump `row_version`.
   */
  private async editDraft(
    organisationId: string,
    id: string,
    expectedVersion: number | undefined,
    actor: ChangeActor | undefined,
    apply: (m: EntityManager, card: RateCard) => Promise<void | boolean>,
  ): Promise<RateCardDetail> {
    return this.cards.manager.transaction(async (m) => {
      const cards = m.getRepository(RateCard);
      const card = await cards.findOne({
        where: { id, organisationId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!card) throw new NotFoundException('Rate card not found.');
      if (card.status !== 'draft')
        throw new ConflictException(
          `This rate card is ${card.status} and cannot be changed. Clone it to make a new draft.`,
        );
      if (expectedVersion !== undefined && card.rowVersion !== expectedVersion)
        throw new ConflictException(
          `This rate card was changed by someone else (your copy is version ${expectedVersion}, it is now ${card.rowVersion}). Reload and try again.`,
        );
      if ((await apply(m, card)) === false) return this.detail(m, card);
      card.rowVersion += 1;
      card.updatedBy = actor?.by ?? null;
      await cards.save(card);
      return this.detail(m, card);
    });
  }

  private async detail(m: EntityManager, card: RateCard): Promise<RateCardDetail> {
    const where = { rateCardId: card.id, organisationId: card.organisationId };
    const [slabRows, ruleRows] = await Promise.all([
      m.getRepository(RateCardSlab).find({ where }),
      m.getRepository(ZoneRuleRow).find({ where }),
    ]);
    const slabs = slabRows
      .map(toSlab)
      .sort(
        (a, b) =>
          a.mode.localeCompare(b.mode) || a.zone.localeCompare(b.zone) || a.slabFromG - b.slabFromG,
      );
    const zoneRules = ruleRows.map(toRule).sort((a, b) => (a.priority ?? 0) - (b.priority ?? 0));
    return { ...card, slabs, zoneRules };
  }

  private async nextVersion(
    m: EntityManager,
    organisationId: string,
    courierAccountId: string,
  ): Promise<number> {
    const [latest] = await m.getRepository(RateCard).find({
      where: { organisationId, courierAccountId },
      order: { version: 'DESC' },
      take: 1,
    });
    return (latest?.version ?? 0) + 1;
  }

  /** Two drafts created at once for one account race for the same version: retry once. */
  private async withVersionRetry<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      try {
        return await fn();
      } catch (again) {
        if (isUniqueViolation(again))
          throw new ConflictException('Another rate card was created at the same time. Try again.');
        throw again;
      }
    }
  }
}

/** pincode_list needs `{pincodes}` or `{fromPincodes, toPincodes}` (1–6 digit prefixes). */
function checkRuleParams(rule: ZoneRuleDto, index: number): void {
  const where = `Rule ${index + 1} (zone ${rule.zone})`;
  const params = rule.params ?? {};
  const isList = (value: unknown) =>
    Array.isArray(value) &&
    value.length > 0 &&
    value.length <= 20000 &&
    value.every((p) => typeof p === 'string' && /^[1-9][0-9]{0,5}$/.test(p));
  if (rule.kind === 'pincode_list') {
    const ok =
      isList(params.pincodes) || (isList(params.fromPincodes) && isList(params.toPincodes));
    if (!ok)
      throw new BadRequestException(
        `${where}: a pincode list needs "pincodes" (or "fromPincodes" and "toPincodes"): pincodes or prefixes like "110".`,
      );
  } else if (rule.kind === 'special_region') {
    if (
      params.states !== undefined &&
      !(Array.isArray(params.states) && params.states.every((s) => typeof s === 'string'))
    )
      throw new BadRequestException(`${where}: "states" must be a list of state names.`);
  } else if (Object.keys(params).length)
    throw new BadRequestException(`${where}: ${rule.kind} rules take no parameters.`);
}
