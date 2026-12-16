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
  Patch,
  Query,
} from '@nestjs/common';
import { ActorId, OrganisationId } from '../common/organisation-id.decorator';
import { JournalView } from '../ledger/journals.service';
import {
  CreateJournalTemplateDto,
  CreateRecurringJournalDto,
  ListRecurringQuery,
  ListTemplatesQuery,
  RunDueDto,
  UpdateJournalTemplateDto,
  UpdateRecurringJournalDto,
  UseTemplateDto,
} from './recurring.dto';
import { JournalTemplate, RecurringProfile } from './recurring.entities';
import { RecurringProfileView, RecurringService, RunSummary } from './recurring.service';

@ApiTags('Books · Journal templates')
@Controller('books/journal-templates')
export class JournalTemplatesController {
  constructor(private readonly recurring: RecurringService) {}

  @Get()
  list(
    @OrganisationId() org: string,
    @Query() query: ListTemplatesQuery,
  ): Promise<JournalTemplate[]> {
    return this.recurring.listTemplates(org, query);
  }

  @Get(':id')
  get(
    @OrganisationId() org: string,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<JournalTemplate> {
    return this.recurring.getTemplate(org, id);
  }

  @Post()
  create(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Body() dto: CreateJournalTemplateDto,
  ): Promise<JournalTemplate> {
    return this.recurring.createTemplate(org, dto, actor);
  }

  @Put(':id')
  update(
    @OrganisationId() org: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateJournalTemplateDto,
  ): Promise<JournalTemplate> {
    return this.recurring.updateTemplate(org, id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  remove(@OrganisationId() org: string, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    return this.recurring.removeTemplate(org, id);
  }

  /** New journal from the template (draft, or posted with `post: true`). */
  @Post(':id/use')
  use(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UseTemplateDto,
  ): Promise<JournalView> {
    return this.recurring.useTemplate(org, id, dto, actor);
  }
}

@ApiTags('Books · Recurring journals')
@Controller('books/recurring-journals')
export class RecurringJournalsController {
  constructor(private readonly recurring: RecurringService) {}

  /** Runs this organisation's due recurring journals now (declared before `:id`). */
  @Post('run-due')
  @HttpCode(200)
  runDue(@OrganisationId() org: string, @Body() dto: RunDueDto): Promise<RunSummary> {
    return this.recurring.runDueFor(org, dto.asOf);
  }

  @Get()
  list(
    @OrganisationId() org: string,
    @Query() query: ListRecurringQuery,
  ): Promise<RecurringProfile[]> {
    return this.recurring.listRecurring(org, query);
  }

  @Get(':id')
  get(
    @OrganisationId() org: string,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<RecurringProfileView> {
    return this.recurring.getRecurring(org, id);
  }

  @Post()
  create(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Body() dto: CreateRecurringJournalDto,
  ): Promise<RecurringProfile> {
    return this.recurring.createRecurring(org, dto, actor);
  }

  @Patch(':id')
  update(
    @OrganisationId() org: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateRecurringJournalDto,
  ): Promise<RecurringProfile> {
    return this.recurring.updateRecurring(org, id, dto);
  }

  @Post(':id/pause')
  @HttpCode(200)
  pause(
    @OrganisationId() org: string,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<RecurringProfile> {
    return this.recurring.pause(org, id);
  }

  @Post(':id/resume')
  @HttpCode(200)
  resume(
    @OrganisationId() org: string,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<RecurringProfile> {
    return this.recurring.resume(org, id);
  }

  @Post(':id/stop')
  @HttpCode(200)
  stop(
    @OrganisationId() org: string,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<RecurringProfile> {
    return this.recurring.stop(org, id);
  }
}
