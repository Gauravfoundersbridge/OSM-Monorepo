import { HttpException, Injectable } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { WmsPermission } from '@oms/shared-types';
import { DataSource } from 'typeorm';
import { Ctx } from '../../common/request-context';
import { wmsErrorCode } from '../../common/errors/wms-error';
import {
  AddGrnLineDto,
  CompletePutawayDto,
  CreateGrnDto,
  QcResultDto,
} from '../../inbound/inbound.dto';
import { GrnsService } from '../../inbound/grns.service';
import { PutawayService } from '../../inbound/putaway.service';
import { QcService } from '../../inbound/qc.service';
import { CreateMoveDto } from '../../inventory/operations/operations.dto';
import { MovesService } from '../../inventory/operations/moves.service';
import { DispatchService } from '../../outbound/dispatch.service';
import { ConfirmPickDto, PicklistTotesDto, ShortPickDto } from '../../outbound/outbound.dto';
import {
  ClosePackageDto,
  CreatePackageDto,
  DispatchScanDto,
  PackageBoxDto,
  PackagePhotoDto,
  PackageWeightDto,
  PackItemDto,
  SignatureDto,
} from '../../outbound/packing.dto';
import { PackingService } from '../../outbound/packing.service';
import { PickingService } from '../../outbound/picking.service';
import { SubmitCountDto } from '../../counts/counts.dto';
import { CountsService } from '../../counts/counts.service';
import { CompleteReturnDto } from '../../returns/returns.dto';
import { ReturnsService } from '../../returns/returns.service';
import { FloorDeviceCtx, FloorSessionCtx } from '../floor-context';
import { FloorEventDto, FloorEventKind, SyncDto } from './floor-work.dto';
import { FloorWorkService, floorCtx } from './floor-work.service';

export type SyncResult = {
  clientEventId: string;
  result: 'applied' | 'duplicate' | 'rejected';
  error?: string;
  warning?: string;
  response?: unknown;
};

/** Permission each event needs (checked before it runs; the services check again). */
export const EVENT_PERMISSION: Record<FloorEventKind, WmsPermission> = {
  'receive.start': 'wms.inbound.receive',
  'receive.line': 'wms.inbound.receive',
  'receive.finish': 'wms.inbound.receive',
  'qc.result': 'wms.inbound.qc',
  'putaway.complete': 'wms.putaway.execute',
  move: 'wms.stock.move',
  'pick.totes': 'wms.picking.execute',
  'pick.confirm': 'wms.picking.execute',
  'pick.short': 'wms.picking.execute',
  'pick.skip': 'wms.picking.execute',
  'pick.complete': 'wms.picking.execute',
  'pack.start': 'wms.packing.execute',
  'pack.item': 'wms.packing.execute',
  'pack.box': 'wms.packing.execute',
  'pack.weight': 'wms.packing.execute',
  'pack.photo': 'wms.packing.execute',
  'pack.close': 'wms.packing.execute',
  'dispatch.scan': 'wms.dispatch.scan',
  'dispatch.signature': 'wms.dispatch.scan',
  'count.submit': 'wms.counts.execute',
  'return.complete': 'wms.returns.grade',
};

/**
 * Order events are applied in: per task by `occurred_at` (§8), tasks in the order their
 * first event happened, ties by position in the batch. Events without a task keep time order.
 */
export function orderEvents<T extends Pick<FloorEventDto, 'occurredAt' | 'taskId'>>(
  events: T[],
): T[] {
  const indexed = events.map((e, i) => ({ e, i, t: Date.parse(e.occurredAt) }));
  const firstOfTask = new Map<string, number>();
  for (const x of indexed) {
    const key = x.e.taskId ?? `#${x.i}`;
    firstOfTask.set(key, Math.min(firstOfTask.get(key) ?? Infinity, x.t));
  }
  return indexed
    .sort((a, b) => {
      const ka = a.e.taskId ?? `#${a.i}`;
      const kb = b.e.taskId ?? `#${b.i}`;
      return (
        firstOfTask.get(ka)! - firstOfTask.get(kb)! ||
        (ka === kb ? 0 : ka < kb ? -1 : 1) ||
        a.t - b.t ||
        a.i - b.i
      );
    })
    .map((x) => x.e);
}

