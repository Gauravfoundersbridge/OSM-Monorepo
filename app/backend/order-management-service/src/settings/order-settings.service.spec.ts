import { BadRequestException, ConflictException } from '@nestjs/common';
import { Repository } from 'typeorm';
import { OrderSettingsRow } from './order-settings.entity';
import { mergeOrderSettings, OrderSettingsService } from './order-settings.service';

const ORG = '11111111-1111-4111-8111-111111111111';

function setup(row: Partial<OrderSettingsRow> | null) {
  const query = jest.fn(async () => []);
  const builder: Record<string, jest.Mock> = {};
  builder.setLock = jest.fn(() => builder);
  builder.where = jest.fn(() => builder);
  builder.getOne = jest.fn(async () => row);
  const manager = {
    getRepository: () => ({ createQueryBuilder: () => builder }),
    query,
  };
  const repo = {
    findOne: jest.fn(async () => row),
    manager: { transaction: jest.fn(async (work: (m: unknown) => unknown) => work(manager)) },
  };
  const service = new OrderSettingsService(repo as unknown as Repository<OrderSettingsRow>);
  return { service, query };
}

describe('OrderSettingsService', () => {
  it('merges saved sections over the defaults', async () => {
    const { service } = setup({
      organisationId: ORG,
      version: 4,
      settings: { sla: { confirmWithinHours: 12 } },
    });
    const view = await service.view(ORG);
    expect(view.version).toBe(4);
    expect(view.sla.confirmWithinHours).toBe(12);
    expect(view.sla.shipWithinHours).toBe(48);
    expect(view.allocation.balancedWeights.cost).toBe(0.4);
  });

  it('version 0 before the first save', async () => {
    const { service } = setup(null);
    expect((await service.view(ORG)).version).toBe(0);
  });

  it('first save inserts version 1', async () => {
    const { service, query } = setup(null);
    const saved = await service.patch(ORG, 'allocation', { splitAllowed: true }, 0, null);
    expect(saved.version).toBe(1);
    expect(saved.allocation.splitAllowed).toBe(true);
    expect(saved.allocation.courierChosenAt).toBe('pack');
    expect((query.mock.calls[0] as unknown[])[0]).toContain('INSERT INTO order_settings');
  });

  it('refuses a stale version with 409 and writes nothing', async () => {
    const { service, query } = setup({ organisationId: ORG, version: 3, settings: {} });
    await expect(
      service.patch(ORG, 'sla', { confirmWithinHours: 12 }, 2, null),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(query).not.toHaveBeenCalled();
  });

  it('updates with the next version when it matches', async () => {
    const { service, query } = setup({
      organisationId: ORG,
      version: 3,
      settings: { sla: { ndrResponseHours: 12 } },
    });
    const saved = await service.patch(ORG, 'sla', { confirmWithinHours: 6 }, 3, 'u1');
    expect(saved.version).toBe(4);
    expect(saved.sla).toMatchObject({ confirmWithinHours: 6, ndrResponseHours: 12 });
    const [sql, params] = query.mock.calls[0] as unknown as [string, unknown[]];
    expect(sql).toContain('version = $4');
    expect(params[3]).toBe(3);
  });

  it('rejects unknown sections, bad values and weights not adding up to 1', async () => {
    const { service } = setup(null);
    await expect(service.patch(ORG, 'channels', {}, 0, null)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(
      service.patch(ORG, 'allocation', { courierChosenAt: 'never' }, 0, null),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.patch(
        ORG,
        'allocation',
        { balancedWeights: { cost: 0.5, tat: 0.5, delivered: 0.5, rto: 0 } },
        0,
        null,
      ),
    ).rejects.toThrow('add up to 1');
  });

  it('mergeOrderSettings ignores unknown stored sections', () => {
    const merged = mergeOrderSettings({ channels: { x: 1 } }) as unknown as Record<string, unknown>;
    expect(merged.channels).toBeUndefined();
  });

  it('Phase 9 sections deep-merge, so a saved rule keeps the other rules', () => {
    const merged = mergeOrderSettings({
      confirmationAndRisk: { rules: { phoneInvalid: { enabled: false, weight: 25 } } },
    });
    expect(merged.confirmationAndRisk.rules.phoneInvalid.enabled).toBe(false);
    expect(merged.confirmationAndRisk.rules.codHighValue.weight).toBe(20);
    expect(merged.confirmationAndRisk.bands).toEqual({ medium: 40, high: 70 });
  });

  it('validates Phase 9 sections by shape', async () => {
    const { service } = setup(null);
    const bad = (section: string, body: Record<string, unknown>) =>
      expect(service.patch(ORG, section, body, 0, null)).rejects.toBeInstanceOf(
        BadRequestException,
      );
    await bad('invoicing', { invoiceAt: 'order' });
    await bad('invoicing', { einvoiceApplicable: true });
    await bad('confirmationAndRisk', { rules: { phoneInvalid: { weight: -1 } } });
    await bad('confirmationAndRisk', { rules: { addressQuality: { threshold: 6 } } });
    await bad('confirmationAndRisk', { bands: { medium: 80, high: 70 } });
    await bad('confirmationAndRisk', { surprise: true });
    await bad('pricing', { gatewayMdrPercent: { card: 120 } });
    await bad('holds', {
      reasons: [
        { code: 'a', label: 'A', autoRelease: 'none' },
        { code: 'a', label: 'B', autoRelease: 'none' },
      ],
    });
    await bad('holds', { reasons: [{ code: 'a', label: 'A', autoRelease: 'later' }] });
  });

  it('saves a valid Phase 9 patch', async () => {
    const { service } = setup(null);
    const saved = await service.patch(
      ORG,
      'confirmationAndRisk',
      { highAutoCancelAfterHours: 48, rules: { codHighValue: { thresholdPaise: 100000 } } },
      0,
      null,
    );
    expect(saved.confirmationAndRisk.highAutoCancelAfterHours).toBe(48);
    expect(saved.confirmationAndRisk.rules.codHighValue).toEqual({
      enabled: true,
      weight: 20,
      thresholdPaise: 100000,
    });
    const box = await service.patch(ORG, 'packaging', { defaultBoxPresetId: null }, 0, null);
    expect(box.packaging.defaultBoxPresetId).toBeNull();
  });

  it('merges the Phase 7 returns, refunds and RTO sections over their defaults', () => {
    const merged = mergeOrderSettings({
      returns: { returnWindowDays: 30 },
      refunds: { autoApproveUpToPaise: 0 },
    });
    expect(merged.returns.returnWindowDays).toBe(30);
    expect(merged.returns.requireQc).toBe(true);
    expect(merged.refunds).toEqual({ autoApproveUpToPaise: 0, secondApprovalAbovePaise: 2000000 });
    expect(merged.rto.claimAfterDays).toBe(7);
  });
});
