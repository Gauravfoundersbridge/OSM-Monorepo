import { describe, expect, it, vi } from 'vitest';
import type { FloorApi } from './api';
import { findBin, findSku, readBarcode } from './barcode';
import { makePinCheck, verifyPinCheck } from './credentials';
import { mergeTasks, Outbox, syncBlocked } from './outbox';
import { registrationCode } from './registration';
import { MemoryStore } from './store';
import type { FloorBin, FloorSku, FloorTask, SyncResponse } from './types';
import { ulid, ulidTime } from './ulid';

const GTIN = '8901234567893';
const sku = (over: Partial<FloorSku> = {}): FloorSku => ({
  id: 'sku-1',
  code: 'TEA-250',
  name: 'Tea 250 g',
  uom: 'each',
  isBatchTracked: true,
  isExpiryTracked: true,
  isSerialCaptured: false,
  status: 'active',
  updatedAt: '2026-12-01T00:00:00Z',
  barcodes: [
    { barcode: GTIN, kind: 'unit', qtyPer: 1 },
    { barcode: '18901234567890', kind: 'case', qtyPer: '12' },
  ],
  ...over,
});
const bin = (code: string, over: Partial<FloorBin> = {}): FloorBin => ({
  id: `bin-${code}`,
  code,
  barcode: null,
  zone: 'A',
  zoneKind: 'storage',
  status: 'active',
  isPickable: true,
  pickSequence: 1,
  updatedAt: '2026-12-01T00:00:00Z',
  ...over,
});

describe('barcode', () => {
  it('reads GS1 with batch and expiry, and finds the SKU by any GTIN form', () => {
    const scan = readBarcode(`(01)0${GTIN}(17)270630(10)B1`);
    expect(scan.symbology).toBe('gs1');
    expect(scan.gs1).toEqual({ gtin: `0${GTIN}`, expiry: '2027-06-30', batch: 'B1' });
    const hit = findSku([sku()], `(01)0${GTIN}(17)270630(10)B1`);
    expect(hit).toMatchObject({ sku: { code: 'TEA-250' }, qtyPer: 1, barcodeKind: 'unit' });
  });

  it('reads raw GS1 with a group separator, and a symbology prefix', () => {
    const scan = readBarcode(`]C1010${GTIN}10LOT9\u001d17270100`);
    expect(scan.gs1?.gtin).toBe(`0${GTIN}`);
    expect(scan.gs1?.batch).toBe('LOT9');
    expect(scan.gs1?.expiry).toBe('2027-01-31');
  });

  it('counts a case barcode as its pack size and falls back to the SKU code', () => {
    expect(findSku([sku()], '18901234567890')?.qtyPer).toBe(12);
    expect(findSku([sku()], 'tea-250')).toMatchObject({ barcodeKind: 'code', qtyPer: 1 });
    expect(findSku([sku()], 'NOPE')).toBeNull();
  });

  it('finds bins by barcode or code, case-insensitive', () => {
    const bins = [bin('A-01-01'), bin('B-02-02', { barcode: 'BIN0002' })];
    expect(findBin(bins, 'a-01-01')?.code).toBe('A-01-01');
    expect(findBin(bins, 'BIN0002')?.code).toBe('B-02-02');
    expect(findBin(bins, 'Z-9')).toBeNull();
  });
});

describe('ulid and registration code', () => {
  it('makes sortable 26-char ids the server accepts', () => {
    const a = ulid(1_700_000_000_000);
    const b = ulid(1_700_000_000_001);
    expect(a).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
    expect(a < b).toBe(true);
    expect(ulidTime(a)).toBe(1_700_000_000_000);
    // Same millisecond (or a clock step back): still increasing.
    const ids = Array.from({ length: 50 }, () => ulid(1_700_000_000_005));
    expect([...ids].sort()).toEqual(ids);
    expect(new Set(ids).size).toBe(50);
    expect(ulid(1_600_000_000_000) > ids[49]).toBe(true);
  });

  it('reads the QR payload or a typed code', () => {
    expect(registrationCode('{"kind":"wms-floor-device","code":"ABCD-EFGH-JK"}')).toBe(
      'ABCD-EFGH-JK',
    );
    expect(registrationCode('  ABCDEFGHJK ')).toBe('ABCDEFGHJK');
  });
});

describe('offline PIN check', () => {
  it('accepts the PIN it was made from, and nothing else', async () => {
    const check = await makePinCheck('4821');
    expect(check).not.toBeNull();
    expect(await verifyPinCheck('4821', check)).toBe(true);
    expect(await verifyPinCheck('4822', check)).toBe(false);
    expect(await verifyPinCheck('4821', null)).toBe(false);
  });
});

