import { ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { BusinessRuleException, BusinessRulesException } from '../common/books-errors';
import { OrgContext } from '../common/org-context.service';
import { fiscalYearFor } from '../ledger/fiscal-calendar';
import { LegalEntity } from '../legal-entities/legal-entity.entity';
import { reportXlsx } from '../reports/export/report-export';
import { xlsx, XlsxCell } from '../reports/export/xlsx';
import { zip, ZipEntry } from '../reports/export/zip';
import { FinancialReportsService } from '../reports/financial-reports.service';
import { shortDate } from '../reports/report-period';
import { ReportQuery } from '../reports/reports.dto';
import { todayInIndia } from '../tax/tax-rates.service';
import { AuditEngagement, AuditorPack, PackFile } from './audit.entities';
import { engagementProblems, PACK_ITEMS, PACK_LIMIT } from './audit-rules';
import { AuditScope } from './auditor.guard';

export interface EngagementInput {
  entityId: string;
  auditorName: string;
  firm?: string | null;
  email: string;
  /** Any date in the fiscal year to audit. */
  yearContaining: string;
  notes?: string | null;
}

const MAX_PACK = 200 * 1024 * 1024;

/**
 * Auditor access and the auditor pack (Spec 3 §2, §16; docs/accounting/28-b8c-audit.md).
 * An engagement gives an auditor read-only access to one company's fiscal year; the
 * pack is that year's reports, each an Excel file, in one ZIP with a contents sheet.
 */
@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);

  constructor(
    private readonly orgContext: OrgContext,
    private readonly reports: FinancialReportsService,
  ) {}

  // ------------------------------------------------------------ engagements

  engagements(org: string, entityId: string): Promise<AuditEngagement[]> {
    return this.orgContext.run(org, (m) =>
      m.find(AuditEngagement, {
        where: { organisationId: org, entityId },
        order: { yearFrom: 'DESC', createdAt: 'DESC' },
      }),
    );
  }

  createEngagement(org: string, input: EngagementInput, actor: string): Promise<AuditEngagement> {
    const problems = engagementProblems(input);
    if (problems.length) throw new BusinessRulesException('audit.invalid', problems);
    return this.orgContext.run(org, async (m) => {
      const entity = await this.entity(m, org, input.entityId);
      const fy = fiscalYearFor(input.yearContaining, entity.fyStartMonth);
      const email = input.email.trim().toLowerCase();
      const clash = await m.findOne(AuditEngagement, {
        where: {
          organisationId: org,
          entityId: entity.id,
          email,
          yearFrom: fy.start,
          status: 'active',
        },
      });
      if (clash)
        throw new BusinessRuleException(
          'audit.duplicate',
          `${email} already has access to ${fy.name}`,
        );
      return m.save(
        m.create(AuditEngagement, {
          organisationId: org,
          entityId: entity.id,
          auditorName: input.auditorName.trim(),
          firm: input.firm?.trim() || null,
          email,
          yearFrom: fy.start,
          yearTo: fy.end,
          status: 'active',
          notes: input.notes?.trim() || null,
          createdBy: actor,
        }),
      );
    });
  }

  closeEngagement(org: string, id: string, actor: string): Promise<AuditEngagement> {
    return this.orgContext.run(org, async (m) => {
      const e = await m.findOne(AuditEngagement, { where: { id, organisationId: org } });
      if (!e) throw new NotFoundException(`Engagement ${id} not found`);
      if (e.status === 'closed') return e;
      Object.assign(e, { status: 'closed', closedAt: new Date(), closedBy: actor });
      return m.save(e);
    });
  }

  /** For the auditor's own screen: whom they audit and which years. */
  async me(
    org: string,
    scope: AuditScope | undefined,
  ): Promise<{ auditor: boolean; engagements: AuditEngagement[] }> {
    if (!scope) return { auditor: false, engagements: [] };
    const ids = scope.windows.map((w) => w.engagementId);
    const list = await this.orgContext.run(org, (m) =>
      m.createQueryBuilder(AuditEngagement, 'e').where('e.id IN (:...ids)', { ids }).getMany(),
    );
    return { auditor: true, engagements: list };
  }

  // ------------------------------------------------------------ packs

  packs(org: string, entityId: string, scope?: AuditScope): Promise<AuditorPack[]> {
    return this.orgContext.run(org, async (m) => {
      const list = await m.find(AuditorPack, {
        where: { organisationId: org, entityId },
        order: { yearFrom: 'DESC', createdAt: 'DESC' },
      });
      return scope ? list.filter((p) => this.visible(p, scope)) : list;
    });
  }

  pack(org: string, id: string, scope?: AuditScope): Promise<AuditorPack> {
    return this.orgContext.run(org, async (m) => {
      const p = await m.findOne(AuditorPack, { where: { id, organisationId: org } });
      if (!p) throw new NotFoundException(`Auditor pack ${id} not found`);
      if (scope && !this.visible(p, scope))
        throw new ForbiddenException('audit.window: This pack is outside the year under audit');
      return p;
    });
  }

  async packFile(
    org: string,
    id: string,
    scope?: AuditScope,
  ): Promise<{ bytes: Buffer; fileName: string }> {
    const meta = await this.pack(org, id, scope);
    return this.orgContext.run(org, async (m) => {
      const p = await m
        .createQueryBuilder(AuditorPack, 'p')
        .addSelect('p.content')
        .where('p.id = :id AND p.organisation_id = :org', { id: meta.id, org })
        .getOneOrFail();
      return { bytes: p.content, fileName: p.fileName };
    });
  }

  private visible(p: AuditorPack, scope: AuditScope): boolean {
    return scope.windows.some(
      (w) => w.entityId === p.entityId && w.from === p.yearFrom && w.to === p.yearTo,
    );
  }

  /**
   * Makes the pack for the fiscal year holding `yearContaining`: every report of
   * PACK_ITEMS as an Excel file, a contents sheet with their checks, and warnings when
   * the year is not finished, not locked, or has open posting exceptions or banks not
   * reconciled to its end. A report that fails is listed, not hidden.
   */
  async buildPack(
    org: string,
    entityId: string,
    yearContaining: string,
    actor: string,
    today = todayInIndia(),
  ): Promise<AuditorPack> {
    const { entity, fy, warnings } = await this.orgContext.run(org, async (m) => {
      const entity = await this.entity(m, org, entityId);
      const fy = fiscalYearFor(yearContaining, entity.fyStartMonth);
      return {
        entity,
        fy,
        warnings: await this.warnings(m, org, entity.id, fy.start, fy.end, today),
      };
    });
    const files: ZipEntry[] = [];
    const contents: PackFile[] = [];
    for (const item of PACK_ITEMS) {
      const dates =
        item.dates === 'year' ? { from: fy.start, to: fy.end } : { from: fy.end, to: fy.end };
      const query = {
        entityId: entity.id,
        preset: 'custom',
        ...dates,
        ...item.params,
      } as ReportQuery;
      try {
        const result = await this.reports.run(org, item.report, query, today, {
          limit: PACK_LIMIT,
        });
        files.push({ name: `${item.file}.xlsx`, data: reportXlsx(result) });
        contents.push({
          name: `${item.file}.xlsx`,
          report: result.title,
          rows: result.rows.length,
          checks: result.checks.map((c) => ({ label: c.label, ok: c.ok })),
        });
      } catch (error) {
        const message = (error as Error).message.slice(0, 300);
        this.logger.warn(`Auditor pack: ${item.report} failed: ${message}`);
        contents.push({
          name: `${item.file}.xlsx`,
          report: item.report,
          rows: 0,
          checks: [],
          error: message,
        });
      }
    }
    files.unshift({
      name: '00 Contents.xlsx',
      data: this.contentsSheet(entity, fy, contents, warnings, actor),
    });
    const safe = entity.legalName
      .replace(/[^A-Za-z0-9 _.-]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    const fileName = `Auditor pack - ${safe} - ${fy.name}.zip`;
    const bytes = zip(files);
    if (bytes.length > MAX_PACK)
      throw new BusinessRuleException(
        'audit.too_large',
        'The pack is larger than 200 MB; ask for it in parts',
      );
    return this.orgContext.run(org, async (m) => {
      const saved = await m.save(
        m.create(AuditorPack, {
          organisationId: org,
          entityId: entity.id,
          yearFrom: fy.start,
          yearTo: fy.end,
          fileName,
          contents,
          warnings,
          content: bytes,
          bytes: bytes.length,
          createdBy: actor,
        }),
      );
      return { ...saved, content: undefined as unknown as Buffer };
    });
  }

  private async warnings(
    m: EntityManager,
    org: string,
    entityId: string,
    from: string,
    to: string,
    today: string,
  ): Promise<string[]> {
    const out: string[] = [];
    if (to >= today)
      out.push(`The year is not over yet (it ends ${shortDate(to)}): figures can still change.`);
    const [periods] = await m.query(
      `SELECT count(*) FILTER (WHERE status <> 'locked')::int AS open, count(*)::int AS n FROM books.periods
        WHERE organisation_id = $1 AND entity_id = $2 AND period_start >= $3 AND period_end <= $4`,
      [org, entityId, from, to],
    );
    if (Number(periods.n) === 0) out.push('No accounting periods exist for this year.');
    else if (Number(periods.open) > 0)
      out.push(
        `${periods.open} of the year's ${periods.n} months are not locked: entries can still be posted into them.`,
      );
    const [exceptions] = await m.query(
      `SELECT count(*)::int AS n FROM books.posting_exceptions WHERE organisation_id = $1 AND entity_id = $2 AND status = 'open'`,
      [org, entityId],
    );
    if (Number(exceptions.n) > 0)
      out.push(
        `${exceptions.n} posting exceptions are open: events from other modules that are not in the books yet.`,
      );
    const banks: Array<{ name: string; last: string | null }> = await m.query(
      `SELECT b.name, max(r.period_end)::text AS last FROM books.bank_accounts b
         LEFT JOIN books.bank_reconciliations r ON r.bank_account_id = b.id AND r.status = 'completed'
        WHERE b.organisation_id = $1 AND b.entity_id = $2 AND b.is_active
        GROUP BY b.id, b.name`,
      [org, entityId],
    );
    for (const b of banks)
      if (!b.last || b.last < to)
        out.push(
          `${b.name} is reconciled ${b.last ? `only to ${shortDate(b.last)}` : 'for no month yet'}, not to the year end.`,
        );
    return out;
  }

  private contentsSheet(
    entity: LegalEntity,
    fy: { name: string; start: string; end: string },
    contents: PackFile[],
    warnings: string[],
    actor: string,
  ): Buffer {
    const rows: XlsxCell[][] = [
      [{ value: `Auditor pack — ${entity.legalName}` }],
      [{ value: `${fy.name} (${shortDate(fy.start)} to ${shortDate(fy.end)})` }],
      [
        {
          value: `Made by ${actor} on ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC from posted entries; accrual basis; amounts in rupees.`,
        },
      ],
      [],
      [
        { value: 'File', bold: true },
        { value: 'Report', bold: true },
        { value: 'Rows', bold: true },
        { value: 'Checks', bold: true },
      ],
      ...contents.map((c): XlsxCell[] => [
        { value: c.name },
        { value: c.report },
        { value: c.rows, format: 'integer' },
        {
          value: c.error
            ? `Not made: ${c.error}`
            : c.checks.length
              ? c.checks.map((k) => `${k.ok ? 'Tied' : 'NOT TIED'}: ${k.label}`).join('; ')
              : '—',
        },
      ]),
      [],
      [{ value: warnings.length ? 'Before relying on this pack' : 'No warnings', bold: true }],
      ...warnings.map((w): XlsxCell[] => [{ value: `• ${w}` }]),
    ];
    return xlsx({ name: 'Contents', rows, widths: [44, 36, 10, 90], titleRows: [0] });
  }

  private async entity(m: EntityManager, org: string, id: string): Promise<LegalEntity> {
    const entity = await m.findOne(LegalEntity, { where: { id, organisationId: org } });
    if (!entity) throw new NotFoundException(`Legal entity ${id} not found`);
    return entity;
  }
}
