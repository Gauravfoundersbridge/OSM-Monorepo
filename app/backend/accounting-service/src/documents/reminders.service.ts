import { ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import { DataSource, EntityManager } from 'typeorm';
import { BusinessRuleException, BusinessRulesException, PG, pgCode } from '../common/books-errors';
import { OrgContext } from '../common/org-context.service';
import { savepoint } from '../common/savepoint';
import { AppConfig } from '../config/config';
import { Invoice } from '../invoices/invoice.entities';
import { todayInIndia } from '../tax/tax-rates.service';
import { ReminderLog, ReminderRule } from './messaging.entities';
import { MessagingService } from './messaging.service';

/** Days a missed reminder may still go out (e.g. the server was down that morning). */
export const CATCH_UP_DAYS = 6;

export interface ReminderRunSummary {
  queued: number;
  noContact: number;
  failed: number;
}

export interface ReminderLogView extends ReminderLog {
  ruleName: string;
}

/** "3 days before due", "On the due date", "7 days overdue". */
export function ruleLabel(daysOffset: number): string {
  if (daysOffset === 0) return 'On the due date';
  const n = Math.abs(daysOffset);
  return daysOffset < 0
    ? `${n} day${n > 1 ? 's' : ''} before due`
    : `${n} day${n > 1 ? 's' : ''} overdue`;
}

/**
 * Payment reminders (Spec 3 §5): rules by days before or after the due date; each posted
 * invoice with something left to pay gets each rule's reminder at most once (unique index),
 * unless reminders are stopped for it. Runs every morning at 08:15 India time.
 */
@Injectable()
export class RemindersService {
  private readonly logger = new Logger(RemindersService.name);

  constructor(
    private readonly orgContext: OrgContext,
    private readonly dataSource: DataSource,
    private readonly messaging: MessagingService,
    private readonly config: ConfigService,
  ) {}

  // ---------- rules ----------

  rules(org: string, entityId: string): Promise<Array<ReminderRule & { label: string }>> {
    return this.orgContext.run(org, async (manager) => {
      const rows = await manager.find(ReminderRule, {
        where: { organisationId: org, entityId },
        order: { daysOffset: 'ASC' },
      });
      return rows.map((r) => ({ ...r, label: ruleLabel(r.daysOffset) }));
    });
  }

  createRule(
    org: string,
    dto: { entityId: string; name?: string; daysOffset: number; isActive?: boolean },
    actor: string,
  ): Promise<ReminderRule> {
    return this.orgContext.run(org, async (manager) => {
      const rule = manager.create(ReminderRule, {
        organisationId: org,
        entityId: dto.entityId,
        name: dto.name?.trim() || ruleLabel(dto.daysOffset),
        daysOffset: dto.daysOffset,
        isActive: dto.isActive ?? true,
        createdBy: actor,
      });
      return this.saveRule(manager, rule);
    });
  }

  updateRule(
    org: string,
    id: string,
    dto: { version: number; name?: string; daysOffset?: number; isActive?: boolean },
  ): Promise<ReminderRule> {
    return this.orgContext.run(org, async (manager) => {
      const rule = await manager.findOne(ReminderRule, { where: { id, organisationId: org } });
      if (!rule) throw new NotFoundException(`Reminder rule ${id} not found`);
      if (rule.version !== dto.version)
        throw new ConflictException('This rule was changed by someone else; reload it');
      Object.assign(rule, {
        name: dto.name?.trim() || rule.name,
        daysOffset: dto.daysOffset ?? rule.daysOffset,
        isActive: dto.isActive ?? rule.isActive,
      });
      return this.saveRule(manager, rule);
    });
  }

  deleteRule(org: string, id: string): Promise<void> {
    return this.orgContext.run(org, async (manager) => {
      const result = await manager.delete(ReminderRule, { id, organisationId: org });
      if (!result.affected) throw new NotFoundException(`Reminder rule ${id} not found`);
    });
  }

  // ---------- per invoice ----------

  setStopped(org: string, invoiceId: string, stopped: boolean, reason?: string): Promise<Invoice> {
    return this.orgContext.run(org, async (manager) => {
      const invoice = await manager.findOne(Invoice, {
        where: { id: invoiceId, organisationId: org },
      });
      if (!invoice) throw new NotFoundException(`Invoice ${invoiceId} not found`);
      if (stopped && !reason?.trim())
        throw new BusinessRuleException(
          'reminders.reason',
          'Say why reminders are stopped (e.g. disputed)',
        );
      invoice.remindersStopped = stopped;
      invoice.remindersStopReason = stopped ? reason!.trim() : null;
      return manager.save(invoice);
    });
  }

  log(org: string, invoiceId: string): Promise<ReminderLogView[]> {
    return this.orgContext.run(org, async (manager) => {
      const rows: Array<ReminderLog & { rule_name: string }> = await manager
        .getRepository(ReminderLog)
        .createQueryBuilder('l')
        .leftJoin(ReminderRule, 'r', 'r.id = l.ruleId')
        .addSelect('r.name', 'rule_name')
        .where('l.organisationId = :org AND l.invoiceId = :invoiceId', { org, invoiceId })
        .orderBy('l.createdAt', 'ASC')
        .getRawAndEntities()
        .then(({ entities, raw }) =>
          entities.map((e, i) => ({ ...e, rule_name: raw[i].rule_name })),
        );
      return rows.map(({ rule_name, ...l }) => ({ ...l, ruleName: rule_name ?? '' }));
    });
  }

  // ---------- the daily run ----------

  @Cron('0 15 8 * * *', { name: 'books-payment-reminders', timeZone: 'Asia/Kolkata' })
  async scheduled(): Promise<void> {
    if (!this.config.get<AppConfig>('app')?.booksSchedulerEnabled) return;
    const summary = await this.runDueAll();
    if (summary.queued || summary.failed)
      this.logger.log(
        `Payment reminders: ${summary.queued} queued, ${summary.noContact} without contact, ${summary.failed} failed`,
      );
  }

  /** Scheduler entry: every company that has an active rule. */
  async runDueAll(asOf = todayInIndia()): Promise<ReminderRunSummary> {
    const companies: Array<{ organisation_id: string; entity_id: string }> =
      await this.dataSource.transaction(async (m) => {
        await m.query(`SELECT set_config('app.scheduler_scan', 'on', true)`);
        return m.query(
          `SELECT DISTINCT organisation_id, entity_id FROM books.reminder_rules WHERE is_active`,
        );
      });
    const total: ReminderRunSummary = { queued: 0, noContact: 0, failed: 0 };
    for (const c of companies) {
      try {
        const s = await this.runFor(c.organisation_id, c.entity_id, asOf);
        total.queued += s.queued;
        total.noContact += s.noContact;
        total.failed += s.failed;
      } catch (error) {
        total.failed += 1;
        this.logger.error(`Reminders for ${c.entity_id} failed: ${(error as Error).message}`);
      }
    }
    return total;
  }

  /** One company's reminders due on `asOf` (also "Run now" from the screen). */
  runFor(org: string, entityId: string, asOf = todayInIndia()): Promise<ReminderRunSummary> {
    return this.orgContext.run(org, async (manager) => {
      const summary: ReminderRunSummary = { queued: 0, noContact: 0, failed: 0 };
      const rules = await manager.find(ReminderRule, {
        where: { organisationId: org, entityId, isActive: true },
        order: { daysOffset: 'ASC' },
      });
      for (const rule of rules) {
        const due: Array<{ id: string }> = await manager.query(
          `SELECT i.id FROM books.invoices i
            WHERE i.organisation_id = $1 AND i.entity_id = $2 AND i.status = 'posted'
              AND i.balance_paise > 0 AND NOT i.reminders_stopped
              AND (i.due_date + $3::int) BETWEEN ($4::date - $5::int) AND $4::date
              AND NOT EXISTS (SELECT 1 FROM books.reminder_log l WHERE l.invoice_id = i.id AND l.rule_id = $6)
            ORDER BY i.due_date, i.invoice_no`,
          [org, entityId, rule.daysOffset, asOf, CATCH_UP_DAYS, rule.id],
        );
        for (const { id } of due) {
          const outcome = await this.remindOne(manager, org, entityId, rule, id, asOf);
          if (outcome === 'queued' || outcome === 'sent') summary.queued += 1;
          else if (outcome === 'no_contact') summary.noContact += 1;
          else if (outcome === 'failed') summary.failed += 1;
        }
      }
      return summary;
    });
  }

  private async remindOne(
    manager: EntityManager,
    org: string,
    entityId: string,
    rule: ReminderRule,
    invoiceId: string,
    asOf: string,
  ): Promise<ReminderLog['outcome'] | 'skipped'> {
    try {
      return await savepoint(manager, async (inner) => {
        // The log row first: the unique index makes a second replica stop here.
        const log = await inner.save(
          inner.create(ReminderLog, {
            organisationId: org,
            invoiceId,
            ruleId: rule.id,
            remindedOn: asOf,
            outcome: 'queued',
          }),
        );
        try {
          const message = await savepoint(inner, (m) =>
            this.messaging.sendIn(
              m,
              org,
              {
                entityId,
                channel: 'email',
                documentKind: 'reminder',
                documentId: invoiceId,
                attachPdf: true,
                reminderRuleId: rule.id,
              },
              `reminder:${rule.id}`,
            ),
          );
          log.outcome = message.status;
          log.messageId = message.id;
        } catch (error) {
          if (!(error instanceof BusinessRulesException || error instanceof BusinessRuleException))
            throw error;
          log.outcome = error.message.includes('has no email') ? 'no_contact' : 'failed';
          log.note = error.message.slice(0, 500);
        }
        await inner.save(log);
        return log.outcome;
      });
    } catch (error) {
      if (pgCode(error) === PG.uniqueViolation) return 'skipped';
      throw error;
    }
  }

  private saveRule(manager: EntityManager, rule: ReminderRule): Promise<ReminderRule> {
    if (!Number.isInteger(rule.daysOffset) || rule.daysOffset < -60 || rule.daysOffset > 365)
      throw new BusinessRuleException(
        'reminders.offset',
        'Days must be from 60 before to 365 after the due date',
      );
    return manager.save(rule).catch((error) => {
      if (pgCode(error) === PG.uniqueViolation)
        throw new ConflictException(
          `There is already a rule for ${ruleLabel(rule.daysOffset).toLowerCase()}`,
        );
      throw error;
    });
  }
}
