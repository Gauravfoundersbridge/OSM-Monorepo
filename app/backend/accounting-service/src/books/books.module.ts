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
  LedgerController,
  PeriodsController,
} from '../ledger/ledger.controller';
import { NumberingService } from '../ledger/numbering.service';
import { PeriodsService } from '../ledger/periods.service';
import { PostingController } from '../posting/posting.controller';
import { InboxEvent, PostingException, PostingRule } from '../posting/posting.entities';
import { PostingService } from '../posting/posting.service';
import { ReportsController } from '../reports/reports.controller';
import { ReportsService } from '../reports/reports.service';
import { LedgerQueryService } from '../ledger/ledger-query.service';
import {
  JournalTemplatesController,
  RecurringJournalsController,
} from '../recurring/recurring.controller';
import { JournalTemplate, RecurringProfile, RecurringRun } from '../recurring/recurring.entities';
import { RecurringScheduler } from '../recurring/recurring.scheduler';
import { RecurringService } from '../recurring/recurring.service';
import { GstService } from '../tax/gst.service';
import { GstController, TaxRatesController, TdsController } from '../tax/tax.controller';
import {
  GstRegistration,
  TaxRate,
  TaxSettings,
  TdsCertificate,
  TdsDeduction,
} from '../tax/tax.entities';
import { TaxRatesService } from '../tax/tax-rates.service';
import { TdsService } from '../tax/tds.service';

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
  JournalTemplate,
  RecurringProfile,
  RecurringRun,
  GstRegistration,
  TaxRate,
  TaxSettings,
  TdsCertificate,
  TdsDeduction,
];

/**
 * Books (Spec 3): ledger core (B1) and tax engine (B2). Areas stay in their own folders
 * (legal-entities, ledger, posting, recurring, reports); later phases add tax, sales, purchases,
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
    LedgerController,
    JournalTemplatesController,
    RecurringJournalsController,
    GstController,
    TaxRatesController,
    TdsController,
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
    LedgerQueryService,
    RecurringService,
    RecurringScheduler,
    TaxRatesService,
    GstService,
    TdsService,
  ],
  exports: [
    JournalsService,
    AccountsService,
    PeriodsService,
    PostingService,
    LedgerQueryService,
    GstService,
    TdsService,
  ],
})
export class BooksModule {}
