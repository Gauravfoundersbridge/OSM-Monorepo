import { orderEvents } from './floor-sync.service';

const ev = (id: string, at: string, taskId?: string) => ({
  clientEventId: id,
  occurredAt: `2026-12-14T10:${at}:00Z`,
  taskId,
});

describe('floor sync ordering (§8: per task by occurred_at)', () => {
  it('applies each task’s events in time order, tasks by their first event', () => {
    const sent = [
      ev('b2', '05', 'B'),
      ev('a2', '04', 'A'),
      ev('b1', '01', 'B'),
      ev('a1', '02', 'A'),
      ev('m1', '03'),
    ];
    expect(orderEvents(sent).map((e) => e.clientEventId)).toEqual(['b1', 'b2', 'a1', 'a2', 'm1']);
  });

  it('keeps send order for events at the same time', () => {
    const sent = [ev('x', '01', 'T'), ev('y', '01', 'T'), ev('z', '01', 'T')];
    expect(orderEvents(sent).map((e) => e.clientEventId)).toEqual(['x', 'y', 'z']);
  });
});
