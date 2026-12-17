import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { BusinessRuleException, PG, pgCode } from '../common/books-errors';
import { OrgContext } from '../common/org-context.service';
import { AccountsService } from '../ledger/accounts.service';
import { LegalEntity } from '../legal-entities/legal-entity.entity';
import { computeGst, GstLineInput, GstResult } from './gst-calculator';
import { checkGstin, GST_STATES, GstinCheck, OUTSIDE_INDIA } from './gstin';
import { TaxRatesService } from './tax-rates.service';
import { CreateGstRegistrationDto, GstComputeDto, UpdateGstRegistrationDto } from './tax.dto';
import { GstRegistration } from './tax.entities';

export interface GstComputation extends GstResult {
  registration: { id: string; gstin: string; stateCode: string };
  placeOfSupply: string;
  /** postingLines with the entity's account ids (null when the account is missing). */
  accounts: Array<{
    systemKey: string;
    accountId: string | null;
    code: string | null;
    name: string | null;
  }>;
}

/** GST registrations (Settings → GST) and the GST calculation service for documents. */
@Injectable()
export class GstService {
  constructor(
    private readonly orgContext: OrgContext,
    private readonly taxRates: TaxRatesService,
    private readonly accounts: AccountsService,
  ) {}

  states(): Array<{ code: string; name: string }> {
    return [
      ...Object.entries(GST_STATES).map(([code, name]) => ({ code, name })),
      { code: OUTSIDE_INDIA, name: 'Outside India (exports)' },
    ];
  }

  validateGstin(gstin: string, pan?: string): GstinCheck {
    return checkGstin(gstin, pan);
  }

  list(organisationId: string, entityId: string): Promise<GstRegistration[]> {
    return this.orgContext.run(organisationId, async (manager) => {
      await this.entity(manager, organisationId, entityId);
      return manager.find(GstRegistration, {
        where: { organisationId, entityId },
        order: { isPrimary: 'DESC', gstin: 'ASC' },
      });
    });
  }

  get(organisationId: string, id: string): Promise<GstRegistration> {
    return this.orgContext.run(organisationId, (manager) => this.find(manager, organisationId, id));
  }

  create(
    organisationId: string,
    dto: CreateGstRegistrationDto,
    actor: string,
  ): Promise<GstRegistration> {
    return this.orgContext.run(organisationId, async (manager) => {
      const entity = await this.entity(manager, organisationId, dto.entityId);
      const check = checkGstin(dto.gstin, entity.pan);
      if (!check.valid)
        throw new BusinessRuleException('gst.gstin_invalid', check.problems.join('; '));
      const others = await manager.count(GstRegistration, {
        where: { organisationId, entityId: dto.entityId },
      });
      const isPrimary = dto.isPrimary ?? others === 0;
      if (isPrimary) await this.clearPrimary(manager, organisationId, dto.entityId);
      const registration = manager.create(GstRegistration, {
        organisationId,
        entityId: dto.entityId,
        gstin: check.gstin,
        stateCode: check.stateCode!,
        legalName: dto.legalName ?? entity.legalName,
        tradeName: dto.tradeName ?? entity.name,
        registrationType: dto.registrationType ?? 'regular',
        filingFrequency: dto.filingFrequency ?? 'monthly',
        effectiveFrom: dto.effectiveFrom,
        cancelledOn: dto.cancelledOn ?? null,
        isPrimary,
        aatoAbove5Cr: dto.aatoAbove5Cr ?? false,
        einvoiceFrom: dto.einvoiceFrom ?? null,
        ewayBillEnabled: dto.ewayBillEnabled ?? true,
        lutNumber: dto.lutNumber ?? null,
        lutValidFrom: dto.lutValidFrom ?? null,
        lutValidTo: dto.lutValidTo ?? null,
        roundOff: dto.roundOff ?? true,
        address: dto.address ?? null,
        isActive: dto.isActive ?? true,
        itcStrict: dto.itcStrict ?? true,
        gspStatus: 'not_connected',
        portalUsername: dto.portalUsername ?? null,
        createdBy: actor,
      });
      this.assertConsistent(registration);
      return this.save(manager, registration);
    });
  }

