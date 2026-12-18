import type { AdapterContext, CourierAdapter } from './courier-adapter';
import { DelhiveryAdapter } from './delhivery.adapter';

/**
 * Live adapter per provider (Build Spec 1 §13; design note 09). A provider missing here runs on
 * the sandbox adapter. Aggregator children resolve to their parent's provider.
 */
export const LIVE_ADAPTERS: Record<string, (ctx: AdapterContext) => CourierAdapter> = {
  delhivery: (ctx) =>
    new DelhiveryAdapter(
      ctx.baseUrl,
      { apiToken: ctx.credentials.apiToken, clientName: ctx.credentials.clientName },
      ctx.http,
      ctx.awbPool,
    ),
};

export const LIVE_PROVIDERS = () => Object.keys(LIVE_ADAPTERS);
