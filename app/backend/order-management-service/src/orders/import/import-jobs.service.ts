import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bull';
import { InjectRepository } from '@nestjs/typeorm';
import { Queue } from 'bull';
import { Repository } from 'typeorm';
import { ChangeActor } from '../status/order-status';
import { formatCsvRow } from './csv';
import {
  applyMapping,
  cleanMapping,
  ImportMapping,
  ImportTable,
  loadImportContent,
  mappingProblems,
  readImportTable,
  storeImportContent,
  suggestMapping,
  toRowErrors,
} from './import-mapping';
import { ImportJob, ImportJobStatus, ImportRowError } from './import-job.entity';
import { ImportMappingTemplate } from './import-mapping.entity';
import { ORDER_CSV_COLUMNS, REQUIRED_COLUMNS } from './order-csv';
import { groupByOrderNumber, OrderImportService, OrderRowGroup } from './order-import.service';

export const ORDER_IMPORT_QUEUE = 'order-imports';
export const ORDER_IMPORT_JOB = 'run';
/** Spec §16 #11 needs 5,000 lines in one file; allow headroom. */
export const MAX_JOB_ROWS = 10_000;
export const MAX_JOB_FILE_BYTES = 10 * 1024 * 1024;
export const PREVIEW_SAMPLE_ROWS = 20;
/** Counters are written back every this many orders so the progress bar moves (P1-11). */
export const PROGRESS_EVERY = 100;
/** Errors returned inline by preview; the full list is in the job's errors file. */
const MAX_PREVIEW_ERRORS = 1000;

export interface UploadedImportFile {
  originalname: string;
  size: number;
  buffer: Buffer;
}

export interface ImportPreview {
  jobId: string;
  fileName: string;
  columns: string[];
  targets: readonly string[];
  requiredTargets: readonly string[];
  suggestedMapping: ImportMapping;
  /** The mapping the rows were validated with (given, saved, or suggested). */
  mapping: ImportMapping;
  sampleRows: { row: number; values: Record<string, string>; errors: string[] }[];
  rowCount: number;
  orderCount: number;
  errorCount: number;
  errors: ImportRowError[];
}

export interface ImportJobView {
  jobId: string;
  kind: string;
  fileName: string;
  status: ImportJobStatus;
  total: number;
  totalRows: number;
  processed: number;
  created: number;
  duplicates: number;
  failed: number;
  errorsFileUrl?: string;
  createdAt: Date;
  startedAt: Date | null;
  finishedAt: Date | null;
}

interface ImportRequest {
  previewId?: string;
  mapping?: unknown;
  mappingName?: string;
}

@Injectable()
export class ImportJobsService {
  private readonly logger = new Logger(ImportJobsService.name);

  constructor(
    @InjectRepository(ImportJob) private readonly jobs: Repository<ImportJob>,
    @InjectRepository(ImportMappingTemplate)
    private readonly mappings: Repository<ImportMappingTemplate>,
    private readonly importer: OrderImportService,
    @InjectQueue(ORDER_IMPORT_QUEUE) private readonly queue: Queue,
  ) {}