  update(
    organisationId: string,
    id: string,
    dto: UpdateGstRegistrationDto,
  ): Promise<GstRegistration> {
    return this.orgContext.run(organisationId, async (manager) => {
      const registration = await this.find(manager, organisationId, id);
      if (dto.isPrimary === true && !registration.isPrimary)
        await this.clearPrimary(manager, organisationId, registration.entityId);
      if (dto.isPrimary === false && registration.isPrimary)
        throw new BusinessRuleException(
          'gst.primary_required',
          'Make another registration primary instead',
        );
      const fields = [
        'legalName',
        'tradeName',
        'registrationType',
        'filingFrequency',
        'effectiveFrom',
        'cancelledOn',
        'isPrimary',
        'aatoAbove5Cr',
        'einvoiceFrom',
        'ewayBillEnabled',
        'lutNumber',
        'lutValidFrom',
        'lutValidTo',
        'roundOff',
        'address',
        'isActive',
        'itcStrict',
        'portalUsername',
      ] as const;
      const target = registration as unknown as Record<string, unknown>;
      const input = dto as unknown as Record<string, unknown>;
      for (const field of fields)
        if (input[field] !== undefined) target[field] = input[field] === '' ? null : input[field];
      this.assertConsistent(registration);
      return this.save(manager, registration);
    });
  }

  /** GST on a document; the same input always gives the same result (nothing is saved). */
  compute(organisationId: string, dto: GstComputeDto): Promise<GstComputation> {
    return this.orgContext.run(organisationId, (manager) =>
      this.computeIn(manager, organisationId, dto),
    );
  }

  /** Same as `compute`, inside the caller's transaction (invoices, bills). */
  async computeIn(
    manager: EntityManager,
    organisationId: string,
    dto: GstComputeDto,
  ): Promise<GstComputation> {
    await this.entity(manager, organisationId, dto.entityId);
    const registration = dto.gstRegistrationId
      ? await this.find(manager, organisationId, dto.gstRegistrationId)
      : await this.primary(manager, organisationId, dto.entityId);
    if (registration.entityId !== dto.entityId)
      throw new BusinessRuleException(
        'gst.registration_entity',
        'Registration belongs to another entity',
      );
    this.assertValidOn(registration, dto.date);
    await this.taxRates.seedDefaults(manager, organisationId, dto.entityId);

    const rates = new Map<string, Awaited<ReturnType<TaxRatesService['rateOn']>>>();
    for (const code of new Set(dto.lines.map((l) => l.taxCode)))
      rates.set(
        code,
        await this.taxRates.rateOn(manager, organisationId, dto.entityId, code, dto.date),
      );

    const exporting = dto.treatment.startsWith('export');
    const placeOfSupply =
      dto.placeOfSupply ??
      (exporting ? OUTSIDE_INDIA : dto.counterpartyGstin?.slice(0, 2)) ??
      registration.stateCode;
    const lines: GstLineInput[] = dto.lines.map((l) => {
      const rate = rates.get(l.taxCode)!;
      return {
        description: l.description,
        hsnSac: l.hsnSac,
        isService: l.isService,
        quantity: l.quantity,
        unitPricePaise: l.unitPricePaise,
        discountPaise: l.discountPaise,
        taxableValuePaise: l.taxableValuePaise,
        itcBlocked: l.itcBlocked,
        rate: {
          code: rate.code,
          kind: rate.kind,
          rateBp: rate.rateBp,
          cessBp: rate.cessBp,
          cessPerUnitPaise: rate.cessPerUnitPaise,
        },
      };
    });
    const result = computeGst({
      date: dto.date,
      direction: dto.direction,
      treatment: dto.treatment,
      registration: {
        stateCode: registration.stateCode,
        registrationType: registration.registrationType,
        aatoAbove5Cr: registration.aatoAbove5Cr,
        einvoiceFrom: registration.einvoiceFrom,
        roundOff: dto.roundOff ?? registration.roundOff,
        lutValidFrom: registration.lutValidFrom,
        lutValidTo: registration.lutValidTo,
      },
      counterpartyGstin: dto.counterpartyGstin?.toUpperCase() ?? null,
      placeOfSupply,
      reverseCharge: dto.reverseCharge,
      lines,
    });
    if (!registration.ewayBillEnabled) result.ewayBillRequired = false;

    const accounts: GstComputation['accounts'] = [];
    for (const key of new Set(result.postingLines.map((p) => p.systemKey))) {
      const account = await this.accounts.resolve(manager, organisationId, dto.entityId, key);
      accounts.push({
        systemKey: key,
        accountId: account?.id ?? null,
        code: account?.code ?? null,
        name: account?.name ?? null,
      });
      if (!account)
        result.issues.push({
          level: 'error',
          code: 'gst.account_missing',
          message: `No active account for ${key} in the chart of accounts`,
        });
    }
    result.ok = !result.issues.some((i) => i.level === 'error');
    return {
      ...result,
      registration: {
        id: registration.id,
        gstin: registration.gstin,
        stateCode: registration.stateCode,
      },
      placeOfSupply,
      accounts,
    };
  }

