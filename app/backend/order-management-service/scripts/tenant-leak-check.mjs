// Build Spec 1 §16 #16 leak suite (P1-16): every OMS read endpoint, called as a second
// organisation, must return nothing of the first organisation's data.
// Usage: npm run check:tenant-leak -w order-management-service  (service running on :3002)
const BASE = process.env.OMS_URL ?? 'http://localhost:3002/v1';
const OWNER = process.env.OWNER_ORG ?? '00000000-0000-4000-8000-000000000001';
const INTRUDER = '11111111-1111-4111-8111-111111111111';

const get = async (path, org) => {
  const response = await fetch(`${BASE}${path}`, { headers: { 'x-organisation-id': org } });
  return { status: response.status, body: await response.json().catch(() => null) };
};

const owner = await get('/orders?limit=5', OWNER);
if (owner.status !== 200 || !owner.body.items.length) {
  console.error('Owner organisation has no orders; seed demo data first.');
  process.exit(2);
}
const orderId = owner.body.items[0].id;
const customer = (await get('/customers?limit=1', OWNER)).body?.items?.[0];
const shipment = (await get('/shipments?limit=1', OWNER)).body?.items?.[0];
const manifest = (await get('/shipments/manifests?limit=1', OWNER)).body?.items?.[0];
const pickup = (await get('/shipments/pickups?limit=1', OWNER)).body?.items?.[0];
const location = (await get('/locations?limit=1', OWNER)).body?.items?.[0];
const ret = (await get('/returns?tab=all&limit=1', OWNER)).body?.items?.[0];
const refund = (await get('/refunds?tab=all&limit=1', OWNER)).body?.items?.[0];
const rto = (await get('/returns/rto?tab=all&limit=1', OWNER)).body?.items?.[0];
const mergeRequest = (await get('/customers/merge-requests?status=all', OWNER)).body?.[0];
// Phase 9
const invoice = (await get('/invoices?limit=1', OWNER)).body?.items?.[0];
const preset = (await get('/box-presets', OWNER)).body?.[0];
// Phase 10: API keys, webhooks
const webhookSub = (await get('/webhooks', OWNER)).body?.[0];

const lists = [
  '/orders',
  '/orders?search=a',
  '/orders/exceptions',
  '/orders/import/jobs',
  '/orders/import/mappings',
  '/customers',
  '/locations',
  '/locations?include=registrations',
  '/skus',
  '/shipments',
  '/shipments?tab=in_transit',
  '/shipments/manifests',
  '/shipments/pickups',
  '/ndr',
  '/returns',
  '/returns/rto',
  '/refunds',
  '/channels',
  '/couriers',
  '/courier-accounts',
  '/rate-cards',
  '/serviceability',
  '/serviceability/overrides',
  // Phase 5: allocation + SLA
  '/allocation-rules',
  '/courier-performance',
  '/stock-stub',
  '/sla-definitions',
  '/sla/breaches',
  // Phase 6: NDR
  '/ndr?tab=all',
  // Phase 7: returns, RTO, refunds, customers v2
  '/returns?tab=all',
  '/returns/rto?tab=all',
  '/refunds?tab=all',
  '/customers?blocked=true',
  '/customers/merge-requests?status=all',
  '/shipments?direction=reverse',
  // Phase 9
  '/invoices',
  '/invoice-series',
  '/box-presets',
  '/channel-fee-rules',
  '/orders?riskBand=medium',
  '/orders?confirmationStatus=awaiting_customer',
  // Phase 10: public API keys, outbound webhooks
  '/api-keys',
  '/webhooks',
  '/webhooks/deliveries',
];
const records = [
  `/orders/${orderId}`,
  `/orders/${orderId}/timeline`,
  `/orders/${orderId}/notes`,
  ...(customer ? [`/customers/${customer.id}`] : []),
  `/orders/${orderId}/shipments`,
  ...(shipment ? [`/shipments/${shipment.id}`] : []),
  ...(shipment?.manifestId ? [`/shipments/manifests/${shipment.manifestId}`] : []),
  ...(manifest ? [`/shipments/manifests/${manifest.id}`] : []),
  ...(manifest?.documentFileId ? [`/shipping/files/${manifest.documentFileId}`] : []),
  ...(pickup ? [`/shipments/pickups/${pickup.id}`] : []),
  ...(location ? [`/locations/${location.id}`] : []),
  `/orders/${orderId}/allocation/options`,
  `/orders/${orderId}/allocations`,
  ...(shipment ? [`/shipments/${shipment.id}/ndr`] : []),
  `/orders/${orderId}/returns`,
  `/orders/${orderId}/refunds`,
  `/returns/policy-check?orderId=${orderId}`,
  ...(ret ? [`/returns/${ret.id}`, `/returns/${ret.id}/pickup-options`] : []),
  ...(refund ? [`/refunds/${refund.id}`] : []),
  ...(rto ? [`/returns/rto/${rto.id}`] : []),
  ...(customer
    ? ['orders', 'returns', 'rto', 'addresses', 'credit', 'timeline'].map(
        (tab) => `/customers/${customer.id}/${tab}`,
      )
    : []),
  `/orders/${orderId}/risk`,
  `/orders/${orderId}/expected-values`,
  `/orders/${orderId}/invoices`,
  ...(invoice ? [`/invoices/${invoice.id}`, `/invoices/${invoice.id}/pdf`] : []),
  ...(webhookSub ? [`/webhooks/${webhookSub.id}`, `/webhooks/${webhookSub.id}/deliveries`] : []),
  ...(location
    ? [
        `/locations/${location.id}/channel-rules`,
        `/locations/${location.id}/calendar`,
        `/locations/${location.id}/cutoffs`,
      ]
    : []),
];

