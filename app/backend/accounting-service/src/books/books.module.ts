import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { OrgContext } from '../common/org-context.service';
import { LegalEntitiesController } from '../legal-entities/legal-entities.controller';
import { LegalEntitiesService } from '../legal-entities/legal-entities.service';
import { LegalEntity } from '../legal-entities/legal-entity.entity';
import { AccountsService } from '../ledger/accounts.service';
import { Account } from '../ledger/entities/account.entity';
import { Journal, JournalLine } from '../ledger/entities/journal.entity';
import { NumberingCounter, NumberingSeries } from '../ledger/entities/numbering.entity';
import { FiscalYear, Period, PeriodEvent } from '../ledger/entities/period.entity';
import { JournalsService } from '../ledger/journals.service';
import {
  AccountsController,
  JournalsController,
  PeriodsController,
} from '../ledger/ledger.controller';
import { NumberingService } from '../ledger/numbering.service';
import { PeriodsService } from '../ledger/periods.service';
import { PostingController } from '../posting/posting.controller';
import { InboxEvent, PostingException, PostingRule } from '../posting/posting.entities';
import { PostingService } from '../posting/posting.service';
import { ReportsController } from '../reports/reports.controller';
import { ReportsService } from '../reports/reports.service';

/** Every `books.*` table, for TypeORM and the CLI data source. */
export const BOOKS_ENTITIES = [
  LegalEntity,
  Account,
  FiscalYear,
  Period,
  PeriodEvent,
  NumberingSeries,
  NumberingCounter,
  Journal,
  JournalLine,
  PostingRule,
  InboxEvent,
  PostingException,
];

/**
 * Books (Spec 3): ledger core in Phase B1. Areas stay in their own folders
 * (legal-entities, ledger, posting, reports); later phases add tax, sales, purchases,
 * banking, gst and close next to them.
 */
@Module({
  imports: [TypeOrmModule.forFeature(BOOKS_ENTITIES)],
  controllers: [
    LegalEntitiesController,
    AccountsController,
    PeriodsController,
    JournalsController,
    PostingController,
    ReportsController,
  ],
  providers: [
    OrgContext,
    LegalEntitiesService,
    AccountsService,
    PeriodsService,
    NumberingService,
    JournalsService,
    PostingService,
    ReportsService,
  ],
  exports: [JournalsService, AccountsService, PeriodsService, PostingService],
})
export class BooksModule {}
