import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { WMS_FLOOR_POLICY, WmsPermission } from '@oms/shared-types';
import { UserLocationScope } from '../../access/entities/user-location-scope.entity';
import { AuditService } from '../../audit/audit.service';
import { WmsError } from '../../common/errors/wms-error';
import { updatedRows } from '../../inbound/inbound-support';
import { FloorAuthService } from '../floor-auth.service';
import { FloorDeviceCtx, FloorSessionCtx } from '../floor-context';
import { FLOOR_RATE_LIMITS, FloorRateLimiter } from '../floor-rate-limiter';
import { addMinutes, hashPin, newToken, sha256, verifyPin } from '../floor-secrets';
import { FloorLoginDto, FloorUnlockDto, SupervisorPinDto } from './floor-session.dto';

/**
 * The one answer for every PIN failure — unknown employee code, code shared by two users, no
 * PIN set, locked out, no access to this warehouse, wrong PIN — so responses can't be used to
 * discover employee codes or lock state. Admins see lock state on the Floor users screen.
 */
export const PIN_FAILURE = 'Employee code or PIN is wrong';

/**
 * Floor sign-in (P6-BE-02, task.md §7.9): device token + employee code + 4–6 digit PIN opens an
 * 8-hour shift session bound to the device; 10 idle minutes lock it until the PIN is entered
 * again; 5 wrong PINs lock PIN entry for 30 minutes (or until an admin resets the PIN). A
 * supervisor override is a separate 5-minute token for one permission, audited under the
 * supervisor. All PIN entry points are rate limited per device and per client address.
 */
@Injectable()
export class FloorSessionService {
  /** Verified against when there is no real hash, so failures take the same time. */
  private dummyHash: Promise<string> | null = null;

  constructor(
    private readonly dataSource: DataSource,
    private readonly floorAuth: FloorAuthService,
    private readonly audit: AuditService,
    private readonly limiter: FloorRateLimiter,
  ) {}

  async login(device: FloorDeviceCtx, dto: FloorLoginDto, clientAddress: string, now = new Date()) {
    await this.limitPinEntry(device, clientAddress);
    const rows = await this.floorAuth.scopesAtDevice(device, { employeeCode: dto.employeeCode });
    const userId = await this.verifyUserPin(device, rows, dto.pin, now);
    const actor = await this.floorAuth.floorActor(device, userId);

    const token = newToken();
    const expiresAt = addMinutes(now, WMS_FLOOR_POLICY.shiftHours * 60);
    const sessionId = await this.dataSource.transaction(async (m) => {
      // Serialise sign-ins on this device and re-check revocation inside the transaction.
      const [locked] = (await m.query(
        `SELECT revoked_at FROM wms.floor_devices WHERE id = $1 FOR UPDATE`,
        [device.deviceId],
      )) as { revoked_at: Date | null }[];
      if (!locked || locked.revoked_at)
        throw new WmsError('DEVICE_REVOKED', `Device ${device.label} was revoked`);
      // One user per device: signing in ends whoever was signed in (quick user switch).
      await m.query(
        `UPDATE wms.floor_sessions SET ended_at = $2, end_reason = 'user_switch'
          WHERE device_id = $1 AND ended_at IS NULL`,
        [device.deviceId, now],
      );
      const [created] = (await m.query(
        `INSERT INTO wms.floor_sessions
           (organisation_id, location_id, device_id, user_id, kind, token_hash, issued_at, expires_at, last_activity_at)
         VALUES ($1, $2, $3, $4, 'shift', $5, $6, $7, $6) RETURNING id`,
        [
          device.organisationId,
          device.locationId,
          device.deviceId,
          actor.userId,
          sha256(token),
          now,
          expiresAt,
        ],
      )) as { id: string }[];
      await m.query(`UPDATE wms.floor_devices SET last_user_id = $2 WHERE id = $1`, [
        device.deviceId,
        actor.userId,
      ]);
      await this.audit.record(m, {
        organisationId: device.organisationId,
        locationId: device.locationId,
        action: 'floor.login',
        subjectKind: 'floor_session',
        subjectId: created.id,
        actorUserId: actor.userId,
        deviceId: device.deviceId,
      });
      return created.id;
    });

    return {
      sessionId,
      sessionToken: token,
      expiresAt: expiresAt.toISOString(),
      idleLockMinutes: WMS_FLOOR_POLICY.idleLockMinutes,
      user: {
        userId: actor.userId,
        employeeCode: actor.employeeCode,
        displayName: actor.displayName,
        roles: actor.roles,
        permissions: actor.permissions,
      },
      device: { deviceId: device.deviceId, label: device.label, stationId: device.stationId },
      locationId: device.locationId,
    };
  }

