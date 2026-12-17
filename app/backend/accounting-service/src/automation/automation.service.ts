import { randomUUID } from 'node:crypto';
import { Injectable, NotFoundException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { BusinessRuleException } from '../common/books-errors';
import { OrgContext } from '../common/org-context.service';
import { LegalEntity } from '../legal-entities/legal-entity.entity';
import { PostingRule } from '../posting/posting.entities';
import { DEFAULT_POSTING_SETTINGS, IngestResult, PostingService } from '../posting/posting.service';
import { EventEnvelope } from '../posting/template';
import { BUILT_IN_EVENTS, DEFAULT_RULES } from './default-rules';
import { SAMPLES } from './event-contracts';

export interface CatalogueRow {
  key: string;
  eventType: string;
  name: string;
  summary: string;
  postsNothing: boolean;
  /** The installed rule (latest version), when there is one. */
  rule: { id: string; version: number; isActive: boolean; changed: boolean } | null;
}

export interface Catalogue {
  rules: CatalogueRow[];
  builtIn: typeof BUILT_IN_EVENTS;
  installed: number;
  missing: number;
  settings: PostingSettings;
  /** Test events can be sent (never in production). */
  canSendSamples: boolean;
}

export interface PostingSettings {
  revenueRecognition: 'dispatch' | 'delivery';
  recoveryPosting: 'income' | 'reverse_expense';
}

/** Default posting rules, posting settings and sample events (B7, Spec 3 §9). */
@Injectable()
export class AutomationService {
  constructor(
    private readonly orgContext: OrgContext,
    private readonly posting: PostingService,
  ) {}

  catalogue(organisationId: string, entityId: string): Promise<Catalogue> {
    return this.orgContext.run(organisationId, async (manager) => {
      await this.entity(manager, organisationId, entityId);
      const installed = await this.installedRules(manager, organisationId, entityId);
      const rules = DEFAULT_RULES.map((d): CatalogueRow => {
        const rule = installed.get(d.key);
        return {
          key: d.key,
          eventType: d.eventType,
          name: d.name,
          summary: d.summary,
          postsNothing: !!d.template.noJournal,
          rule: rule
            ? {
                id: rule.id,
                version: rule.version,
                isActive: rule.isActive,
                changed: rule.version > 1,
              }
            : null,
        };
      });
      const count = rules.filter((r) => r.rule).length;
      return {
        rules,
        builtIn: BUILT_IN_EVENTS,
        installed: count,
        missing: rules.length - count,
        settings: toSettings(await this.posting.settingsOf(manager, organisationId, entityId)),
        canSendSamples: process.env.NODE_ENV !== 'production',
      };
    });
  }

  /**
   * Installs the defaults the company does not have yet (by key, or by event type and
   * name for rules made by hand with the same name). Version 1 starts on the books-begin
   * date. Installing again adds only what is missing; changed rules are never touched.
   */
  install(
    organisationId: string,
    entityId: string,
    actor: string,
    keys?: string[],
  ): Promise<{ installed: string[] }> {
    return this.orgContext.run(organisationId, async (manager) => {
      const entity = await this.entity(manager, organisationId, entityId);
      const unknown = (keys ?? []).filter((k) => !DEFAULT_RULES.some((d) => d.key === k));
      if (unknown.length)
        throw new BusinessRuleException(
          'automation.unknown_rule',
          `No default rule ${unknown.join(', ')}`,
        );
      const existing = await manager.find(PostingRule, { where: { organisationId, entityId } });
      const done: string[] = [];
      for (const d of DEFAULT_RULES) {
        if (keys && !keys.includes(d.key)) continue;
        if (
          existing.some(
            (r) => r.defaultKey === d.key || (r.eventType === d.eventType && r.name === d.name),
          )
        )
          continue;
        await manager.save(
          manager.create(PostingRule, {
            organisationId,
            entityId,
            eventType: d.eventType,
            name: d.name,
            priority: d.priority,
            conditions: d.conditions,
            template: d.template,
            version: 1,
            effectiveFrom: entity.booksBeginDate,
            effectiveTo: null,
            isActive: true,
            defaultKey: d.key,
            createdBy: actor,
          }),
        );
        done.push(d.key);
      }
      return { installed: done };
    });
  }

  settings(organisationId: string, entityId: string): Promise<PostingSettings> {
    return this.orgContext.run(organisationId, async (manager) => {
      await this.entity(manager, organisationId, entityId);
      return toSettings(await this.posting.settingsOf(manager, organisationId, entityId));
    });
  }

  saveSettings(
    organisationId: string,
    entityId: string,
    input: Partial<PostingSettings>,
  ): Promise<PostingSettings> {
    return this.orgContext.run(organisationId, async (manager) => {
      await this.entity(manager, organisationId, entityId);
      const current = await this.posting.settingsOf(manager, organisationId, entityId);
      const next = {
        ...current,
        ...(input.revenueRecognition ? { revenue_recognition: input.revenueRecognition } : {}),
        ...(input.recoveryPosting ? { recovery_posting: input.recoveryPosting } : {}),
      };
      await manager.query(
        `UPDATE books.legal_entities SET posting_settings = $3 WHERE id = $1 AND organisation_id = $2`,
        [entityId, organisationId, JSON.stringify(next)],
      );
      return toSettings(next);
    });
  }

  /** The sample event of a default rule, made out for this company (simulation, docs). */
  sample(organisationId: string, entityId: string, key: string): Promise<EventEnvelope> {
    return this.orgContext.run(organisationId, (manager) =>
      this.sampleFor(manager, organisationId, entityId, key),
    );
  }

  /**
   * Sends a rule's sample event through the engine as if OMS, WMS or Recon had, with a
   * fresh id, so a test company can see the journals and documents (refused in production).
   */
  async sendSample(organisationId: string, entityId: string, key: string): Promise<IngestResult> {
    if (process.env.NODE_ENV === 'production')
      throw new BusinessRuleException(
        'automation.samples_off',
        'Test events are not allowed in production',
      );
    const event = await this.sample(organisationId, entityId, key);
    return this.posting.ingest(organisationId, event as never, 'sample');
  }

  private async sampleFor(
    manager: EntityManager,
    organisationId: string,
    entityId: string,
    key: string,
  ): Promise<EventEnvelope> {
    const found = SAMPLES[key];
    if (!found) throw new NotFoundException(`No sample for ${key}`);
    await this.entity(manager, organisationId, entityId);
    const data = structuredClone(found.event.data) as Record<string, unknown>;
    if (typeof data.seller_gstin === 'string') {
      const [reg] = await manager.query(
        `SELECT gstin, state_code FROM books.gst_registrations
          WHERE organisation_id = $1 AND entity_id = $2 AND is_active ORDER BY created_at LIMIT 1`,
        [organisationId, entityId],
      );
      if (reg) {
        data.seller_gstin = reg.gstin;
        // Keep the sample's intra/inter-state nature against this company's state.
        if (data.place_of_supply === '27') data.place_of_supply = reg.state_code;
        const buyer = data.buyer as { state_code?: string } | undefined;
        if (buyer?.state_code === '27') buyer.state_code = reg.state_code;
      }
    }
    return {
      ...found.event,
      id: randomUUID(),
      entity_id: entityId,
      organisation_id: organisationId,
      data,
    } as EventEnvelope;
  }

  private async installedRules(
    manager: EntityManager,
    organisationId: string,
    entityId: string,
  ): Promise<Map<string, PostingRule>> {
    const rows = await manager.find(PostingRule, {
      where: { organisationId, entityId },
      order: { version: 'DESC' },
    });
    const map = new Map<string, PostingRule>();
    for (const d of DEFAULT_RULES) {
      const rule = rows.find(
        (r) => r.defaultKey === d.key || (r.eventType === d.eventType && r.name === d.name),
      );
      if (rule) map.set(d.key, rule);
    }
    return map;
  }

  private async entity(
    manager: EntityManager,
    organisationId: string,
    entityId: string,
  ): Promise<LegalEntity> {
    const entity = await manager.findOne(LegalEntity, { where: { id: entityId, organisationId } });
    if (!entity) throw new NotFoundException(`Legal entity ${entityId} not found`);
    return entity;
  }
}

function toSettings(raw: Record<string, unknown>): PostingSettings {
  return {
    revenueRecognition:
      raw.revenue_recognition === 'delivery'
        ? 'delivery'
        : DEFAULT_POSTING_SETTINGS.revenue_recognition,
    recoveryPosting:
      raw.recovery_posting === 'reverse_expense'
        ? 'reverse_expense'
        : DEFAULT_POSTING_SETTINGS.recovery_posting,
  };
}
