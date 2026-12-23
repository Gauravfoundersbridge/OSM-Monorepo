import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { OmsEventEnvelope } from '@oms/shared-types';
import { randomBytes, randomUUID } from 'node:crypto';
import { DataSource, Repository } from 'typeorm';
import { CredentialsCipher } from '../couriers/credentials-cipher';
import { runOnce } from '../outbox/run-once';
import { CreateWebhookDto, UpdateWebhookDto } from './dto';
import {
  checkWebhookUrl,
  matchesEventType,
  signWebhook,
  WEBHOOK_MAX_ATTEMPTS,
  webhookBackoffSeconds,
} from './signing';
import { WebhookDelivery, WebhookSubscription } from './webhook.entities';

export const WEBHOOKS_CONSUMER = 'webhooks-out';
const TIMEOUT_MS = 10_000;
const LEASE_SECONDS = 120;

const binding = (organisationId: string, id: string) => `${organisationId}:webhook:${id}`;

/** Subscription as the web shows it (Developer settings). */
export function webhookView(s: WebhookSubscription, lastStatus: string | null = null) {
  return {
    id: s.id,
    url: s.url,
    events: s.eventTypes,
    isActive: s.active,
    description: s.description,
    createdAt: s.createdAt,
    lastDeliveryAt: s.lastDeliveryAt,
    lastStatus,
    consecutiveFailures: s.consecutiveFailures,
  };
}

/** Delivery log row as the web shows it. */
export function deliveryView(d: WebhookDelivery) {
  return {
    id: d.id,
    subscriptionId: d.subscriptionId,
    event: d.eventType,
    eventId: d.eventId,
    at: d.deliveredAt ?? d.createdAt,
    status: d.status,
    responseCode: d.responseCode,
    attempts: d.attempt,
    error: d.error,
    nextAttemptAt: d.status === 'failed' ? d.nextAttemptAt : null,
  };
}

export type HttpPost = (
  url: string,
  body: string,
  headers: Record<string, string>,
) => Promise<{ status: number; body: string }>;

