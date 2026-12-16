import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { BusinessRuleException, PG, pgCode } from '../common/books-errors';
import { toPaise } from '../common/money';
import { OrgContext } from '../common/org-context.service';
import { LegalEntity } from '../legal-entities/legal-entity.entity';
import { financialYearOf, financialYearRange, quarterOf } from './rules/effective';
import { kindFromPan, sectionRule, sectionsOn, TdsSectionRule } from './rules/tds-rules';
import { computeTcs206C1H, computeGstTcs, GstTcsResult, TcsResult } from './tcs-calculator';
import { computeTds, TdsHistory, TdsResult } from './tds-calculator';
import { todayInIndia } from './tax-rates.service';
import {
  CreateTdsCertificateDto,
  GstTcsDto,
  ListTdsDeductionsQuery,
  RecordTdsDeductionDto,
  Tcs206C1HDto,
  TdsComputeDto,
  UpdateTaxSettingsDto,
  UpdateTdsCertificateDto,
} from './tax.dto';
import { TaxSettings, TdsCertificate, TdsDeduction } from './tax.entities';

export interface TdsComputation extends TdsResult {
  deducteeKey: string;
  fy: string;
  quarter: number;
  history: TdsHistory;
  certificate: { id: string; certificateNo: string; rateBp: number; remainingPaise: number } | null;
}

export interface TdsCertificateView extends TdsCertificate {
  usedPaise: number;
  remainingPaise: number;
}

export interface ThresholdRow {
  section: string;
  sectionName: string | null;
  deducteeKey: string;
  deducteeName: string;
  pan: string | null;
  deductions: number;
  basePaise: number;
  taxableBasePaise: number;
  tdsPaise: number;
  limitPaise: number | null;
  mode: TdsSectionRule['mode'] | null;
  /** Below the limit so far (no TDS yet), crossed, or no limit. */
  status: 'below' | 'crossed' | 'no_limit';
}

export interface TdsDeductionPage {
  items: TdsDeduction[];
  total: number;
  page: number;
  pageSize: number;
  totals: { basePaise: number; tdsPaise: number };
}

/** TDS deductor settings, TDS register with thresholds and certificates, and TCS. */
@Injectable()
export class TdsService {
  constructor(private readonly orgContext: OrgContext) {}

  sections(asOf?: string): TdsSectionRule[] {
    return sectionsOn(asOf ?? todayInIndia());
  }

  // ---------- settings ----------

  getSettings(organisationId: string, entityId: string): Promise<TaxSettings> {
    return this.orgContext.run(organisationId, async (manager) => {
      await this.entity(manager, organisationId, entityId);
      return this.settingsIn(manager, organisationId, entityId);
    });
  }

