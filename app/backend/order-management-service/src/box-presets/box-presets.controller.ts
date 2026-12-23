import { PermissionArea } from '../auth-scopes/require-permission.decorator';
import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { OrganisationId } from '../common/organisation-id.decorator';
import {
  CreateBoxPresetDto,
  CreateChannelFeeRuleDto,
  ListFeeRulesQuery,
  UpdateBoxPresetDto,
  UpdateChannelFeeRuleDto,
} from './box-presets.dto';
import { BoxPresetsService } from './box-presets.service';

/** `/v1/box-presets` (§8.8 Packaging). */
@PermissionArea('oms.settings.read', 'oms.settings.manage')
@Controller('box-presets')
export class BoxPresetsController {
  constructor(private readonly service: BoxPresetsService) {}

  @Get()
  list(@OrganisationId() org: string) {
    return this.service.list(org);
  }

  @Post()
  create(@OrganisationId() org: string, @Body() dto: CreateBoxPresetDto) {
    return this.service.create(org, dto);
  }

  @Patch(':id')
  update(
    @OrganisationId() org: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateBoxPresetDto,
  ) {
    return this.service.update(org, id, dto);
  }

  @Delete(':id')
  remove(@OrganisationId() org: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.remove(org, id);
  }
}

/** `/v1/channel-fee-rules`: marketplace fee rules (Recon `FeeRulesQuery` stand-in, §10). */
@PermissionArea('oms.settings.read', 'oms.settings.manage')
@Controller('channel-fee-rules')
export class ChannelFeeRulesController {
  constructor(private readonly service: BoxPresetsService) {}

  @Get()
  list(@OrganisationId() org: string, @Query() query: ListFeeRulesQuery) {
    return this.service.listFeeRules(org, query.channel);
  }

  @Post()
  create(@OrganisationId() org: string, @Body() dto: CreateChannelFeeRuleDto) {
    return this.service.createFeeRule(org, dto);
  }

  @Patch(':id')
  update(
    @OrganisationId() org: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateChannelFeeRuleDto,
  ) {
    return this.service.updateFeeRule(org, id, dto);
  }

  @Delete(':id')
  remove(@OrganisationId() org: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.removeFeeRule(org, id);
  }
}
