import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, IsNull, Repository } from 'typeorm';
import { WMS_FLOOR_POLICY, WmsPermission } from '@oms/shared-types';
import { actorFromScopes } from '../access/actor-from-scopes';
import { UserLocationScope } from '../access/entities/user-location-scope.entity';
import { WmsActor } from '../access/wms-actor';
import { WmsError } from '../common/errors/wms-error';
import { FloorDeviceCtx, FloorSessionCtx, FloorSupervisorCtx } from './floor-context';
import { addMinutes, sha256, tokenExpiresAt } from './floor-secrets';

interface DeviceRow {
  id: string;
  organisation_id: string;
  location_id: string;
  station_id: string | null;
  label: string;
  token_rotated_at: Date | null;
  revoked_at: Date | null;
  location_status: string;
}

interface SessionRow {
  id: string;
  user_id: string;
  kind: 'shift' | 'supervisor';
  parent_session_id: string | null;
  permission: string | null;
  expires_at: Date;
  last_activity_at: Date;
  ended_at: Date | null;
}

/**
 * Credential checks for the floor app (task.md §7.9, P6-BE-01/02). Device tokens, session
 * tokens and supervisor tokens are opaque; only their SHA-256 is stored and looked up.
 * Every failure is a WmsError with a stable code; nothing here falls back to "allow".
 */
@Injectable()
export class FloorAuthService {
  constructor(
    private readonly dataSource: DataSource,
    @InjectRepository(UserLocationScope) private readonly scopes: Repository<UserLocationScope>,
  ) {}

  /**
   * Unknown → 401, revoked → 403, older than 90 days → 401, warehouse closed → 403.
   * The token replaced by the last rotation is still accepted inside its grace window, so a
   * device that lost the rotation response is not locked out; the first request with the new
   * token retires the old one for good.
   */
  async authenticateDevice(token: string, now = new Date()): Promise<FloorDeviceCtx> {
    const hash = sha256(token);
    const [row] = (await this.dataSource.query(
      `SELECT d.id, d.organisation_id, d.location_id, d.station_id, d.label, d.token_rotated_at,
              d.revoked_at, l.status AS location_status,
              (d.device_token_hash = $1) AS matched_current,
              (d.previous_token_hash IS NOT NULL) AS has_previous
         FROM wms.floor_devices d JOIN wms.locations l ON l.id = d.location_id
        WHERE d.device_token_hash = $1
           OR (d.previous_token_hash = $1 AND d.previous_token_expires_at > $2)`,
      [hash, now],
    )) as (DeviceRow & { matched_current: boolean; has_previous: boolean })[];
    if (!row) throw new WmsError('DEVICE_UNKNOWN', 'Device token is not recognised');
    if (row.revoked_at) throw new WmsError('DEVICE_REVOKED', `Device ${row.label} was revoked`);
    if (!row.token_rotated_at)
      throw new WmsError('DEVICE_UNKNOWN', 'Device token is not recognised');
    const expiresAt = tokenExpiresAt(new Date(row.token_rotated_at));
    if (expiresAt <= now)
      throw new WmsError(
        'DEVICE_TOKEN_EXPIRED',
        `Device ${row.label} token expired on ${expiresAt.toISOString()}; register it again`,
      );
    if (row.location_status !== 'active')
      throw new WmsError('DEVICE_REVOKED', `Warehouse for device ${row.label} is closed`);
    // Using the new token retires the old one. The hash guard keeps a concurrent rotation's
    // fresh "previous" token intact.
    await this.dataSource.query(
      `UPDATE wms.floor_devices
          SET last_seen_at = $2,
              previous_token_hash = CASE WHEN $3 AND device_token_hash = $4 THEN NULL ELSE previous_token_hash END,
              previous_token_expires_at = CASE WHEN $3 AND device_token_hash = $4 THEN NULL ELSE previous_token_expires_at END
        WHERE id = $1`,
      [row.id, now, row.matched_current && row.has_previous, hash],
    );
    return {
      deviceId: row.id,
      organisationId: row.organisation_id,
      locationId: row.location_id,
      stationId: row.station_id,
      label: row.label,
      tokenExpiresAt: expiresAt,
      presentedTokenHash: hash,
    };
  }