  /** Re-opens an idle-locked session with the same user's PIN. */
  async unlock(
    device: FloorDeviceCtx,
    session: FloorSessionCtx,
    dto: FloorUnlockDto,
    clientAddress: string,
    now = new Date(),
  ) {
    await this.limitPinEntry(device, clientAddress);
    const rows = await this.floorAuth.scopesAtDevice(device, { userId: session.userId });
    await this.verifyUserPin(device, rows, dto.pin, now);
    const reopened = updatedRows<{ id: string }>(
      await this.dataSource.query(
        `UPDATE wms.floor_sessions SET last_activity_at = $2
          WHERE id = $1 AND ended_at IS NULL AND expires_at > $2 RETURNING id`,
        [session.sessionId, now],
      ),
    );
    if (reopened.length !== 1)
      throw new WmsError('SESSION_INVALID', 'Shift session has ended; sign in again');
    return { sessionId: session.sessionId, expiresAt: session.expiresAt.toISOString() };
  }

  async logout(device: FloorDeviceCtx, session: FloorSessionCtx, now = new Date()) {
    await this.dataSource.transaction(async (m) => {
      await m.query(
        `UPDATE wms.floor_sessions SET ended_at = $2, end_reason = 'logout'
          WHERE (id = $1 OR parent_session_id = $1) AND ended_at IS NULL`,
        [session.sessionId, now],
      );
      await this.audit.record(m, {
        organisationId: device.organisationId,
        locationId: device.locationId,
        action: 'floor.logout',
        subjectKind: 'floor_session',
        subjectId: session.sessionId,
        actorUserId: session.userId,
        deviceId: device.deviceId,
      });
    });
    return { ended: true };
  }

  /**
   * A different user with `wms.devices.supervisor_override` and the requested permission at
   * this warehouse enters their PIN on the floor user's device; the token is valid for 5
   * minutes, only with this shift session, and only for that one permission. Audited with the
   * supervisor as the actor (spec §14).
   */
  async supervisorPin(
    device: FloorDeviceCtx,
    session: FloorSessionCtx,
    dto: SupervisorPinDto,
    clientAddress: string,
    now = new Date(),
  ) {
    await this.limitPinEntry(device, clientAddress);
    const rows = await this.floorAuth.scopesAtDevice(device, { employeeCode: dto.employeeCode });
    const supervisorId = await this.verifyUserPin(device, rows, dto.pin, now);
    const supervisor = await this.floorAuth.floorActor(device, supervisorId);
    // The PIN is proven from here on, so specific refusals no longer leak anything.
    if (supervisor.userId === session.userId)
      throw new WmsError('SELF_APPROVAL', 'A supervisor override must come from another person');
    const permission = dto.permission as WmsPermission;
    for (const needed of ['wms.devices.supervisor_override', permission] as WmsPermission[])
      if (!supervisor.permissions.includes(needed))
        throw new WmsError(
          'APPROVAL_LIMIT_EXCEEDED',
          `${supervisor.displayName} does not have ${needed}`,
        );

    const token = newToken();
    const expiresAt = addMinutes(now, WMS_FLOOR_POLICY.supervisorOverrideMinutes);
    const overrideId = await this.dataSource.transaction(async (m) => {
      const [row] = (await m.query(
        `INSERT INTO wms.floor_sessions
           (organisation_id, location_id, device_id, user_id, kind, parent_session_id, permission,
            token_hash, issued_at, expires_at, last_activity_at)
         VALUES ($1, $2, $3, $4, 'supervisor', $5, $6, $7, $8, $9, $8) RETURNING id`,
        [
          device.organisationId,
          device.locationId,
          device.deviceId,
          supervisor.userId,
          session.sessionId,
          permission,
          sha256(token),
          now,
          expiresAt,
        ],
      )) as { id: string }[];
      await this.audit.record(m, {
        organisationId: device.organisationId,
        locationId: device.locationId,
        action: 'floor.supervisor_override_issued',
        subjectKind: 'floor_session',
        subjectId: row.id,
        actorUserId: supervisor.userId,
        supervisorUserId: supervisor.userId,
        deviceId: device.deviceId,
        after: { permission, floorUserId: session.userId, expiresAt: expiresAt.toISOString() },
      });
      return row.id;
    });
    return {
      overrideId,
      supervisorToken: token,
      permission,
      supervisorName: supervisor.displayName,
      expiresAt: expiresAt.toISOString(),
    };
  }

