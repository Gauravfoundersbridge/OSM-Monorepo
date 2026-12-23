/**
 * Inventory push (Build Spec 1 §10 "Inventory push", §8.3): sellable = max(0, available − buffer)
 * capped at max push; buffer per listing, else per channel, else global (0). FBA / FBF listings
 * and paused channels are never pushed.
 */
export type PushExclusion =
  'fba' | 'fbf' | 'paused' | 'disconnected' | 'unmapped' | 'sync_off' | 'push_off' | 'no_api';

export function effectiveBuffer(
  listingBuffer: number | null | undefined,
  channelBuffer: number | null | undefined,
  globalBuffer = 0,
): number {
  const pick = listingBuffer ?? channelBuffer ?? globalBuffer;
  return Math.max(0, Math.floor(pick || 0));
}

export function sellableQty(
  available: number,
  buffer: number,
  maxPush: number | null | undefined,
): number {
  const qty = Math.max(0, Math.floor(available) - Math.max(0, buffer));
  return maxPush !== null && maxPush !== undefined && maxPush >= 0 ? Math.min(qty, maxPush) : qty;
}

export function pushExclusion(input: {
  fulfilmentType: string;
  connectionStatus: string;
  masterSku: string | null;
  syncEnabled: boolean;
  inventoryPush: boolean | undefined;
  provider: string;
}): PushExclusion | null {
  if (input.fulfilmentType === 'fba') return 'fba';
  if (input.fulfilmentType === 'fbf') return 'fbf';
  if (input.connectionStatus === 'disconnected') return 'disconnected';
  if (input.connectionStatus === 'paused') return 'paused';
  if (input.inventoryPush === false) return 'push_off';
  if (!input.syncEnabled) return 'sync_off';
  if (!input.masterSku) return 'unmapped';
  if (['file', 'myntra', 'nykaa', 'meesho'].includes(input.provider)) return 'no_api';
  return null;
}
