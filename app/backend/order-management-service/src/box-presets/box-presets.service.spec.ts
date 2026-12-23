import { ConflictException, NotFoundException } from '@nestjs/common';
import { BoxPresetsService } from './box-presets.service';

const ORG = '11111111-1111-4111-8111-111111111111';

function setup() {
  const calls: string[] = [];
  const execute = jest.fn(() => {
    calls.push('clear-default');
    return Promise.resolve({ affected: 1 });
  });
  const txRepo = {
    createQueryBuilder: jest.fn(() => ({
      update: () => ({ set: () => ({ where: () => ({ execute }) }) }),
    })),
    update: jest.fn(() => {
      calls.push('update');
      return Promise.resolve({ affected: 1 });
    }),
    create: jest.fn((v: object) => v),
    save: jest.fn((v: object) => {
      calls.push('save');
      return Promise.resolve({ ...v, id: 'new-id' });
    }),
  };
  const dataSource = {
    transaction: jest.fn((fn: (m: unknown) => unknown) => fn({ getRepository: () => txRepo })),
  };
  const presets = {
    findOne: jest.fn().mockResolvedValue({ id: 'new-id', name: 'Small', isDefault: true }),
    find: jest.fn().mockResolvedValue([]),
    delete: jest.fn().mockResolvedValue({ affected: 0 }),
  };
  const feeRules = { findOne: jest.fn().mockResolvedValue(null) };
  const service = new BoxPresetsService(dataSource as never, presets as never, feeRules as never);
  return { service, calls, txRepo, dataSource };
}

describe('BoxPresetsService', () => {
  it('a new default clears the old default first, in the same transaction', async () => {
    const { service, calls, dataSource } = setup();
    await service.create(ORG, {
      name: 'Small',
      lengthMm: 200,
      widthMm: 150,
      heightMm: 100,
      isDefault: true,
    });
    expect(calls).toEqual(['clear-default', 'save']);
    expect(dataSource.transaction).toHaveBeenCalledTimes(1);
  });

  it('a non-default preset leaves others alone', async () => {
    const { service, calls } = setup();
    await service.create(ORG, { name: 'Big', lengthMm: 400, widthMm: 300, heightMm: 200 });
    expect(calls).toEqual(['save']);
  });

  it('making an existing preset default clears, then updates', async () => {
    const { service, calls, txRepo } = setup();
    await service.update(ORG, 'new-id', { isDefault: true });
    expect(calls).toEqual(['clear-default', 'update']);
    expect(txRepo.update).toHaveBeenCalledWith(
      { id: 'new-id', organisationId: ORG },
      { isDefault: true },
    );
  });

  it('a duplicate name is a 409', async () => {
    const { service, txRepo } = setup();
    txRepo.save.mockRejectedValueOnce(Object.assign(new Error('dup'), { code: '23505' }));
    await expect(
      service.create(ORG, { name: 'Small', lengthMm: 1, widthMm: 1, heightMm: 1 }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('deleting a missing preset or fee rule is a 404', async () => {
    const { service } = setup();
    await expect(service.remove(ORG, 'x')).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.updateFeeRule(ORG, 'x', {})).rejects.toBeInstanceOf(NotFoundException);
  });
});
