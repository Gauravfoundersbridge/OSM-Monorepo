import { warehouseBaseUrl } from '../../warehouse/api/client';
import type {
  Bootstrap,
  DeviceInfo,
  DispatchCourier,
  FloorCountTask,
  FloorTask,
  FloorTaskKind,
  LabelResponse,
  LoginResponse,
  LookupResult,
  ManifestDetail,
  OutboxEvent,
  PackageDetail,
  PackSession,
  PickAlternatives,
  PickListDetail,
  RegisterResponse,
  ReturnLookup,
  SupervisorOverride,
  SyncResponse,
  UploadedFile,
} from './types';

/** Header names (WMS_FLOOR_HEADERS): the floor app holds no platform user token. */
export const FLOOR_HEADERS = {
  device: 'x-floor-device',
  session: 'x-floor-session',
  supervisor: 'x-floor-supervisor',
} as const;

export const APP_VERSION = 'floor-pwa-0.1.0';

/**
 * A failed call. `code` is the WMS error code at the start of `exceptionMessage`
 * (e.g. `SESSION_IDLE_LOCKED`); `offline` means the server was not reached at all.
 */
export class FloorApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string | null,
    readonly offline = false,
  ) {
    super(message);
    this.name = 'FloorApiError';
  }
}

export function isOffline(error: unknown): boolean {
  return error instanceof FloorApiError && error.offline;
}

export function floorErrorMessage(error: unknown): string {
  if (error instanceof FloorApiError) {
    if (error.offline) return 'No connection to the warehouse server';
    // "CODE: detail" → show the detail; people don't need the code.
    return error.code ? error.message.slice(error.code.length + 1).trim() : error.message;
  }
  return error instanceof Error ? error.message : 'Something went wrong';
}

export interface Credentials {
  deviceToken: string | null;
  sessionToken: string | null;
}

type Fetch = typeof fetch;

/** Thin fetch client for `/floor/*` (no axios interceptors: the web's dev headers must not leak in). */
export class FloorApi {
  constructor(
    private readonly creds: () => Credentials,
    private readonly baseUrl: () => string = warehouseBaseUrl,
    private readonly fetchImpl: Fetch = (...args) => fetch(...args),
    private readonly timeoutMs = 15_000,
  ) {}

