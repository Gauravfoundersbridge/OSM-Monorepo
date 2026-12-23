import { PermissionArea } from '../auth-scopes/require-permission.decorator';
import {
  Body,
  Controller,
  Get,
  Header,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Actor } from '../common/actor.decorator';
import { ListResult } from '../common/list';
import { OrganisationId } from '../common/organisation-id.decorator';
import { readIfMatch } from '../couriers/if-match';
import type { ChangeActor } from '../orders/status/order-status';
import {
  CloneRateCardDto,
  CreateRateCardDto,
  ListRateCardsQuery,
  ReplaceSlabsDto,
  ReplaceZoneRulesDto,
  UpdateRateCardDto,
} from './dto/rate-card.dto';
import { RateCard } from './rate-card.entity';
import { rateCardTemplateCsv, rateCardTemplateXlsx } from './rate-card-csv';
import { XLSX_CONTENT_TYPE } from '../common/xlsx/xlsx';
import { MAX_RATE_CARD_FILE_BYTES, RateCardDetail, RateCardsService } from './rate-cards.service';

const upload = FileInterceptor('file', {
  limits: { fileSize: MAX_RATE_CARD_FILE_BYTES, files: 1 },
});

/**
 * Versioned courier rate cards (P2-05, Build Spec 1 §8.5, §11). `/v1/rate-cards` is the §11
 * path; `/v1/couriers/rate-cards` is the P1-17 alias. Edits (`PATCH`, `PUT slabs|zones`) take an
 * optional `If-Match` with the card's `rowVersion`.
 */
@PermissionArea('oms.couriers.read', 'oms.ratecards.manage')
@Controller(['couriers/rate-cards', 'rate-cards'])
export class RateCardsController {
  constructor(private readonly rateCards: RateCardsService) {}

  @Get()
  list(
    @OrganisationId() organisationId: string,
    @Query() query: ListRateCardsQuery,
  ): Promise<ListResult<RateCard>> {
    return this.rateCards.list(organisationId, query);
  }

  /** Slab upload templates (declared before `:id`). */
  @Get('template.csv')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="rate-card-template.csv"')
  templateCsv(): string {
    return rateCardTemplateCsv();
  }

  @Get('template.xlsx')
  @Header('Content-Type', XLSX_CONTENT_TYPE)
  @Header('Content-Disposition', 'attachment; filename="rate-card-template.xlsx"')
  templateXlsx(): StreamableFile {
    return new StreamableFile(rateCardTemplateXlsx());
  }

  @Post()
  create(
    @OrganisationId() organisationId: string,
    @Body() dto: CreateRateCardDto,
    @Actor() actor: ChangeActor,
  ): Promise<RateCardDetail> {
    return this.rateCards.create(organisationId, dto, actor);
  }

  @Get(':id')
  get(
    @OrganisationId() organisationId: string,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<RateCardDetail> {
    return this.rateCards.get(organisationId, id);
  }

  @Patch(':id')
  update(
    @OrganisationId() organisationId: string,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body() dto: UpdateRateCardDto,
    @Actor() actor: ChangeActor,
  ): Promise<RateCardDetail> {
    const version = readIfMatch(ifMatch, dto.version, false);
    return this.rateCards.update(organisationId, id, dto, version, actor);
  }

  @Put(':id/slabs')
  replaceSlabs(
    @OrganisationId() organisationId: string,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body() dto: ReplaceSlabsDto,
    @Actor() actor: ChangeActor,
  ): Promise<RateCardDetail> {
    const version = readIfMatch(ifMatch, dto.version, false);
    return this.rateCards.replaceSlabs(organisationId, id, dto.slabs, version, actor);
  }

  @Put(':id/zones')
  replaceZones(
    @OrganisationId() organisationId: string,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body() dto: ReplaceZoneRulesDto,
    @Actor() actor: ChangeActor,
  ): Promise<RateCardDetail> {
    const version = readIfMatch(ifMatch, dto.version, false);
    return this.rateCards.replaceZones(organisationId, id, dto.rules, version, actor);
  }

  /** multipart `file`: CSV or Excel (.xlsx) `mode,zone,slab_from_g,slab_to_g,charge,additional_per_g,additional_charge,tat_days` (rupees). */
  @Post(':id/import')
  @HttpCode(200)
  @UseInterceptors(upload)
  importCsv(
    @OrganisationId() organisationId: string,
    @Param('id', new ParseUUIDPipe()) id: string,
    @UploadedFile() file: { buffer: Buffer; size: number } | undefined,
    @Actor() actor: ChangeActor,
  ) {
    return this.rateCards.importCsv(organisationId, id, file, actor);
  }

  @Post(':id/activate')
  @HttpCode(200)
  activate(
    @OrganisationId() organisationId: string,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Actor() actor: ChangeActor,
  ): Promise<RateCardDetail> {
    return this.rateCards.activate(organisationId, id, actor);
  }

  @Post(':id/clone')
  clone(
    @OrganisationId() organisationId: string,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: CloneRateCardDto,
    @Actor() actor: ChangeActor,
  ): Promise<RateCardDetail> {
    return this.rateCards.clone(organisationId, id, dto ?? {}, actor);
  }
}
