import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { IsDateString, IsOptional, IsString, IsUUID, Matches, MaxLength } from 'class-validator';
import { ActorId, OrganisationId } from '../common/organisation-id.decorator';
import { AccountsService } from './accounts.service';
import { CreateAccountDto, ListAccountsQuery, UpdateAccountDto } from './dto/account.dto';
import {
  CreateJournalDto,
  ListJournalsQuery,
  ReverseJournalDto,
  UpdateJournalDto,
} from './dto/journal.dto';
import { Account } from './entities/account.entity';
import { FiscalYear, Period } from './entities/period.entity';
import { JournalPage, JournalsService, JournalView } from './journals.service';
import { FiscalYearWithPeriods, PeriodsService } from './periods.service';

class EntityQuery {
  @IsUUID() entityId!: string;
  @IsOptional() @IsUUID() fiscalYearId?: string;
}

class CreateFiscalYearDto {
  @IsUUID() entityId!: string;
  /** Any date inside the fiscal year to create. */
  @IsDateString({ strict: true }) @Matches(/^\d{4}-\d{2}-\d{2}$/) containing!: string;
}

class PeriodActionDto {
  @IsOptional() @IsString() @MaxLength(500) reason?: string;
}

class ReopenPeriodDto {
  @IsString() @MaxLength(500) reason!: string;
}

@Controller('books/accounts')
export class AccountsController {
  constructor(private readonly accounts: AccountsService) {}

  @Get()
  list(@OrganisationId() org: string, @Query() query: ListAccountsQuery): Promise<Account[]> {
    return this.accounts.list(org, query);
  }

  @Get(':id')
  get(@OrganisationId() org: string, @Param('id', ParseUUIDPipe) id: string): Promise<Account> {
    return this.accounts.get(org, id);
  }

  @Post()
  create(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Body() dto: CreateAccountDto,
  ): Promise<Account> {
    return this.accounts.create(org, dto, actor);
  }

  @Patch(':id')
  update(
    @OrganisationId() org: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateAccountDto,
  ): Promise<Account> {
    return this.accounts.update(org, id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  remove(@OrganisationId() org: string, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    return this.accounts.remove(org, id);
  }
}

@Controller('books')
export class PeriodsController {
  constructor(private readonly periods: PeriodsService) {}

  @Get('fiscal-years')
  fiscalYears(@OrganisationId() org: string, @Query() query: EntityQuery): Promise<FiscalYear[]> {
    return this.periods.listFiscalYears(org, query.entityId);
  }

  @Post('fiscal-years')
  createFiscalYear(
    @OrganisationId() org: string,
    @Body() dto: CreateFiscalYearDto,
  ): Promise<FiscalYearWithPeriods> {
    return this.periods.createFiscalYear(org, dto.entityId, dto.containing);
  }

  @Get('periods')
  list(@OrganisationId() org: string, @Query() query: EntityQuery): Promise<Period[]> {
    return this.periods.list(org, query.entityId, query.fiscalYearId);
  }

  @Post('periods/:id/soft-close')
  @HttpCode(200)
  softClose(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PeriodActionDto,
  ): Promise<Period> {
    return this.periods.softClose(org, id, actor, dto.reason);
  }

  @Post('periods/:id/lock')
  @HttpCode(200)
  lock(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PeriodActionDto,
  ): Promise<Period> {
    return this.periods.lock(org, id, actor, dto.reason);
  }

  @Post('periods/:id/reopen')
  @HttpCode(200)
  reopen(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReopenPeriodDto,
  ): Promise<Period> {
    return this.periods.reopen(org, id, actor, dto.reason);
  }
}

@Controller('books/journals')
export class JournalsController {
  constructor(private readonly journals: JournalsService) {}

  @Get()
  list(@OrganisationId() org: string, @Query() query: ListJournalsQuery): Promise<JournalPage> {
    return this.journals.list(org, query);
  }

  @Get(':id')
  get(@OrganisationId() org: string, @Param('id', ParseUUIDPipe) id: string): Promise<JournalView> {
    return this.journals.get(org, id);
  }

  /** Manual journal; saved as draft unless `post: true`. */
  @Post()
  create(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Body() dto: CreateJournalDto,
  ): Promise<JournalView> {
    return this.journals.create(org, dto, actor);
  }

  @Put(':id')
  update(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateJournalDto,
  ): Promise<JournalView> {
    return this.journals.update(org, id, dto, actor);
  }

  @Delete(':id')
  @HttpCode(204)
  remove(@OrganisationId() org: string, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    return this.journals.remove(org, id);
  }

  @Post(':id/post')
  @HttpCode(200)
  post(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<JournalView> {
    return this.journals.post(org, id, actor);
  }

  /** Posts the reversing journal and marks this one reversed. Returns the reversal. */
  @Post(':id/reverse')
  reverse(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReverseJournalDto,
  ): Promise<JournalView> {
    return this.journals.reverse(org, id, dto, actor);
  }
}
