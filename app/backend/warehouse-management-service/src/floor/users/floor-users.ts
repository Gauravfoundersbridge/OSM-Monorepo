import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Injectable,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UnprocessableEntityException,
} from '@nestjs/common';
import { IsUUID, Matches } from 'class-validator';
import { DataSource } from 'typeorm';
import { WMS_FLOOR_POLICY } from '@oms/shared-types';
import { AuditService } from '../../audit/audit.service';
import { RequirePermission } from '../../common/decorators/access.decorators';
import { RequestCtx } from '../../common/decorators/ctx.decorator';
import { assertLocationInScope, Ctx } from '../../common/request-context';
import { hashPin, isValidPinFormat } from '../floor-secrets';

export class ListFloorUsersQuery {
  @IsUUID() location_id!: string;
}

export class SetPinDto {
  @Matches(/^\d{4,6}$/, { message: 'pin must be 4-6 digits' }) pin!: string;
}

/** Rejects PINs anyone would guess first: one repeated digit or a straight run (1234, 9876). */
export function isWeakPin(pin: string): boolean {
  if (/^(\d)\1+$/.test(pin)) return true;
  const steps = [...pin].slice(1).map((d, i) => Number(d) - Number(pin[i]));
  return steps.every((s) => s === 1) || steps.every((s) => s === -1);
}

interface FloorUserRow {
  userId: string;
  employeeCode: string;
  displayName: string;
  roles: string[];
  pinSet: boolean;
  pinSetAt: string | null;
  lockedUntil: string | null;
  failedAttempts: number;
}

/**
 * PINs for floor sign-in (P6-BE-02). Admins (or managers, within their own warehouses) set or
 * reset a user's PIN; a reset also clears a lockout. Only the hash is stored. A user whose
 * scope reaches beyond the actor's (another warehouse, or all locations) can't be changed by
 * that actor, so nobody can take over a wider account through its PIN.
 */
@Injectable()
export class FloorUsersService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly audit: AuditService,
  ) {}

  async list(ctx: Ctx, locationId: string): Promise<FloorUserRow[]> {
    assertLocationInScope(ctx, locationId);
    const rows = await this.dataSource.query(
      `SELECT u.user_id AS "userId", min(u.employee_code) AS "employeeCode",
              min(u.display_name) AS "displayName", array_agg(DISTINCT u.role_code) AS roles,
              bool_or(u.pin_hash IS NOT NULL) AS "pinSet", max(u.pin_set_at) AS "pinSetAt",
              max(u.locked_until) FILTER (WHERE u.locked_until > now()) AS "lockedUntil",
              max(u.pin_failed_count)::int AS "failedAttempts"
         FROM wms.user_location_scopes u
        WHERE u.organisation_id = $1 AND u.is_active AND (u.location_id = $2 OR u.location_id IS NULL)
        GROUP BY u.user_id
        ORDER BY min(u.employee_code)`,
      [ctx.organisationId, locationId],
    );
    return rows.map((r: FloorUserRow & { pinSetAt: Date | null; lockedUntil: Date | null }) => ({
      ...r,
      pinSetAt: r.pinSetAt ? new Date(r.pinSetAt).toISOString() : null,
      lockedUntil: r.lockedUntil ? new Date(r.lockedUntil).toISOString() : null,
    }));
  }

  async setPin(
    ctx: Ctx,
    userId: string,
    dto: SetPinDto,
  ): Promise<{ userId: string; pinSetAt: string }> {
    // An admin choosing a PIN is input validation (422), not a failed sign-in (401).
    if (!isValidPinFormat(dto.pin))
      throw new UnprocessableEntityException(
        `PIN must be ${WMS_FLOOR_POLICY.pinMinLength}-${WMS_FLOOR_POLICY.pinMaxLength} digits`,
      );
    if (isWeakPin(dto.pin))
      throw new UnprocessableEntityException(
        'PIN is too easy to guess (repeated or sequential digits)',
      );
    await this.assertCanManage(ctx, userId);
    const hash = await hashPin(dto.pin);
    const now = new Date();
    await this.dataSource.transaction(async (m) => {
      await m.query(
        `UPDATE wms.user_location_scopes
            SET pin_hash = $3, pin_set_at = $4, pin_failed_count = 0, locked_until = NULL,
                updated_by = $5, updated_at = now(), version = version + 1
          WHERE organisation_id = $1 AND user_id = $2`,
        [ctx.organisationId, userId, hash, now, ctx.actor.userId],
      );
      // Existing sessions were opened with the old PIN: end them.
      await m.query(
        `UPDATE wms.floor_sessions SET ended_at = $3, end_reason = 'pin_reset'
          WHERE organisation_id = $1 AND user_id = $2 AND ended_at IS NULL`,
        [ctx.organisationId, userId, now],
      );
      await this.audit.record(m, {
        organisationId: ctx.organisationId,
        action: 'floor.pin_set',
        subjectKind: 'user',
        subjectId: userId,
        actorUserId: ctx.actor.userId,
      });
    });
    return { userId, pinSetAt: now.toISOString() };
  }

  async unlock(ctx: Ctx, userId: string): Promise<{ userId: string; unlocked: boolean }> {
    await this.assertCanManage(ctx, userId);
    await this.dataSource.transaction(async (m) => {
      await m.query(
        `UPDATE wms.user_location_scopes SET pin_failed_count = 0, locked_until = NULL,
                updated_by = $3, updated_at = now(), version = version + 1
          WHERE organisation_id = $1 AND user_id = $2`,
        [ctx.organisationId, userId, ctx.actor.userId],
      );
      await this.audit.record(m, {
        organisationId: ctx.organisationId,
        action: 'floor.pin_unlocked',
        subjectKind: 'user',
        subjectId: userId,
        actorUserId: ctx.actor.userId,
      });
    });
    return { userId, unlocked: true };
  }

  private async assertCanManage(ctx: Ctx, userId: string): Promise<void> {
    const rows: { location_id: string | null }[] = await this.dataSource.query(
      `SELECT location_id FROM wms.user_location_scopes WHERE organisation_id = $1 AND user_id = $2`,
      [ctx.organisationId, userId],
    );
    if (rows.length === 0) throw new NotFoundException(`User ${userId} not found`);
    const mine = ctx.actor.locationIds;
    if (mine === null) return;
    for (const row of rows)
      if (row.location_id === null || !mine.includes(row.location_id))
        throw new ForbiddenException('This user works beyond your locations; ask an admin');
  }
}

@Controller('wms/floor-users')
export class FloorUsersController {
  constructor(private readonly users: FloorUsersService) {}

  @Get()
  @RequirePermission('wms.setup.manage')
  list(@RequestCtx() ctx: Ctx, @Query() query: ListFloorUsersQuery) {
    return this.users.list(ctx, query.location_id);
  }

  @Post(':userId/pin')
  @RequirePermission('wms.setup.manage')
  setPin(
    @RequestCtx() ctx: Ctx,
    @Param('userId', ParseUUIDPipe) userId: string,
    @Body() dto: SetPinDto,
  ) {
    return this.users.setPin(ctx, userId, dto);
  }

  @Post(':userId/unlock')
  @RequirePermission('wms.setup.manage')
  unlock(@RequestCtx() ctx: Ctx, @Param('userId', ParseUUIDPipe) userId: string) {
    return this.users.unlock(ctx, userId);
  }
}
