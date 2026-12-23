import { PermissionArea } from '../../auth-scopes/require-permission.decorator';
import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Response } from 'express';
import { Actor } from '../../common/actor.decorator';
import { OrganisationId } from '../../common/organisation-id.decorator';
import { ChangeActor } from '../status/order-status';
import { ImportRequestDto, SaveImportMappingDto } from './import.dto';
import {
  ImportJobsService,
  ImportJobView,
  ImportPreview,
  MAX_JOB_FILE_BYTES,
  UploadedImportFile,
} from './import-jobs.service';
import { ImportMappingTemplate } from './import-mapping.entity';

const upload = FileInterceptor('file', { limits: { fileSize: MAX_JOB_FILE_BYTES, files: 1 } });

/**
 * Bulk import v2 (spec §5.4): preview with column mapping, background jobs, errors file and
 * saved mappings. Registered before OrdersController so these static paths win over `/orders/:id`.
 * The original one-shot `POST /orders/import` and `GET /orders/import/template` stay in OrdersController.
 */
@PermissionArea('oms.orders.read', 'oms.orders.create')
@Controller('orders/import')
export class ImportController {
  constructor(private readonly imports: ImportJobsService) {}

  /** multipart: `file` (CSV) + optional `mapping` (JSON) or `mappingName`. Creates nothing. */
  @Post('preview')
  @HttpCode(200)
  @UseInterceptors(upload)
  preview(
    @OrganisationId() organisationId: string,
    @UploadedFile() file: UploadedImportFile | undefined,
    @Body() body: ImportRequestDto,
    @Actor() actor: ChangeActor,
  ): Promise<ImportPreview> {
    return this.imports.preview(organisationId, file, body ?? {}, actor);
  }

  /** JSON `{previewId, mapping?}` or multipart `file` + `mapping`. 202: runs in the background. */
  @Post('jobs')
  @HttpCode(202)
  @UseInterceptors(upload)
  start(
    @OrganisationId() organisationId: string,
    @UploadedFile() file: UploadedImportFile | undefined,
    @Body() body: ImportRequestDto,
    @Actor() actor: ChangeActor,
  ) {
    return this.imports.start(organisationId, file, body ?? {}, actor);
  }

  @Get('jobs')
  list(@OrganisationId() organisationId: string) {
    return this.imports.list(organisationId);
  }

  @Get('jobs/:id')
  get(
    @OrganisationId() organisationId: string,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<ImportJobView> {
    return this.imports.get(organisationId, id);
  }

  @Get('jobs/:id/errors.csv')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  async errors(
    @OrganisationId() organisationId: string,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<string> {
    const { fileName, csv } = await this.imports.errorsCsv(organisationId, id);
    response.setHeader(
      'Content-Disposition',
      `attachment; filename="${fileName.replace(/[^\w.-]/g, '_')}"`,
    );
    return csv;
  }

  @Get('mappings')
  mappings(@OrganisationId() organisationId: string): Promise<{ items: ImportMappingTemplate[] }> {
    return this.imports.listMappings(organisationId);
  }

  @Post('mappings')
  saveMapping(
    @OrganisationId() organisationId: string,
    @Body() body: SaveImportMappingDto,
  ): Promise<ImportMappingTemplate> {
    return this.imports.saveMapping(organisationId, body.name, body.mapping);
  }
}