const defaultPost: HttpPost = async (url, body, headers) => {
  const res = await fetch(url, {
    method: 'POST',
    body,
    headers,
    redirect: 'manual',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  return { status: res.status, body: (await res.text()).slice(0, 500) };
};

/**
 * Outbound webhooks (Build Spec 1 §11, §12; ClickPost webhooks): every outbox event reaches the
 * `webhooks.events` queue; `fanOut` records one delivery per matching subscription (once per
 * event, `runOnce`); `deliverDue` POSTs signed envelopes and retries with backoff up to 8 times.
 */
@Injectable()
export class WebhooksService {
  private readonly logger = new Logger(WebhooksService.name);
  /** Swappable in tests. */
  post: HttpPost = defaultPost;

  constructor(
    private readonly dataSource: DataSource,
    @InjectRepository(WebhookSubscription)
    private readonly subs: Repository<WebhookSubscription>,
    @InjectRepository(WebhookDelivery) private readonly deliveries: Repository<WebhookDelivery>,
    private readonly cipher: CredentialsCipher,
  ) {}

  async list(organisationId: string) {
    const rows = await this.subs.find({ where: { organisationId }, order: { createdAt: 'DESC' } });
    if (!rows.length) return [];
    const last: { subscription_id: string; status: string }[] = await this.dataSource.query(
      `SELECT DISTINCT ON (subscription_id) subscription_id, status FROM webhook_deliveries
        WHERE organisation_id = $1 AND subscription_id = ANY($2)
        ORDER BY subscription_id, created_at DESC`,
      [organisationId, rows.map((r) => r.id)],
    );
    const byId = new Map(last.map((l) => [l.subscription_id, l.status]));
    return rows.map((r) => webhookView(r, byId.get(r.id) ?? null));
  }

  async get(organisationId: string, id: string) {
    return webhookView(await this.row(organisationId, id));
  }

  private async row(organisationId: string, id: string) {
    const row = await this.subs.findOne({ where: { id, organisationId } });
    if (!row) throw new NotFoundException('Webhook subscription not found');
    return row;
  }

  /** The signing secret is returned once, here. */
  async create(organisationId: string, dto: CreateWebhookDto, by: string | null) {
    this.checkUrl(dto.url);
    const events = dto.events ?? dto.eventTypes;
    if (!events?.length) throw new BadRequestException('Choose at least one event.');
    const id = randomUUID();
    const secret = `whsec_${randomBytes(24).toString('base64url')}`;
    await this.subs.insert({
      id,
      organisationId,
      url: dto.url,
      description: dto.description ?? null,
      eventTypes: [...new Set(events)],
      secretEnc: this.cipher.encrypt({ secret }, binding(organisationId, id)),
      active: true,
      createdBy: by,
    });
    return { ...(await this.get(organisationId, id)), secret };
  }

  async update(organisationId: string, id: string, dto: UpdateWebhookDto) {
    await this.row(organisationId, id);
    if (dto.url !== undefined) this.checkUrl(dto.url);
    const events = dto.events ?? dto.eventTypes;
    const active = dto.isActive ?? dto.active;
    await this.subs.update(
      { id, organisationId },
      {
        ...(dto.url !== undefined ? { url: dto.url } : {}),
        ...(dto.description !== undefined ? { description: dto.description } : {}),
        ...(events ? { eventTypes: [...new Set(events)] } : {}),
        ...(active !== undefined ? { active, ...(active ? { consecutiveFailures: 0 } : {}) } : {}),
        updatedAt: new Date(),
      },
    );
    return this.get(organisationId, id);
  }

  async remove(organisationId: string, id: string) {
    await this.row(organisationId, id);
    await this.subs.delete({ id, organisationId });
    return { id, deleted: true };
  }

  async listDeliveries(
    organisationId: string,
    q: { subscriptionId?: string; status?: string; limit?: number; requireSubscription?: boolean },
  ) {
    if (q.requireSubscription && q.subscriptionId) await this.row(organisationId, q.subscriptionId);
    const qb = this.deliveries
      .createQueryBuilder('d')
      .where('d.organisation_id = :organisationId', { organisationId })
      .orderBy('d.created_at', 'DESC')
      .take(Math.min(Math.max(q.limit ?? 50, 1), 200));
    if (q.subscriptionId) qb.andWhere('d.subscription_id = :s', { s: q.subscriptionId });
    if (q.status) qb.andWhere('d.status = :st', { st: q.status });
    return (await qb.getMany()).map(deliveryView);
  }

  async retry(organisationId: string, id: string) {
    const row = await this.deliveries.findOne({ where: { id, organisationId } });
    if (!row) throw new NotFoundException('Delivery not found');
    await this.deliveries.update(
      { id, organisationId },
      {
        status: 'pending',
        nextAttemptAt: new Date(),
        attempt: Math.min(row.attempt, WEBHOOK_MAX_ATTEMPTS - 1),
      },
    );
    await this.attempt(id);
    return deliveryView(await this.deliveries.findOneByOrFail({ id }));
  }

  /** Sends a `oms.webhook.ping` to one subscription now and returns the delivery. */
  async test(organisationId: string, id: string) {
    const sub = await this.row(organisationId, id);
    const eventId = randomUUID();
    const envelope = {
      id: eventId,
      type: 'oms.webhook.ping',
      version: 1,
      occurredAt: new Date().toISOString(),
      organisationId,
      source: 'order-management-service',
      aggregate: { type: 'webhook_subscription', id: sub.id },
      requestId: null,
      data: { message: 'Test delivery from OMS' },
    };
    const delivery = await this.deliveries.save(
      this.deliveries.create({
        organisationId,
        subscriptionId: sub.id,
        eventId,
        eventType: envelope.type,
        payload: envelope as unknown as Record<string, unknown>,
      }),
    );
    await this.attempt(delivery.id);
    const done = deliveryView(await this.deliveries.findOneByOrFail({ id: delivery.id }));
    return { ok: done.status === 'delivered', status: done.responseCode, delivery: done };
  }

  /** Consumer of `webhooks.events`: one delivery row per matching active subscription. */
  async fanOut(envelope: OmsEventEnvelope): Promise<number> {
    const result = await this.dataSource.transaction((manager) =>
      runOnce(manager, envelope, WEBHOOKS_CONSUMER, async (m) => {
        const subs: { id: string; event_types: string[] }[] = await m.query(
          `SELECT id, event_types FROM webhook_subscriptions WHERE organisation_id = $1 AND active`,
          [envelope.organisationId],
        );
        const matching = subs.filter((s) => matchesEventType(s.event_types, envelope.type));
        for (const s of matching)
          await m.query(
            `INSERT INTO webhook_deliveries (organisation_id, subscription_id, event_id, event_type, payload)
             VALUES ($1, $2, $3, $4, $5) ON CONFLICT (subscription_id, event_id) DO NOTHING`,
            [envelope.organisationId, s.id, envelope.id, envelope.type, JSON.stringify(envelope)],
          );
        return matching.length;
      }),
    );
    return result.applied ? result.result : 0;
  }

  /** Claims due deliveries (lease, SKIP LOCKED: safe with several replicas) and sends them. */
  async deliverDue(limit = 50): Promise<number> {
    const result: unknown = await this.dataSource.query(
      `UPDATE webhook_deliveries SET next_attempt_at = now() + make_interval(secs => $2)
        WHERE id IN (SELECT id FROM webhook_deliveries
                      WHERE status IN ('pending', 'failed') AND next_attempt_at <= now()
                      ORDER BY next_attempt_at LIMIT $1 FOR UPDATE SKIP LOCKED)
        RETURNING id`,
      [limit, LEASE_SECONDS],
    );
    // Postgres UPDATE … RETURNING comes back as [rows, affectedCount] through TypeORM.
    const claimed = (Array.isArray(result) && Array.isArray(result[0]) ? result[0] : result) as {
      id: string;
    }[];
    for (const row of claimed) await this.attempt(row.id);
    return claimed.length;
  }

  private async attempt(id: string): Promise<void> {
    if (!id) return;
    const d = await this.deliveries.findOne({ where: { id } });
    if (!d || d.status === 'delivered' || d.status === 'dead') return;
    const sub = await this.subs
      .createQueryBuilder('s')
      .addSelect('s.secretEnc')
      .where('s.id = :id', { id: d.subscriptionId })
      .getOne();
    if (!sub) return;
    const attempt = d.attempt + 1;
    let status: number | null = null;
    let body: string | null = null;
    let error: string | null = null;
    try {
      const { secret } = this.cipher.decrypt(sub.secretEnc, binding(sub.organisationId, sub.id));
      const payload = JSON.stringify(d.payload);
      const res = await this.post(sub.url, payload, {
        'content-type': 'application/json',
        'user-agent': 'oms-webhooks/1',
        'x-oms-event': d.eventType,
        'x-oms-event-id': d.eventId,
        'x-oms-delivery': d.id,
        'x-oms-signature': signWebhook(secret, payload, Math.floor(Date.now() / 1000)),
      });
      status = res.status;
      body = res.body;
    } catch (e) {
      error = ((e as Error).message ?? 'request failed').slice(0, 500);
    }
    const ok = status !== null && status >= 200 && status < 300;
    const dead = !ok && attempt >= WEBHOOK_MAX_ATTEMPTS;
    await this.deliveries.update(
      { id },
      {
        attempt,
        status: ok ? 'delivered' : dead ? 'dead' : 'failed',
        responseCode: status,
        responseBody: body,
        error: ok ? null : (error ?? `HTTP ${status}`),
        deliveredAt: ok ? new Date() : null,
        nextAttemptAt: new Date(
          Date.now() + (ok || dead ? 0 : webhookBackoffSeconds(attempt) * 1000),
        ),
      },
    );
    await this.dataSource.query(
      `UPDATE webhook_subscriptions SET last_delivery_at = now(),
              consecutive_failures = CASE WHEN $2 THEN 0 ELSE consecutive_failures + 1 END
        WHERE id = $1`,
      [sub.id, ok],
    );
    if (dead) this.logger.warn(`Webhook delivery ${id} dead after ${attempt} attempts`);
  }

  private checkUrl(url: string) {
    const problem = checkWebhookUrl(url, process.env.NODE_ENV === 'production');
    if (problem) throw new BadRequestException(problem);
  }
}
