import { Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { BusinessRuleException, BusinessRulesException } from '../common/books-errors';
import { OrgContext } from '../common/org-context.service';
import { PdfService } from '../documents/pdf.service';
import { MESSAGE_SENDER, MessageSender } from '../documents/messaging.service';
import { OutboundMessage } from '../documents/messaging.entities';
import { TemplateKey } from '../documents/templates';
import { todayInIndia } from '../tax/tax-rates.service';
import {
  CONTENT_TYPES,
  ExportFormat,
  fileName,
  reportCsv,
  reportPdfDefinition,
  reportXlsx,
} from './export/report-export';
import { FinancialReportsService } from './financial-reports.service';
import { reportDefinition } from './report-catalogue';
import { ReportResult } from './report-model';
import { addDays } from './report-period';
import { nextRunOn, scheduleProblems } from './report-schedule-rules';
import { ReportRun, ReportSchedule, ReportView } from './report-views.entities';
import { ReportQuery } from './reports.dto';

export interface ReportFile {
  bytes: Buffer;
  contentType: string;
  fileName: string;
}

export interface ViewInput {
  entityId: string;
  reportCode: string;
  name: string;
  params: Record<string, string>;
}

export interface ScheduleInput extends ViewInput {
  fileFormat: ExportFormat;
  frequency: 'weekly' | 'monthly';
  dayOfWeek?: number | null;
  dayOfMonth?: number | null;
  recipients: string[];
  isActive?: boolean;
}

/** Parameters a view or schedule may keep (the rest are dropped). */
const KEPT = [
  'preset',
  'from',
  'to',
  'compare',
  'columns',
  'format',
  'showZero',
  'basis',
  'partyId',
  'gstRegistrationId',
  'locationId',
  'costCentreId',
];
const clean = (params: Record<string, string>) =>
  Object.fromEntries(
    Object.entries(params ?? {}).filter(
      ([k, v]) => KEPT.includes(k) && typeof v === 'string' && v.length <= 64,
    ),
  );

const MAX_FILE = 10 * 1024 * 1024;

/**
 * Exports, saved views and scheduled reports (Spec 3 §16): a report as a CSV, Excel or
 * PDF file; named sets of choices per report; and reports emailed weekly or monthly
 * through the sending log (queued until the platform notification service delivers).
 */
@Injectable()
export class ReportLibraryService {
  private readonly logger = new Logger(ReportLibraryService.name);

  constructor(
    private readonly orgContext: OrgContext,
    private readonly dataSource: DataSource,
    private readonly reports: FinancialReportsService,
    private readonly pdf: PdfService,
    @Inject(MESSAGE_SENDER) private readonly sender: MessageSender,
  ) {}

  // ------------------------------------------------------------ files

  async render(result: ReportResult, format: ExportFormat): Promise<ReportFile> {
    const bytes =
      format === 'csv'
        ? Buffer.from(reportCsv(result), 'utf8')
        : format === 'xlsx'
          ? reportXlsx(result)
          : await this.pdf.render(reportPdfDefinition(result));
    return { bytes, contentType: CONTENT_TYPES[format], fileName: fileName(result, format) };
  }

  async export(
    org: string,
    code: string,
    query: ReportQuery,
    format: ExportFormat,
    windows?: Array<{ from: string; to: string }>,
  ): Promise<ReportFile> {
    return this.render(await this.reports.run(org, code, query, undefined, { windows }), format);
  }

  // ------------------------------------------------------------ saved views

  views(org: string, entityId: string, reportCode?: string): Promise<ReportView[]> {
    return this.orgContext.run(org, (m) =>
      m.find(ReportView, {
        where: { organisationId: org, entityId, ...(reportCode ? { reportCode } : {}) },
        order: { reportCode: 'ASC', name: 'ASC' },
      }),
    );
  }

  saveView(org: string, input: ViewInput, actor: string, id?: string): Promise<ReportView> {
    this.assertRunnable(input.reportCode);
    const name = input.name.trim();
    if (!name) throw new BusinessRuleException('report_view.name', 'Give the view a name');
    return this.orgContext.run(org, async (m) => {
      await this.assertEntity(m, org, input.entityId);
      const clash = await m
        .createQueryBuilder(ReportView, 'v')
        .where(
          'v.organisation_id = :org AND v.entity_id = :e AND v.report_code = :c AND lower(v.name) = lower(:n)',
          {
            org,
            e: input.entityId,
            c: input.reportCode,
            n: name,
          },
        )
        .getOne();
      if (clash && clash.id !== id)
        throw new BusinessRuleException(
          'report_view.duplicate',
          `A view called "${name}" already exists for this report`,
        );
      const view = id
        ? await m.findOne(ReportView, { where: { id, organisationId: org } })
        : m.create(ReportView, {
            organisationId: org,
            entityId: input.entityId,
            reportCode: input.reportCode,
            createdBy: actor,
          });
      if (!view) throw new NotFoundException(`Saved view ${id} not found`);
      Object.assign(view, { name, params: clean(input.params) });
      return m.save(view);
    });
  }

  deleteView(org: string, id: string): Promise<void> {
    return this.orgContext.run(org, async (m) => {
      const result = await m.delete(ReportView, { id, organisationId: org });
      if (!result.affected) throw new NotFoundException(`Saved view ${id} not found`);
    });
  }

  // ------------------------------------------------------------ schedules

  schedules(org: string, entityId: string): Promise<ReportSchedule[]> {
    return this.orgContext.run(org, (m) =>
      m.find(ReportSchedule, {
        where: { organisationId: org, entityId },
        order: { createdAt: 'ASC' },
      }),
    );
  }

  saveSchedule(
    org: string,
    input: ScheduleInput,
    actor: string,
    id?: string,
    today = todayInIndia(),
  ): Promise<ReportSchedule> {
    this.assertRunnable(input.reportCode);
    const params = clean(input.params);
    const when = {
      frequency: input.frequency,
      dayOfWeek: input.frequency === 'weekly' ? (input.dayOfWeek ?? null) : null,
      dayOfMonth: input.frequency === 'monthly' ? (input.dayOfMonth ?? null) : null,
    };
    const recipients = input.recipients.map((r) => r.trim()).filter(Boolean);
    const problems = scheduleProblems({ ...when, recipients, params });
    if (!input.name.trim()) problems.unshift('Give the schedule a name');
    if (problems.length) throw new BusinessRulesException('report_schedule.invalid', problems);
    return this.orgContext.run(org, async (m) => {
      await this.assertEntity(m, org, input.entityId);
      const schedule = id
        ? await m.findOne(ReportSchedule, { where: { id, organisationId: org } })
        : m.create(ReportSchedule, {
            organisationId: org,
            entityId: input.entityId,
            createdBy: actor,
          });
      if (!schedule) throw new NotFoundException(`Schedule ${id} not found`);
      Object.assign(schedule, {
        reportCode: input.reportCode,
        name: input.name.trim(),
        params,
        fileFormat: input.fileFormat,
        ...when,
        recipients,
        isActive: input.isActive ?? true,
        // The first run is tomorrow at the earliest (the scheduler runs early morning).
        nextRunOn: nextRunOn(addDays(today, 1), when),
      });
      return m.save(schedule);
    });
  }

  deleteSchedule(org: string, id: string): Promise<void> {
    return this.orgContext.run(org, async (m) => {
      const result = await m.delete(ReportSchedule, { id, organisationId: org });
      if (!result.affected) throw new NotFoundException(`Schedule ${id} not found`);
    });
  }

  runs(org: string, scheduleId: string): Promise<ReportRun[]> {
    return this.orgContext.run(org, (m) =>
      m.find(ReportRun, {
        where: { organisationId: org, scheduleId },
        order: { createdAt: 'DESC' },
        take: 50,
      }),
    );
  }

  runFile(org: string, id: string): Promise<ReportFile> {
    return this.orgContext.run(org, async (m) => {
      const run = await m
        .createQueryBuilder(ReportRun, 'r')
        .addSelect('r.content')
        .where('r.id = :id AND r.organisation_id = :org', { id, org })
        .getOne();
      if (!run) throw new NotFoundException(`Report file ${id} not found`);
      return {
        bytes: run.content,
        contentType: CONTENT_TYPES[run.fileFormat],
        fileName: run.fileName,
      };
    });
  }

  /** Runs a schedule now (the "Send now" button), without moving its next date. */
  sendNow(org: string, id: string, actor: string, today = todayInIndia()): Promise<ReportRun> {
    return this.orgContext.run(org, async (m) => {
      const schedule = await m.findOne(ReportSchedule, { where: { id, organisationId: org } });
      if (!schedule) throw new NotFoundException(`Schedule ${id} not found`);
      const run = await this.runSchedule(m, org, schedule, actor, today);
      if ('failed' in run)
        throw new BusinessRuleException(
          'report_schedule.failed',
          `The report could not be made: ${run.failed}`,
        );
      return run;
    });
  }

  /** Every due schedule, each in its own organisation (the daily scheduler). */
  async runDueAll(today = todayInIndia()): Promise<{ sent: number; failed: number }> {
    const due: Array<{ organisation_id: string; id: string }> = await this.dataSource.transaction(
      async (m) => {
        await m.query(`SELECT set_config('app.scheduler_scan', 'on', true)`);
        return m.query(
          `SELECT organisation_id, id FROM books.report_schedules WHERE is_active AND next_run_on <= $1 ORDER BY next_run_on`,
          [today],
        );
      },
    );
    const summary = { sent: 0, failed: 0 };
    for (const { organisation_id: org, id } of due) {
      try {
        await this.orgContext.run(org, async (m) => {
          // Locked so two replicas never send the same schedule twice.
          const [row] = await m.query(
            `SELECT id FROM books.report_schedules WHERE id = $1 AND next_run_on <= $2 FOR UPDATE SKIP LOCKED`,
            [id, today],
          );
          if (!row) return;
          const schedule = await m.findOneOrFail(ReportSchedule, {
            where: { id, organisationId: org },
          });
          const run = await this.runSchedule(m, org, schedule, 'scheduler', today);
          schedule.nextRunOn = nextRunOn(addDays(today, 1), schedule);
          await m.update(ReportSchedule, { id }, { nextRunOn: schedule.nextRunOn });
          if ('failed' in run || run.status === 'failed') summary.failed += 1;
          else summary.sent += 1;
        });
      } catch (error) {
        summary.failed += 1;
        this.logger.error(`Report schedule ${id} failed: ${(error as Error).message}`);
      }
    }
    return summary;
  }

  private async runSchedule(
    m: EntityManager,
    org: string,
    schedule: ReportSchedule,
    actor: string,
    today: string,
  ): Promise<ReportRun | { failed: string }> {
    const query = { ...schedule.params, entityId: schedule.entityId } as unknown as ReportQuery;
    let result: ReportResult;
    let file: ReportFile;
    try {
      result = await this.reports.run(org, schedule.reportCode, query, today);
      file = await this.render(result, schedule.fileFormat);
      if (file.bytes.length > MAX_FILE) throw new Error('The file is larger than 10 MB');
    } catch (error) {
      const message = (error as Error).message.slice(0, 500);
      await m.update(
        ReportSchedule,
        { id: schedule.id },
        { lastRunAt: new Date(), lastStatus: 'failed', lastError: message },
      );
      return { failed: message };
    }
    const run = await m.save(
      m.create(ReportRun, {
        organisationId: org,
        entityId: schedule.entityId,
        scheduleId: schedule.id,
        reportCode: schedule.reportCode,
        subtitle: result.subtitle.slice(0, 200),
        fileFormat: schedule.fileFormat,
        fileName: file.fileName,
        content: file.bytes,
        bytes: file.bytes.length,
        status: 'queued',
        createdBy: actor,
      }),
    );
    const message = await m.save(
      m.create(OutboundMessage, {
        organisationId: org,
        entityId: schedule.entityId,
        channel: 'email',
        to: schedule.recipients,
        cc: [],
        subject: `${result.title} — ${result.entityName} — ${result.subtitle}`.slice(0, 300),
        body: `Attached: ${result.title} for ${result.entityName}, ${result.subtitle} (${file.fileName}).\n\nSent by the "${schedule.name}" schedule in Books.`,
        documentKind: 'report' as TemplateKey,
        documentId: run.id,
        documentNo: null,
        customerId: null,
        attachPdf: false,
        periodFrom: result.params.from ?? null,
        periodTo: result.params.to ?? null,
        reminderRuleId: null,
        status: 'queued',
        provider: this.sender.provider,
        createdBy: actor,
      }),
    );
    let status: ReportRun['status'] = 'queued';
    let error: string | null = null;
    try {
      const outcome = await this.sender.deliver(message);
      status = outcome.status;
      error = outcome.error ?? null;
      Object.assign(message, {
        status,
        providerRef: outcome.providerRef ?? null,
        error,
        sentAt: status === 'sent' ? new Date() : null,
      });
    } catch (e) {
      status = 'failed';
      error = (e as Error).message.slice(0, 500);
      Object.assign(message, { status, error });
    }
    await m.save(message);
    await m.update(ReportRun, { id: run.id }, { messageId: message.id, status });
    await m.update(
      ReportSchedule,
      { id: schedule.id },
      { lastRunAt: new Date(), lastStatus: status, lastError: error },
    );
    return { ...run, messageId: message.id, status, content: undefined as unknown as Buffer };
  }

  private assertRunnable(code: string): void {
    if (!reportDefinition(code)?.runnable)
      throw new BusinessRuleException('report.unknown', `No report ${code}`);
  }

  private async assertEntity(m: EntityManager, org: string, entityId: string): Promise<void> {
    const [row] = await m.query(
      `SELECT id FROM books.legal_entities WHERE id = $1 AND organisation_id = $2`,
      [entityId, org],
    );
    if (!row) throw new NotFoundException(`Legal entity ${entityId} not found`);
  }
}