const failures = [];
for (const path of lists) {
  const { status, body } = await get(path, INTRUDER);
  const rows = Array.isArray(body) ? body : (body?.items ?? []);
  const counts = Object.values(body?.facets ?? {}).flatMap((facet) => Object.values(facet));
  if (status !== 200) failures.push(`${path}: HTTP ${status}`);
  else if (rows.length || body?.total || counts.some((n) => n > 0))
    failures.push(`${path}: returned ${rows.length} rows / total ${body?.total}`);
}
for (const path of records) {
  const { status } = await get(path, INTRUDER);
  if (status !== 404) failures.push(`${path}: expected 404, got ${status}`);
}
// Writes: another brand must not be able to edit a pickup location (404, nothing changed).
if (location) {
  const response = await fetch(`${BASE}/locations/${location.id}`, {
    method: 'PATCH',
    headers: { 'x-organisation-id': INTRUDER, 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'intruder' }),
  });
  if (response.status !== 404)
    failures.push(`PATCH /locations/${location.id}: expected 404, got ${response.status}`);
}
// Phase 7 writes: another brand cannot act on returns, refunds, RTO, customers or merges.
const post = async (path, body = {}) => {
  const response = await fetch(`${BASE}${path}`, {
    method: 'POST',
    headers: {
      'x-organisation-id': INTRUDER,
      'content-type': 'application/json',
      'x-user-id': 'intruder',
    },
    body: JSON.stringify(body),
  });
  if (response.status !== 404) failures.push(`POST ${path}: expected 404, got ${response.status}`);
};
if (ret) await post(`/returns/${ret.id}/approve`);
if (refund) await post(`/refunds/${refund.id}/approve`);
if (rto) await post(`/returns/rto/${rto.id}/receive`, { disposition: 'restock' });
if (customer)
  await post(`/customers/${customer.id}/block`, { scope: 'all', reason: 'intruder test' });
if (customer)
  await post(`/customers/${customer.id}/reveal`, { field: 'phone', reason: 'intruder test' });
if (mergeRequest) await post(`/customers/merge-requests/${mergeRequest.id}/approve`);
// Phase 9 writes.
await post(`/orders/${orderId}/invoice`);
await post(`/orders/${orderId}/risk/evaluate`);
await post(`/orders/${orderId}/expected-values/recompute`);
await post(`/orders/${orderId}/confirmation-reply`, { reply: 'cancel', channel: 'call' });
if (preset) {
  const r = await fetch(`${BASE}/box-presets/${preset.id}`, {
    method: 'DELETE',
    headers: { 'x-organisation-id': INTRUDER },
  });
  if (r.status !== 404)
    failures.push(`DELETE /box-presets/${preset.id}: expected 404, got ${r.status}`);
}
await post('/refunds', { orderId, amountPaise: 100, reason: 'other' });
const stats = (await get('/orders/stats', INTRUDER)).body;
if (stats?.totalOrders) failures.push(`/orders/stats: totalOrders ${stats.totalOrders}`);

// Phase 10: reports and the operations dashboard return nothing of the owner's data.
const reportCodes = ((await get('/reports', INTRUDER)).body?.items ?? []).map((r) => r.code);
const numbersIn = (value) =>
  value && typeof value === 'object'
    ? Object.entries(value).flatMap(([k, v]) =>
        typeof v === 'number' && !['volumetricDivisor'].includes(k) ? [v] : numbersIn(v),
      )
    : [];
for (const code of reportCodes) {
  const { status, body } = await get(`/reports/${code}?preset=last_fy&compare=previous`, INTRUDER);
  const snapshot = status === 400 && /snapshot/.test(JSON.stringify(body));
  const result = snapshot ? await get(`/reports/${code}`, INTRUDER) : { status, body };
  if (result.status !== 200) failures.push(`/reports/${code}: HTTP ${result.status}`);
  else if (result.body.rows.length || numbersIn(result.body.totals).some((n) => n > 0))
    failures.push(`/reports/${code}: returned ${result.body.rows.length} rows`);
}
{
  const { status, body } = await get('/oms/dashboard', INTRUDER);
  if (status !== 200) failures.push(`/oms/dashboard: HTTP ${status}`);
  else if (numbersIn(body).some((n) => n > 0)) failures.push('/oms/dashboard: non-zero numbers');
}
console.log(
  JSON.stringify(
    { checked: lists.length + records.length + 9 + reportCodes.length, failures },
    null,
    2,
  ),
);
process.exit(failures.length ? 1 : 0);
