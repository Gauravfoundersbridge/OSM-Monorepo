import { ConflictException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { TrackingPageSettings } from '../shipments/entities/tracking.entity';
import { UpdateTrackingPageSettingsDto } from './dto/tracking-page-settings.dto';

export const DEV_ORGANISATION_ID = '00000000-0000-4000-8000-000000000001';

/**
 * Branded tracking page and customer notification policy per tenant (Build Spec 1 §6.5). The row
 * is created on first read: slug `demo` for the development tenant, otherwise `t-<first 8 of id>`.
 */
@Injectable()
export class TrackingPageSettingsService {
  constructor(
    @InjectRepository(TrackingPageSettings)
    private readonly repo: Repository<TrackingPageSettings>,
  ) {}

  async get(organisationId: string): Promise<TrackingPageSettings> {
    const found = await this.repo.findOne({ where: { organisationId } });
    if (found) return found;
    await this.repo
      .createQueryBuilder()
      .insert()
      .values({
        organisationId,
        slug: organisationId === DEV_ORGANISATION_ID ? 'demo' : `t-${organisationId.slice(0, 8)}`,
        brandName: process.env.BRAND_NAME ?? 'Demo Brand',
        primaryColor: '#2563eb',
        supportEmail: 'support@example.com',
        supportPhone: '+91 80 4000 0000',
      })
      .orIgnore()
      .execute();
    return this.repo.findOneOrFail({ where: { organisationId } });
  }

  async update(
    organisationId: string,
    dto: UpdateTrackingPageSettingsDto,
  ): Promise<TrackingPageSettings> {
    const current = await this.get(organisationId);
    if (dto.slug && dto.slug !== current.slug) {
      const taken = await this.repo.findOne({ where: { slug: dto.slug } });
      if (taken) throw new ConflictException(`The tracking link "${dto.slug}" is already taken.`);
    }
    await this.repo.update({ organisationId }, { ...dto });
    return this.repo.findOneOrFail({ where: { organisationId } });
  }

  findBySlug(slug: string): Promise<TrackingPageSettings | null> {
    return this.repo.findOne({ where: { slug } });
  }
}
