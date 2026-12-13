import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Injectable,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { randomUUID } from 'node:crypto';
import { DataSource, EntityManager } from 'typeorm';
import { WMS_ROLES, WmsRole } from '@oms/shared-types';
import { AuditService } from '../audit/audit.service';
import { RequirePermission } from '../common/decorators/access.decorators';
import { RequestCtx } from '../common/decorators/ctx.decorator';
import { Ctx, rethrowUnique } from '../common/request-context';
import { WmsError } from '../common/errors/wms-error';

// ---------- DTOs ----------
export class AssignmentDto {
  @IsIn(WMS_ROLES) roleCode!: WmsRole;
  /** A warehouse id, or null for "all locations" (never for the floor role). */
  @ValidateIf((_, v) => v !== null) @IsUUID() locationId!: string | null;
}

export class CreateUserDto {
  @Matches(/^[a-z0-9._-]{2,40}$/, {
    message: 'employeeCode must be 2-40 of a-z, 0-9, dot, dash or underscore',
  })
  employeeCode!: string;
  @IsString() @Length(1, 120) displayName!: string;
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => AssignmentDto)
  assignments!: AssignmentDto[];
}

export class UpdateUserDto {
  @IsOptional() @IsString() @Length(1, 120) displayName?: string;
}

export class SetAssignmentActiveDto {
  @IsBoolean() isActive!: boolean;
}

// ---------- rules ----------
/**
 * Which roles each role may hand out (no escalation). Owner grants anything; admin anything but
 * owner; ops head the warehouse roles; a warehouse manager only the floor-level roles at their
 * own warehouses. Proposed, pending founder sign-off with the rest of user admin.
 */
export const GRANTABLE_ROLES: Partial<Record<WmsRole, readonly WmsRole[]>> = {
  owner: WMS_ROLES,
  admin: WMS_ROLES.filter((r) => r !== 'owner'),
  ops_head: ['warehouse_manager', 'supervisor', 'floor', 'qc'],
  warehouse_manager: ['supervisor', 'floor', 'qc'],
};

/**
 * May `actor` hand out `role` at `locationId`? The role must be on the actor's grant ladder,
 * and the location inside the actor's scope ("all locations" only by an all-location actor).
 * The floor role always needs one warehouse (spec, D7).
 */
export function grantRefusal(
  actor: { roles: readonly WmsRole[]; locationIds: string[] | null },
  role: WmsRole,
  locationId: string | null,
): string | null {
  if (!actor.roles.some((r) => GRANTABLE_ROLES[r]?.includes(role)))
    return `Your role cannot grant or remove ${role}`;
  if (role === 'floor' && locationId === null)
    return 'A floor user belongs to exactly one warehouse; choose it';
  if (locationId === null && actor.locationIds !== null)
    return 'Only users with all-location access can grant all-location roles';
  if (locationId !== null && actor.locationIds !== null && !actor.locationIds.includes(locationId))
    return 'That warehouse is outside your scope';
  return null;
}

export interface UserAssignment {
  id: string;
  roleCode: WmsRole;
  locationId: string | null;
  locationCode: string | null;
  isActive: boolean;
}
export interface UserRow {
  userId: string;
  employeeCode: string;
  displayName: string;
  isActive: boolean;
  pinSet: boolean;
  assignments: UserAssignment[];
}

interface ScopeRow {
  id: string;
  user_id: string;
  employee_code: string;
  display_name: string;
  role_code: WmsRole;
  location_id: string | null;
  location_code: string | null;
  is_active: boolean;
  pin_set: boolean;
}

// ---------- service ----------
/**
 * Users and roles (addition beyond Spec 2, which leaves users to Spec 0; pending founder
 * sign-off). A WMS user is the set of their `user_location_scopes` rows: one per role and
 * warehouse. Until the platform user directory exists, the user id is generated here.
 */
