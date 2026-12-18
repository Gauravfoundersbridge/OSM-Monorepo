import { CourierApiError } from './courier-adapter';
import { CourierHealthService, nextHealth } from './courier-health';

describe('nextHealth', () => {
  it('is ok on success, degraded on the first failures, down after 3 in a row', () => {
    expect(nextHealth(true, 0)).toBe('ok');
    expect(nextHealth(false, 1)).toBe('degraded');
    expect(nextHealth(false, 2)).toBe('degraded');
    expect(nextHealth(false, 3)).toBe('down');
  });
});

describe('CourierHealthService.track', () => {
  const account = { id: 'a', organisationId: 'o', provider: 'xpressbees', label: 'XB' };
  const setup = () => {
    const service = new CourierHealthService({} as never);
    const record = jest.spyOn(service, 'record').mockResolvedValue(undefined);
    return { service, record };
  };

  it('records success for courier calls and leaves local parsing alone', async () => {
    const { service, record } = setup();
    const adapter = {
      provider: 'x',
      track: jest.fn(async () => []),
      parseWebhook: jest.fn(() => []),
    };
    const tracked = service.track(adapter as never, account);
    await tracked.track(account as never, ['1']);
    tracked.parseWebhook({});
    expect(record).toHaveBeenCalledTimes(1);
    expect(record).toHaveBeenCalledWith(account, true);
  });

  it('counts outages and credential errors, not refused shipments', async () => {
    const { service, record } = setup();
    const errors = [
      new CourierApiError('XB is not reachable', true),
      new CourierApiError('XB rejected the credentials; update the courier account.'),
      new CourierApiError('XB refused the shipment: pincode not serviceable'),
    ];
    for (const error of errors) {
      const tracked = service.track(
        { provider: 'x', createShipment: jest.fn(async () => Promise.reject(error)) } as never,
        account,
      );
      await expect(tracked.createShipment(account as never, {} as never)).rejects.toBe(error);
    }
    expect(record).toHaveBeenCalledTimes(2);
    expect(record.mock.calls.map((c) => c[1])).toEqual([false, false]);
  });
});
