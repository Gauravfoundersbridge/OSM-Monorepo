import { NotFoundException } from '@nestjs/common';
import { Repository } from 'typeorm';
import { CourierAccount } from '../couriers/courier-account.entity';
import { CourierAccountsService } from '../couriers/courier-accounts.service';
import { InMemoryRepository } from '../couriers/testing/in-memory-repository';
import { Location } from '../master-data/entities/location.entity';
import { Pincode } from '../master-data/entities/pincode.entity';
import { RateCard } from '../rate-cards/rate-card.entity';
import { EffectiveRateCard, RateCardsService } from '../rate-cards/rate-cards.service';
import { ServiceabilityService } from '../serviceability/serviceability.service';
import { ShippingRatesService } from './shipping-rates.service';

const ORG = '0b5f7c1e-7a2d-4d3e-9a51-2f3b4c5d6e7f';
const OTHER = '9f8e7d6c-5b4a-4321-8fed-cba987654321';

const account = (id: string, label: string, extra: Partial<CourierAccount> = {}) =>
  ({
    id,
    organisationId: ORG,
    label,
    provider: 'delhivery',
    modes: ['surface'],
    services: ['cod', 'prepaid', 'reverse'],
    parentAccountId: null,
    ...extra,
  }) as CourierAccount;

const card = (id: string, chargePaise: number): EffectiveRateCard => ({
  card: {
    id,
    version: 3,
    zoneScheme: 'standard',
    volumetricDivisor: 5000,
    minChargeableG: 0,
    fuelSurchargePct: 0,
    codFeeFixedPaise: 3000,
    codFeePct: 2,
    codFeeRule: 'higher',
    rtoRule: 'same',
    rtoFixedPaise: 0,
    reversePickupPaise: 5000,
    gstPct: 18,
  } as RateCard,
  slabs: ['A', 'B', 'C', 'D', 'E'].map((zone) => ({
    mode: 'surface',
    zone,
    slabFromG: 0,
    slabToG: 500,
    chargePaise,
    additionalPerG: 500,
    additionalChargePaise: chargePaise,
    tatDays: 4,
  })),
  rules: [],
});

function setup() {
  const accounts = [
    account('acc-cheap', 'Cheap but blocked'),
    account('acc-mid', 'Mid'),
    account('acc-dear', 'Dear'),
    account('acc-nocard', 'No card'),
    account('acc-prepaid', 'Prepaid only', { services: ['prepaid'] }),
  ];
  const cards = new Map<string, EffectiveRateCard>([
    ['acc-cheap', card('c1', 2000)],
    ['acc-mid', card('c2', 4000)],
    ['acc-dear', card('c3', 6000)],
    ['acc-prepaid', card('c4', 1000)],
  ]);
  const ok = { serviceable: true, preferred: false, tatDays: 2 };
  const check = jest.fn(
    async () =>
      new Map([
        [
          'acc-cheap',
          { serviceable: false, reason: 'Blocked for this pincode: flooding', preferred: false },
        ],
        ['acc-mid', ok],
        ['acc-dear', { ...ok, preferred: true }],
        ['acc-nocard', ok],
        ['acc-prepaid', ok],
      ] as [string, unknown][]),
  );
  const listActive = jest.fn(async (org: string) => (org === ORG ? accounts : []));
  const findEffective = jest.fn(async (org: string) => (org === ORG ? cards : new Map()));
  const pincodes = new InMemoryRepository<Record<string, unknown>>();
  pincodes.rows.push(
    { pincode: '110001', city: 'New Delhi', state: 'Delhi', isMetro: true },
    { pincode: '400001', city: 'Mumbai', state: 'Maharashtra', isMetro: true },
  );
  const locations = new InMemoryRepository<Record<string, unknown>>();
  locations.rows.push({ id: 'loc-1', organisationId: ORG, pincode: '110001' });
  const service = new ShippingRatesService(
    { listActive } as unknown as CourierAccountsService,
    { findEffective } as unknown as RateCardsService,
    { check } as unknown as ServiceabilityService,
    locations as unknown as Repository<Location>,
    pincodes as unknown as Repository<Pincode>,
  );
  return { service, check, listActive, findEffective };
}

describe('ShippingRatesService', () => {
  it('quotes every active account: serviceable first by total, unserviceable flagged', async () => {
    const { service, check } = setup();
    const result = await service.rates(ORG, {
      fromPincode: '110001',
      toPincode: '400001',
      weightG: 400,
      paymentMode: 'cod',
      codAmountPaise: 100000,
    });
    expect(result.zoneByAccount['acc-mid']).toBe('C');
    expect(result.to).toEqual({ pincode: '400001', city: 'Mumbai', state: 'Maharashtra' });
    expect(result.quotes.map((q) => [q.courierAccountId, q.serviceable])).toEqual([
      ['acc-mid', true],
      ['acc-dear', true],
      ['acc-prepaid', false],
      ['acc-cheap', false],
      ['acc-nocard', false],
    ]);
    const mid = result.quotes[0];
    // freight 4000 + COD max(3000, 2% of 100000 = 2000) = 3000; GST 18% of 7000 = 1260.
    expect(mid).toMatchObject({
      zone: 'C',
      mode: 'surface',
      freightPaise: 4000,
      codFeePaise: 3000,
      gstPaise: 1260,
      totalPaise: 8260,
      tatDays: 2,
      rateCardId: 'c2',
      rateCardVersion: 3,
    });
    expect(result.quotes[1].preferred).toBe(true);
    expect(result.quotes.find((q) => q.courierAccountId === 'acc-cheap')).toMatchObject({
      reason: 'Blocked for this pincode: flooding',
      totalPaise: 5900, // (2000 freight + 3000 COD) × 1.18
    });
    expect(result.quotes.find((q) => q.courierAccountId === 'acc-prepaid')?.reason).toMatch(
      /cash on delivery/,
    );
    expect(result.quotes.find((q) => q.courierAccountId === 'acc-nocard')).toMatchObject({
      reason: 'No active rate card',
      totalPaise: null,
    });
    expect(check).toHaveBeenCalledWith(
      ORG,
      expect.objectContaining({ pincode: '400001', paymentMode: 'cod' }),
    );
  });

  it('uses the ship-from location of the same tenant only', async () => {
    const { service } = setup();
    const result = await service.rates(ORG, {
      shipFromLocationId: 'loc-1',
      toPincode: '110001',
      weightG: 400,
      paymentMode: 'prepaid',
    });
    expect(result.from.pincode).toBe('110001');
    expect(result.zoneByAccount['acc-mid']).toBe('A');
    await expect(
      service.rates(OTHER, {
        shipFromLocationId: 'loc-1',
        toPincode: '110001',
        weightG: 1,
        paymentMode: 'prepaid',
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('scopes accounts and cards to the tenant', async () => {
    const { service, listActive, findEffective } = setup();
    const result = await service.rates(OTHER, {
      fromPincode: '110001',
      toPincode: '400001',
      weightG: 400,
      paymentMode: 'prepaid',
    });
    expect(listActive).toHaveBeenCalledWith(OTHER);
    expect(findEffective).toHaveBeenCalledWith(OTHER, []);
    expect(result.quotes).toEqual([]);
  });
});
