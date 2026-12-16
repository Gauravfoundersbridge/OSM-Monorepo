import { DueItem, OpenBreach, planBreaches } from './breach-plan';

const due = (
  orderId: string,
  kind: DueItem['kind'],
  shipmentId: string | null = null,
): DueItem => ({
  organisationId: 'org',
  orderId,
  shipmentId,
  kind,
  dueAt: new Date('2026-12-14T08:30:00Z'),
});

describe('planBreaches', () => {
  it('opens a breach for each overdue item once', () => {
    const plan = planBreaches([], [due('o1', 'confirm'), due('o1', 'confirm'), due('o2', 'ship')]);
    expect(plan.toOpen.map((d) => `${d.orderId}:${d.kind}`)).toEqual(['o1:confirm', 'o2:ship']);
    expect(plan.toClose).toEqual([]);
  });

  it('is idempotent: a second run opens and closes nothing', () => {
    const items = [due('o1', 'confirm'), due('o2', 'pickup', 's2')];
    const first = planBreaches([], items);
    const open: OpenBreach[] = first.toOpen.map((d, i) => ({
      id: `b${i}`,
      orderId: d.orderId,
      shipmentId: d.shipmentId,
      kind: d.kind,
    }));
    expect(planBreaches(open, items)).toEqual({ toOpen: [], toClose: [] });
  });

  it('closes open breaches that are no longer overdue', () => {
    const open: OpenBreach[] = [
      { id: 'b1', orderId: 'o1', shipmentId: null, kind: 'confirm' },
      { id: 'b2', orderId: 'o2', shipmentId: 's2', kind: 'pickup' },
    ];
    const plan = planBreaches(open, [due('o2', 'pickup', 's2')]);
    expect(plan.toOpen).toEqual([]);
    expect(plan.toClose.map((b) => b.id)).toEqual(['b1']);
  });

  it('keeps shipment breaches apart from order breaches of the same kind', () => {
    const open: OpenBreach[] = [{ id: 'b1', orderId: 'o1', shipmentId: 's1', kind: 'pickup' }];
    const plan = planBreaches(open, [due('o1', 'pickup', 's1'), due('o1', 'pickup', 's2')]);
    expect(plan.toOpen.map((d) => d.shipmentId)).toEqual(['s2']);
    expect(plan.toClose).toEqual([]);
  });
});
