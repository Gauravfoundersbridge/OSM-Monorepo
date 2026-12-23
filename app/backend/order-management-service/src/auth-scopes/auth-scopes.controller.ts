import { Controller, Get } from '@nestjs/common';
import { OrganisationId } from '../common/organisation-id.decorator';
import { DEFAULT_ROLE_TEMPLATES, OMS_PERMISSIONS } from './permissions';
import { permissionMode } from './permission.guard';
import { RequirePermission } from './require-permission.decorator';
import { RoleTemplatesService } from './role-templates.service';

/** Permission catalogue and role templates for the roles screen (Phase 10, §14). */
@Controller('permissions')
export class AuthScopesController {
  constructor(private readonly roles: RoleTemplatesService) {}

  @Get()
  @RequirePermission('oms.settings.read')
  catalogue() {
    return {
      mode: permissionMode(),
      permissions: OMS_PERMISSIONS,
      defaults: DEFAULT_ROLE_TEMPLATES,
    };
  }

  @Get('roles')
  @RequirePermission('oms.settings.read')
  list(@OrganisationId() organisationId: string) {
    return this.roles.list(organisationId);
  }
}
