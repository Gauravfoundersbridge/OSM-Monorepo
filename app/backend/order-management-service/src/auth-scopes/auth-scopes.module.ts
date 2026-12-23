import { Global, Module } from '@nestjs/common';
import { AuthScopesController } from './auth-scopes.controller';
import { PermissionGuard } from './permission.guard';
import { RoleTemplatesService } from './role-templates.service';

/** §14 permissions: role templates, the guard (registered globally in AppModule), scopes helper. */
@Global()
@Module({
  controllers: [AuthScopesController],
  providers: [RoleTemplatesService, PermissionGuard],
  exports: [RoleTemplatesService, PermissionGuard],
})
export class AuthScopesModule {}
