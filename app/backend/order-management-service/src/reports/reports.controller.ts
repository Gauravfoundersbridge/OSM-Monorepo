import { PermissionArea } from '../auth-scopes/require-permission.decorator';
import { Controller, Get, Param, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { OrganisationId } from '../common/organisation-id.decorator';
import { ReportsService } from './reports.service';

/**
 * Reports (Build Spec 1 §15, codes `reports.oms.<name>`):
 * `GET /v1/reports` catalogue · `GET /v1/reports/:code?from&to&preset&groupBy&compare&<filters>`
 * · `GET /v1/reports/:code/export.csv`.
 */
@PermissionArea('oms.reports.read', 'oms.reports.read')
@Controller('reports')
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get()
  catalogue() {
    return this.reports.catalogue();
  }

  @Get(':code/export.csv')
  async export(
    @OrganisationId() organisationId: string,
    @Param('code') code: string,
    @Query() query: Record<string, unknown>,
    @Res() res: Response,
  ): Promise<void> {
    const { filename, body } = await this.reports.csv(organisationId, code, query);
    res.setHeader('content-type', 'text/csv; charset=utf-8');
    res.setHeader('content-disposition', `attachment; filename="${filename}"`);
    res.send(`\uFEFF${body}`); // BOM so Excel opens UTF-8 (rupee sign) correctly
  }

  @Get(':code')
  run(
    @OrganisationId() organisationId: string,
    @Param('code') code: string,
    @Query() query: Record<string, unknown>,
  ) {
    return this.reports.run(organisationId, code, query);
  }
}
