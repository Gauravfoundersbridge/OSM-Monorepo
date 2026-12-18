import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import type { AppConfig } from '../../config/config';
import { CourierAccount } from '../../couriers/courier-account.entity';
import { CredentialsCipher, credentialsBinding } from '../../couriers/credentials-cipher';
import type { CourierAdapter } from './courier-adapter';
import { DbAwbPool } from './awb-pool';
import { CourierHealthService } from './courier-health';
import { LIVE_ADAPTERS } from './live-adapters';
import { SandboxAdapter } from './sandbox.adapter';

/**
 * Picks the adapter for a courier account (Build Spec 1 §13; design note 09). A provider with a
 * live adapter and stored credentials gets it (wrapped with connection-health tracking); an
 * aggregator child uses its parent aggregator's adapter and credentials. Everything else — no
 * live adapter yet, no credentials, or `COURIER_SANDBOX=true` — uses the sandbox.
 */
@Injectable()
export class CourierAdapterRegistry {
  private readonly logger = new Logger(CourierAdapterRegistry.name);

  constructor(
    private readonly config: ConfigService,
    private readonly cipher: CredentialsCipher,
    @InjectRepository(CourierAccount) private readonly accounts: Repository<CourierAccount>,
    private readonly dataSource: DataSource,
    private readonly health: CourierHealthService,
  ) {}

  get sandboxMode(): boolean {
    return this.config.getOrThrow<AppConfig>('app').courierSandbox;
  }

  /** Which account holds the credentials: the aggregator parent for a child, else itself. */
  private async owner(account: CourierAccount): Promise<CourierAccount | null> {
    if (!account.parentAccountId) return account;
    return this.accounts.findOne({
      where: { id: account.parentAccountId, organisationId: account.organisationId },
    });
  }

  isSandbox(account: CourierAccount): boolean {
    if (this.sandboxMode) return true;
    // Children inherit the parent's credentials; the parent check happens in forAccount.
    if (account.parentAccountId) return false;
    return !LIVE_ADAPTERS[account.provider] || account.credentialsStatus === 'missing';
  }

  /**
   * Webhook parsing is local (no courier call), so it always uses the provider's real parser —
   * even in sandbox mode or before credentials exist — and the sandbox parser otherwise.
   */
  parserFor(account: CourierAccount): Pick<CourierAdapter, 'parseWebhook'> {
    const factory = LIVE_ADAPTERS[account.provider];
    if (!factory) return new SandboxAdapter(account.provider);
    const urls = this.config.getOrThrow<AppConfig>('app').courierBaseUrls;
    return factory({
      baseUrl: urls[account.provider] ?? '',
      urls,
      credentials: {},
      account,
      parent: null,
      awbPool: { take: async () => null, add: async () => undefined, free: async () => 0 },
    });
  }

  async forAccount(account: CourierAccount): Promise<CourierAdapter> {
    if (this.isSandbox(account)) return new SandboxAdapter(account.provider);
    const owner = await this.owner(account);
    if (!owner || !LIVE_ADAPTERS[owner.provider] || owner.credentialsStatus === 'missing')
      return new SandboxAdapter(account.provider);
    const row = await this.accounts
      .createQueryBuilder('a')
      .addSelect('a.credentialsEnc')
      .where('a.id = :id AND a.organisation_id = :org', {
        id: owner.id,
        org: owner.organisationId,
      })
      .getOne();
    if (!row?.credentialsEnc) return new SandboxAdapter(account.provider);
    let values: Record<string, string>;
    try {
      values = this.cipher.decrypt(
        row.credentialsEnc,
        credentialsBinding(owner.organisationId, owner.id),
      );
    } catch (error) {
      this.logger.warn(
        `Credentials for courier account ${owner.id} unreadable: ${(error as Error).message}`,
      );
      throw error;
    }
    const urls = this.config.getOrThrow<AppConfig>('app').courierBaseUrls;
    const adapter = LIVE_ADAPTERS[owner.provider]({
      baseUrl: urls[owner.provider] ?? '',
      urls,
      credentials: values,
      account,
      parent: owner.id === account.id ? null : owner,
      awbPool: new DbAwbPool(this.dataSource, owner),
    });
    return this.health.track(adapter, owner);
  }
}
