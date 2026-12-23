// Phase 10 demo data (design note 11) through the real API: sandbox channel connections
// (a "Shopify-like" web store and a marketplace), order + listing syncs, listings mapped to
// master SKUs (a few left unmapped for the Unmapped tab), buffers, an inventory push, a brand API
// key and a (paused) webhook subscription. Re-run safe: connections are found by name.
// Usage: npm run seed:p10 -w order-management-service  (service running on :3002)
const BASE = process.env.OMS_URL ?? 'http://localhost:3002/v1';
const ORG = process.env.ORGANISATION_ID ?? '00000000-0000-4000-8000-000000000001';

const call = async (method, path, body) => {
  const response = await fetch(`${BASE}${path}`, {
    method,
    headers: { 'x-organisation-id': ORG, 'content-type': 'application/json', 'x-user-id': 'seed' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await response.json().catch(() => null);
  if (!response.ok)
    throw new Error(
      `${method} ${path}: ${response.status} ${JSON.stringify(json?.exceptionMessage ?? json)}`,
    );
  return json;
};
const items = (r) => (Array.isArray(r) ? r : (r?.items ?? []));
const step = async (label, fn) => {
  try {
    return await fn();
  } catch (error) {
    console.warn(`  ${label}: ${error.message}`);
    return null;
  }
};

// 1. Connections.
const CONNECTIONS = [
  {
    name: 'Demo web store (sandbox)',
    storeId: 'demo-store',
    settings: { inventoryPush: true, bufferDefault: 2, maxPush: 50 },
  },
  {
    name: 'Demo marketplace (sandbox)',
    storeId: 'demo-marketplace',
    settings: { inventoryPush: true, bufferDefault: 5, maxPush: 30 },
  },
];
const existing = items(await call('GET', '/channels'));
const connections = [];
for (const c of CONNECTIONS) {
  const found = existing.find((e) => e.name === c.name);
  const conn =
    found ??
    (await step(`connect ${c.name}`, () =>
      call('POST', '/channels', { provider: 'sandbox', autoConfirm: true, ...c }),
    ));
  if (conn) connections.push(conn);
}
console.log(`Connections: ${connections.map((c) => c.name).join(', ')}`);

// 2. Orders and listings.
for (const c of connections) {
  const sync = await step(`sync ${c.name}`, () => call('POST', `/channels/${c.id}/sync`, {}));
  const listings = await step(`listings ${c.name}`, () =>
    call('POST', `/channels/${c.id}/listings/sync`, {}),
  );
  console.log(
    `  ${c.name}: orders ${JSON.stringify(sync?.created ?? sync?.counts ?? sync)} · listings ${JSON.stringify(listings?.fetched ?? listings?.count ?? listings)}`,
  );
}

// 3. Map most unmapped listings through their best suggestion; leave 3 unmapped for the demo.
const unmapped = items(await call('GET', '/listings?tab=unmapped&limit=200'));
let mapped = 0;
for (const l of unmapped.slice(3)) {
  const suggestions = await step(`suggest ${l.channelSku}`, () =>
    call('GET', `/listings/${l.id}/suggestions`),
  );
  const best = items(suggestions)[0];
  if (
    best?.sku &&
    (await step(`map ${l.channelSku}`, () =>
      call('POST', `/listings/${l.id}/map`, { sku: best.sku }),
    ))
  )
    mapped += 1;
}
console.log(
  `Listings mapped via suggestions: ${mapped}; left unmapped: ${Math.min(3, unmapped.length)}`,
);

// 4. Inventory push.
console.log(
  'Inventory push:',
  JSON.stringify(await step('push', () => call('POST', '/inventory-sync/push', {}))),
);

// 5. Developer settings: one API key and a paused webhook subscription.
const keys = items(await call('GET', '/api-keys'));
if (!keys.some((k) => k.name === 'Demo ERP' && !k.revokedAt)) {
  const key = await step('api key', () =>
    call('POST', '/api-keys', {
      name: 'Demo ERP',
      scopes: ['orders.read', 'orders.write', 'tracking.read'],
    }),
  );
  if (key?.key) console.log(`API key (shown once): ${key.key}`);
}
const hooks = items(await call('GET', '/webhooks'));
if (!hooks.some((h) => h.url === 'https://example.com/oms-webhook')) {
  const hook = await step('webhook', () =>
    call('POST', '/webhooks', {
      url: 'https://example.com/oms-webhook',
      eventTypes: ['order.created', 'shipment.status_changed'],
      active: false,
    }),
  );
  if (hook?.id && hook.active !== false)
    await step('pause webhook', () => call('PATCH', `/webhooks/${hook.id}`, { active: false }));
}

const facets = (await call('GET', '/listings?tab=all&limit=1')).facets?.tab ?? {};
console.log('Listings:', JSON.stringify(facets));
