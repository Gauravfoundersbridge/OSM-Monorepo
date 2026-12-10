import { Controller, Get, HttpCode, Post } from '@nestjs/common';
import { AccessService } from '../access/access.service';
import { WmsActor } from '../access/wms-actor';
import {
  CurrentActor,
  PublicInDev,
  RequirePermission,
} from '../common/decorators/access.decorators';
import { OrganisationId } from '../common/decorators/organisation-id.decorator';
import { SystemService, SystemStatus } from './system.service';

@Controller('wms')
export class SystemController {
  constructor(
    private readonly system: SystemService,
    private readonly access: AccessService,
  ) {}

  /** Demo users for the web app's dev user switcher. Only while AUTH_DISABLED=true. */
  @Get('dev/users')
  @PublicInDev()
  async devUsers(@OrganisationId() organisationId: string): Promise<Record<string, unknown>[]> {
    const users = await this.access.listUsers(organisationId);
    return users.map((user) => ({
      employeeCode: user.employeeCode,
      displayName: user.displayName,
      roleCode: user.roleCode,
      locationId: user.locationId,
    }));
  }

  @Get('me')
  @RequirePermission('wms.read')
  me(@CurrentActor() actor: WmsActor): WmsActor {
    return actor;
  }

  @Get('system/status')
  @RequirePermission('wms.read')
  status(@OrganisationId() organisationId: string): Promise<SystemStatus> {
    return this.system.status(organisationId);
  }

  @Post('system/ping-event')
  @HttpCode(202)
  @RequirePermission('wms.setup.manage')
  pingEvent(@CurrentActor() actor: WmsActor): Promise<{ eventId: string }> {
    return this.system.pingEvent(actor);
  }
}
