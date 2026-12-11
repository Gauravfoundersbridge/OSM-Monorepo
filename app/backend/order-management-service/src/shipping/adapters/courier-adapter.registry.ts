import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import type { AppConfig } from '../../config/config';
import { CourierAccount } from '../../couriers/courier-account.entity';
import { CredentialsCipher, credentialsBinding } from '../../couriers/credentials-cipher';
import type { CourierAdapter } from './courier-adapter';
import { DelhiveryAdapter } from './delhivery.adapter';
import { SandboxAdapter } from './sandbox.adapter';

/**
 * Picks the adapter for a courier account (Build Spec 1 §13). Delhivery has a live connector;
 * every other provider uses the sandbox until P8. Accounts without stored credentials, aggregator
 * children, and every account when `COURIER_SANDBOX=true` use the sandbox.
 */
@Injectable()
export class CourierAdapterRegistry {
  private readonly logger = new Logger(CourierAdapterRegistry.name);

  constructor(
    private readonly config: ConfigService,
    private readonly cipher: CredentialsCipher,
    @InjectRepository(CourierAccount) private readonly accounts: Repository<CourierAccount>,
  ) {}

  get sandboxMode(): boolean {
    return this.config.getOrThrow<AppConfig>('app').courierSandbox;
  }

  isSandbox(account: CourierAccount): boolean {
    return (
      this.sandboxMode ||
      account.provider !== 'delhivery' ||
      account.credentialsStatus === 'missing'
    );
  }

  async forAccount(account: CourierAccount): Promise<CourierAdapter> {
    if (this.isSandbox(account)) return new SandboxAdapter(account.provider);
    const row = await this.accounts
      .createQueryBuilder('a')
      .addSelect('a.credentialsEnc')
      .where('a.id = :id AND a.organisation_id = :org', {
        id: account.id,
        org: account.organisationId,
      })
      .getOne();
    if (!row?.credentialsEnc) return new SandboxAdapter(account.provider);
    let values: Record<string, string>;
    try {
      values = this.cipher.decrypt(
        row.credentialsEnc,
        credentialsBinding(account.organisationId, account.id),
      );
    } catch (error) {
      this.logger.warn(
        `Credentials for courier account ${account.id} unreadable: ${(error as Error).message}`,
      );
      throw error;
    }
    return new DelhiveryAdapter(this.config.getOrThrow<AppConfig>('app').delhiveryBaseUrl, {
      apiToken: values.apiToken,
      clientName: values.clientName,
    });
  }
}
