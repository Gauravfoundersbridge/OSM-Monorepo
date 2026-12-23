import { ChannelProvider, ChannelStatus } from './types';

export interface CredentialField {
  key: string;
  label: string;
  secret?: boolean;
  placeholder?: string;
}

export interface ProviderMeta {
  label: string;
  auth: string;
  /** Portal channels have no API yet: orders come from an export upload with mapping. */
  fileBased: boolean;
  fields: CredentialField[];
}

/** §8.1 "authorise" step per provider. Credentials are write-only: never shown back. */
export const PROVIDERS: Record<ChannelProvider, ProviderMeta> = {
  shopify: {
    label: 'Shopify',
    auth: 'OAuth app install · webhooks',
    fileBased: false,
    fields: [
      { key: 'shopDomain', label: 'Shop domain', placeholder: 'brand.myshopify.com' },
      { key: 'accessToken', label: 'Admin API access token', secret: true },
      { key: 'webhookSecret', label: 'Webhook signing secret', secret: true },
    ],
  },
  amazon: {
    label: 'Amazon',
    auth: 'SP-API authorisation from Seller Central',
    fileBased: false,
    fields: [
      { key: 'sellerId', label: 'Seller id' },
      { key: 'marketplaceId', label: 'Marketplace id', placeholder: 'A21TJRUUN4KGV' },
      { key: 'refreshToken', label: 'LWA refresh token', secret: true },
      { key: 'clientId', label: 'LWA client id' },
      { key: 'clientSecret', label: 'LWA client secret', secret: true },
    ],
  },
  flipkart: {
    label: 'Flipkart',
    auth: 'Seller API keys',
    fileBased: false,
    fields: [
      { key: 'appId', label: 'Application id' },
      { key: 'appSecret', label: 'Application secret', secret: true },
      { key: 'locationId', label: 'Flipkart location id' },
    ],
  },
  myntra: { label: 'Myntra', auth: 'Portal export upload', fileBased: true, fields: [] },
  nykaa: { label: 'Nykaa', auth: 'Portal export upload', fileBased: true, fields: [] },
  meesho: { label: 'Meesho', auth: 'Portal export upload', fileBased: true, fields: [] },
  sandbox: {
    label: 'Sandbox',
    auth: 'Demo channel that generates test orders',
    fileBased: false,
    fields: [],
  },
};

export const PROVIDER_ORDER: ChannelProvider[] = [
  'shopify',
  'amazon',
  'flipkart',
  'myntra',
  'nykaa',
  'meesho',
  'sandbox',
];

/** The eight §8.1 steps of "Add channel". */
export const WIZARD_STEPS = [
  'Pick provider',
  'Authorise',
  'Verify',
  'Map listings',
  'Backfill',
  'Go live',
] as const;

export const STATUS_LABELS: Record<ChannelStatus, string> = {
  active: 'Active',
  paused: 'Paused',
  error: 'Error',
  disconnected: 'Disconnected',
};

/** `spill` tone for a connection (green / amber / red, as on the invoice and refund pills). */
export function channelTone(status: ChannelStatus, health?: string | null): string {
  if (status === 'error' || health === 'down') return 'red';
  if (status === 'paused' || status === 'disconnected' || health === 'degraded') return 'amber';
  return 'green';
}

/** Missing required (non-secret and secret) credential fields for the provider. */
export function missingCredentials(
  provider: ChannelProvider,
  values: Record<string, string>,
): string[] {
  return PROVIDERS[provider].fields
    .filter((f) => !(values[f.key] ?? '').trim())
    .map((f) => f.label);
}

/** §8.3 sellable to push = max(0, available − buffer), capped by the channel max. */
export function sellableQty(available: number, buffer: number, maxPush?: number | null): number {
  const qty = Math.max(0, Math.floor(available) - Math.max(0, Math.floor(buffer || 0)));
  return maxPush != null && maxPush >= 0 ? Math.min(qty, maxPush) : qty;
}

/** Score 0–1 as a percent label for mapping suggestions. */
export const scoreLabel = (score: number): string =>
  `${Math.round(Math.max(0, Math.min(1, score > 1 ? score / 100 : score)) * 100)}%`;

/** The endpoint is not deployed yet (404): pages show an empty state, not an error. */
export function isNotFound(error: unknown): boolean {
  return (error as { response?: { status?: number } } | null)?.response?.status === 404;
}
