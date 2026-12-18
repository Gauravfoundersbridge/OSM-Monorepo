import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import {
  ListResult,
  SortField,
  clampLimit,
  containsPattern,
  countFacet,
  fetchCursorPage,
  parseSort,
} from '../common/list';
import { Location } from '../master-data/entities/location.entity';
import { isUniqueViolation } from '../master-data/unique-violation';
import type { ChangeActor } from '../orders/status/order-status';
import { RateCard } from '../rate-cards/rate-card.entity';
import { CourierAccount, CredentialsStatus, RegisteredLocation } from './courier-account.entity';
import { CredentialsCipher, credentialsBinding } from './credentials-cipher';
import {
  CreateCourierAccountDto,
  ListCourierAccountsQuery,
  RegisterLocationDto,
  UpdateCourierAccountDto,
} from './dto/courier-account.dto';
import {
  COURIER_PROVIDERS,
  CourierProvider,
  findProvider,
  missingCredentialFields,
} from './providers';

/** What every courier-account endpoint returns. Never contains credential values. */
export interface CourierAccountView {
  id: string;
  provider: string;
  providerName: string;
  kind: 'direct' | 'aggregator';
  parentAccountId: string | null;
  aggregatorCourierId: string | null;
  label: string;
  entityId: string | null;
  modes: string[];
  services: string[];
  labelFormat: string;
  trackingMethod: string;
  volumetricDivisor: number;
  registeredLocations: RegisteredLocation[];
  credentialsStatus: CredentialsStatus;
  lastTestedAt: Date | null;
  lastTestError: string | null;
  health: string;
  healthChangedAt: Date | null;
  lastSuccessAt: Date | null;
  lastError: string | null;
  lastErrorAt: Date | null;
  status: string;
  lastLabelAt: Date | null;
  failuresToday: number;
  maxCodPaise: number | null;
  maxWeightG: number | null;
  maxDeclaredValuePaise: number | null;
  maxLengthMm: number | null;
  maxWidthMm: number | null;
  maxHeightMm: number | null;
  version: number;
  createdAt: Date;
  updatedAt: Date;
  activeRateCard: { id: string; name: string; version: number } | null;
  serviceablePincodes: number;
}

const ACCOUNT_SORTS: Record<string, SortField<CourierAccount>> = {
  label: { expression: 'a.label', type: 'varchar', value: (row) => row.label },
  provider: { expression: 'a.provider', type: 'varchar', value: (row) => row.provider },
  created_at: {
    expression: 'a.created_at',
    type: 'timestamptz',
    value: (row) => row.createdAt.toISOString(),
  },
};

const MAX_CREDENTIAL_VALUE = 4000;

/**
 * Courier accounts (P2-04; Build Spec 1 §8.4, ClickPost "courier accounts"). Every query is
 * scoped to the organisation. Credentials are encrypted with {@link CredentialsCipher}, never
 * selected by default, never returned, and never put in log lines or error messages.
 */
@Injectable()
export class CourierAccountsService {
  private readonly logger = new Logger(CourierAccountsService.name);

  constructor(
    @InjectRepository(CourierAccount) private readonly accounts: Repository<CourierAccount>,
    @InjectRepository(RateCard) private readonly rateCards: Repository<RateCard>,
    @InjectRepository(Location) private readonly locations: Repository<Location>,
    private readonly cipher: CredentialsCipher,
  ) {}

  providers(): readonly CourierProvider[] {
    return COURIER_PROVIDERS;
  }

