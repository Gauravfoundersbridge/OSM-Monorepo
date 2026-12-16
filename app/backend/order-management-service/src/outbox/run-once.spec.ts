import { EntityManager } from 'typeorm';
import { runOnce } from './run-once';

const event = { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', organisationId: 'org-1' };

function manager(alreadyProcessed: boolean) {
  return {
    query: jest.fn(async () => (alreadyProcessed ? [] : [{ event_id: event.id }])),
  } as unknown as EntityManager & { query: jest.Mock };
}

describe('runOnce', () => {
  it('records the event for the consumer and runs the handler the first time', async () => {
    const m = manager(false);
    const fn = jest.fn(async () => 'posted');
    await expect(runOnce(m, event, 'books.sales', fn)).resolves.toEqual({
      applied: true,
      result: 'posted',
    });
    expect(fn).toHaveBeenCalledWith(m);
    expect(m.query.mock.calls[0][0]).toContain('ON CONFLICT ("event_id", "consumer") DO NOTHING');
    expect(m.query.mock.calls[0][1]).toEqual([event.id, 'books.sales', 'org-1']);
  });

  it('skips the handler when the consumer already processed the event', async () => {
    const fn = jest.fn();
    await expect(runOnce(manager(true), event, 'books.sales', fn)).resolves.toEqual({
      applied: false,
    });
    expect(fn).not.toHaveBeenCalled();
  });

  it('propagates handler errors so the caller transaction rolls back the marker', async () => {
    await expect(
      runOnce(manager(false), event, 'books.sales', async () => {
        throw new Error('ledger closed');
      }),
    ).rejects.toThrow('ledger closed');
  });
});
