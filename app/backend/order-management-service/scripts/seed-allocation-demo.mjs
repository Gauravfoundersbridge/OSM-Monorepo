// Phase 5 demo set-up (design note 06 "Seeds") through the real API: WMS stand-in stock (the
// default location full, one location short on every third SKU so split / hold show up), three
// example allocation rules (ClickPost priority list for high-value COD, fastest for North-East,
// 60/40 weighted split for prepaid), SLA definitions, location cut-offs, then auto-allocates the
// confirmed demo orders. Re-run safe: stock is set (not added), rules are matched by name, SLA
// definitions and cut-offs are replaced only when empty.
// Usage: npm run seed:allocation -w order-management-service  (service running on :3002)
const BASE = process.env.OMS_URL ?? 'http://localhost:3002/v1';
const ORG = process.env.ORGANISATION_ID ?? '00000000-0000-4000-8000-000000000001';
const headers = { 'x-organisation-id': ORG, 'content-type': 'application/json' };

const call = async (method, path, body) => {
  const response = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await response.json().catch(() => null);
  if (!response.ok)
    throw new Error(
      `${method} ${path}: ${response.status} ${JSON.stringify(json?.exceptionMessage ?? json)}`,
    );
  return json;
};
const itemsOf = (result) => (Array.isArray(result) ? result : (result?.items ?? []));

// ---- 0. SKU master for the open demo orders (allocation needs every line mapped to a SKU) ----
const known = new Set(
  itemsOf(await call('GET', '/skus?limit=200')).map((k) => k.code.toUpperCase()),
);
const open = [];
for (const status of ['received', 'pending_confirmation', 'confirmed', 'on_hold'])
  open.push(...itemsOf(await call('GET', `/orders?status=${status}&limit=200`)));
let addedSkus = 0;
for (const o of open) {
  const detail = await call('GET', `/orders/${o.id}`);
  for (const line of detail.lines ?? []) {
    const code = String(line.sku ?? '').trim();
    if (!code || known.has(code.toUpperCase()) || !/^[A-Za-z0-9][A-Za-z0-9._\/-]*$/.test(code))
      continue;
    await call('POST', '/skus', {
      code,
      title: line.titleSnapshot ?? line.title ?? code,
      weightG: 400,
      lengthMm: 250,
      breadthMm: 200,
      heightMm: 80,
    }).catch((e) => console.log(`  sku ${code} skipped: ${e.message}`));
    known.add(code.toUpperCase());
    addedSkus++;
  }
}
console.log(`skus: ${addedSkus} added for ${open.length} open orders`);

// ---- 1. Stock ----
const stock = itemsOf(await call('GET', '/stock-stub'));
const locationIds = [...new Set(stock.map((r) => r.locationId))];
const skuIds = [...new Set(stock.map((r) => r.skuId))];
const locations = itemsOf(await call('GET', '/locations?limit=100'));
const defaultLocation =
  locations.find((l) => l.isDefault && l.isActive) ?? locations.find((l) => l.isActive) ?? null;
const rows = stock.map((r) => {
  const skuIndex = skuIds.indexOf(r.skuId);
  const isDefault = r.locationId === defaultLocation?.id;
  const shortHere = !isDefault && locationIds.indexOf(r.locationId) === 1 && skuIndex % 3 === 0;
  const onHand = Math.max(r.reserved, isDefault ? 60 : shortHere ? 0 : 25);
  return { locationId: r.locationId, skuId: r.skuId, onHand };
});
if (rows.length) await call('PUT', '/stock-stub', { rows });
console.log(`stock: ${rows.length} location × SKU rows across ${locationIds.length} locations`);

// ---- 2. Rules ----
const accounts = itemsOf(await call('GET', '/couriers?limit=100')).filter(
  (a) => a.status === 'active' && a.kind !== 'aggregator',
);
const byProvider = (provider) => accounts.find((a) => a.provider === provider);
const modeOf = (a, preferred) => (a?.modes?.includes(preferred) ? preferred : a?.modes?.[0]);
const delhivery = byProvider('delhivery');
const bluedart = byProvider('bluedart');
const xpressbees = byProvider('xpressbees');
const existing = new Set(itemsOf(await call('GET', '/allocation-rules')).map((r) => r.name));
const rules = [
  delhivery &&
    bluedart && {
      name: 'High-value COD → Bluedart, then Delhivery',
      conditions: { paymentModes: ['cod'], orderValuePaise: { min: 500000 } },
      outcome: {
        kind: 'priority_list',
        couriers: [
          { courierAccountId: bluedart.id, mode: modeOf(bluedart, 'air') },
          { courierAccountId: delhivery.id, mode: modeOf(delhivery, 'surface') },
        ],
      },
    },
  {
    name: 'North-East → fastest',
    conditions: { destination: { zones: ['north_east'] } },
    outcome: { kind: 'strategy', strategy: 'fastest' },
  },
  delhivery &&
    xpressbees && {
      name: 'Prepaid load balance 60/40',
      conditions: { paymentModes: ['prepaid'] },
      outcome: {
        kind: 'weighted_split',
        couriers: [
          { courierAccountId: delhivery.id, mode: modeOf(delhivery, 'surface'), percent: 60 },
          { courierAccountId: xpressbees.id, mode: modeOf(xpressbees, 'surface'), percent: 40 },
        ],
      },
    },
].filter(Boolean);
for (const rule of rules) {
  if (existing.has(rule.name)) continue;
  await call('POST', '/allocation-rules', { ...rule, isActive: true });
  console.log(`rule: ${rule.name}`);
}

// ---- 3. SLA definitions and cut-offs ----
if (!itemsOf(await call('GET', '/sla-definitions')).length) {
  await call('PUT', '/sla-definitions', [
    { kind: 'confirm', hours: 4, businessHoursOnly: true },
    { kind: 'ship', hours: 24, businessHoursOnly: true },
    { channel: 'amazon', kind: 'ship', hours: 12, businessHoursOnly: false },
    { kind: 'pickup', hours: 4, businessHoursOnly: false },
    { kind: 'ndr_response', hours: 24, businessHoursOnly: false },
  ]);
  console.log('sla definitions: 5');
}
for (const id of locationIds) {
  if (itemsOf(await call('GET', `/locations/${id}/cutoffs`)).length) continue;
  await call('PUT', `/locations/${id}/cutoffs`, [
    { cutoffTime: '16:00', days: [1, 2, 3, 4, 5, 6] },
    ...(delhivery
      ? [{ courierAccountId: delhivery.id, cutoffTime: '17:30', days: [1, 2, 3, 4, 5] }]
      : []),
  ]);
}

// ---- 4. Allocate confirmed orders ----
const confirmed = itemsOf(await call('GET', '/orders?status=confirmed&limit=200')).map((o) => o.id);
if (confirmed.length) {
  const result = await call('POST', '/orders/bulk/allocate', { ids: confirmed });
  const outcomes = {};
  for (const r of result.results ?? [])
    outcomes[r.ok ? (r.outcome ?? 'allocated') : 'failed'] =
      (outcomes[`${r.ok ? (r.outcome ?? 'allocated') : 'failed'}`] ?? 0) + 1;
  console.log(`allocate ${confirmed.length} confirmed orders →`, outcomes);
  for (const r of (result.results ?? []).filter((x) => !x.ok).slice(0, 5))
    console.log(`  ${r.id}: ${r.error}`);
} else console.log('no confirmed orders to allocate');