  /**
   * A shift session must belong to this device, be open, inside its 8 h and — unless
   * `allowIdle` — used within the last 10 min. The user's access to the device's warehouse is
   * re-read on every request, so a deactivated scope takes effect immediately.
   */
  async authenticateSession(
    device: FloorDeviceCtx,
    token: string,
    options: { allowIdle: boolean },
    now = new Date(),
  ): Promise<FloorSessionCtx> {
    const session = await this.findSession(device, token, 'shift');
    if (session.ended_at || new Date(session.expires_at) <= now)
      throw new WmsError('SESSION_INVALID', 'Shift session has ended; sign in again');
    const idleSince = addMinutes(
      new Date(session.last_activity_at),
      WMS_FLOOR_POLICY.idleLockMinutes,
    );
    if (!options.allowIdle && idleSince <= now)
      throw new WmsError('SESSION_IDLE_LOCKED', 'Screen locked after inactivity; enter your PIN');

    const actor = await this.floorActor(device, session.user_id);
    if (!options.allowIdle)
      await this.dataSource.query(
        `UPDATE wms.floor_sessions SET last_activity_at = $2 WHERE id = $1`,
        [session.id, now],
      );
    return {
      sessionId: session.id,
      userId: session.user_id,
      expiresAt: new Date(session.expires_at),
      actor,
    };
  }

  /** A supervisor token must be a child of the caller's session, open, unexpired, for `permission`. */
  async authenticateSupervisor(
    device: FloorDeviceCtx,
    shift: FloorSessionCtx,
    token: string,
    permission: WmsPermission,
    now = new Date(),
  ): Promise<FloorSupervisorCtx> {
    const row = await this.findSession(device, token, 'supervisor');
    if (row.parent_session_id !== shift.sessionId)
      throw new WmsError('SESSION_INVALID', 'Supervisor override belongs to another session');
    if (row.ended_at || new Date(row.expires_at) <= now)
      throw new WmsError('SESSION_INVALID', 'Supervisor override has expired');
    if (row.permission !== permission)
      throw new WmsError('SESSION_INVALID', `Supervisor override is not for ${permission}`);
    // The supervisor must still hold the permission at this warehouse.
    const supervisor = await this.floorActor(device, row.user_id);
    if (!supervisor.permissions.includes(permission))
      throw new WmsError('SESSION_INVALID', `Supervisor no longer has ${permission}`);
    return {
      sessionId: row.id,
      supervisorUserId: row.user_id,
      permission,
      expiresAt: new Date(row.expires_at),
    };
  }

  /**
   * The user's actor at the device's warehouse: active scope rows for that warehouse or for
   * all locations. `locationIds` is pinned to the device's warehouse so a floor session can
   * never act on another location (spec §14). A PIN lockout blocks PIN entry only (see
   * FloorSessionService), not sessions already opened, so wrong PINs typed elsewhere can't
   * sign a working user out.
   */
  async floorActor(device: FloorDeviceCtx, userId: string): Promise<WmsActor> {
    const rows = await this.scopesAtDevice(device, { userId });
    const actor = actorFromScopes(rows);
    if (!actor)
      throw new WmsError('SESSION_INVALID', 'You no longer have access to this warehouse');
    return { ...actor, locationIds: [device.locationId] };
  }

  /**
   * Active scope rows (with PIN hash) for a user at the device's warehouse, or for all
   * locations except the floor role (see usableAtDevice).
   */
  async scopesAtDevice(
    device: FloorDeviceCtx,
    who: { userId: string } | { employeeCode: string },
  ): Promise<UserLocationScope[]> {
    const base = {
      organisationId: device.organisationId,
      isActive: true,
      ...('userId' in who ? { userId: who.userId } : { employeeCode: who.employeeCode }),
    };
    const rows = await this.scopes
      .createQueryBuilder('s')
      .addSelect('s.pinHash')
      .where([
        { ...base, locationId: device.locationId },
        { ...base, locationId: IsNull() },
      ])
      .getMany();
    return usableAtDevice(rows, device.locationId);
  }

  private async findSession(
    device: FloorDeviceCtx,
    token: string,
    kind: 'shift' | 'supervisor',
  ): Promise<SessionRow> {
    const [row] = (await this.dataSource.query(
      `SELECT id, user_id, kind, parent_session_id, permission, expires_at, last_activity_at, ended_at
         FROM wms.floor_sessions
        WHERE token_hash = $1 AND device_id = $2 AND organisation_id = $3 AND kind = $4`,
      [sha256(token), device.deviceId, device.organisationId, kind],
    )) as SessionRow[];
    if (!row)
      throw new WmsError(
        'SESSION_INVALID',
        kind === 'shift' ? 'Not signed in on this device' : 'Supervisor override not recognised',
      );
    return row;
  }
}

/**
 * Scope rows that grant access on a device in `locationId`: rows for that warehouse, plus
 * all-location rows for every role except `floor`. The floor role counts only at its one
 * assigned warehouse (spec: a floor user has exactly one location); other roles held at other
 * warehouses are not loaded here and never block sign-in where the person is assigned.
 */
export function usableAtDevice(rows: UserLocationScope[], locationId: string): UserLocationScope[] {
  return rows.filter(
    (r) => r.locationId === locationId || (r.locationId === null && r.roleCode !== 'floor'),
  );
}
