import { Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { WMS_FLOOR_POLICY, WmsDeviceStatus } from '@oms/shared-types';
import { AuditService } from '../../audit/audit.service';
import { WmsError } from '../../common/errors/wms-error';
import {
  assertLocationInScope,
  assertVersion,
  Ctx,
  rethrowUnique,
} from '../../common/request-context';
import { updatedRows } from '../../inbound/inbound-support';
import { OutboxService } from '../../outbox/outbox.service';
import { WarehousesService } from '../../setup/warehouses/warehouses.service';
import { FloorDevice } from '../entities/floor-device.entity';
import { Station } from '../entities/station.entity';
import { FloorDeviceCtx } from '../floor-context';
import { FLOOR_RATE_LIMITS, FloorRateLimiter } from '../floor-rate-limiter';
import {
  addMinutes,
  newRegistrationCode,
  ROTATION_GRACE_MINUTES,
  newToken,
  normaliseRegistrationCode,
  sha256,
  tokenExpiresAt,
} from '../floor-secrets';
import {
  CreateDeviceDto,
  ListDevicesQuery,
  RegisterDeviceDto,
  RevokeDeviceDto,
  UpdateDeviceDto,
} from './devices.dto';

interface RegisteredRow {
  id: string;
  organisationId: string;
  locationId: string;
  stationId: string | null;
  label: string;
}

export interface RegistrationTicket {
  deviceId: string;
  label: string;
  /** Shown once. Only its hash is stored. */
  registrationCode: string;
  registrationExpiresAt: string;
  /** What the QR on the Devices screen encodes; the floor app posts the code back. */
  qrPayload: string;
}

export interface DeviceHealth {
  id: string;
  locationId: string;
  label: string;
  stationId: string | null;
  stationCode: string | null;
  status: WmsDeviceStatus;
  os: string | null;
  model: string | null;
  appVersion: string | null;
  batteryPct: number | null;
  pendingEvents: number;
  lastSeenAt: string | null;
  lastSyncAt: string | null;
  lastUserName: string | null;
  tokenExpiresAt: string | null;
  registrationExpiresAt: string | null;
  trusted: boolean;
  isCertified: boolean;
  revokedAt: string | null;
  revokeReason: string | null;
  version: number;
}

/** Derives what the Devices screen shows from one device row. */
export function deviceStatus(
  d: Pick<FloorDevice, 'revokedAt' | 'tokenRotatedAt' | 'lastSeenAt'>,
  now = new Date(),
): WmsDeviceStatus {
  if (d.revokedAt) return 'revoked';
  if (!d.tokenRotatedAt) return 'pending_registration';
  const expires = tokenExpiresAt(new Date(d.tokenRotatedAt));
  if (expires <= now) return 'token_expired';
  if (addMinutes(now, WMS_FLOOR_POLICY.deviceTokenRotateWithinDays * 24 * 60) >= expires)
    return 'token_expiring';
  const offlineAfter = WMS_FLOOR_POLICY.deviceOfflineMinutes;
  return d.lastSeenAt && addMinutes(new Date(d.lastSeenAt), offlineAfter) > now
    ? 'online'
    : 'offline';
}

/**
 * Floor devices (P6-BE-01, task.md §7.9): an admin creates a device and gets a one-time
 * registration code (QR); the handheld redeems it for a device token. Tokens last 90 days and
 * can be rotated by the device or revoked by an admin. Registration and revocation are audited
 * and published (`wms.device.registered` / `wms.device.revoked`).
 */
@Injectable()
export class DevicesService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly warehouses: WarehousesService,
    private readonly limiter: FloorRateLimiter,
  ) {}

  async list(ctx: Ctx, query: ListDevicesQuery): Promise<DeviceHealth[]> {
    assertLocationInScope(ctx, query.location_id);
    const rows: (FloorDevice & { stationCode: string | null; lastUserName: string | null })[] =
      await this.dataSource.query(
        `SELECT d.id, d.location_id AS "locationId", d.label, d.station_id AS "stationId",
                s.code AS "stationCode", d.os, d.model, d.app_version AS "appVersion",
                d.battery_pct AS "batteryPct", d.pending_events AS "pendingEvents",
                d.last_seen_at AS "lastSeenAt", d.last_sync_at AS "lastSyncAt",
                d.token_rotated_at AS "tokenRotatedAt", d.registration_expires_at AS "registrationExpiresAt",
                d.trusted, d.is_certified AS "isCertified", d.revoked_at AS "revokedAt",
                d.revoke_reason AS "revokeReason", d.version,
                (SELECT u.display_name FROM wms.user_location_scopes u
                  WHERE u.organisation_id = d.organisation_id AND u.user_id = d.last_user_id LIMIT 1)
                  AS "lastUserName"
           FROM wms.floor_devices d LEFT JOIN wms.stations s ON s.id = d.station_id
          WHERE d.organisation_id = $1 AND d.location_id = $2
          ORDER BY d.revoked_at IS NOT NULL, d.label`,
        [ctx.organisationId, query.location_id],
      );
    const now = new Date();
    return rows.map((d) => ({
      id: d.id,
      locationId: d.locationId,
      label: d.label,
      stationId: d.stationId,
      stationCode: d.stationCode,
      status: deviceStatus(d, now),
      os: d.os,
      model: d.model,
      appVersion: d.appVersion,
      batteryPct: d.batteryPct,
      pendingEvents: d.pendingEvents,
      lastSeenAt: iso(d.lastSeenAt),
      lastSyncAt: iso(d.lastSyncAt),
      lastUserName: d.lastUserName,
      tokenExpiresAt: d.tokenRotatedAt
        ? tokenExpiresAt(new Date(d.tokenRotatedAt)).toISOString()
        : null,
      registrationExpiresAt: d.tokenRotatedAt ? null : iso(d.registrationExpiresAt),
      trusted: d.trusted,
      isCertified: d.isCertified,
      revokedAt: iso(d.revokedAt),
      revokeReason: d.revokeReason,
      version: d.version,
    }));
  }

  async create(ctx: Ctx, dto: CreateDeviceDto): Promise<RegistrationTicket> {
    const location = await this.warehouses.requireLocation(ctx, dto.locationId);
    if (location.kind !== 'warehouse')
      throw new UnprocessableEntityException('Floor devices belong to warehouse locations only');
    try {
      return await this.dataSource.transaction(async (m) => {
        if (dto.stationId) await this.requireStation(m, ctx, dto.stationId, dto.locationId);
        const code = newRegistrationCode();
        const expiresAt = addMinutes(new Date(), WMS_FLOOR_POLICY.registrationCodeHours * 60);
        const repo = m.getRepository(FloorDevice);
        const device = await repo.save(
          repo.create({
            organisationId: ctx.organisationId,
            locationId: dto.locationId,
            label: dto.label,
            stationId: dto.stationId ?? null,
            isCertified: dto.isCertified ?? false,
            registrationCodeHash: sha256(code),
            registrationExpiresAt: expiresAt,
            createdBy: ctx.actor.userId,
            updatedBy: ctx.actor.userId,
          }),
        );
        await this.audit.record(m, {
          organisationId: ctx.organisationId,
          locationId: device.locationId,
          action: 'device.created',
          subjectKind: 'floor_device',
          subjectId: device.id,
          actorUserId: ctx.actor.userId,
          after: {
            label: device.label,
            stationId: device.stationId,
            isCertified: device.isCertified,
          },
        });
        return ticket(device, code, expiresAt);
      });
    } catch (error) {
      rethrowUnique(error, `Device ${dto.label}`);
    }
  }

  /** New one-time code (lost QR, re-enrolment after token expiry). The current token stays valid until the code is redeemed. */
  async reissueCode(ctx: Ctx, id: string): Promise<RegistrationTicket> {
    return this.dataSource.transaction(async (m) => {
      const device = await this.lockDevice(m, ctx, id);
      if (device.revokedAt)
        throw new WmsError(
          'DEVICE_REVOKED',
          `Device ${device.label} is revoked; create a new device`,
        );
      const code = newRegistrationCode();
      const expiresAt = addMinutes(new Date(), WMS_FLOOR_POLICY.registrationCodeHours * 60);
      await m.query(
        `UPDATE wms.floor_devices
            SET registration_code_hash = $2, registration_expires_at = $3, updated_by = $4,
                updated_at = now(), version = version + 1
          WHERE id = $1`,
        [id, sha256(code), expiresAt, ctx.actor.userId],
      );
      await this.audit.record(m, {
        organisationId: ctx.organisationId,
        locationId: device.locationId,
        action: 'device.registration_code_issued',
        subjectKind: 'floor_device',
        subjectId: id,
        actorUserId: ctx.actor.userId,
      });
      return ticket(device, code, expiresAt);
    });
  }

  async update(ctx: Ctx, id: string, dto: UpdateDeviceDto): Promise<DeviceHealth> {
    const locationId = await this.dataSource.transaction(async (m) => {
      const device = await this.lockDevice(m, ctx, id);
      assertVersion(device.version, dto.version, `Device ${device.label}`);
      if (device.revokedAt)
        throw new WmsError('DEVICE_REVOKED', `Device ${device.label} is revoked`);
      if (dto.stationId) await this.requireStation(m, ctx, dto.stationId, device.locationId);
      const before = {
        label: device.label,
        stationId: device.stationId,
        trusted: device.trusted,
        isCertified: device.isCertified,
      };
      if (dto.label !== undefined) device.label = dto.label;
      if (dto.stationId !== undefined) device.stationId = dto.stationId;
      if (dto.trusted !== undefined) device.trusted = dto.trusted;
      if (dto.isCertified !== undefined) device.isCertified = dto.isCertified;
      device.updatedBy = ctx.actor.userId;
      try {
        await m.getRepository(FloorDevice).save(device);
      } catch (error) {
        rethrowUnique(error, `Device ${device.label}`);
      }
      await this.audit.record(m, {
        organisationId: ctx.organisationId,
        locationId: device.locationId,
        action: 'device.updated',
        subjectKind: 'floor_device',
        subjectId: id,
        actorUserId: ctx.actor.userId,
        before,
        after: {
          label: device.label,
          stationId: device.stationId,
          trusted: device.trusted,
          isCertified: device.isCertified,
        },
      });
      return device.locationId;
    });
    return this.one(ctx, locationId, id);
  }

  /**
   * Revocation is immediate and final: token and pending code are cleared, open sessions end,
   * open task claims are released so another device can pick the work up.
   */
  async revoke(ctx: Ctx, id: string, dto: RevokeDeviceDto): Promise<DeviceHealth> {
    const locationId = await this.dataSource.transaction(async (m) => {
      const device = await this.lockDevice(m, ctx, id);
      if (device.revokedAt)
        throw new WmsError('INVALID_STATUS', `Device ${device.label} is already revoked`);
      const now = new Date();
      await m.query(
        `UPDATE wms.floor_devices
            SET revoked_at = $2, revoked_by = $3, revoke_reason = $4, device_token_hash = NULL,
                previous_token_hash = NULL, previous_token_expires_at = NULL,
                registration_code_hash = NULL, registration_expires_at = NULL,
                updated_by = $3, updated_at = now(), version = version + 1
          WHERE id = $1`,
        [id, now, ctx.actor.userId, dto.reason],
      );
      await m.query(
        `UPDATE wms.floor_sessions SET ended_at = $2, end_reason = 'device_revoked'
          WHERE device_id = $1 AND ended_at IS NULL`,
        [id, now],
      );
      await m.query(
        `UPDATE wms.floor_task_claims SET released_at = $2, release_reason = 'device_revoked'
          WHERE device_id = $1 AND released_at IS NULL`,
        [id, now],
      );
      await this.audit.record(m, {
        organisationId: ctx.organisationId,
        locationId: device.locationId,
        action: 'device.revoked',
        subjectKind: 'floor_device',
        subjectId: id,
        actorUserId: ctx.actor.userId,
        reason: dto.reason,
      });
      await this.outbox.enqueue(m, {
        organisationId: ctx.organisationId,
        eventType: 'wms.device.revoked',
        aggregateKind: 'floor_device',
        aggregateId: id,
        payload: {
          deviceId: id,
          locationId: device.locationId,
          label: device.label,
          reason: dto.reason,
        },
      });
      return device.locationId;
    });
    return this.one(ctx, locationId, id);
  }

  /**
   * Redeems a one-time registration code (`POST /floor/devices/register`). One atomic UPDATE
   * matches the code hash, checks expiry and revocation, swaps in the new token hash and
   * clears the code, so a code can be used exactly once even under concurrent attempts (the
   * loser re-evaluates the WHERE after the winner commits and matches nothing). Rate limited
   * by client address; every failure gives the same answer.
   */
  async register(dto: RegisterDeviceDto, clientAddress: string, now = new Date()) {
    await this.limiter.hit(FLOOR_RATE_LIMITS.registerByAddress, clientAddress || 'unknown');
    const code = normaliseRegistrationCode(dto.code);
    const token = newToken();
    return this.dataSource.transaction(async (m) => {
      const [row] = updatedRows<RegisteredRow>(
        await m.query(
          `UPDATE wms.floor_devices d
            SET device_token_hash = $2, token_rotated_at = $3, registered_at = $3,
                previous_token_hash = NULL, previous_token_expires_at = NULL,
                registration_code_hash = NULL, registration_expires_at = NULL,
                os = $4, model = $5, app_version = $6, last_seen_at = $3,
                updated_at = now(), version = version + 1
          WHERE d.registration_code_hash = $1 AND d.registration_expires_at > $3
            AND d.revoked_at IS NULL
            AND EXISTS (SELECT 1 FROM wms.locations l WHERE l.id = d.location_id AND l.status = 'active')
          RETURNING d.id, d.organisation_id AS "organisationId", d.location_id AS "locationId",
                    d.station_id AS "stationId", d.label`,
          [
            sha256(code),
            sha256(token),
            now,
            dto.os ?? null,
            dto.model ?? null,
            dto.appVersion ?? null,
          ],
        ),
      );
      if (!row)
        throw new WmsError(
          'REGISTRATION_CODE_INVALID',
          'Registration code is wrong, already used or expired; ask an admin for a new one',
        );
      // A previous token for this device (re-enrolment) is replaced: end its sessions.
      await m.query(
        `UPDATE wms.floor_sessions SET ended_at = $2, end_reason = 're_registered'
          WHERE device_id = $1 AND ended_at IS NULL`,
        [row.id, now],
      );
      await this.audit.record(m, {
        organisationId: row.organisationId,
        locationId: row.locationId,
        action: 'device.registered',
        subjectKind: 'floor_device',
        subjectId: row.id,
        deviceId: row.id,
        after: { os: dto.os ?? null, model: dto.model ?? null, appVersion: dto.appVersion ?? null },
      });
      await this.outbox.enqueue(m, {
        organisationId: row.organisationId,
        eventType: 'wms.device.registered',
        aggregateKind: 'floor_device',
        aggregateId: row.id,
        payload: { deviceId: row.id, locationId: row.locationId, label: row.label },
      });
      return {
        deviceId: row.id,
        label: row.label,
        locationId: row.locationId,
        stationId: row.stationId,
        deviceToken: token,
        tokenExpiresAt: tokenExpiresAt(now).toISOString(),
        policy: WMS_FLOOR_POLICY,
      };
    });
  }

  /**
   * The device swaps its token for a fresh 90-day one. The token it presented stays valid for
   * ROTATION_GRACE_MINUTES or until the new token is first used, in case this response is
   * lost. The UPDATE re-checks, under the row lock, that the presented token is still one of
   * the device's tokens and that the device isn't revoked, so a rotation racing a revoke or
   * another rotation can't resurrect or strand a token.
   */
  async rotateToken(device: FloorDeviceCtx, now = new Date()) {
    const token = newToken();
    return this.dataSource.transaction(async (m) => {
      const rotated = updatedRows<{ id: string }>(
        await m.query(
          `UPDATE wms.floor_devices
              SET device_token_hash = $2, token_rotated_at = $3,
                  previous_token_hash = $4, previous_token_expires_at = $5,
                  updated_at = now(), version = version + 1
            WHERE id = $1 AND revoked_at IS NULL
              AND (device_token_hash = $4 OR (previous_token_hash = $4 AND previous_token_expires_at > $3))
            RETURNING id`,
          [
            device.deviceId,
            sha256(token),
            now,
            device.presentedTokenHash,
            addMinutes(now, ROTATION_GRACE_MINUTES),
          ],
        ),
      );
      if (rotated.length !== 1)
        throw new WmsError('DEVICE_UNKNOWN', `Device ${device.label} token is no longer valid`);
      await this.audit.record(m, {
        organisationId: device.organisationId,
        locationId: device.locationId,
        action: 'device.token_rotated',
        subjectKind: 'floor_device',
        subjectId: device.deviceId,
        deviceId: device.deviceId,
      });
      return { deviceToken: token, tokenExpiresAt: tokenExpiresAt(now).toISOString() };
    });
  }

  /** `GET /wms/devices/{id}/status` (spec §11): one device's health. */
  async status(ctx: Ctx, id: string): Promise<DeviceHealth> {
    const [row] = (await this.dataSource.query(
      `SELECT location_id AS "locationId" FROM wms.floor_devices WHERE id = $1 AND organisation_id = $2`,
      [id, ctx.organisationId],
    )) as { locationId: string }[];
    if (!row) throw new NotFoundException(`Device ${id} not found`);
    assertLocationInScope(ctx, row.locationId);
    return this.one(ctx, row.locationId, id);
  }

  private async one(ctx: Ctx, locationId: string, id: string): Promise<DeviceHealth> {
    const found = (await this.list(ctx, { location_id: locationId })).find((d) => d.id === id);
    if (!found) throw new NotFoundException(`Device ${id} not found`);
    return found;
  }

  private async lockDevice(m: EntityManager, ctx: Ctx, id: string): Promise<FloorDevice> {
    const device = await m.getRepository(FloorDevice).findOne({
      where: { id, organisationId: ctx.organisationId },
      lock: { mode: 'pessimistic_write' },
    });
    if (!device) throw new NotFoundException(`Device ${id} not found`);
    assertLocationInScope(ctx, device.locationId);
    return device;
  }

  private async requireStation(
    m: EntityManager,
    ctx: Ctx,
    stationId: string,
    locationId: string,
  ): Promise<Station> {
    const station = await m
      .getRepository(Station)
      .findOne({ where: { id: stationId, organisationId: ctx.organisationId } });
    if (!station) throw new NotFoundException(`Station ${stationId} not found`);
    if (station.locationId !== locationId)
      throw new UnprocessableEntityException('Station belongs to another warehouse');
    return station;
  }
}

function ticket(device: FloorDevice, code: string, expiresAt: Date): RegistrationTicket {
  return {
    deviceId: device.id,
    label: device.label,
    registrationCode: code,
    registrationExpiresAt: expiresAt.toISOString(),
    qrPayload: JSON.stringify({ kind: 'wms-floor-device', code }),
  };
}

function iso(value: Date | string | null | undefined): string | null {
  return value ? new Date(value).toISOString() : null;
}
