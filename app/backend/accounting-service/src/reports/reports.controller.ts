import { ApiTags } from '@nestjs/swagger';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Res,
  StreamableFile,
} from '@nestjs/common';
import { Response } from 'express';
import { AuditScope, AuditScopeOf, windowsFor } from '../audit/auditor.guard';
import { ActorId, OrganisationId } from '../common/organisation-id.decorator';
import { FinancialReportsService } from './financial-reports.service';
import { ReportCatalogueEntry, REPORT_GROUPS } from './report-catalogue';
import { ReportFile, ReportLibraryService } from './report-library.service';
import { ReportResult } from './report-model';
import { ReportRun, ReportSchedule, ReportView } from './report-views.entities';
import {
  ReportExportQuery,
  ReportListQuery,
  ReportQuery,
  ReportScheduleDto,
  ReportViewDto,
} from './reports.dto';
import {
  GeneralLedger,
  GeneralLedgerQuery,
  ReportsService,
  TrialBalance,
  TrialBalanceQuery,
} from './reports.service';

function send(res: Response, file: ReportFile): StreamableFile {
  res.set({
    'Content-Type': file.contentType,
    'Content-Disposition': `attachment; filename="${file.fileName.replace(/"/g, '')}"`,
    'Cache-Control': 'no-store',
  });
  return new StreamableFile(file.bytes);
}

@ApiTags('Books · Reports')
@Controller('books/reports')
export class ReportsController {
  constructor(
    private readonly reports: ReportsService,
    private readonly financial: FinancialReportsService,
    private readonly library: ReportLibraryService,
  ) {}

  @Get('trial-balance')
  trialBalance(
    @OrganisationId() org: string,
    @Query() query: TrialBalanceQuery,
  ): Promise<TrialBalance> {
    return this.reports.trialBalance(org, query);
  }

  @Get('general-ledger')
  generalLedger(
    @OrganisationId() org: string,
    @Query() query: GeneralLedgerQuery,
  ): Promise<GeneralLedger> {
    return this.reports.generalLedger(org, query);
  }

  /** Every report, grouped, for the Reports home. */
  @Get('catalogue')
  catalogue(): { groups: Record<string, string>; reports: ReportCatalogueEntry[] } {
    return { groups: REPORT_GROUPS, reports: this.financial.catalogue() };
  }

  @Get('run/:code')
  run(
    @OrganisationId() org: string,
    @Param('code') code: string,
    @Query() query: ReportQuery,
    @AuditScopeOf() audit?: AuditScope,
  ): Promise<ReportResult> {
    return this.financial.run(org, code, query, undefined, {
      windows: windowsFor(audit, query.entityId),
    });
  }

  @Get('run/:code/export')
  async export(
    @OrganisationId() org: string,
    @Param('code') code: string,
    @Query() query: ReportExportQuery,
    @Res({ passthrough: true }) res: Response,
    @AuditScopeOf() audit?: AuditScope,
  ): Promise<StreamableFile> {
    const { fileFormat, ...rest } = query;
    const windows = windowsFor(audit, query.entityId);
    return send(
      res,
      await this.library.export(org, code, rest as ReportQuery, fileFormat, windows),
    );
  }

  // ---------- saved views

  @Get('views')
  views(@OrganisationId() org: string, @Query() q: ReportListQuery): Promise<ReportView[]> {
    return this.library.views(org, q.entityId, q.reportCode);
  }

  @Post('views')
  createView(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Body() dto: ReportViewDto,
  ): Promise<ReportView> {
    return this.library.saveView(org, dto, actor);
  }

  @Put('views/:id')
  updateView(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReportViewDto,
  ): Promise<ReportView> {
    return this.library.saveView(org, dto, actor, id);
  }

  @Delete('views/:id')
  @HttpCode(204)
  deleteView(@OrganisationId() org: string, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    return this.library.deleteView(org, id);
  }

  // ---------- schedules

  @Get('schedules')
  schedules(@OrganisationId() org: string, @Query() q: ReportListQuery): Promise<ReportSchedule[]> {
    return this.library.schedules(org, q.entityId);
  }

  @Post('schedules')
  createSchedule(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Body() dto: ReportScheduleDto,
  ): Promise<ReportSchedule> {
    return this.library.saveSchedule(org, dto, actor);
  }

  @Put('schedules/:id')
  updateSchedule(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReportScheduleDto,
  ): Promise<ReportSchedule> {
    return this.library.saveSchedule(org, dto, actor, id);
  }

  @Delete('schedules/:id')
  @HttpCode(204)
  deleteSchedule(
    @OrganisationId() org: string,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    return this.library.deleteSchedule(org, id);
  }

  @Post('schedules/:id/send-now')
  sendNow(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ReportRun> {
    return this.library.sendNow(org, id, actor);
  }

  @Get('schedules/:id/runs')
  runs(
    @OrganisationId() org: string,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ReportRun[]> {
    return this.library.runs(org, id);
  }

  @Get('runs/:id/file')
  async runFile(
    @OrganisationId() org: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    return send(res, await this.library.runFile(org, id));
  }
}