  async list(
    organisationId: string,
    query: ListCourierAccountsQuery,
  ): Promise<ListResult<CourierAccountView>> {
    const sort = parseSort(query.sort, ACCOUNT_SORTS, 'label');
    const builder = this.accounts
      .createQueryBuilder('a')
      .where('a.organisation_id = :organisationId', { organisationId });
    if (query.provider) builder.andWhere('a.provider = :provider', { provider: query.provider });
    if (query.kind) builder.andWhere('a.kind = :kind', { kind: query.kind });
    if (query.parentAccountId)
      builder.andWhere('a.parent_account_id = :parentId', { parentId: query.parentAccountId });
    if (query.search?.trim())
      builder.andWhere('a.label ILIKE :search', { search: containsPattern(query.search.trim()) });
    const status = await countFacet(builder.clone(), 'a.status');
    if (query.status) builder.andWhere('a.status = :status', { status: query.status });
    const total = await builder.clone().getCount();
    const page = await fetchCursorPage(builder, sort, {
      cursor: query.cursor,
      limit: clampLimit(query.limit),
      idColumn: 'a.id',
    });
    return {
      items: await this.toViews(organisationId, page.items),
      nextCursor: page.nextCursor,
      total,
      facets: { status },
    };
  }

  async get(organisationId: string, id: string): Promise<CourierAccountView> {
    const [view] = await this.toViews(organisationId, [await this.findAccount(organisationId, id)]);
    return view;
  }

  /** Tenant-scoped load; 404 when the account belongs to another organisation or does not exist. */
  async findAccount(organisationId: string, id: string): Promise<CourierAccount> {
    const account = await this.accounts.findOne({ where: { id, organisationId } });
    if (!account) throw new NotFoundException('Courier account not found.');
    return account;
  }

  /** Active accounts of the organisation (rate calculator, allocation). */
  /** Active accounts that ship parcels: aggregator parents are excluded, their child couriers quote (§8.4). */
  listActive(organisationId: string): Promise<CourierAccount[]> {
    return this.accounts.find({
      where: { organisationId, status: 'active', kind: 'direct' },
      order: { label: 'ASC' },
    });
  }

  async create(
    organisationId: string,
    dto: CreateCourierAccountDto,
    actor?: ChangeActor,
  ): Promise<CourierAccountView> {
    const provider = this.provider(dto.provider);
    let parent: CourierAccount | null = null;
    if (dto.parentAccountId) {
      if (provider.kind === 'aggregator')
        throw new BadRequestException(
          `${provider.name} is an aggregator and cannot sit under another account.`,
        );
      parent = await this.findAccount(organisationId, dto.parentAccountId).catch(() => {
        throw new BadRequestException('The aggregator account (parentAccountId) was not found.');
      });
      if (parent.kind !== 'aggregator')
        throw new BadRequestException(
          'parentAccountId must be an aggregator account (Shiprocket, ClickPost).',
        );
    } else if (dto.aggregatorCourierId)
      throw new BadRequestException(
        'aggregatorCourierId is only for couriers under an aggregator.',
      );

    this.checkCapabilities(provider, dto.modes, dto.services);
    const account = this.accounts.create({
      organisationId,
      provider: provider.code,
      kind: provider.kind,
      parentAccountId: parent?.id ?? null,
      aggregatorCourierId: dto.aggregatorCourierId ?? null,
      connectionId: null,
      label: dto.label.trim(),
      entityId: dto.entityId ?? null,
      modes: dto.modes ?? [...provider.modes],
      services: dto.services ?? [...provider.services],
      labelFormat: dto.labelFormat ?? 'thermal_4x6',
      trackingMethod: dto.trackingMethod ?? provider.defaultTracking,
      volumetricDivisor: dto.volumetricDivisor ?? provider.defaultDivisor,
      registeredLocations: [],
      credentialsEnc: null,
      // A courier under an aggregator uses the aggregator's credentials (§8.4).
      credentialsStatus: parent ? 'inherited' : 'missing',
      lastTestedAt: null,
      lastTestError: null,
      status: 'active',
      lastLabelAt: null,
      failuresToday: 0,
      maxCodPaise: dto.maxCodPaise ?? null,
      maxWeightG: dto.maxWeightG ?? null,
      maxDeclaredValuePaise: dto.maxDeclaredValuePaise ?? null,
      maxLengthMm: dto.maxLengthMm ?? null,
      maxWidthMm: dto.maxWidthMm ?? null,
      maxHeightMm: dto.maxHeightMm ?? null,
      version: 1,
      createdBy: actor?.by ?? null,
      updatedBy: actor?.by ?? null,
    });
    try {
      const saved = await this.accounts.save(account);
      return this.get(organisationId, saved.id);
    } catch (error) {
      if (isUniqueViolation(error))
        throw new ConflictException(`A courier account named "${account.label}" already exists.`);
      throw error;
    }
  }

