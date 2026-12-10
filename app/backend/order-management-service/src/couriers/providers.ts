/**
 * Courier provider catalogue (Build Spec 1 §8.4, §13 courier table). What a brand can add as a
 * courier account and which credential fields each provider needs. No courier API is called in
 * Phase 2: the fields are only checked for presence (connectors arrive in P3 / P8).
 */

export const COURIER_MODES = ['surface', 'air', 'express'] as const;
export type CourierMode = (typeof COURIER_MODES)[number];

export const COURIER_SERVICES = ['cod', 'prepaid', 'reverse', 'heavy'] as const;
export type CourierService = (typeof COURIER_SERVICES)[number];

export type ProviderKind = 'direct' | 'aggregator';

export interface CredentialField {
  key: string;
  label: string;
  /** Secret fields are masked on screens; no credential value is ever returned by the API. */
  secret: boolean;
  required: boolean;
}

export interface CourierProvider {
  code: string;
  name: string;
  kind: ProviderKind;
  modes: CourierMode[];
  services: CourierService[];
  defaultDivisor: number;
  /** How tracking updates arrive (§13): courier webhook, or our poller. */
  defaultTracking: 'webhook' | 'polling';
  credentialFields: CredentialField[];
  notes?: string;
}

const field = (key: string, label: string, secret: boolean, required = true): CredentialField => ({
  key,
  label,
  secret,
  required,
});

const ALL_SERVICES: CourierService[] = ['cod', 'prepaid', 'reverse', 'heavy'];

export const COURIER_PROVIDERS: readonly CourierProvider[] = [
  {
    code: 'delhivery',
    name: 'Delhivery',
    kind: 'direct',
    modes: ['surface', 'express'],
    services: ALL_SERVICES,
    defaultDivisor: 5000,
    defaultTracking: 'webhook',
    credentialFields: [
      field('apiToken', 'API token', true),
      field('clientName', 'Client name', false),
    ],
    notes: 'Each pickup location must be registered with Delhivery before labels work.',
  },
  {
    code: 'bluedart',
    name: 'Blue Dart',
    kind: 'direct',
    modes: ['air', 'surface'],
    services: ['cod', 'prepaid', 'reverse'],
    defaultDivisor: 5000,
    defaultTracking: 'webhook',
    credentialFields: [
      field('loginId', 'Login ID', false),
      field('licenseKey', 'License key', true),
      field('areaCode', 'Area code', false),
      field('customerCode', 'Customer code', false),
      field('productCode', 'Product code', false, false),
    ],
  },
  {
    code: 'xpressbees',
    name: 'Xpressbees',
    kind: 'direct',
    modes: ['surface', 'air'],
    services: ALL_SERVICES,
    defaultDivisor: 5000,
    defaultTracking: 'webhook',
    credentialFields: [
      field('b2cToken', 'B2C token', true),
      field('b2bToken', 'B2B token', true, false),
    ],
  },
  {
    code: 'ecom_express',
    name: 'Ecom Express',
    kind: 'direct',
    modes: ['surface', 'express'],
    services: ['cod', 'prepaid', 'reverse'],
    defaultDivisor: 5000,
    defaultTracking: 'webhook',
    credentialFields: [field('username', 'Username', false), field('password', 'Password', true)],
  },
  {
    code: 'dtdc',
    name: 'DTDC',
    kind: 'direct',
    modes: ['surface', 'air', 'express'],
    services: ['cod', 'prepaid', 'reverse'],
    defaultDivisor: 5000,
    defaultTracking: 'polling',
    credentialFields: [
      field('accessToken', 'Access token', true),
      field('customerCode', 'Customer code', false, false),
    ],
  },
  {
    code: 'shadowfax',
    name: 'Shadowfax',
    kind: 'direct',
    modes: ['surface', 'express'],
    services: ['cod', 'prepaid', 'reverse'],
    defaultDivisor: 5000,
    defaultTracking: 'webhook',
    credentialFields: [field('token', 'API token', true)],
  },
  {
    code: 'ekart',
    name: 'Ekart',
    kind: 'direct',
    modes: ['surface', 'express'],
    services: ['cod', 'prepaid', 'reverse'],
    defaultDivisor: 5000,
    defaultTracking: 'webhook',
    credentialFields: [
      field('clientId', 'Client ID', false),
      field('username', 'Username', false),
      field('password', 'Password', true),
    ],
  },
  {
    code: 'shiprocket',
    name: 'Shiprocket',
    kind: 'aggregator',
    modes: ['surface', 'air', 'express'],
    services: ALL_SERVICES,
    defaultDivisor: 5000,
    defaultTracking: 'webhook',
    credentialFields: [
      field('email', 'API user email', false),
      field('password', 'API user password', true),
    ],
    notes: 'Aggregator: add the couriers you use through Shiprocket as child accounts.',
  },
  {
    code: 'clickpost',
    name: 'ClickPost',
    kind: 'aggregator',
    modes: ['surface', 'air', 'express'],
    services: ALL_SERVICES,
    defaultDivisor: 5000,
    defaultTracking: 'webhook',
    credentialFields: [field('username', 'Username', false), field('apiKey', 'API key', true)],
    notes: 'Aggregator: add the couriers you use through ClickPost as child accounts.',
  },
];

export function findProvider(code: string): CourierProvider | undefined {
  return COURIER_PROVIDERS.find((p) => p.code === code);
}

export const PROVIDER_CODES = COURIER_PROVIDERS.map((p) => p.code);

/** Required credential fields that are missing or blank in `values`. */
export function missingCredentialFields(
  provider: CourierProvider,
  values: Record<string, string>,
): CredentialField[] {
  return provider.credentialFields.filter(
    (f) => f.required && (typeof values[f.key] !== 'string' || values[f.key].trim() === ''),
  );
}
