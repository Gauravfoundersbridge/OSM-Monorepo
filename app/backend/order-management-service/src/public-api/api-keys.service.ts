import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Repository } from 'typeorm';
import { ApiKey } from './api-key.entity';
import { DEFAULT_API_KEY_SCOPES, displayPrefix, generateApiKey, hashApiKey } from './api-keys';
import { CreateApiKeyDto } from './dto';

export type ApiKeyView = Omit<ApiKey, 'keyHash'>;

/** Brand API keys: the full key is returned once, at creation; only its hash is stored. */
@Injectable()
export class ApiKeysService {
  constructor(@InjectRepository(ApiKey) private readonly keys: Repository<ApiKey>) {}

  list(organisationId: string): Promise<ApiKeyView[]> {
    return this.keys.find({ where: { organisationId }, order: { createdAt: 'DESC' } });
  }

  async create(
    organisationId: string,
    dto: CreateApiKeyDto,
    by: string | null,
  ): Promise<ApiKeyView & { key: string }> {
    const key = generateApiKey();
    const row = await this.keys.save(
      this.keys.create({
        organisationId,
        name: dto.name.trim(),
        prefix: displayPrefix(key),
        keyHash: hashApiKey(key),
        scopes: dto.scopes ?? [...DEFAULT_API_KEY_SCOPES],
        rateLimitPerMin: dto.rateLimitPerMin ?? 120,
        createdBy: by,
      }),
    );
    const { keyHash: _hash, ...view } = row;
    void _hash;
    return { ...view, key };
  }

  async revoke(organisationId: string, id: string): Promise<ApiKeyView> {
    const row = await this.keys.findOne({ where: { id, organisationId } });
    if (!row) throw new NotFoundException('API key not found');
    if (!row.revokedAt) {
      row.revokedAt = new Date();
      await this.keys.update({ id, organisationId }, { revokedAt: row.revokedAt });
    }
    return row;
  }

  /** Active key for a presented secret, or null. Touches `last_used_at` at most once a minute. */
  async resolve(presented: string): Promise<ApiKey | null> {
    if (!presented || presented.length > 200) return null;
    const row = await this.keys.findOne({
      where: { keyHash: hashApiKey(presented), revokedAt: IsNull() },
    });
    if (!row) return null;
    if (!row.lastUsedAt || Date.now() - row.lastUsedAt.getTime() > 60_000)
      await this.keys.update({ id: row.id }, { lastUsedAt: new Date() });
    return row;
  }
}
