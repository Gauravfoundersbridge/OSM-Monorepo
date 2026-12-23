import type { ChannelProvider } from '../channel.entities';
import { AmazonAdapter } from './amazon.adapter';
import type { ChannelAdapter } from './channel-adapter';
import { FileAdapter } from './file.adapter';
import { FlipkartAdapter } from './flipkart.adapter';
import { SandboxAdapter } from './sandbox.adapter';
import { ShopifyAdapter } from './shopify.adapter';

/** Credential fields per provider (shown on the connect form; values encrypted at rest). */
export const CHANNEL_CREDENTIAL_FIELDS: Record<ChannelProvider, string[]> = {
  shopify: ['shopDomain', 'accessToken', 'webhookSecret'],
  amazon: ['sellerId', 'marketplaceId', 'refreshToken', 'clientId', 'clientSecret'],
  flipkart: ['appId', 'appSecret', 'locationId'],
  myntra: [],
  nykaa: [],
  meesho: [],
  file: [],
  sandbox: [],
};

/** Marketplaces: platform fee applies, PII may be masked, write-back via their APIs. */
export const MARKETPLACE_PROVIDERS: readonly ChannelProvider[] = [
  'amazon',
  'flipkart',
  'myntra',
  'nykaa',
  'meesho',
];

/** File-upload providers (no API yet). */
export const FILE_PROVIDERS: readonly ChannelProvider[] = ['myntra', 'nykaa', 'meesho', 'file'];

const shopify = new ShopifyAdapter();
const amazon = new AmazonAdapter();
const flipkart = new FlipkartAdapter();

export function adapterFor(provider: ChannelProvider): ChannelAdapter {
  switch (provider) {
    case 'shopify':
      return shopify;
    case 'amazon':
      return amazon;
    case 'flipkart':
      return flipkart;
    case 'sandbox':
      return new SandboxAdapter();
    default:
      return new FileAdapter(provider);
  }
}
