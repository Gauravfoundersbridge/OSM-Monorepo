import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { PermissionArea } from '../auth-scopes/require-permission.decorator';
import { OrganisationId } from '../common/organisation-id.decorator';
import { ApiKeysService } from './api-keys.service';
import { CreateApiKeyDto } from './dto';

/** Brand API keys (§11, §14). The full key appears only in the create response. */
@Controller('api-keys')
@PermissionArea('oms.api_keys.manage', 'oms.api_keys.manage')
export class ApiKeysController {
  constructor(private readonly keys: ApiKeysService) {}

  @Get()
  list(@OrganisationId() organisationId: string) {
    return this.keys.list(organisationId);
  }

  @Post()
  create(@OrganisationId() organisationId: string, @Body() dto: CreateApiKeyDto) {
    return this.keys.create(organisationId, dto, null);
  }

  @Delete(':id')
  @HttpCode(200)
  revoke(@OrganisationId() organisationId: string, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.keys.revoke(organisationId, id);
  }
}
