// Phase 6 demo NDRs (design note 07 "Seeds") through the real API: opens cases for shipments
// already in NDR (backfill), pushes NDR scans through the tracking simulator on a few in-transit /
// out-for-delivery shipments with different reasons (cases open and the prompt goes out
// automatically), then gives a few cases a history: a customer reply, a no-answer call, a desk
// assignment. Re-run safe: shipments already in NDR are not scanned again.
// Usage: npm run seed:ndr -w order-management-service  (service running on :3002)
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
const itemsOf = (r) => (Array.isArray(r) ? r : (r?.items ?? []));

console.log('backfill:', await call('POST', '/ndr/backfill'));

const REASONS = [
  'customer_unavailable',
  'customer_not_contactable',
  'address_issue',
  'cod_not_ready',
  'future_delivery',
  'refused',
  'entry_restricted',
];
const moving = [
  ...itemsOf(await call('GET', '/shipments?tab=in_transit&limit=50')),
  ...itemsOf(await call('GET', '/shipments?tab=out_for_delivery&limit=50')),
].filter((s) => ['in_transit', 'out_for_delivery'].includes(s.status));
let scanned = 0;
for (const [i, s] of moving.slice(0, 7).entries()) {
  try {
    await call('POST', `/tracking/simulate/${s.id}`, {
      to: 'ndr',
      ndrReason: REASONS[i % REASONS.length],
    });
    scanned++;
  } catch (e) {
    console.log(`  ${s.shipmentNo ?? s.id}: ${e.message}`);
  }
}
console.log(`ndr scans: ${scanned}`);

const waiting = itemsOf(await call('GET', '/ndr?tab=awaiting_customer&limit=50'));
const [a, b, c] = waiting;
if (a) {
  await call('POST', `/ndr/${a.id}/simulate-reply`, { button: 'deliver_tomorrow' });
  console.log(`reply: ${a.awb} → deliver tomorrow`);
}
if (b) {
  await call('POST', `/ndr/${b.id}/contact`, {
    channel: 'call',
    outcome: 'no_answer',
    note: 'Rang twice',
  });
  await call('POST', `/ndr/${b.id}/assign`, { assignedTo: 'desk' });
  console.log(`call: ${b.awb} → no answer, assigned to desk`);
}
if (c) {
  await call('POST', `/ndr/${c.id}/note`, { note: 'Customer travelling; expect reply tomorrow.' });
  console.log(`note: ${c.awb}`);
}
const summary = await call('GET', '/ndr/summary');
console.log('tabs:', summary.byTab);