function messageOf(error: unknown): string {
  if (error instanceof HttpException) {
    const body = error.getResponse() as string | { message?: string | string[] };
    if (typeof body === 'string') return body;
    return Array.isArray(body.message) ? body.message.join('; ') : (body.message ?? error.message);
  }
  return error instanceof Error ? error.message : String(error);
}

/**
 * `/floor/sync` (P6-BE-04): applies up to 200 offline events. Each event is applied once per
 * `client_event_id` (replays get `duplicate` and the first response); each gets its own result,
 * so one bad scan never blocks the rest. Conflict rules from §7.9:
 * - put-away into a bin that filled up meanwhile is accepted with a warning;
 * - moves and receipts that no longer fit the ledger are rejected with the reason;
 * - picks are checked again (wrong bin / SKU / batch, list taken or closed) and rejected with
 *   the reason; a pick replayed with the same id is answered from the first posting.
 */
@Injectable()
export class FloorSyncService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly work: FloorWorkService,
    private readonly grns: GrnsService,
    private readonly qc: QcService,
    private readonly putaway: PutawayService,
    private readonly moves: MovesService,
    private readonly picking: PickingService,
    private readonly packing: PackingService,
    private readonly dispatch: DispatchService,
    private readonly counts: CountsService,
    private readonly returns: ReturnsService,
  ) {}

  async sync(device: FloorDeviceCtx, session: FloorSessionCtx, dto: SyncDto) {
    const ctx = floorCtx(device, session);
    const results: SyncResult[] = [];
    for (const event of orderEvents(dto.events))
      results.push(await this.one(device, session, ctx, event));
    await this.work.releaseFinished(device.organisationId);
    await this.dataSource.query(
      `UPDATE wms.floor_devices SET last_sync_at = now(), last_seen_at = now(), last_user_id = $2 WHERE id = $1`,
      [device.deviceId, session.userId],
    );
    // Keep the batch's order in the response, as the device sent it.
    const byId = new Map(results.map((r) => [r.clientEventId, r]));
    return {
      serverTime: new Date().toISOString(),
      results: dto.events.map((e) => byId.get(e.clientEventId)!),
      tasks: dto.since ? await this.work.tasks(device, session, { since: dto.since }) : undefined,
    };
  }

  private async one(
    device: FloorDeviceCtx,
    session: FloorSessionCtx,
    ctx: Ctx,
    event: FloorEventDto,
  ): Promise<SyncResult> {
    const prior = await this.prior(device.organisationId, event.clientEventId);
    if (prior) return prior;

    let outcome: Omit<SyncResult, 'clientEventId'>;
    try {
      if (!session.actor.permissions.includes(EVENT_PERMISSION[event.kind]))
        throw new HttpException(`Your role cannot send ${event.kind} events`, 403);
      if (Date.parse(event.occurredAt) > Date.now() + 5 * 60_000)
        throw new HttpException('occurredAt is in the future; check the device clock', 400);
      outcome = await this.apply(device, ctx, event);
    } catch (error) {
      outcome = { result: 'rejected', error: messageOf(error) };
    }

    try {
      await this.dataSource.query(
        `INSERT INTO wms.floor_events (organisation_id, location_id, client_event_id, device_id, user_id,
            task_kind, task_id, kind, payload, occurred_at, result, error, response)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
        [
          device.organisationId,
          device.locationId,
          event.clientEventId,
          device.deviceId,
          session.userId,
          event.taskKind ?? null,
          event.taskId ?? null,
          event.kind,
          JSON.stringify(storedPayload(event.payload)),
          event.occurredAt,
          outcome.result,
          outcome.error ?? null,
          JSON.stringify({ warning: outcome.warning ?? null, response: outcome.response ?? null }),
        ],
      );
    } catch (error) {
      // A concurrent sync of the same event got there first: report its result.
      if ((error as { code?: string }).code === '23505') {
        const again = await this.prior(device.organisationId, event.clientEventId);
        if (again) return again;
      }
      throw error;
    }
    return { clientEventId: event.clientEventId, ...outcome };
  }

  private async prior(organisationId: string, clientEventId: string): Promise<SyncResult | null> {
    const [row] = (await this.dataSource.query(
      `SELECT result, error, response FROM wms.floor_events WHERE organisation_id = $1 AND client_event_id = $2`,
      [organisationId, clientEventId],
    )) as {
      result: string;
      error: string | null;
      response: { warning?: string; response?: unknown } | null;
    }[];
    if (!row) return null;
    return {
      clientEventId,
      result: 'duplicate',
      ...(row.error ? { error: row.error } : {}),
      ...(row.response?.warning ? { warning: row.response.warning } : {}),
      response: {
        firstResult: row.result,
        ...(row.response?.response ? { data: row.response.response } : {}),
      },
    };
  }

  private async dto<T extends object>(cls: new () => T, plain: unknown): Promise<T> {
    const value = plainToInstance(cls, plain);
    const errors = await validate(value, { whitelist: true });
    if (errors.length)
      throw new HttpException(
        errors
          .map(
            (e) => Object.values(e.constraints ?? { [e.property]: `${e.property} is invalid` })[0],
          )
          .join('; '),
        400,
      );
    return value;
  }

  /** A GRN started offline is referred to by the client event id of its `receive.start`. */
  private async grnId(organisationId: string, payload: Record<string, unknown>): Promise<string> {
    if (typeof payload.grnId === 'string') return payload.grnId;
    if (typeof payload.grnClientEventId === 'string') {
      const [row] = (await this.dataSource.query(
        `SELECT response FROM wms.floor_events
          WHERE organisation_id = $1 AND client_event_id = $2 AND kind = 'receive.start' AND result = 'applied'`,
        [organisationId, payload.grnClientEventId],
      )) as { response: { response?: { id?: string } } }[];
      const id = row?.response?.response?.id;
      if (id) return id;
      throw new HttpException(
        'The receipt this line belongs to was not started on the server',
        409,
      );
    }
    throw new HttpException('grnId or grnClientEventId is required', 400);
  }

  private async apply(
    device: FloorDeviceCtx,
    ctx: Ctx,
    event: FloorEventDto,
  ): Promise<Omit<SyncResult, 'clientEventId'>> {
    const p = { ...event.payload };
    switch (event.kind) {
      case 'receive.start': {
        const dto = await this.dto(CreateGrnDto, { ...p, locationId: device.locationId });
        return { result: 'applied', response: await this.grns.create(ctx, dto) };
      }
      case 'receive.line': {
        const id = await this.grnId(ctx.organisationId, p);
        delete p.grnId;
        delete p.grnClientEventId;
        const dto = await this.dto(AddGrnLineDto, p);
        return { result: 'applied', response: await this.grns.addLine(ctx, id, dto) };
      }
      case 'receive.finish': {
        const id = await this.grnId(ctx.organisationId, p);
        return { result: 'applied', response: await this.grns.completeCount(ctx, id) };
      }
      case 'qc.result': {
        const lineId = String(p.grnLineId ?? event.taskId ?? '');
        delete p.grnLineId;
        const dto = await this.dto(QcResultDto, p);
        return { result: 'applied', response: await this.qc.result(ctx, lineId, dto) };
      }
      case 'putaway.complete': {
        const taskId = String(p.taskId ?? event.taskId ?? '');
        delete p.taskId;
        const dto = await this.dto(CompletePutawayDto, {
          ...p,
          clientEventId: event.clientEventId,
          forceCapacity: undefined,
        });
        try {
          return { result: 'applied', response: await this.putaway.complete(ctx, taskId, dto) };
        } catch (error) {
          if (wmsErrorCode(messageOf(error)) !== 'CAPACITY_EXCEEDED') throw error;
          // §7.9: the bin filled up while the device was offline; the units are already
          // there physically, so accept and flag it.
          const forced: Ctx = {
            ...ctx,
            actor: { ...ctx.actor, permissions: [...ctx.actor.permissions, 'wms.stock.adjust'] },
          };
          const response = await this.putaway.complete(forced, taskId, {
            ...dto,
            forceCapacity: true,
            note: `Offline put-away accepted over capacity (floor sync ${event.clientEventId})`,
          });
          return {
            result: 'applied',
            warning:
              'BIN_OVER_CAPACITY: the bin filled up while you were offline; accepted and flagged',
            response,
          };
        }
      }
      case 'move': {
        const dto = await this.dto(CreateMoveDto, {
          ...p,
          locationId: device.locationId,
          executeNow: undefined,
        });
        const planned = (await this.moves.create(ctx, dto)) as { id: string };
        return { result: 'applied', response: await this.moves.execute(ctx, planned.id, {}) };
      }
      case 'pick.totes': {
        const dto = await this.dto(PicklistTotesDto, p);
        return {
          result: 'applied',
          response: await this.picking.setTotes(ctx, picklistIdOf(event), dto),
        };
      }
      case 'pick.confirm': {
        const dto = await this.dto(ConfirmPickDto, {
          ...p,
          clientEventId: event.clientEventId,
          occurredAt: event.occurredAt,
        });
        const response = await this.picking.confirm(ctx, picklistIdOf(event), dto);
        const warnings = (response as { warnings?: string[] }).warnings ?? [];
        return {
          result: 'applied',
          ...(warnings.length ? { warning: warnings.join('; ') } : {}),
          response,
        };
      }
      case 'pick.short': {
        const lineId = uuidOf(p.lineId, 'lineId');
        delete p.lineId;
        const dto = await this.dto(ShortPickDto, { ...p, clientEventId: event.clientEventId });
        return {
          result: 'applied',
          response: await this.picking.short(ctx, picklistIdOf(event), lineId, dto),
        };
      }
      case 'pick.skip':
        return {
          result: 'applied',
          response: await this.picking.skip(ctx, picklistIdOf(event), uuidOf(p.lineId, 'lineId')),
        };
      case 'pick.complete': {
        // The handheld finished the list: every line must be picked or short by now (the
        // events before this one in the batch have been applied). Drop-off is recorded in
        // the floor event's payload.
        const detail = await this.picking.next(ctx, picklistIdOf(event));
        if (detail.next)
          throw new HttpException(
            `INVALID_STATUS: ${detail.next.remaining} unit(s) are still open in ${detail.next.binCode}`,
            409,
          );
        return {
          result: 'applied',
          response: { picklistId: detail.picklistId, status: detail.status },
        };
      }
      case 'pack.start': {
        const orderId = taskIdOf(event, 'pack', 'the outbound order');
        const dto = await this.dto(CreatePackageDto, {
          ...p,
          orderId,
          stationId: p.stationId ?? device.stationId ?? undefined,
          clientEventId: event.clientEventId,
        });
        return { result: 'applied', response: await this.packing.create(ctx, dto) };
      }
      case 'pack.item': {
        const id = await this.packageId(ctx.organisationId, event, p);
        const dto = await this.dto(PackItemDto, { ...p, clientEventId: event.clientEventId });
        const response = await this.packing.addItem(ctx, id, dto);
        const warnings = (response as { warnings?: string[] }).warnings ?? [];
        return {
          result: 'applied',
          ...(warnings.length ? { warning: warnings.join('; ') } : {}),
          response,
        };
      }
      case 'pack.box': {
        const id = await this.packageId(ctx.organisationId, event, p);
        const dto = await this.dto(PackageBoxDto, p);
        return { result: 'applied', response: await this.packing.setBox(ctx, id, dto) };
      }
      case 'pack.weight': {
        const id = await this.packageId(ctx.organisationId, event, p);
        const dto = await this.dto(PackageWeightDto, p);
        const response = await this.packing.weigh(ctx, id, dto);
        return {
          result: 'applied',
          ...(response.weightStatus === 'out_of_tolerance'
            ? { warning: 'WEIGHT_OUT_OF_TOLERANCE: a supervisor must override before printing' }
            : {}),
          response,
        };
      }
      case 'pack.photo': {
        const id = await this.packageId(ctx.organisationId, event, p);
        const dto = await this.dto(PackagePhotoDto, p);
        return { result: 'applied', response: await this.packing.addPhoto(ctx, id, dto.fileId) };
      }
      case 'pack.close': {
        const id = await this.packageId(ctx.organisationId, event, p);
        const dto = await this.dto(ClosePackageDto, { ...p, clientEventId: event.clientEventId });
        return { result: 'applied', response: await this.packing.close(ctx, id, dto) };
      }
      case 'dispatch.scan': {
        const manifestId = taskIdOf(event, 'dispatch', 'the manifest');
        const dto = await this.dto(DispatchScanDto, {
          ...p,
          manifestId,
          clientEventId: event.clientEventId,
        });
        const response = await this.dispatch.scan(ctx, dto, device.deviceId);
        return {
          result: 'applied',
          ...(response.duplicate ? { warning: 'Already scanned onto this manifest' } : {}),
          response,
        };
      }
      case 'dispatch.signature': {
        const manifestId = taskIdOf(event, 'dispatch', 'the manifest');
        const dto = await this.dto(SignatureDto, { ...p, clientEventId: event.clientEventId });
        return {
          result: 'applied',
          response: await this.dispatch.signature(ctx, manifestId, dto, device.deviceId),
        };
      }
      case 'count.submit': {
        // §7.9: an offline count is evaluated as of its occurred_at.
        if (event.taskKind !== 'count')
          throw new HttpException(
            'count.submit needs taskKind "count" and the count task as taskId',
            400,
          );
        const taskId = uuidOf(event.taskId, 'taskId (the count task)');
        const dto = await this.dto(SubmitCountDto, {
          ...p,
          occurredAt: event.occurredAt,
          clientEventId: event.clientEventId,
        });
        const response = await this.counts.submit(ctx, taskId, dto, { floor: true });
        if (response.locationId !== device.locationId)
          throw new HttpException('This count task is at another warehouse', 404);
        const recount = (response.lines as { status: string }[]).filter(
          (l) => l.status === 'recount',
        ).length;
        return {
          result: 'applied',
          ...(recount
            ? {
                warning: `RECOUNT: ${recount} line(s) above tolerance; another person will recount the bin`,
              }
            : {}),
          response: { ...response, lines: response.lines, expected: [] },
        };
      }
      case 'return.complete': {
        if (!ctx.actor.permissions.includes('wms.returns.receive'))
          throw new HttpException('Your role cannot receive returns', 403);
        const dto = await this.dto(CompleteReturnDto, {
          ...p,
          expectedReturnId:
            p.expectedReturnId ?? (event.taskKind === 'return' ? event.taskId : undefined),
        });
        return {
          result: 'applied',
          response: await this.returns.complete(ctx, device.locationId, dto, event.clientEventId),
        };
      }
    }
  }

  /**
   * Pack events name their package by `packageId`, or by `packageClientEventId` (the
   * `pack.start` that opened it offline) until the device learns the server id.
   */
  private async packageId(
    organisationId: string,
    event: FloorEventDto,
    payload: Record<string, unknown>,
  ): Promise<string> {
    taskIdOf(event, 'pack', 'the outbound order');
    const id = payload.packageId;
    const ref = payload.packageClientEventId;
    delete payload.packageId;
    delete payload.packageClientEventId;
    if (typeof id === 'string') return uuidOf(id, 'packageId');
    if (typeof ref === 'string') {
      const [row] = (await this.dataSource.query(
        `SELECT id FROM wms.packages WHERE organisation_id = $1 AND client_event_id = $2`,
        [organisationId, ref],
      )) as { id: string }[];
      if (row) return row.id;
      throw new HttpException(
        'The package this event belongs to was not opened on the server',
        409,
      );
    }
    throw new HttpException('packageId or packageClientEventId is required', 400);
  }
}

/** Pick events name their pick list as the task (`taskKind: 'pick'`, `taskId`). */
export function picklistIdOf(event: Pick<FloorEventDto, 'taskKind' | 'taskId'>): string {
  if (event.taskKind !== 'pick')
    throw new HttpException('Pick events need taskKind "pick" and the pick list as taskId', 400);
  return uuidOf(event.taskId, 'taskId (the pick list)');
}

/** P8 events name their order (`pack`) or manifest (`dispatch`) as the task. */
export function taskIdOf(
  event: Pick<FloorEventDto, 'taskKind' | 'taskId'>,
  kind: 'pack' | 'dispatch',
  what: string,
): string {
  if (event.taskKind !== kind)
    throw new HttpException(`These events need taskKind "${kind}" and ${what} as taskId`, 400);
  return uuidOf(event.taskId, `taskId (${what})`);
}

/** What `floor_events` keeps of a payload: never image data, should a device send any. */
export function storedPayload(payload: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(payload))
    out[k] = typeof v === 'string' && v.length > 2000 ? `[${v.length} characters omitted]` : v;
  return out;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function uuidOf(value: unknown, name: string): string {
  if (typeof value !== 'string' || !UUID.test(value))
    throw new HttpException(`${name} is required`, 400);
  return value;
}