  private async limitPinEntry(device: FloorDeviceCtx, clientAddress: string): Promise<void> {
    await this.limiter.hit(FLOOR_RATE_LIMITS.pinByDevice, device.deviceId);
    await this.limiter.hit(FLOOR_RATE_LIMITS.pinByAddress, clientAddress || 'unknown');
  }

  /**
   * Returns the user id when the PIN is right and PIN entry is allowed; otherwise throws the
   * single PIN_FAILURE answer. A scrypt check always runs (against a dummy hash when there is
   * nothing real to check), so failures don't differ in timing either. Only wrong PINs for a
   * real, unlocked user with a PIN count towards the lockout; counting is atomic and outside
   * any business transaction so it persists.
   */
  private async verifyUserPin(
    device: FloorDeviceCtx,
    rows: UserLocationScope[],
    pin: string,
    now: Date,
  ): Promise<string> {
    const userIds = [...new Set(rows.map((r) => r.userId))];
    const userId = userIds.length === 1 ? userIds[0] : null;
    const stored = userId ? (rows.find((r) => r.pinHash)?.pinHash ?? null) : null;
    const locked = rows.some((r) => r.lockedUntil && new Date(r.lockedUntil) > now);
    const pinMatches = await verifyPin(pin, stored ?? (await this.dummy()));

    if (userId && stored && !locked && pinMatches) {
      await this.dataSource.query(
        `UPDATE wms.user_location_scopes SET pin_failed_count = 0, locked_until = NULL
          WHERE organisation_id = $1 AND user_id = $2
            AND (pin_failed_count > 0 OR locked_until IS NOT NULL)`,
        [device.organisationId, userId],
      );
      return userId;
    }
    if (userId && stored && !locked) await this.countFailure(device, userId, now);
    throw new WmsError('PIN_INVALID', PIN_FAILURE);
  }

  private async countFailure(device: FloorDeviceCtx, userId: string, now: Date): Promise<void> {
    const lockUntil = addMinutes(now, WMS_FLOOR_POLICY.pinLockMinutes);
    const updated = updatedRows<{ locked_until: Date | null }>(
      await this.dataSource.query(
        `UPDATE wms.user_location_scopes
            SET pin_failed_count = CASE WHEN pin_failed_count + 1 >= $3 THEN 0 ELSE pin_failed_count + 1 END,
                locked_until = CASE WHEN pin_failed_count + 1 >= $3 THEN $4::timestamptz ELSE locked_until END
          WHERE organisation_id = $1 AND user_id = $2
          RETURNING locked_until`,
        [device.organisationId, userId, WMS_FLOOR_POLICY.pinMaxFailures, lockUntil],
      ),
    );
    if (updated.some((r) => r.locked_until && new Date(r.locked_until) > now))
      await this.audit.record(this.dataSource.manager, {
        organisationId: device.organisationId,
        locationId: device.locationId,
        action: 'floor.pin_locked',
        subjectKind: 'user',
        subjectId: userId,
        deviceId: device.deviceId,
        after: { lockedUntil: lockUntil.toISOString() },
      });
  }

  private dummy(): Promise<string> {
    this.dummyHash ??= hashPin('000000');
    return this.dummyHash;
  }
}