  updateSettings(
    organisationId: string,
    dto: UpdateTaxSettingsDto,
    actor: string,
  ): Promise<TaxSettings> {
    return this.orgContext.run(organisationId, async (manager) => {
      await this.entity(manager, organisationId, dto.entityId);
      const settings = await this.settingsIn(manager, organisationId, dto.entityId);
      if (!settings.id) settings.createdBy = actor;
      const { entityId: _entityId, ...fields } = dto;
      void _entityId;
      Object.assign(
        settings,
        Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined)),
      );
      return manager.save(settings);
    });
  }

  // ---------- compute and record ----------

  compute(organisationId: string, dto: TdsComputeDto): Promise<TdsComputation> {
    return this.orgContext.run(organisationId, async (manager) => {
      await this.entity(manager, organisationId, dto.entityId);
      return this.computeIn(manager, organisationId, dto);
    });
  }

  /**
   * Records TDS on a bill, payment or advance (B4 calls this when posting; manual entries
   * use it directly). Serialised per deductee and section so two bills posted at once
   * cannot both stay under the limit.
   */
  record(organisationId: string, dto: RecordTdsDeductionDto, actor: string): Promise<TdsDeduction> {
    return this.orgContext.run(organisationId, (manager) =>
      this.recordIn(manager, organisationId, dto, actor),
    );
  }

  /** Whether TDS is switched on for the company (Settings → TDS). */
  async enabledIn(
    manager: EntityManager,
    organisationId: string,
    entityId: string,
  ): Promise<boolean> {
    return (await this.settingsIn(manager, organisationId, entityId)).tdsEnabled;
  }

  /** `record` inside the caller's transaction (bills post their TDS this way). */
  async recordIn(
    manager: EntityManager,
    organisationId: string,
    dto: RecordTdsDeductionDto,
    actor: string,
  ): Promise<TdsDeduction> {
    await this.entity(manager, organisationId, dto.entityId);
    const settings = await this.settingsIn(manager, organisationId, dto.entityId);
    if (!settings.tdsEnabled)
      throw new BusinessRuleException('tds.disabled', 'TDS is switched off for this company');
    if (dto.pan && kindFromPan(dto.pan) !== dto.deducteeKind)
      throw new BusinessRuleException(
        'tds.pan_kind',
        `PAN ${dto.pan} belongs to a ${kindFromPan(dto.pan).replace('_', '/')}, not a ${dto.deducteeKind.replace('_', '/')}`,
      );
    const key = deducteeKey(dto);
    await manager.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [
      `tds:${dto.entityId}:${dto.section}:${key}`,
    ]);
    const result = await this.computeIn(manager, organisationId, dto);
    if (result.reason === 'section_not_in_force')
      throw new BusinessRuleException('tds.section', result.notes[0]);
    return manager.save(
      manager.create(TdsDeduction, {
        organisationId,
        entityId: dto.entityId,
        partyId: dto.partyId ?? null,
        deducteeKey: key,
        deducteeName: dto.deducteeName,
        pan: dto.pan ?? null,
        deducteeKind: dto.deducteeKind,
        section: dto.section,
        txnDate: dto.date,
        fy: result.fy,
        quarter: result.quarter,
        basePaise: dto.amountPaise,
        taxableBasePaise: result.taxableBasePaise,
        rateBp:
          result.certificateRateBp !== null &&
          result.certificateBasePaise === result.taxableBasePaise
            ? result.certificateRateBp
            : result.rateBp,
        tdsPaise: result.tdsPaise,
        reason: result.reason,
        certificateId: result.certificate?.id ?? null,
        certificateBasePaise: result.certificateBasePaise,
        sourceKind: dto.sourceKind ?? 'manual',
        sourceId: dto.sourceId ?? null,
        reference: dto.reference ?? null,
        journalId: null,
        challanId: null,
        status: 'active',
        reversalReason: null,
        createdBy: actor,
      }),
    );
  }

  reverse(organisationId: string, id: string, reason: string): Promise<TdsDeduction> {
    return this.orgContext.run(organisationId, (manager) =>
      this.reverseIn(manager, organisationId, id, reason),
    );
  }

  /** `reverse` inside the caller's transaction (voiding a bill). */
  async reverseIn(
    manager: EntityManager,
    organisationId: string,
    id: string,
    reason: string,
  ): Promise<TdsDeduction> {
    const row = await manager.findOne(TdsDeduction, { where: { id, organisationId } });
    if (!row) throw new NotFoundException(`TDS deduction ${id} not found`);
    if (row.status === 'reversed')
      throw new BusinessRuleException('tds.already_reversed', 'Already reversed');
    if (row.challanId)
      throw new BusinessRuleException(
        'tds.in_challan',
        'Paid in a challan; reverse the challan first',
      );
    row.status = 'reversed';
    row.reversalReason = reason;
    return manager.save(row);
  }

  list(organisationId: string, query: ListTdsDeductionsQuery): Promise<TdsDeductionPage> {
    return this.orgContext.run(organisationId, async (manager) => {
      const page = query.page ?? 1;
      const pageSize = query.pageSize ?? 50;
      const qb = manager
        .getRepository(TdsDeduction)
        .createQueryBuilder('d')
        .where('d.organisationId = :organisationId AND d.entityId = :entityId', {
          organisationId,
          entityId: query.entityId,
        });
      if (query.fy) qb.andWhere('d.fy = :fy', { fy: query.fy });
      if (query.quarter) qb.andWhere('d.quarter = :quarter', { quarter: query.quarter });
      if (query.section) qb.andWhere('d.section = :section', { section: query.section });
      if (query.status) qb.andWhere('d.status = :status', { status: query.status });
      if (query.search)
        qb.andWhere('(d.deducteeName ILIKE :s OR d.pan ILIKE :s OR d.reference ILIKE :s)', {
          s: `%${query.search.replace(/[%_]/g, '\\$&')}%`,
        });
      const [sums] = await qb
        .clone()
        .andWhere("d.status = 'active'")
        .select('COALESCE(SUM(d.basePaise), 0)', 'base')
        .addSelect('COALESCE(SUM(d.tdsPaise), 0)', 'tds')
        .getRawMany<{ base: string; tds: string }>();
      const [items, total] = await qb
        .orderBy('d.txnDate', 'DESC')
        .addOrderBy('d.createdAt', 'DESC')
        .skip((page - 1) * pageSize)
        .take(pageSize)
        .getManyAndCount();
      return {
        items,
        total,
        page,
        pageSize,
        totals: { basePaise: toPaise(sums.base), tdsPaise: toPaise(sums.tds) },
      };
    });
  }

  /** Threshold tracker: per deductee and section, how much was paid this year against the limit. */
  thresholds(organisationId: string, entityId: string, fy?: string): Promise<ThresholdRow[]> {
    return this.orgContext.run(organisationId, async (manager) => {
      await this.entity(manager, organisationId, entityId);
      const year = fy ?? financialYearOf(todayInIndia());
      const asOf = minDate(`${Number(year.slice(0, 4)) + 1}-03-31`, todayInIndia());
      const rows: Array<Record<string, string>> = await manager.query(
        `SELECT section, deductee_key, max(deductee_name) AS deductee_name, max(pan) AS pan,
                count(*) AS deductions, sum(base_paise) AS base, sum(taxable_base_paise) AS taxable,
                sum(tds_paise) AS tds
           FROM books.tds_deductions
          WHERE organisation_id = $1 AND entity_id = $2 AND fy = $3 AND status = 'active'
          GROUP BY section, deductee_key
          ORDER BY section, max(deductee_name)`,
        [organisationId, entityId, year],
      );
      return rows.map((r) => {
        const rule = sectionRule(r.section, asOf);
        const taxable = toPaise(r.taxable);
        const limit = rule?.mode === 'none' ? null : (rule?.limitPaise ?? null);
        return {
          section: r.section,
          sectionName: rule?.name ?? null,
          deducteeKey: r.deductee_key,
          deducteeName: r.deductee_name,
          pan: r.pan,
          deductions: Number(r.deductions),
          basePaise: toPaise(r.base),
          taxableBasePaise: taxable,
          tdsPaise: toPaise(r.tds),
          limitPaise: limit,
          mode: rule?.mode ?? null,
          status: limit === null ? 'no_limit' : taxable > 0 ? 'crossed' : 'below',
        };
      });
    });
  }

  // ---------- certificates ----------

  listCertificates(organisationId: string, entityId: string): Promise<TdsCertificateView[]> {
    return this.orgContext.run(organisationId, async (manager) => {
      await this.entity(manager, organisationId, entityId);
      const certs = await manager.find(TdsCertificate, {
        where: { organisationId, entityId },
        order: { validTo: 'DESC', deducteeName: 'ASC' },
      });
      return Promise.all(certs.map((c) => this.withUsage(manager, c)));
    });
  }

  createCertificate(
    organisationId: string,
    dto: CreateTdsCertificateDto,
    actor: string,
  ): Promise<TdsCertificateView> {
    return this.orgContext.run(organisationId, async (manager) => {
      await this.entity(manager, organisationId, dto.entityId);
      if (dto.validTo < dto.validFrom)
        throw new BusinessRuleException('tds.certificate_dates', 'Valid to is before valid from');
      const cert = manager.create(TdsCertificate, {
        organisationId,
        entityId: dto.entityId,
        partyId: dto.partyId ?? null,
        deducteeName: dto.deducteeName,
        pan: dto.pan,
        section: dto.section,
        certificateNo: dto.certificateNo,
        rateBp: dto.rateBp,
        limitPaise: dto.limitPaise,
        validFrom: dto.validFrom,
        validTo: dto.validTo,
        notes: dto.notes ?? null,
        isActive: true,
        createdBy: actor,
      });
      return this.withUsage(manager, await this.saveCertificate(manager, cert));
    });
  }

  updateCertificate(
    organisationId: string,
    id: string,
    dto: UpdateTdsCertificateDto,
  ): Promise<TdsCertificateView> {
    return this.orgContext.run(organisationId, async (manager) => {
      const cert = await manager.findOne(TdsCertificate, { where: { id, organisationId } });
      if (!cert) throw new NotFoundException(`TDS certificate ${id} not found`);
      Object.assign(
        cert,
        Object.fromEntries(Object.entries(dto).filter(([, v]) => v !== undefined)),
      );
      if (cert.validTo < cert.validFrom)
        throw new BusinessRuleException('tds.certificate_dates', 'Valid to is before valid from');
      const view = await this.withUsage(manager, cert);
      if (cert.limitPaise < view.usedPaise)
        throw new BusinessRuleException(
          'tds.certificate_limit',
          'Limit is below the amount already used',
        );
      return this.withUsage(manager, await this.saveCertificate(manager, cert));
    });
  }

  // ---------- TCS ----------

  tcs206C1H(organisationId: string, dto: Tcs206C1HDto): Promise<TcsResult> {
    return this.orgContext.run(organisationId, async (manager) => {
      await this.entity(manager, organisationId, dto.entityId);
      const settings = await this.settingsIn(manager, organisationId, dto.entityId);
      return computeTcs206C1H({
        date: dto.date,
        receiptPaise: dto.receiptPaise,
        yearReceiptsPaise: dto.yearReceiptsPaise,
        sellerTurnoverAbove10Cr: settings.tcs206C1HEnabled,
        buyerDeducts194Q: dto.buyerDeducts194Q ?? false,
        buyerHasPan: dto.buyerHasPan ?? true,
      });
    });
  }

  gstTcs(dto: GstTcsDto): GstTcsResult {
    return computeGstTcs(dto.date, dto.netTaxablePaise, dto.supplyType);
  }

  // ---------- internals ----------

  private async computeIn(
    manager: EntityManager,
    organisationId: string,
    dto: TdsComputeDto,
  ): Promise<TdsComputation> {
    const key = deducteeKey(dto);
    const fy = financialYearOf(dto.date);
    const history = await this.history(
      manager,
      organisationId,
      dto.entityId,
      dto.section,
      key,
      dto.date,
    );
    const certificate = dto.pan
      ? await this.certificateFor(
          manager,
          organisationId,
          dto.entityId,
          dto.pan,
          dto.section,
          dto.date,
        )
      : null;
    const result = computeTds({
      section: dto.section,
      date: dto.date,
      deducteeKind: dto.deducteeKind,
      hasPan: !!dto.pan,
      nonFiler: dto.nonFiler,
      amountPaise: dto.amountPaise,
      history,
      certificate,
    });
    if (dto.pan && kindFromPan(dto.pan) !== dto.deducteeKind)
      result.notes.push(
        `PAN says ${kindFromPan(dto.pan).replace('_', '/')}; check the deductee type`,
      );
    return { ...result, deducteeKey: key, fy, quarter: quarterOf(dto.date), history, certificate };
  }

  /** Amounts already counted for the deductee and section this year and month. */
  private async history(
    manager: EntityManager,
    organisationId: string,
    entityId: string,
    section: string,
    key: string,
    date: string,
  ): Promise<TdsHistory> {
    const { from, to } = financialYearRange(date);
    const month = date.slice(0, 7);
    const [row] = await manager.query(
      `SELECT COALESCE(sum(base_paise), 0) AS year_base,
              COALESCE(sum(taxable_base_paise), 0) AS year_taxable,
              COALESCE(sum(base_paise) FILTER (WHERE to_char(txn_date, 'YYYY-MM') = $6), 0) AS month_base,
              COALESCE(sum(taxable_base_paise) FILTER (WHERE to_char(txn_date, 'YYYY-MM') = $6), 0) AS month_taxable
         FROM books.tds_deductions
        WHERE organisation_id = $1 AND entity_id = $2 AND section = $3 AND deductee_key = $4
          AND txn_date BETWEEN $5::date AND $7::date AND status = 'active'`,
      [organisationId, entityId, section, key, from, month, to],
    );
    const yearBase = toPaise(row.year_base);
    const monthBase = toPaise(row.month_base);
    return {
      yearBasePaise: yearBase,
      yearUntaxedPaise: Math.max(0, yearBase - toPaise(row.year_taxable)),
      monthBasePaise: monthBase,
      monthUntaxedPaise: Math.max(0, monthBase - toPaise(row.month_taxable)),
    };
  }

  private async certificateFor(
    manager: EntityManager,
    organisationId: string,
    entityId: string,
    pan: string,
    section: string,
    date: string,
  ): Promise<TdsComputation['certificate']> {
    const cert = await manager
      .getRepository(TdsCertificate)
      .createQueryBuilder('c')
      .where('c.organisationId = :organisationId AND c.entityId = :entityId', {
        organisationId,
        entityId,
      })
      .andWhere('c.pan = :pan AND c.section = :section AND c.isActive', { pan, section })
      .andWhere(':date BETWEEN c.validFrom AND c.validTo', { date })
      .orderBy('c.validFrom', 'DESC')
      .getOne();
    if (!cert) return null;
    const view = await this.withUsage(manager, cert);
    return {
      id: cert.id,
      certificateNo: cert.certificateNo,
      rateBp: cert.rateBp,
      remainingPaise: view.remainingPaise,
    };
  }

  private async withUsage(
    manager: EntityManager,
    cert: TdsCertificate,
  ): Promise<TdsCertificateView> {
    const [row] = await manager.query(
      `SELECT COALESCE(sum(certificate_base_paise), 0) AS used FROM books.tds_deductions
        WHERE organisation_id = $1 AND certificate_id = $2 AND status = 'active'`,
      [cert.organisationId, cert.id],
    );
    const usedPaise = toPaise(row.used);
    return Object.assign(cert, {
      usedPaise,
      remainingPaise: Math.max(0, cert.limitPaise - usedPaise),
    });
  }

  private async saveCertificate(
    manager: EntityManager,
    cert: TdsCertificate,
  ): Promise<TdsCertificate> {
    try {
      return await manager.save(cert);
    } catch (error) {
      if (pgCode(error) === PG.uniqueViolation)
        throw new ConflictException(`Certificate ${cert.certificateNo} already exists`);
      throw error;
    }
  }

  private async settingsIn(
    manager: EntityManager,
    organisationId: string,
    entityId: string,
  ): Promise<TaxSettings> {
    return (
      (await manager.findOne(TaxSettings, { where: { organisationId, entityId } })) ??
      manager.create(TaxSettings, {
        organisationId,
        entityId,
        tan: null,
        deductorCategory: 'company',
        responsiblePerson: null,
        responsibleDesignation: null,
        tdsEnabled: true,
        deducts194Q: false,
        tcs206C1HEnabled: false,
        createdBy: 'system',
      })
    );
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

/** Limits are tracked per contact when known, else per PAN, else per name. */
export function deducteeKey(d: { partyId?: string; pan?: string; deducteeName: string }): string {
  if (d.partyId) return `party:${d.partyId}`;
  if (d.pan) return `pan:${d.pan}`;
  return `name:${d.deducteeName.trim().toLowerCase().replace(/\s+/g, ' ')}`.slice(0, 64);
}

function minDate(a: string, b: string): string {
  return a < b ? a : b;
}
