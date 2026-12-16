import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Repository } from 'typeorm';
import { Pincode } from './entities/pincode.entity';
import { PincodesService } from './pincodes.service';

const PUNE: Pincode = {
  pincode: '411004',
  city: 'Pune',
  district: 'Pune',
  state: 'Maharashtra',
  stateCode: '27',
  zone: 'west',
  isMetro: true,
  isServiceableHint: true,
  lat: null,
  lng: null,
  updatedAt: new Date(),
};

function builder(rows: Pincode[]) {
  const b = {
    where: jest.fn(),
    orderBy: jest.fn(),
    limit: jest.fn(),
    getMany: jest.fn(async () => rows),
  };
  b.where.mockReturnValue(b);
  b.orderBy.mockReturnValue(b);
  b.limit.mockReturnValue(b);
  return b;
}

describe('PincodesService', () => {
  it('looks up a pincode (spaces ignored) and returns the view', async () => {
    const findOne = jest.fn(async () => PUNE);
    const service = new PincodesService({ findOne } as unknown as Repository<Pincode>);
    await expect(service.lookup(' 411 004')).resolves.toEqual({
      pincode: '411004',
      city: 'Pune',
      district: 'Pune',
      state: 'Maharashtra',
      stateCode: '27',
      zone: 'west',
      isMetro: true,
      isServiceableHint: true,
    });
    expect(findOne).toHaveBeenCalledWith({ where: { pincode: '411004' } });
  });

  it('rejects malformed pincodes without querying', async () => {
    const findOne = jest.fn();
    const service = new PincodesService({ findOne } as unknown as Repository<Pincode>);
    for (const bad of ['011004', '41100', '4110045', 'abcdef'])
      await expect(service.lookup(bad)).rejects.toBeInstanceOf(BadRequestException);
    expect(findOne).not.toHaveBeenCalled();
  });

  it('answers 404 for a pincode not in the master', async () => {
    const service = new PincodesService({
      findOne: jest.fn(async () => null),
    } as unknown as Repository<Pincode>);
    await expect(service.lookup('999999')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('searches by pincode prefix for digits and by city otherwise', async () => {
    const b = builder([PUNE]);
    const service = new PincodesService({
      createQueryBuilder: () => b,
    } as unknown as Repository<Pincode>);
    const page = await service.search('411');
    expect(b.where).toHaveBeenCalledWith('p.pincode LIKE :prefix', { prefix: '411%' });
    expect(page).toMatchObject({ total: 1, nextCursor: null, items: [{ pincode: '411004' }] });

    await service.search('pu%ne');
    expect(b.where).toHaveBeenLastCalledWith('(p.city ILIKE :name OR p.district ILIKE :name)', {
      name: '%pu\\%ne%',
    });
  });
});