  /** Spec §5.4: parse, map, validate every row without creating anything; first 20 rows as sample. */
  async preview(
    organisationId: string,
    file: UploadedImportFile | undefined,
    request: ImportRequest,
    actor: ChangeActor,
  ): Promise<ImportPreview> {
    const { fileName, content, table } = this.readFile(file);
    const suggestedMapping = suggestMapping(table.columns);
    const mapping = (await this.requestedMapping(organisationId, request)) ?? suggestedMapping;

    const problems = mappingProblems(mapping, table.columns);
    const errors: ImportRowError[] = problems.map((message) => ({
      row: 0,
      field: 'mapping',
      message,
    }));
    const records = applyMapping(table, mapping);
    let orderCount = 0;
    if (!problems.length) {
      const { groups, ungrouped } = groupByOrderNumber(records);
      orderCount = groups.length + ungrouped.length;
      for (const result of ungrouped)
        errors.push(...toRowErrors(result.lines, result.errors ?? []));
      for (const group of groups) {
        const { errors: messages } = await this.importer.validateGroup(group.records);
        errors.push(...toRowErrors(group.lines, messages));
      }
      errors.sort((a, b) => a.row - b.row);
    }

    const job = await this.jobs.save(
      this.jobs.create({
        organisationId,
        kind: 'orders',
        fileName,
        fileContent: content,
        mapping,
        status: 'preview',
        total: orderCount,
        totalRows: table.rows.length,
        createdBy: actor.by ?? null,
      }),
    );

    const errorsByRow = new Map<number, string[]>();
    for (const error of errors)
      errorsByRow.set(error.row, [...(errorsByRow.get(error.row) ?? []), error.message]);
    return {
      jobId: job.id,
      fileName,
      columns: table.columns,
      targets: ORDER_CSV_COLUMNS,
      requiredTargets: REQUIRED_COLUMNS,
      suggestedMapping,
      mapping,
      sampleRows: records.slice(0, PREVIEW_SAMPLE_ROWS).map(({ line, record }) => ({
        row: line,
        values: record as Record<string, string>,
        errors: errorsByRow.get(line) ?? [],
      })),
      rowCount: table.rows.length,
      orderCount,
      errorCount: errors.length,
      errors: errors.slice(0, MAX_PREVIEW_ERRORS),
    };
  }

  /** Starts a job from a preview (`previewId`) or a freshly uploaded file. */
  async start(
    organisationId: string,
    file: UploadedImportFile | undefined,
    request: ImportRequest,
    actor: ChangeActor,
  ): Promise<{ jobId: string; status: ImportJobStatus }> {
    let job: ImportJob;
    let table: ImportTable;
    const requested = await this.requestedMapping(organisationId, request);
    if (request.previewId && !file) {
      job = await this.findJob(organisationId, request.previewId);
      if (job.status !== 'preview')
        throw new BadRequestException('This import has already been started');
      table = readImportTable(job.fileName, loadImportContent(job.fileContent));
      if (requested) job.mapping = requested;
    } else {
      const read = this.readFile(file);
      table = read.table;
      job = this.jobs.create({
        organisationId,
        kind: 'orders',
        fileName: read.fileName,
        fileContent: read.content,
        mapping: requested ?? suggestMapping(table.columns),
        totalRows: table.rows.length,
        createdBy: actor.by ?? null,
      });
    }
    const problems = mappingProblems(job.mapping, table.columns);
    if (problems.length) throw new BadRequestException(problems.join('. '));

    job.status = 'queued';
    job = await this.jobs.save(job);
    await this.queue.add(
      ORDER_IMPORT_JOB,
      { jobId: job.id, organisationId },
      { attempts: 1, removeOnComplete: true, removeOnFail: 100 },
    );
    return { jobId: job.id, status: job.status };
  }

  async get(organisationId: string, id: string): Promise<ImportJobView> {
    return toView(await this.findJob(organisationId, id));
  }

  async list(organisationId: string): Promise<{
    items: ImportJobView[];
    nextCursor: null;
    total: number;
    facets: Record<string, never>;
  }> {
    const jobs = await this.jobs.find({
      where: { organisationId, kind: 'orders' },
      order: { createdAt: 'DESC' },
      take: 50,
      // Skip file_content and errors: they can be megabytes per job.
      select: {
        id: true,
        kind: true,
        fileName: true,
        status: true,
        total: true,
        totalRows: true,
        processed: true,
        created: true,
        duplicates: true,
        failed: true,
        createdAt: true,
        startedAt: true,
        finishedAt: true,
      },
    });
    const items = jobs.filter((job) => job.status !== 'preview').map(toView);
    return { items, nextCursor: null, total: items.length, facets: {} };
  }