  async update(
    organisationId: string,
    id: string,
    dto: UpdateCourierAccountDto,
    expectedVersion: number,
    actor?: ChangeActor,
  ): Promise<CourierAccountView> {
    const account = await this.findAccount(organisationId, id);
    this.checkVersion(account, expectedVersion);
    const provider = this.provider(account.provider);
    this.checkCapabilities(provider, dto.modes, dto.services);
    if (dto.aggregatorCourierId !== undefined && !account.parentAccountId)
      throw new BadRequestException(
        'aggregatorCourierId is only for couriers under an aggregator.',
      );
    const changes: Partial<CourierAccount> = {};
    if (dto.label !== undefined) changes.label = dto.label.trim();
    for (const key of [
      'entityId',
      'modes',
      'services',
      'labelFormat',
      'trackingMethod',
      'volumetricDivisor',
      'maxCodPaise',
      'maxWeightG',
      'maxDeclaredValuePaise',
      'maxLengthMm',
      'maxWidthMm',
      'maxHeightMm',
      'aggregatorCourierId',
      'status',
    ] as const)
      if (dto[key] !== undefined) (changes as Record<string, unknown>)[key] = dto[key];
    if (Object.keys(changes).length === 0) return this.get(organisationId, id);
    try {
      await this.bump(account, changes, actor);
    } catch (error) {
      if (isUniqueViolation(error))
        throw new ConflictException(`A courier account named "${changes.label}" already exists.`);
      throw error;
    }
    return this.get(organisationId, id);
  }

  /** Stores the credential values encrypted. Blank values remove a field. Never echoes values. */
  async setCredentials(
    organisationId: string,
    id: string,
    values: Record<string, unknown>,
    actor?: ChangeActor,
  ): Promise<{ credentialsStatus: CredentialsStatus; missingFields: string[] }> {
    const account = await this.loadWithCredentials(organisationId, id);
    if (account.parentAccountId)
      throw new BadRequestException(
        'This courier uses the credentials of its aggregator account; set them there.',
      );
    const provider = this.provider(account.provider);
    const allowed = new Set(provider.credentialFields.map((f) => f.key));
    const unknown = Object.keys(values).filter((key) => !allowed.has(key));
    if (unknown.length)
      throw new BadRequestException(
        `${provider.name} does not use ${unknown.join(', ')}. Fields: ${[...allowed].join(', ')}.`,
      );
    const merged = account.credentialsEnc
      ? this.cipher.decrypt(account.credentialsEnc, credentialsBinding(organisationId, id))
      : {};
    for (const [key, value] of Object.entries(values)) {
      if (value === null || value === undefined || value === '') {
        delete merged[key];
        continue;
      }
      if (typeof value !== 'string' || value.length > MAX_CREDENTIAL_VALUE)
        throw new BadRequestException(
          `${key} must be text of up to ${MAX_CREDENTIAL_VALUE} characters.`,
        );
      merged[key] = value.trim();
    }
    const missing = missingCredentialFields(provider, merged);
    const credentialsStatus: CredentialsStatus =
      Object.keys(merged).length === 0 || missing.length ? 'missing' : 'untested';
    await this.bump(
      account,
      {
        credentialsEnc: Object.keys(merged).length
          ? this.cipher.encrypt(merged, credentialsBinding(organisationId, id))
          : null,
        credentialsStatus,
        lastTestedAt: null,
        lastTestError: null,
      },
      actor,
    );
    this.logger.log(`Courier credentials updated for account ${id} (status ${credentialsStatus})`);
    return { credentialsStatus, missingFields: missing.map((f) => f.key) };
  }

