import {
  Controller,
  Injectable,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Actor } from '../common/actor.decorator';
import { OrganisationId } from '../common/organisation-id.decorator';
import { CourierAccount } from '../couriers/courier-account.entity';
import { CourierAccountsService } from '../couriers/courier-accounts.service';
import { findProvider } from '../couriers/providers';
import type { ChangeActor } from '../orders/status/order-status';
import { CourierApiError } from './adapters/courier-adapter';
import { CourierAdapterRegistry } from './adapters/courier-adapter.registry';
import { LIVE_ADAPTERS } from './adapters/live-adapters';

/** AWB that no courier issues: a tracking probe with it proves the login works without side effects. */
export const PROBE_AWB = '0000000000000';

export interface ConnectionTestResult {
  ok: boolean;
  live: boolean;
  message: string;
  credentialsStatus: string;
  health: string;
}

/**
 * Courier connection test (design note 09, P8-02): first the credential completeness check (P2),
 * then — where a live adapter exists and sandbox mode is off — a harmless tracking call with a
 * dummy AWB. A login failure marks the credentials failed; health is recorded by the registry.
 */
@Injectable()
export class CourierConnectionService {
  constructor(
    private readonly accounts: CourierAccountsService,
    private readonly registry: CourierAdapterRegistry,
    @InjectRepository(CourierAccount) private readonly repo: Repository<CourierAccount>,
  ) {}

  async test(
    organisationId: string,
    id: string,
    actor?: ChangeActor,
  ): Promise<ConnectionTestResult> {
    const basic = await this.accounts.test(organisationId, id, actor);
    const account = await this.repo.findOne({ where: { id, organisationId } });
    if (!account) throw new NotFoundException('Courier account not found.');
    const owner = account.parentAccountId
      ? await this.repo.findOne({ where: { id: account.parentAccountId, organisationId } })
      : account;
    const provider = owner ? findProvider(owner.provider) : undefined;
    const result = (ok: boolean, live: boolean, message: string): ConnectionTestResult => ({
      ok,
      live,
      message,
      credentialsStatus: ok ? basic.credentialsStatus : 'failed',
      health: account.health,
    });
    if (!basic.ok || !owner) return result(false, false, basic.message);
    if (!LIVE_ADAPTERS[owner.provider])
      return result(
        true,
        false,
        `${provider?.name ?? owner.provider} credentials are complete. Its live connector is being added (Phase 8).`,
      );
    if (this.registry.sandboxMode)
      return result(
        true,
        false,
        `Credentials are complete. Sandbox mode is on (COURIER_SANDBOX), so no live call was made.`,
      );

    const adapter = await this.registry.forAccount(account);
    try {
      await adapter.track(account, [PROBE_AWB]);
      await this.repo.update(
        { id: owner.id },
        { credentialsStatus: 'ok', lastTestedAt: new Date(), lastTestError: null },
      );
      return result(true, true, `Connected to ${provider?.name ?? owner.provider}.`);
    } catch (error) {
      const message =
        error instanceof CourierApiError
          ? error.message
          : `Test failed: ${(error as Error).message}`;
      const badLogin = /credentials/i.test(message);
      await this.repo.update(
        { id: owner.id },
        {
          credentialsStatus: badLogin ? 'failed' : owner.credentialsStatus,
          lastTestedAt: new Date(),
          lastTestError: message.slice(0, 500),
        },
      );
      // A courier that answers "AWB not found" with an error still proved the login works.
      if (!badLogin && error instanceof CourierApiError && !error.retryable)
        return result(
          true,
          true,
          `Connected to ${provider?.name ?? owner.provider} (probe answer: ${message}).`,
        );
      return result(false, true, message);
    }
  }
}

@Controller('courier-accounts')
export class CourierConnectionController {
  constructor(private readonly connection: CourierConnectionService) {}

  /** Live connection test (P8); `POST /courier-accounts/:id/test` stays the completeness check. */
  @Post(':id/test-connection')
  test(
    @OrganisationId() organisationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Actor() actor: ChangeActor,
  ): Promise<ConnectionTestResult> {
    return this.connection.test(organisationId, id, actor);
  }
}
