import { ShipmentStatus } from '@oms/oms-domain';
import { pathTo } from '../derive';
import { mapScan } from '../status-maps';
import { buildScanScript, SIMULATABLE } from './scan-script';

const now = new Date('2026-12-11T06:00:00Z');
const base = {
  awb: '1490810000001',
  originCity: 'Gurgaon',
  destinationCity: 'Mumbai',
  start: new Date('2026-12-05T06:00:00Z'),
  now,
  random: () => 0.5,
};

/** Applies scans like the ingestion service (forward-fill, never backwards). */
function play(current: ShipmentStatus, provider: string, to: ShipmentStatus): ShipmentStatus {
  let status = current;
  for (const scan of buildScanScript({ ...base, provider, to, current })) {
    const mapped = mapScan(provider, scan.code, scan.text).status;
    if (!mapped || mapped === status) continue;
    const path = pathTo(status, mapped);
    if (path) status = mapped;
  }
  return status;
}

describe('scan simulator', () => {
  it.each(SIMULATABLE.filter((s) => s !== 'cancelled'))(
    'reaches %s from label_generated (Delhivery and sandbox)',
    (to) => {
      expect(play('label_generated', 'delhivery', to)).toBe(to);
      expect(play('label_generated', 'bluedart', to)).toBe(to);
    },
  );

  it('cancels before pickup', () => {
    expect(play('created', 'delhivery', 'cancelled')).toBe('cancelled');
  });

  it('continues from the current point without replaying earlier scans', () => {
    const scans = buildScanScript({
      ...base,
      provider: 'delhivery',
      to: 'delivered',
      current: 'out_for_delivery',
    });
    expect(scans.map((s) => s.code)).toEqual(['DL:EOD-38']);
    expect(scans[0].pod?.receiverName).toBeDefined();
  });

  it('re-attempts after an NDR and then delivers', () => {
    const scans = buildScanScript({
      ...base,
      provider: 'delhivery',
      to: 'delivered',
      current: 'ndr',
    });
    expect(scans.map((s) => s.code)).toEqual(['UD:X-DDD3FD', 'DL:EOD-38']);
    expect(play('ndr', 'delhivery', 'delivered')).toBe('delivered');
  });

  it('never produces future scans when the start is ahead of the clock', () => {
    const scans = buildScanScript({
      ...base,
      start: new Date(now.getTime() + 3_600_000),
      provider: 'delhivery',
      to: 'delivered',
      current: 'label_generated',
    });
    expect(Math.max(...scans.map((s) => Date.parse(s.at)))).toBeLessThanOrEqual(now.getTime());
  });

  it('keeps timestamps ascending and never in the future', () => {
    const scans = buildScanScript({
      ...base,
      start: new Date(now.getTime() - 3_600_000),
      provider: 'delhivery',
      to: 'rto_delivered',
      current: 'label_generated',
    });
    const times = scans.map((s) => Date.parse(s.at));
    expect([...times].sort((a, b) => a - b)).toEqual(times);
    expect(Math.max(...times)).toBeLessThanOrEqual(now.getTime());
  });
});
