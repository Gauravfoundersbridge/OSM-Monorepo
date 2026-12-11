import { afterEach, describe, expect, it } from 'vitest';
import { apiClient, organisationId } from './client';
import { DEV_BRANDS, configuredBrands, selectBrand, selectedBrandId } from './brands';

const URBAN = '00000000-0000-4000-8000-000000000002';

describe('brands', () => {
  afterEach(() => {
    localStorage.clear();
    window.__ENV__ = {};
  });

  it('defaults to the two development brands', () => {
    expect(configuredBrands()).toEqual(DEV_BRANDS);
  });

  it('reads BRANDS from env.js, as JSON text or an array', () => {
    window.__ENV__ = { BRANDS: '[{"id":"b-1","name":"One"}]' };
    expect(configuredBrands()).toEqual([{ id: 'b-1', name: 'One' }]);
    window.__ENV__ = { BRANDS: [{ id: 'b-2', name: 'Two' }] };
    expect(configuredBrands()).toEqual([{ id: 'b-2', name: 'Two' }]);
  });

  it('sends the selected brand as x-organisation-id', async () => {
    selectBrand(URBAN);
    expect(selectedBrandId()).toBe(URBAN);
    expect(organisationId()).toBe(URBAN);
    const handler = (
      apiClient.interceptors.request as unknown as {
        handlers: { fulfilled: (c: { headers: Record<string, string> }) => unknown }[];
      }
    ).handlers[0];
    const config = (await handler.fulfilled({ headers: {} })) as {
      headers: Record<string, string>;
    };
    expect(config.headers['x-organisation-id']).toBe(URBAN);
  });

  it('ignores a stored brand that is no longer configured', () => {
    selectBrand('not-a-brand');
    expect(selectedBrandId()).toBeNull();
    window.__ENV__ = { ORGANISATION_ID: 'org-from-env' };
    expect(organisationId()).toBe('org-from-env');
  });
});
