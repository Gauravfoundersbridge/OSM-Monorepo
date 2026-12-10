import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Repository } from 'typeorm';
import { Location } from '../master-data/entities/location.entity';
import { RateCard } from '../rate-cards/rate-card.entity';
import { CourierAccount } from './courier-account.entity';
import { CourierAccountsService } from './courier-accounts.service';
import { CredentialsCipher } from './credentials-cipher';
import { InMemoryRepository } from './testing/in-memory-repository';

const ORG = '0b5f7c1e-7a2d-4d3e-9a51-2f3b4c5d6e7f';
const OTHER = '9f8e7d6c-5b4a-4321-8fed-cba987654321';
const SECRET = 'dlv-token-123456';

function setup() {
  const accounts = new InMemoryRepository<CourierAccount & Record<string, unknown>>();
  // Stand-in for the addSelect(credentials_enc) query: the fake rows keep every column.
  (accounts as unknown as Record<string, unknown>).createQueryBuilder = () => {
    let params: Record<string, string> = {};
    const qb = {
      addSelect: () => qb,
      where: (_: string, p: Record<string, string>) => ((params = p), qb),
      getOne: async () =>
        accounts.rows.find(
          (r) => r.id === params.id && r.organisationId === params.organisationId,
        ) ?? null,
    };
    return qb;
  };
  const cards = new InMemoryRepository<RateCard & Record<string, unknown>>();
  const locations = new InMemoryRepository<Location & Record<string, unknown>>();
  const cipher = new CredentialsCipher({
    getOrThrow: () => ({ courierCredentialsKey: 'c'.repeat(64) }),
  } as unknown as ConfigService);
  const service = new CourierAccountsService(
    accounts as unknown as Repository<CourierAccount>,
    cards as unknown as Repository<RateCard>,
    locations as unknown as Repository<Location>,
    cipher,
  );
  return { service, accounts, cards, locations };
}

describe('CourierAccountsService', () => {
  it('creates an account with provider defaults in the tenant', async () => {
    const { service } = setup();
    const view = await service.create(ORG, { provider: 'delhivery', label: 'Delhivery main' });
    expect(view).toMatchObject({
      provider: 'delhivery',
      kind: 'direct',
      modes: ['surface', 'express'],
      volumetricDivisor: 5000,
      credentialsStatus: 'missing',
      status: 'active',
      version: 1,
      activeRateCard: null,
      serviceablePincodes: 0,
    });
    await expect(service.get(OTHER, view.id)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('rejects modes, services and credential fields the provider does not have', async () => {
    const { service } = setup();
    await expect(
      service.create(ORG, { provider: 'shadowfax', label: 'SFX', modes: ['air'] }),
    ).rejects.toThrow(/does not offer air/);
    const account = await service.create(ORG, { provider: 'delhivery', label: 'D' });
    await expect(service.setCredentials(ORG, account.id, { password: 'x' })).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('stores credentials encrypted and never returns or echoes them', async () => {
    const { service, accounts } = setup();
    const account = await service.create(ORG, { provider: 'delhivery', label: 'D' });
    const partial = await service.setCredentials(ORG, account.id, { apiToken: SECRET });
    expect(partial).toEqual({ credentialsStatus: 'missing', missingFields: ['clientName'] });
    const full = await service.setCredentials(ORG, account.id, { clientName: 'BRAND' });
    expect(full.credentialsStatus).toBe('untested');
    expect(JSON.stringify(accounts.rows)).not.toContain(SECRET);
    expect(accounts.rows[0].credentialsEnc).toMatch(/^v1:/);
    const view = await service.get(ORG, account.id);
    expect(JSON.stringify(view)).not.toContain(SECRET);
    expect(view).not.toHaveProperty('credentialsEnc');
    const list = await service.test(ORG, account.id);
    expect(JSON.stringify(list)).not.toContain(SECRET);
  });

  it('test passes only when every required field is present', async () => {
    const { service } = setup();
    const account = await service.create(ORG, { provider: 'ecom_express', label: 'Ecom' });
    await service.setCredentials(ORG, account.id, { username: 'u' });
    const failed = await service.test(ORG, account.id);
    expect(failed).toMatchObject({ ok: false, credentialsStatus: 'failed' });
    expect(failed.message).toContain('Password');
    await service.setCredentials(ORG, account.id, { password: 'p' });
    const ok = await service.test(ORG, account.id);
    expect(ok).toMatchObject({ ok: true, credentialsStatus: 'ok' });
    expect((await service.get(ORG, account.id)).lastTestedAt).toBeInstanceOf(Date);
  });

  it('refuses a PATCH made against an old version', async () => {
    const { service } = setup();
    const account = await service.create(ORG, { provider: 'dtdc', label: 'DTDC' });
    const updated = await service.update(ORG, account.id, { label: 'DTDC air' }, 1);
    expect(updated).toMatchObject({ label: 'DTDC air', version: 2 });
    await expect(service.update(ORG, account.id, { status: 'paused' }, 1)).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('registers only locations of the same tenant', async () => {
    const { service, locations } = setup();
    const account = await service.create(ORG, { provider: 'delhivery', label: 'D' });
    const mine = await locations.save({ organisationId: ORG, pincode: '110001' } as never);
    const theirs = await locations.save({ organisationId: OTHER, pincode: '400001' } as never);
    await expect(
      service.registerLocation(ORG, account.id, { locationId: (theirs as Location).id }),
    ).rejects.toBeInstanceOf(NotFoundException);
    const view = await service.registerLocation(ORG, account.id, {
      locationId: (mine as Location).id,
      courierCode: 'BRAND-DEL-WH1',
    });
    expect(view.registeredLocations).toEqual([
      expect.objectContaining({ courierCode: 'BRAND-DEL-WH1', status: 'registered' }),
    ]);
  });

  it('puts couriers under an aggregator, sharing its credentials', async () => {
    const { service } = setup();
    const direct = await service.create(ORG, { provider: 'dtdc', label: 'DTDC' });
    await expect(
      service.create(ORG, { provider: 'delhivery', label: 'X', parentAccountId: direct.id }),
    ).rejects.toThrow(/must be an aggregator/);
    const parent = await service.create(ORG, { provider: 'shiprocket', label: 'Shiprocket' });
    const child = await service.create(ORG, {
      provider: 'delhivery',
      label: 'Delhivery via SR',
      parentAccountId: parent.id,
      aggregatorCourierId: '12',
    });
    expect(child).toMatchObject({ parentAccountId: parent.id, credentialsStatus: 'inherited' });
    await expect(service.setCredentials(ORG, child.id, { apiToken: 'x' })).rejects.toThrow(
      /aggregator/,
    );
    await service.setCredentials(ORG, parent.id, { email: 'a@b.in', password: 'pw' });
    expect(await service.test(ORG, child.id)).toMatchObject({
      ok: true,
      credentialsStatus: 'inherited',
    });
  });

  it('shows the active rate card on the account', async () => {
    const { service, cards } = setup();
    const account = await service.create(ORG, { provider: 'delhivery', label: 'D' });
    await cards.save({
      organisationId: ORG,
      courierAccountId: account.id,
      name: 'FY27',
      version: 2,
      status: 'active',
    } as never);
    expect((await service.get(ORG, account.id)).activeRateCard).toMatchObject({
      name: 'FY27',
      version: 2,
    });
  });
});