@Injectable()
export class UsersService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly audit: AuditService,
  ) {}

  /** Users with at least one assignment the actor can see (inside their scope). */
  async list(ctx: Ctx): Promise<UserRow[]> {
    const rows = (await this.dataSource.query(
      `SELECT s.id, s.user_id, s.employee_code, s.display_name, s.role_code, s.location_id,
              l.code AS location_code, s.is_active, (s.pin_hash IS NOT NULL) AS pin_set
         FROM wms.user_location_scopes s LEFT JOIN wms.locations l ON l.id = s.location_id
        WHERE s.organisation_id = $1
        ORDER BY s.employee_code, s.role_code, l.code NULLS FIRST`,
      [ctx.organisationId],
    )) as ScopeRow[];
    const visible = (r: ScopeRow) =>
      ctx.actor.locationIds === null ||
      (r.location_id !== null && ctx.actor.locationIds.includes(r.location_id));
    return groupUsers(rows.filter(visible));
  }

  async create(ctx: Ctx, dto: CreateUserDto): Promise<UserRow> {
    for (const a of dto.assignments) this.assertCanGrant(ctx, a.roleCode, a.locationId);
    const userId = randomUUID();
    try {
      await this.dataSource.transaction(async (m) => {
        const [taken] = await m.query(
          `SELECT 1 FROM wms.user_location_scopes WHERE organisation_id = $1 AND employee_code = $2 LIMIT 1`,
          [ctx.organisationId, dto.employeeCode],
        );
        if (taken)
          throw new WmsError('DUPLICATE_CODE', `Employee code ${dto.employeeCode} is already used`);
        await this.assertWarehouses(m, ctx, dto.assignments);
        for (const a of dto.assignments)
          await m.query(
            `INSERT INTO wms.user_location_scopes
               (organisation_id, user_id, employee_code, display_name, role_code, location_id, created_by, updated_by)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $7)`,
            [
              ctx.organisationId,
              userId,
              dto.employeeCode,
              dto.displayName.trim(),
              a.roleCode,
              a.locationId,
              ctx.actor.userId,
            ],
          );
        await this.audit.record(m, {
          organisationId: ctx.organisationId,
          action: 'user.created',
          subjectKind: 'user',
          subjectId: userId,
          actorUserId: ctx.actor.userId,
          after: { employeeCode: dto.employeeCode, assignments: dto.assignments },
        });
      });
    } catch (error) {
      rethrowAssignment(error, dto.employeeCode);
    }
    return this.get(ctx, userId);
  }

  async update(ctx: Ctx, userId: string, dto: UpdateUserDto): Promise<UserRow> {
    const user = await this.get(ctx, userId);
    this.assertNotSelf(ctx, userId);
    if (dto.displayName) {
      await this.dataSource.transaction(async (m) => {
        await m.query(
          `UPDATE wms.user_location_scopes SET display_name = $3, updated_by = $4, updated_at = now(), version = version + 1
            WHERE organisation_id = $1 AND user_id = $2`,
          [ctx.organisationId, userId, dto.displayName!.trim(), ctx.actor.userId],
        );
        await this.audit.record(m, {
          organisationId: ctx.organisationId,
          action: 'user.updated',
          subjectKind: 'user',
          subjectId: userId,
          actorUserId: ctx.actor.userId,
          before: { displayName: user.displayName },
          after: { displayName: dto.displayName },
        });
      });
    }
    return this.get(ctx, userId);
  }

  /** Adds a role at a warehouse; the person keeps one PIN, so it is copied onto the new row. */
  async addAssignment(ctx: Ctx, userId: string, dto: AssignmentDto): Promise<UserRow> {
    const user = await this.get(ctx, userId);
    this.assertNotSelf(ctx, userId);
    this.assertCanGrant(ctx, dto.roleCode, dto.locationId);
    try {
      await this.dataSource.transaction(async (m) => {
        await this.assertWarehouses(m, ctx, [dto]);
        await m.query(
          `INSERT INTO wms.user_location_scopes
             (organisation_id, user_id, employee_code, display_name, role_code, location_id,
              pin_hash, pin_set_at, created_by, updated_by)
           SELECT $1, $2, $3, $4, $5, $6,
                  (SELECT pin_hash FROM wms.user_location_scopes WHERE organisation_id = $1 AND user_id = $2 AND pin_hash IS NOT NULL LIMIT 1),
                  (SELECT max(pin_set_at) FROM wms.user_location_scopes WHERE organisation_id = $1 AND user_id = $2),
                  $7, $7`,
          [
            ctx.organisationId,
            userId,
            user.employeeCode,
            user.displayName,
            dto.roleCode,
            dto.locationId,
            ctx.actor.userId,
          ],
        );
        await this.audit.record(m, {
          organisationId: ctx.organisationId,
          locationId: dto.locationId,
          action: 'user.role_granted',
          subjectKind: 'user',
          subjectId: userId,
          actorUserId: ctx.actor.userId,
          after: { roleCode: dto.roleCode, locationId: dto.locationId },
        });
      });
    } catch (error) {
      rethrowAssignment(error, user.employeeCode);
    }
    return this.get(ctx, userId);
  }

  /** Deactivates or reactivates one role assignment (rows are kept for history). */
  async setAssignmentActive(
    ctx: Ctx,
    userId: string,
    assignmentId: string,
    dto: SetAssignmentActiveDto,
  ): Promise<UserRow> {
    const user = await this.get(ctx, userId);
    this.assertNotSelf(ctx, userId);
    const row = user.assignments.find((a) => a.id === assignmentId);
    if (!row) throw new NotFoundException(`Assignment ${assignmentId} not found for this user`);
    // Removing access needs the same right as granting it.
    this.assertCanGrant(ctx, row.roleCode, row.locationId);
    try {
      await this.dataSource.transaction(async (m) => {
        await m.query(
          `UPDATE wms.user_location_scopes SET is_active = $3, updated_by = $4, updated_at = now(), version = version + 1
            WHERE organisation_id = $1 AND id = $2`,
          [ctx.organisationId, assignmentId, dto.isActive, ctx.actor.userId],
        );
        await this.audit.record(m, {
          organisationId: ctx.organisationId,
          locationId: row.locationId,
          action: dto.isActive ? 'user.role_reactivated' : 'user.role_revoked',
          subjectKind: 'user',
          subjectId: userId,
          actorUserId: ctx.actor.userId,
          after: { roleCode: row.roleCode, locationId: row.locationId, isActive: dto.isActive },
        });
      });
    } catch (error) {
      rethrowAssignment(error, user.employeeCode);
    }
    return this.get(ctx, userId);
  }

  async get(ctx: Ctx, userId: string): Promise<UserRow> {
    const user = (await this.list(ctx)).find((u) => u.userId === userId);
    if (!user) throw new NotFoundException(`User ${userId} not found`);
    return user;
  }

  private assertCanGrant(ctx: Ctx, role: WmsRole, locationId: string | null): void {
    const refusal = grantRefusal(ctx.actor, role, locationId);
    if (refusal) throw new ForbiddenException(refusal);
  }

  private assertNotSelf(ctx: Ctx, userId: string): void {
    if (ctx.actor.userId === userId)
      throw new ForbiddenException('You cannot change your own access; ask another admin');
  }

  private async assertWarehouses(
    m: EntityManager,
    ctx: Ctx,
    assignments: AssignmentDto[],
  ): Promise<void> {
    const ids = [...new Set(assignments.map((a) => a.locationId).filter((x): x is string => !!x))];
    if (!ids.length) return;
    const found = (await m.query(
      `SELECT id FROM wms.locations WHERE organisation_id = $1 AND id = ANY($2) AND kind = 'warehouse'`,
      [ctx.organisationId, ids],
    )) as { id: string }[];
    if (found.length !== ids.length)
      throw new UnprocessableEntityException('Roles can only be granted at warehouses');
  }
}

