import { Injectable, Logger } from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { CourierAccount } from '../../couriers/courier-account.entity';
import { addOutboxEvent } from '../../outbox/outbox';
import { CourierAdapter, CourierApiError } from './courier-adapter';

/** Failures in a row before an account is `down` (fewer → `degraded`). */
export const DOWN_AFTER_FAILURES = 3;

export type CourierHealth = 'unknown' | 'ok' | 'degraded' | 'down';

export function nextHealth(ok: boolean, consecutiveFailures: number): CourierHealth {
  if (ok) return 'ok';
  return consecutiveFailures >= DOWN_AFTER_FAILURES ? 'down' : 'degraded';
}

/**
 * Connection health per courier account (§12 `platform.connection.health_changed`; design note
 * 09). Every live adapter call reports here; a change of state publishes the event.
 */
@Injectable()
export class CourierHealthService {
  private readonly logger = new Logger(CourierHealthService.name);

  constructor(private readonly dataSource: DataSource) {}

  async record(
    account: Pick<CourierAccount, 'id' | 'organisationId' | 'provider' | 'label'>,
    ok: boolean,
    error?: string,
  ) {
    try {
      await this.dataSource.transaction(async (manager) => {
        const [row] = await manager.query(
          `SELECT health, consecutive_failures FROM courier_accounts WHERE id = $1 FOR UPDATE`,
          [account.id],
        );
        if (!row) return;
        const failures = ok ? 0 : Number(row.consecutive_failures) + 1;
        const health = nextHealth(ok, failures);
        await manager.query(
          `UPDATE courier_accounts SET consecutive_failures = $2, health = $3,
                  health_changed_at = CASE WHEN health <> $3 THEN now() ELSE health_changed_at END,
                  last_success_at = CASE WHEN $4 THEN now() ELSE last_success_at END,
                  last_error = CASE WHEN $4 THEN last_error ELSE $5 END,
                  last_error_at = CASE WHEN $4 THEN last_error_at ELSE now() END
            WHERE id = $1`,
          [account.id, failures, health, ok, (error ?? '').slice(0, 500)],
        );
        if (row.health !== health)
          await addOutboxEvent(manager, {
            organisationId: account.organisationId,
            eventType: 'platform.connection.health_changed',
            aggregateType: 'courier_account',
            aggregateId: account.id,
            payload: {
              kind: 'courier',
              courierAccountId: account.id,
              provider: account.provider,
              label: account.label,
              from: row.health,
              to: health,
              error: ok ? null : (error ?? null),
            },
          });
      });
    } catch (e) {
      this.logger.warn(`Health for ${account.id} not recorded: ${(e as Error).message}`);
    }
  }

  /** Wraps an adapter so every courier call reports health (parsing webhooks is local, not wrapped). */
  track(
    adapter: CourierAdapter,
    account: Pick<CourierAccount, 'id' | 'organisationId' | 'provider' | 'label'>,
  ): CourierAdapter {
    const remote = new Set([
      'createShipment',
      'cancelShipment',
      'createManifest',
      'requestPickup',
      'track',
      'submitNdrAction',
    ]);
    return new Proxy(adapter, {
      get: (target, prop, receiver) => {
        const value = Reflect.get(target, prop, receiver);
        if (typeof value !== 'function' || !remote.has(String(prop))) return value;
        return async (...args: unknown[]) => {
          try {
            const result = await (value as (...a: unknown[]) => Promise<unknown>).apply(
              target,
              args,
            );
            await this.record(account, true);
            return result;
          } catch (error) {
            // Only transport / courier failures count; a refused shipment (bad pincode) is not an outage.
            if (error instanceof CourierApiError && error.retryable)
              await this.record(account, false, error.message);
            else if (error instanceof CourierApiError && /credentials/i.test(error.message))
              await this.record(account, false, error.message);
            throw error;
          }
        };
      },
    });
  }
}
