import { ApiTags } from '@nestjs/swagger';
import { Controller, Get, Query } from '@nestjs/common';
import { OrganisationId } from '../common/organisation-id.decorator';
import {
  GeneralLedger,
  GeneralLedgerQuery,
  ReportsService,
  TrialBalance,
  TrialBalanceQuery,
} from './reports.service';

@ApiTags('Books · Reports')
@Controller('books/reports')
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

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
}