  /**
   * P2 test call: checks every required credential field is present (no courier API yet; the
   * live call arrives with the P3 / P8 connectors). Records the result on the account.
   */
  async test(
    organisationId: string,
    id: string,
    actor?: ChangeActor,
  ): Promise<{ ok: boolean; message: string; credentialsStatus: CredentialsStatus }> {
    const account = await this.loadWithCredentials(organisationId, id);
    if (account.parentAccountId) {
      const parent = await this.test(organisationId, account.parentAccountId, actor);
      return { ...parent, credentialsStatus: 'inherited' };
    }
    const provider = this.provider(account.provider);
    let values: Record<string, string> = {};
    let message: string;
    let ok = false;
    try {
      values = account.credentialsEnc
        ? this.cipher.decrypt(account.credentialsEnc, credentialsBinding(organisationId, id))
        : {};
      const missing = missingCredentialFields(provider, values);
      ok = missing.length === 0;
      message = ok
        ? `${provider.name} credentials are complete. A live check with ${provider.name} runs once its connector is added.`
        : `Missing ${missing.map((f) => f.label).join(', ')}. Add them and test again.`;
    } catch {
      message = 'The saved credentials could not be read. Enter them again.';
    }
    const credentialsStatus: CredentialsStatus = ok ? 'ok' : 'failed';
    await this.bump(
      account,
      { credentialsStatus, lastTestedAt: new Date(), lastTestError: ok ? null : message },
      actor,
    );
    return { ok, message, credentialsStatus };
  }

  /** Records a ship-from location as registered (or pending) with the courier (§8.4). */
  async registerLocation(
    organisationId: string,
    id: string,
    dto: RegisterLocationDto,
    actor?: ChangeActor,
  ): Promise<CourierAccountView> {
    const account = await this.findAccount(organisationId, id);
    const location = await this.locations.findOne({
      where: { id: dto.locationId, organisationId },
    });
    if (!location) throw new NotFoundException('Location not found.');
    const entry: RegisteredLocation = {
      locationId: location.id,
      courierCode: dto.courierCode?.trim() ?? null,
      status: dto.courierCode ? 'registered' : 'pending',
      registeredAt: dto.courierCode ? new Date().toISOString() : null,
    };
    const registeredLocations = [
      ...(account.registeredLocations ?? []).filter((r) => r.locationId !== location.id),
      entry,
    ];
    await this.bump(account, { registeredLocations }, actor);
    return this.get(organisationId, id);
  }

  private async loadWithCredentials(organisationId: string, id: string): Promise<CourierAccount> {
    const account = await this.accounts
      .createQueryBuilder('a')
      .addSelect('a.credentialsEnc')
      .where('a.id = :id AND a.organisation_id = :organisationId', { id, organisationId })
      .getOne();
    if (!account) throw new NotFoundException('Courier account not found.');
    return account;
  }

  private checkVersion(account: CourierAccount, expected: number): void {
    if (account.version !== expected)
      throw new ConflictException(
        `This courier account was changed by someone else (your copy is version ${expected}, it is now ${account.version}). Reload and try again.`,
      );
  }

  /** Conditional write on (id, tenant, version) and version + 1; 409 when someone got there first. */
  private async bump(
    account: CourierAccount,
    changes: Partial<CourierAccount>,
    actor?: ChangeActor,
  ): Promise<void> {
    const result = await this.accounts.update(
      { id: account.id, organisationId: account.organisationId, version: account.version },
      { ...changes, version: account.version + 1, updatedBy: actor?.by ?? null },
    );
    if (!result.affected)
      throw new ConflictException(
        'This courier account was changed by someone else. Reload and try again.',
      );
  }

  private provider(code: string): CourierProvider {
    const provider = findProvider(code);
    if (!provider) throw new BadRequestException(`Unknown courier provider "${code}".`);
    return provider;
  }