  async primary(
    manager: EntityManager,
    organisationId: string,
    entityId: string,
  ): Promise<GstRegistration> {
    const registration = await manager.findOne(GstRegistration, {
      where: { organisationId, entityId, isPrimary: true },
    });
    if (!registration)
      throw new BusinessRuleException(
        'gst.no_registration',
        'Add a GST registration for this company first (Settings → GST registrations)',
      );
    return registration;
  }

  private assertValidOn(registration: GstRegistration, date: string): void {
    if (!registration.isActive)
      throw new BusinessRuleException(
        'gst.registration_inactive',
        `${registration.gstin} is inactive`,
      );
    if (
      date < registration.effectiveFrom ||
      (registration.cancelledOn && date > registration.cancelledOn)
    )
      throw new BusinessRuleException(
        'gst.registration_date',
        `${registration.gstin} is not registered on ${date}`,
      );
  }

  private assertConsistent(r: GstRegistration): void {
    if (!!r.lutNumber !== !!r.lutValidFrom)
      throw new BusinessRuleException(
        'gst.lut_incomplete',
        'LUT needs both a number and a start date',
      );
    if (r.lutValidFrom && r.lutValidTo && r.lutValidTo < r.lutValidFrom)
      throw new BusinessRuleException('gst.lut_dates', 'LUT end date is before its start date');
    if (r.cancelledOn && r.cancelledOn < r.effectiveFrom)
      throw new BusinessRuleException('gst.cancelled_date', 'Cancelled before it was registered');
    if (r.registrationType === 'composition' && r.einvoiceFrom)
      throw new BusinessRuleException(
        'gst.composition_einvoice',
        'Composition registrations do not issue e-invoices',
      );
  }

  private async clearPrimary(
    manager: EntityManager,
    organisationId: string,
    entityId: string,
  ): Promise<void> {
    await manager.update(
      GstRegistration,
      { organisationId, entityId, isPrimary: true },
      { isPrimary: false },
    );
  }

  private async find(
    manager: EntityManager,
    organisationId: string,
    id: string,
  ): Promise<GstRegistration> {
    const registration = await manager.findOne(GstRegistration, { where: { id, organisationId } });
    if (!registration) throw new NotFoundException(`GST registration ${id} not found`);
    return registration;
  }

  private async save(
    manager: EntityManager,
    registration: GstRegistration,
  ): Promise<GstRegistration> {
    try {
      return await manager.save(registration);
    } catch (error) {
      if (pgCode(error) === PG.uniqueViolation)
        throw new ConflictException(`GSTIN ${registration.gstin} is already registered`);
      throw error;
    }
  }

  private async entity(
    manager: EntityManager,
    organisationId: string,
    entityId: string,
  ): Promise<LegalEntity> {
    const entity = await manager.findOne(LegalEntity, { where: { id: entityId, organisationId } });
    if (!entity) throw new NotFoundException(`Legal entity ${entityId} not found`);
    return entity;
  }
}
