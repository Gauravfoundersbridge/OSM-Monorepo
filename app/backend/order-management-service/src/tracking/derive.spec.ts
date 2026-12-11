import { computeDelayed, computeStuck, istDate, pathTo } from './derive';

describe('pathTo (forward-fill)', () => {
  it.each([
    ['created', 'in_transit', ['pick_up', 'in_transit']],
    ['label_generated', 'delivered', ['pick_up', 'deliver']],
    ['manifested', 'out_for_delivery', ['pick_up', 'out_for_delivery']],
    ['ndr', 'out_for_delivery', ['out_for_delivery']],
    ['ndr', 'rto_delivered', ['initiate_rto', 'rto_deliver']],
    ['in_transit', 'in_transit', []],
    ['created', 'label_generated', ['generate_label']],
  ] as const)('%s → %s', (from, to, path) => {
    expect(pathTo(from, to)).toEqual(path);
  });

  it('refuses impossible moves', () => {
    expect(pathTo('in_transit', 'cancelled')).toBeNull();
    expect(pathTo('delivered', 'in_transit')).toBeNull();
  });

  it('never forward-fills through a cancellation or a terminal state', () => {
    expect(pathTo('created', 'rto_delivered')).not.toContain('cancel');
  });
});

describe('derived flags', () => {
  const now = new Date('2026-12-11T06:00:00Z'); // 11:30 IST
  it('delayed when today (IST) is past the expected date and not finished', () => {
    expect(computeDelayed('in_transit', '2026-12-10', now)).toBe(true);
    expect(computeDelayed('in_transit', '2026-12-11', now)).toBe(false);
    expect(computeDelayed('delivered', '2026-12-01', now)).toBe(false);
    expect(computeDelayed('rto_in_transit', '2026-12-01', now)).toBe(false);
    expect(computeDelayed('in_transit', null, now)).toBe(false);
  });

  it('stuck when moving and no scan for N hours', () => {
    const old = new Date(now.getTime() - 49 * 3_600_000);
    expect(computeStuck('in_transit', old, 48, now)).toBe(true);
    expect(computeStuck('in_transit', old, 72, now)).toBe(false);
    expect(computeStuck('label_generated', old, 48, now)).toBe(false);
    expect(computeStuck('in_transit', null, 48, now)).toBe(false);
  });

  it('uses the IST calendar day', () => {
    expect(istDate(new Date('2026-12-10T19:00:00Z'))).toBe('2026-12-11');
  });
});