  private async call<T>(
    method: 'GET' | 'POST',
    path: string,
    body?: unknown,
    extraHeaders: Record<string, string> = {},
  ): Promise<T> {
    const { deviceToken, sessionToken } = this.creds();
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'x-request-id': crypto.randomUUID(),
      ...extraHeaders,
    };
    const multipart = typeof FormData !== 'undefined' && body instanceof FormData;
    if (body !== undefined && !multipart) headers['Content-Type'] = 'application/json';
    if (deviceToken) headers[FLOOR_HEADERS.device] = deviceToken;
    if (sessionToken) headers[FLOOR_HEADERS.session] = sessionToken;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.baseUrl()}${path}`, {
        method,
        headers,
        body:
          body === undefined ? undefined : multipart ? (body as FormData) : JSON.stringify(body),
        signal: controller.signal,
      });
    } catch {
      throw new FloorApiError('Warehouse server unreachable', 0, null, true);
    } finally {
      clearTimeout(timer);
    }
    const text = await res.text();
    let data: unknown = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = text;
    }
    if (!res.ok) {
      const message =
        (data as { exceptionMessage?: string; message?: string } | null)?.exceptionMessage ??
        (data as { message?: string } | null)?.message ??
        `Request failed (${res.status})`;
      const detail = Array.isArray(message) ? message.join('; ') : String(message);
      const code = /^([A-Z][A-Z_]+):/.exec(detail)?.[1] ?? null;
      throw new FloorApiError(detail, res.status, code);
    }
    return data as T;
  }

  register(code: string) {
    return this.call<RegisterResponse>('POST', '/floor/devices/register', {
      code,
      os: platformName(),
      model: navigator.userAgent.slice(0, 60),
      appVersion: APP_VERSION,
    });
  }
  rotateToken() {
    return this.call<{ deviceToken: string; tokenExpiresAt: string }>(
      'POST',
      '/floor/devices/rotate-token',
      {},
    );
  }
  device() {
    return this.call<DeviceInfo>('GET', '/floor/device');
  }
  login(employeeCode: string, pin: string) {
    return this.call<LoginResponse>('POST', '/floor/login', { employeeCode, pin });
  }
  unlock(pin: string) {
    return this.call<{ sessionId: string; expiresAt: string }>('POST', '/floor/unlock', { pin });
  }
  logout() {
    return this.call<{ ended: boolean }>('POST', '/floor/logout', {});
  }
  supervisorPin(employeeCode: string, pin: string, permission: string) {
    return this.call<SupervisorOverride>('POST', '/floor/supervisor-pin', {
      employeeCode,
      pin,
      permission,
    });
  }
  bootstrap(since?: string) {
    return this.call<Bootstrap>(
      'GET',
      `/floor/bootstrap${since ? `?since=${encodeURIComponent(since)}` : ''}`,
    );
  }
  tasks(since?: string) {
    return this.call<FloorTask[]>(
      'GET',
      `/floor/tasks${since ? `?since=${encodeURIComponent(since)}` : ''}`,
    );
  }
  claim(taskKind: FloorTaskKind, taskId: string) {
    return this.call<{ claimed: boolean; claimId: string }>('POST', '/floor/claim', {
      taskKind,
      taskId,
    });
  }
  release(
    taskKind: FloorTaskKind,
    taskId: string,
    reason: 'done' | 'paused' | 'skipped' | 'problem',
  ) {
    return this.call<{ released: boolean }>('POST', '/floor/release', { taskKind, taskId, reason });
  }
  heartbeat(body: { batteryPct?: number; pendingEvents?: number }) {
    return this.call<{ ok: boolean; serverTime: string }>('POST', '/floor/heartbeat', {
      ...body,
      appVersion: APP_VERSION,
      os: platformName(),
    });
  }
  sync(events: OutboxEvent[], since?: string) {
    return this.call<SyncResponse>('POST', '/floor/sync', {
      events: events.map((e) => ({
        clientEventId: e.clientEventId,
        kind: e.kind,
        occurredAt: e.occurredAt,
        ...(e.taskKind ? { taskKind: e.taskKind } : {}),
        ...(e.taskId ? { taskId: e.taskId } : {}),
        payload: e.payload,
      })),
      ...(since ? { since } : {}),
    });
  }
  picklist(id: string) {
    return this.call<PickListDetail>('GET', `/floor/picklists/${encodeURIComponent(id)}`);
  }
  pickAlternatives(id: string, lineId: string) {
    return this.call<PickAlternatives>(
      'GET',
      `/floor/picklists/${encodeURIComponent(id)}/lines/${encodeURIComponent(lineId)}/alternatives`,
    );
  }
  lookup(code: string) {
    return this.call<LookupResult & { scan: unknown }>(
      'GET',
      `/floor/lookup?code=${encodeURIComponent(code)}`,
    );
  }
  // ---------------------------------------------------------------- P8: pack and dispatch
  /** orderId: outbound order uuid, OMS order id or tote code. */
  packSession(orderId: string) {
    return this.call<PackSession>('GET', `/floor/pack/${encodeURIComponent(orderId)}`);
  }
  package(id: string) {
    return this.call<PackageDetail>('GET', `/floor/packages/${encodeURIComponent(id)}`);
  }
  /** Online only: the AWB comes from OMS / the courier. */
  printLabel(id: string, format?: 'zpl' | 'pdf') {
    return this.call<LabelResponse>(
      'POST',
      `/floor/packages/${encodeURIComponent(id)}/label`,
      format ? { format } : {},
    );
  }
  /** `supervisorToken` from `/floor/supervisor-pin` when the user lacks the permission. */
  overrideWeight(
    id: string,
    body: { reasonCode: string; note?: string },
    supervisorToken?: string,
  ) {
    return this.call<PackageDetail & { skuFlagged: string[] }>(
      'POST',
      `/floor/packages/${encodeURIComponent(id)}/override-weight`,
      body,
      supervisorToken ? { [FLOOR_HEADERS.supervisor]: supervisorToken } : {},
    );
  }
  manifest(id: string) {
    return this.call<ManifestDetail>('GET', `/floor/manifests/${encodeURIComponent(id)}`);
  }
  dispatchCouriers() {
    return this.call<DispatchCourier[]>('GET', '/floor/dispatch/couriers');
  }
  openManifest(courierAccountId: string) {
    return this.call<ManifestDetail>('POST', '/floor/manifests', { courierAccountId });
  }
  closeManifest(
    id: string,
    body: { acceptExceptions?: boolean; reason?: string },
    supervisorToken?: string,
  ) {
    return this.call<ManifestDetail>(
      'POST',
      `/floor/manifests/${encodeURIComponent(id)}/close`,
      body,
      supervisorToken ? { [FLOOR_HEADERS.supervisor]: supervisorToken } : {},
    );
  }
  uploadFile(
    file: Blob,
    fields: {
      kind: 'photo' | 'signature';
      ownerKind?: string;
      ownerId?: string;
      filename?: string;
    },
  ) {
    const form = new FormData();
    form.append(
      'file',
      file,
      fields.filename ?? (fields.kind === 'photo' ? 'photo.jpg' : 'signature.png'),
    );
    form.append('kind', fields.kind);
    if (fields.ownerKind) form.append('ownerKind', fields.ownerKind);
    if (fields.ownerId) form.append('ownerId', fields.ownerId);
    return this.call<UploadedFile>('POST', '/floor/files', form);
  }
  // ---------------------------------------------------------------- P9: counts and returns
  countTask(id: string) {
    return this.call<FloorCountTask>('GET', `/floor/count-tasks/${encodeURIComponent(id)}`);
  }
  /** code: AWB, OMS order id / no or OMS return id. */
  returnLookup(code: string) {
    return this.call<ReturnLookup>('GET', `/floor/returns/lookup?code=${encodeURIComponent(code)}`);
  }
  print(kind: 'bin' | 'sku' | 'putaway' | 'tote', codes: string[]) {
    return this.call<{ format: string; count: number; printer: unknown }>('POST', '/floor/print', {
      kind,
      codes,
    });
  }
}

function platformName(): string {
  const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent;
  if (/Android/i.test(ua)) return 'Android';
  if (/iPhone|iPad/i.test(ua)) return 'iOS';
  if (/Windows/i.test(ua)) return 'Windows';
  return 'Web';
}