function groupUsers(rows: ScopeRow[]): UserRow[] {
  const users = new Map<string, UserRow>();
  for (const r of rows) {
    const user = users.get(r.user_id) ?? {
      userId: r.user_id,
      employeeCode: r.employee_code,
      displayName: r.display_name,
      isActive: false,
      pinSet: false,
      assignments: [],
    };
    user.isActive ||= r.is_active;
    user.pinSet ||= r.pin_set;
    user.assignments.push({
      id: r.id,
      roleCode: r.role_code,
      locationId: r.location_id,
      locationCode: r.location_code,
      isActive: r.is_active,
    });
    users.set(r.user_id, user);
  }
  return [...users.values()];
}

/** Friendly messages for the scope table's unique rules. */
function rethrowAssignment(error: unknown, employeeCode: string): never {
  const e = error as { code?: string; constraint?: string };
  if (e?.code === '23505' && e.constraint === 'uq_wms_user_location_scopes_one_floor')
    throw new WmsError(
      'DUPLICATE_CODE',
      `${employeeCode} is already an active floor user at another warehouse`,
    );
  if (e?.code === '23505' && e.constraint === 'uq_wms_uls_user_location_role')
    throw new WmsError('DUPLICATE_CODE', `${employeeCode} already has that role at that warehouse`);
  rethrowUnique(error, `User ${employeeCode}`);
}

// ---------- controller ----------
@Controller('wms/users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get()
  @RequirePermission('wms.setup.manage')
  list(@RequestCtx() ctx: Ctx) {
    return this.users.list(ctx);
  }

  @Get(':userId')
  @RequirePermission('wms.setup.manage')
  get(@RequestCtx() ctx: Ctx, @Param('userId', ParseUUIDPipe) userId: string) {
    return this.users.get(ctx, userId);
  }

  @Post()
  @RequirePermission('wms.setup.manage')
  create(@RequestCtx() ctx: Ctx, @Body() dto: CreateUserDto) {
    return this.users.create(ctx, dto);
  }

  @Patch(':userId')
  @RequirePermission('wms.setup.manage')
  update(
    @RequestCtx() ctx: Ctx,
    @Param('userId', ParseUUIDPipe) userId: string,
    @Body() dto: UpdateUserDto,
  ) {
    return this.users.update(ctx, userId, dto);
  }

  @Post(':userId/assignments')
  @RequirePermission('wms.setup.manage')
  addAssignment(
    @RequestCtx() ctx: Ctx,
    @Param('userId', ParseUUIDPipe) userId: string,
    @Body() dto: AssignmentDto,
  ) {
    return this.users.addAssignment(ctx, userId, dto);
  }

  @Patch(':userId/assignments/:assignmentId')
  @RequirePermission('wms.setup.manage')
  setAssignmentActive(
    @RequestCtx() ctx: Ctx,
    @Param('userId', ParseUUIDPipe) userId: string,
    @Param('assignmentId', ParseUUIDPipe) assignmentId: string,
    @Body() dto: SetAssignmentActiveDto,
  ) {
    return this.users.setAssignmentActive(ctx, userId, assignmentId, dto);
  }
}
