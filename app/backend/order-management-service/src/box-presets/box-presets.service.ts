import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import {
  CreateBoxPresetDto,
  CreateChannelFeeRuleDto,
  UpdateBoxPresetDto,
  UpdateChannelFeeRuleDto,
} from './box-presets.dto';
import { BoxPreset, ChannelFeeRule } from './box-presets.entities';

const UNIQUE_VIOLATION = '23505';

/**
 * Box presets (§8.8 Packaging) and marketplace fee rules (Recon `FeeRulesQuery` stand-in, §10).
 * One default preset per organisation: setting `isDefault` clears the others in the same
 * transaction (a partial unique index backs it up).
 */
@Injectable()
export class BoxPresetsService {
  constructor(
    private readonly dataSource: DataSource,
    @InjectRepository(BoxPreset) private readonly presets: Repository<BoxPreset>,
    @InjectRepository(ChannelFeeRule) private readonly feeRules: Repository<ChannelFeeRule>,
  ) {}

  list(organisationId: string): Promise<BoxPreset[]> {
    return this.presets.find({
      where: { organisationId },
      order: { isDefault: 'DESC', name: 'ASC' },
    });
  }

  async get(organisationId: string, id: string): Promise<BoxPreset> {
    const preset = await this.presets.findOne({ where: { id, organisationId } });
    if (!preset) throw new NotFoundException('Box preset not found.');
    return preset;
  }

  async create(organisationId: string, dto: CreateBoxPresetDto): Promise<BoxPreset> {
    const id = await this.write(organisationId, null, dto);
    return this.get(organisationId, id);
  }

  async update(organisationId: string, id: string, dto: UpdateBoxPresetDto): Promise<BoxPreset> {
    await this.get(organisationId, id);
    await this.write(organisationId, id, dto);
    return this.get(organisationId, id);
  }

  async remove(organisationId: string, id: string): Promise<{ deleted: true }> {
    const result = await this.presets.delete({ id, organisationId });
    if (!result.affected) throw new NotFoundException('Box preset not found.');
    return { deleted: true };
  }

  private async write(
    organisationId: string,
    id: string | null,
    dto: UpdateBoxPresetDto,
  ): Promise<string> {
    try {
      return await this.dataSource.transaction(async (manager) => {
        const repo = manager.getRepository(BoxPreset);
        if (dto.isDefault)
          await repo
            .createQueryBuilder()
            .update()
            .set({ isDefault: false })
            .where('organisation_id = :organisationId AND is_default', { organisationId })
            .execute();
        if (id) {
          await repo.update({ id, organisationId }, dto);
          return id;
        }
        const saved = await repo.save(repo.create({ ...dto, organisationId }));
        return saved.id;
      });
    } catch (error) {
      if ((error as { code?: string }).code === UNIQUE_VIOLATION)
        throw new ConflictException(`A box preset named "${dto.name}" already exists.`);
      throw error;
    }
  }

  listFeeRules(organisationId: string, channel?: string): Promise<ChannelFeeRule[]> {
    return this.feeRules.find({
      where: { organisationId, ...(channel ? { channel } : {}) },
      order: { channel: 'ASC', priority: 'ASC', minPricePaise: 'ASC' },
    });
  }

  async createFeeRule(organisationId: string, dto: CreateChannelFeeRuleDto) {
    const saved = await this.feeRules.save(this.feeRules.create({ ...dto, organisationId }));
    return this.getFeeRule(organisationId, saved.id);
  }

  async updateFeeRule(organisationId: string, id: string, dto: UpdateChannelFeeRuleDto) {
    await this.getFeeRule(organisationId, id);
    await this.feeRules.update({ id, organisationId }, dto);
    return this.getFeeRule(organisationId, id);
  }

  async removeFeeRule(organisationId: string, id: string): Promise<{ deleted: true }> {
    const result = await this.feeRules.delete({ id, organisationId });
    if (!result.affected) throw new NotFoundException('Fee rule not found.');
    return { deleted: true };
  }

  private async getFeeRule(organisationId: string, id: string): Promise<ChannelFeeRule> {
    const rule = await this.feeRules.findOne({ where: { id, organisationId } });
    if (!rule) throw new NotFoundException('Fee rule not found.');
    return rule;
  }
}