  private checkCapabilities(
    provider: CourierProvider,
    modes: string[] | undefined,
    services: string[] | undefined,
  ): void {
    const badModes = (modes ?? []).filter((m) => !(provider.modes as string[]).includes(m));
    if (badModes.length)
      throw new BadRequestException(
        `${provider.name} does not offer ${badModes.join(', ')}. Modes: ${provider.modes.join(', ')}.`,
      );
    const badServices = (services ?? []).filter(
      (s) => !(provider.services as string[]).includes(s),
    );
    if (badServices.length)
      throw new BadRequestException(
        `${provider.name} does not offer ${badServices.join(', ')}. Services: ${provider.services.join(', ')}.`,
      );
    if (modes && modes.length === 0) throw new BadRequestException('Choose at least one mode.');
  }

  private async toViews(
    organisationId: string,
    accounts: CourierAccount[],
  ): Promise<CourierAccountView[]> {
    if (accounts.length === 0) return [];
    const ids = accounts.map((a) => a.id);
    const cards = await this.rateCards.find({
      where: { organisationId, courierAccountId: In(ids), status: 'active' },
      select: ['id', 'courierAccountId', 'name', 'version'],
    });
    const cardByAccount = new Map(cards.map((c) => [c.courierAccountId, c]));
    const coverage = await this.coverageCounts(organisationId, ids);
    return accounts.map((a) => {
      const card = cardByAccount.get(a.id);
      return {
        id: a.id,
        provider: a.provider,
        providerName: findProvider(a.provider)?.name ?? a.provider,
        kind: a.kind,
        parentAccountId: a.parentAccountId,
        aggregatorCourierId: a.aggregatorCourierId,
        label: a.label,
        entityId: a.entityId,
        modes: a.modes,
        services: a.services,
        labelFormat: a.labelFormat,
        trackingMethod: a.trackingMethod,
        volumetricDivisor: a.volumetricDivisor,
        registeredLocations: a.registeredLocations ?? [],
        credentialsStatus: a.credentialsStatus,
        lastTestedAt: a.lastTestedAt,
        lastTestError: a.lastTestError,
        health: a.health,
        healthChangedAt: a.healthChangedAt,
        lastSuccessAt: a.lastSuccessAt,
        lastError: a.lastError,
        lastErrorAt: a.lastErrorAt,
        status: a.status,
        lastLabelAt: a.lastLabelAt,
        failuresToday: a.failuresToday,
        maxCodPaise: a.maxCodPaise,
        maxWeightG: a.maxWeightG,
        maxDeclaredValuePaise: a.maxDeclaredValuePaise ?? null,
        maxLengthMm: a.maxLengthMm ?? null,
        maxWidthMm: a.maxWidthMm ?? null,
        maxHeightMm: a.maxHeightMm ?? null,
        version: a.version,
        createdAt: a.createdAt,
        updatedAt: a.updatedAt,
        activeRateCard: card ? { id: card.id, name: card.name, version: card.version } : null,
        serviceablePincodes: coverage.get(a.id) ?? 0,
      };
    });
  }

  /** Distinct pincodes per account in the serviceability table (owner I, P2-07). */
  private async coverageCounts(
    organisationId: string,
    ids: string[],
  ): Promise<Map<string, number>> {
    try {
      const rows: { id: string; count: string | number }[] = await this.accounts.manager.query(
        `SELECT courier_account_id AS id, COUNT(DISTINCT pincode) AS count FROM serviceability
          WHERE organisation_id = $1 AND courier_account_id = ANY($2::uuid[])
          GROUP BY courier_account_id`,
        [organisationId, ids],
      );
      return new Map(rows.map((r) => [r.id, Number(r.count)]));
    } catch (error) {
      // 42P01: the serviceability table is not migrated yet.
      const code = (error as { code?: string; driverError?: { code?: string } })?.code;
      if (
        code === '42P01' ||
        (error as { driverError?: { code?: string } })?.driverError?.code === '42P01'
      )
        return new Map();
      throw error;
    }
  }
}