describe('outbox', () => {
  const base = { deviceId: 'dev-1', userId: 'u1', summary: 's', payload: {} };

  function fakeApi(handler: (ids: string[]) => SyncResponse | Promise<SyncResponse>) {
    // `since` is declared so the test can read it back from mock.calls.
    const sync = vi.fn((events: { clientEventId: string }[], since?: string) => {
      void since;
      return Promise.resolve(handler(events.map((e) => e.clientEventId)));
    });
    return { api: { sync } as unknown as FloorApi, sync };
  }

  it('removes applied and duplicate events, keeps rejected ones as exceptions, in batches', async () => {
    const store = new MemoryStore();
    const outbox = new Outbox(store, () => 2);
    const a = await outbox.add({ ...base, kind: 'move', summary: 'a' });
    const b = await outbox.add({ ...base, kind: 'move', summary: 'b' });
    const c = await outbox.add({ ...base, kind: 'move', summary: 'c' });
    const { api, sync } = fakeApi((ids) => ({
      serverTime: '2026-12-18T10:00:00Z',
      results: ids.map((id) =>
        id === b.clientEventId
          ? { clientEventId: id, result: 'rejected', error: 'INSUFFICIENT_AVAILABLE: only 1' }
          : id === c.clientEventId
            ? { clientEventId: id, result: 'duplicate', response: { firstResult: 'applied' } }
            : { clientEventId: id, result: 'applied', warning: 'BIN_OVER_CAPACITY: flagged' },
      ),
    }));

    const outcome = await outbox.sync(api, 'u1');
    expect(sync).toHaveBeenCalledTimes(2);
    expect(sync.mock.calls[0][0]).toHaveLength(2);
    expect(outcome).toMatchObject({ sent: 3, applied: 2 });
    expect(outcome.warnings).toEqual([{ summary: 'a', warning: 'BIN_OVER_CAPACITY: flagged' }]);
    expect(await outbox.pending()).toEqual([]);
    const [exception] = await outbox.exceptions();
    expect(exception).toMatchObject({
      clientEventId: b.clientEventId,
      status: 'rejected',
      error: 'INSUFFICIENT_AVAILABLE: only 1',
    });
    expect(await outbox.lastSyncAt()).not.toBeNull();
    expect(a.clientEventId < b.clientEventId).toBe(true);
  });

  it('treats a replay of a refused event as refused', async () => {
    const outbox = new Outbox(new MemoryStore());
    const e = await outbox.add({ ...base, kind: 'move' });
    const { api } = fakeApi((ids) => ({
      serverTime: 'now',
      results: ids.map((id) => ({
        clientEventId: id,
        result: 'duplicate',
        error: 'gone',
        response: { firstResult: 'rejected' },
      })),
    }));
    await outbox.sync(api, 'u1');
    expect((await outbox.exceptions()).map((x) => x.clientEventId)).toEqual([e.clientEventId]);
  });

  it("keeps everything when the server cannot be reached, and sends only the signed-in user's events", async () => {
    const outbox = new Outbox(new MemoryStore());
    await outbox.add({ ...base, kind: 'move' });
    await outbox.add({ ...base, userId: 'u2', kind: 'move' });
    const failing = {
      sync: vi.fn().mockRejectedValue(new Error('offline')),
    } as unknown as FloorApi;
    await expect(outbox.sync(failing, 'u1')).rejects.toThrow('offline');
    expect(await outbox.pending()).toHaveLength(2);
    expect(await outbox.lastSyncAt()).toBeNull();

    const { api, sync } = fakeApi((ids) => ({
      serverTime: 'now',
      results: ids.map((id) => ({ clientEventId: id, result: 'applied' })),
    }));
    await outbox.sync(api, 'u1', '2026-12-18T09:00:00Z');
    expect(sync.mock.calls[0][0]).toHaveLength(1);
    expect(sync.mock.calls[0][1]).toBe('2026-12-18T09:00:00Z');
    expect((await outbox.pending()).map((e) => e.userId)).toEqual(['u2']);
  });

  it('blocks new tasks after the offline limit', () => {
    const now = Date.parse('2026-12-18T12:00:00Z');
    expect(syncBlocked(null, 4, now)).toBe(true);
    expect(syncBlocked('2026-12-18T08:30:00Z', 4, now)).toBe(false);
    expect(syncBlocked('2026-12-18T08:00:00Z', 4, now)).toBe(true);
  });

  it('merges task deltas: changed replaced, closed dropped', () => {
    const t = (id: string, open = true, updatedAt = '2026-12-18T10:00:00Z'): FloorTask => ({
      kind: 'putaway',
      id,
      ref: id,
      title: '',
      detail: '',
      qty: 1,
      open,
      claimedBy: null,
      updatedAt,
    });
    const merged = mergeTasks(
      [t('a'), t('b')],
      [t('b', false), t('c', true, '2026-12-18T11:00:00Z')],
    );
    expect(merged.map((x) => x.id)).toEqual(['a', 'c']);
  });
});
