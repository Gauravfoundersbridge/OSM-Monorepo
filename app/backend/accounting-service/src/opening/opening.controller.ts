import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { ActorId, OrganisationId } from '../common/organisation-id.decorator';
import { CreateOpeningDto, EntityQuery, ImportOpeningCsvDto, ReplaceLinesDto } from './opening.dto';
import { OpeningBalance } from './opening.entities';
import { openingTemplate } from './opening-rules';
import { OpeningService, OpeningView } from './opening.service';

@ApiTags('Books · Opening balances')
@Controller('books/opening-balances')
export class OpeningController {
  constructor(private readonly opening: OpeningService) {}

  @Get()
  list(@OrganisationId() org: string, @Query() q: EntityQuery): Promise<OpeningBalance[]> {
    return this.opening.list(org, q.entityId);
  }

  /** The CSV template (opens in Excel). */
  @Get('template')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="opening-balances-template.csv"')
  template(): string {
    return `\uFEFF${openingTemplate()}\r\n`;
  }

  @Post()
  create(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Body() dto: CreateOpeningDto,
  ): Promise<OpeningView> {
    return this.opening.create(org, dto, actor);
  }

  @Post('import-csv')
  importCsv(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Body() dto: ImportOpeningCsvDto,
  ): Promise<OpeningView> {
    return this.opening.importCsv(org, dto, actor);
  }

  @Get(':id')
  get(@OrganisationId() org: string, @Param('id', ParseUUIDPipe) id: string): Promise<OpeningView> {
    return this.opening.get(org, id);
  }

  @Put(':id/lines')
  replace(
    @OrganisationId() org: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReplaceLinesDto,
  ): Promise<OpeningView> {
    return this.opening.replaceLines(org, id, dto.lines, dto.notes);
  }

  @Post(':id/post')
  @HttpCode(200)
  post(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<OpeningView> {
    return this.opening.post(org, id, actor);
  }

  @Delete(':id')
  @HttpCode(204)
  remove(@OrganisationId() org: string, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    return this.opening.remove(org, id);
  }
}