  /** Spec §5.4 errors file: the original rows that were not imported plus an `error` column. */
  async errorsCsv(organisationId: string, id: string): Promise<{ fileName: string; csv: string }> {
    const job = await this.findJob(organisationId, id);
    const messages = new Map<number, string[]>();
    for (const error of job.errors)
      messages.set(error.row, [...(messages.get(error.row) ?? []), error.message]);
    let table: ImportTable;
    try {
      table = readImportTable(job.fileName, loadImportContent(job.fileContent));
    } catch {
      table = { columns: [], rows: [] };
    }
    let csv = formatCsvRow(['row', ...table.columns, 'error']);
    const fileLevel = messages.get(0);
    if (fileLevel) csv += formatCsvRow(['', ...table.columns.map(() => ''), fileLevel.join('; ')]);
    for (const row of table.rows) {
      const rowMessages = messages.get(row.line);
      if (!rowMessages) continue;
      const cells = table.columns.map((_, index) => row.cells[index] ?? '');
      csv += formatCsvRow([row.line, ...cells, rowMessages.join('; ')]);
    }
    const base = job.fileName.replace(/\.[^.]+$/, '');
    return { fileName: `${base}-errors.csv`, csv };
  }

  listMappings(organisationId: string): Promise<{ items: ImportMappingTemplate[] }> {
    return this.mappings
      .find({ where: { organisationId, kind: 'orders' }, order: { name: 'ASC' } })
      .then((items) => ({ items }));
  }

  /** Saving under an existing name replaces that mapping. */
  async saveMapping(
    organisationId: string,
    name: string,
    input: unknown,
  ): Promise<ImportMappingTemplate> {
    const mapping = cleanMapping(input);
    const unknown = Object.keys(mapping).filter(
      (target) => !(ORDER_CSV_COLUMNS as readonly string[]).includes(target),
    );
    if (unknown.length) throw new BadRequestException(`Unknown fields: ${unknown.join(', ')}`);
    if (!Object.keys(mapping).length) throw new BadRequestException('Map at least one column');
    const trimmed = name.trim();
    const existing = await this.mappings.findOne({
      where: { organisationId, kind: 'orders', name: trimmed },
    });
    if (existing) {
      existing.mapping = mapping;
      return this.mappings.save(existing);
    }
    return this.mappings.save(
      this.mappings.create({ organisationId, kind: 'orders', name: trimmed, mapping }),
    );
  }

  /**
   * Bull processor body. Creates orders one group at a time through OrderImportService (so each
   * goes through OrdersService.create with source `import`), saving counters every 100 orders.
   * A redelivered job starts over; already created orders then count as duplicates.
   */
  async run(organisationId: string, jobId: string): Promise<void> {
    const job = await this.jobs.findOne({ where: { id: jobId, organisationId } });
    if (!job || (job.status !== 'queued' && job.status !== 'running')) return;
    const counters = { processed: 0, created: 0, duplicates: 0, failed: 0 };
    const errors: ImportRowError[] = [];
    await this.jobs.update(
      { id: job.id, organisationId },
      { status: 'running', startedAt: new Date(), ...counters, errors: [] },
    );
    try {
      const table = readImportTable(job.fileName, loadImportContent(job.fileContent));
      const { groups, ungrouped } = groupByOrderNumber(applyMapping(table, job.mapping));
      await this.jobs.update(
        { id: job.id, organisationId },
        { total: groups.length + ungrouped.length, totalRows: table.rows.length },
      );
      for (const result of ungrouped) {
        counters.processed++;
        counters.failed++;
        errors.push(...toRowErrors(result.lines, result.errors ?? []));
      }
      const actor: ChangeActor = {
        source: 'import',
        by: job.createdBy,
        requestId: `import:${job.id}`,
      };
      for (const group of groups) {
        const result = await this.importOne(organisationId, group, actor);
        counters.processed++;
        if (result.outcome === 'created') counters.created++;
        else if (result.outcome === 'duplicate') counters.duplicates++;
        else {
          counters.failed++;
          errors.push(...failedGroupErrors(group, result.errors ?? []));
        }
        if (counters.processed % PROGRESS_EVERY === 0)
          await this.jobs.update({ id: job.id, organisationId }, { ...counters });
      }
      errors.sort((a, b) => a.row - b.row);
      await this.jobs.update(
        { id: job.id, organisationId },
        { ...counters, errors, status: 'done', finishedAt: new Date() },
      );
    } catch (error) {
      this.logger.error(`Import job ${job.id} failed: ${(error as Error).message}`);
      errors.push({
        row: 0,
        field: 'file',
        message: `Import stopped: ${(error as Error).message}`,
      });
      await this.jobs.update(
        { id: job.id, organisationId },
        { ...counters, errors, status: 'failed', finishedAt: new Date() },
      );
    }
  }

