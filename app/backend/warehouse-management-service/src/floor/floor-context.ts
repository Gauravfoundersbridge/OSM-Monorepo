import { WmsActor } from '../access/wms-actor';

/** The authenticated handheld making a `/floor` request (device token verified). */
export interface FloorDeviceCtx {
  deviceId: string;
  organisationId: string;
  locationId: string;
  stationId: string | null;
  label: string;
  tokenExpiresAt: Date;
  /** SHA-256 of the token this request presented (current, or previous inside the grace window). */
  presentedTokenHash: string;
}

/** A live shift session: device + user who signed in on it with their PIN. */
export interface FloorSessionCtx {
  sessionId: string;
  userId: string;
  expiresAt: Date;
  /** The user's actor, pinned to the device's warehouse whatever their wider scope. */
  actor: WmsActor;
}

/** A supervisor override token presented alongside a shift session. */
export interface FloorSupervisorCtx {
  sessionId: string;
  supervisorUserId: string;
  permission: string;
  expiresAt: Date;
}

declare module 'express-serve-static-core' {
  interface Request {
    floorDevice?: FloorDeviceCtx;
    floorSession?: FloorSessionCtx;
    floorSupervisor?: FloorSupervisorCtx;
  }
}