  private async importOne(organisationId: string, group: OrderRowGroup, actor: ChangeActor) {
    try {
      return await this.importer.importGroup(organisationId, group, actor);
    } catch (error) {
      // An unexpected error on one order (e.g. a lost DB connection) fails that order, not the run.
      return {
        orderNo: group.orderNo,
        lines: group.lines,
        outcome: 'failed' as const,
        errors: [`Could not save this order: ${(error as Error).message}`],
      };
    }
  }

  private readFile(file: UploadedImportFile | undefined): {
    fileName: string;
    content: string;
    table: ImportTable;
  } {
    if (!file) throw new BadRequestException('Attach the file in the "file" field');
    let table: ImportTable;
    try {
      table = readImportTable(file.originalname, file.buffer);
    } catch (error) {
      throw new BadRequestException((error as Error).message);
    }
    if (!table.columns.some(Boolean) || !table.rows.length)
      throw new BadRequestException('The file needs a header row and at least one data row');
    if (table.rows.length > MAX_JOB_ROWS)
      throw new BadRequestException(`At most ${MAX_JOB_ROWS} rows per file`);
    return {
      fileName: file.originalname,
      content: storeImportContent(file.originalname, file.buffer),
      table,
    };
  }

  /** Mapping from the request (JSON object or string) or a saved mapping by name; undefined = suggest. */
  private async requestedMapping(
    organisationId: string,
    { mapping, mappingName }: ImportRequest,
  ): Promise<ImportMapping | undefined> {
    if (typeof mapping === 'string' && mapping.trim()) {
      try {
        return cleanMapping(JSON.parse(mapping));
      } catch {
        throw new BadRequestException('mapping must be a JSON object of field → column');
      }
    }
    if (mapping && typeof mapping === 'object') return cleanMapping(mapping);
    if (mappingName) {
      const saved = await this.mappings.findOne({
        where: { organisationId, kind: 'orders', name: mappingName.trim() },
      });
      if (!saved) throw new NotFoundException(`No saved mapping named "${mappingName}"`);
      return cleanMapping(saved.mapping);
    }
    return undefined;
  }

  private async findJob(organisationId: string, id: string): Promise<ImportJob> {
    const job = await this.jobs.findOne({ where: { id, organisationId } });
    if (!job) throw new NotFoundException('Import job not found');
    return job;
  }
}

/** Every row of a failed order goes to the errors file; rows without their own error say why. */
function failedGroupErrors(group: OrderRowGroup, messages: string[]): ImportRowError[] {
  const errors = toRowErrors(group.lines, messages);
  const covered = new Set(errors.map((error) => error.row));
  for (const line of group.lines)
    if (!covered.has(line))
      errors.push({
        row: line,
        field: 'order',
        message: `Not imported: another row of order ${group.orderNo} has errors`,
      });
  return errors;
}

function toView(job: ImportJob): ImportJobView {
  return {
    jobId: job.id,
    kind: job.kind,
    fileName: job.fileName,
    status: job.status,
    total: job.total,
    totalRows: job.totalRows,
    processed: job.processed,
    created: job.created,
    duplicates: job.duplicates,
    failed: job.failed,
    ...(job.failed > 0 || job.status === 'failed'
      ? { errorsFileUrl: `/v1/orders/import/jobs/${job.id}/errors.csv` }
      : {}),
    createdAt: job.createdAt,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt,
  };
}
