// Moves demo orders through the Phase 1 actions via the real API (so history, holds, notes and
// outbox events are written exactly as in production). Re-run safe: only touches orders still
// in `received` that carry no `demo-lifecycle` tag.
// Usage: npm run seed:lifecycle -w order-management-service  (service running on :3002)
const BASE = process.env.OMS_URL ?? 'http://localhost:3002/v1';
const ORG = process.env.ORGANISATION_ID ?? '00000000-0000-4000-8000-000000000001';
const headers = { 'x-organisation-id': ORG, 'content-type': 'application/json' };

const call = async (method, path, body, extra = {}) => {
  const response = await fetch(`${BASE}${path}`, {
    method,
    headers: { ...headers, ...extra },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await response.json().catch(() => null);
  if (!response.ok)
    throw new Error(`${method} ${path}: ${response.status} ${json?.exceptionMessage}`);
  return json;
};

const page = await call('GET', '/orders?status=received&limit=200&sort=order_date');
const orders = page.items.filter((o) => !(o.tags ?? []).includes('demo-lifecycle'));
if (orders.length < 20) {
  console.log(`Only ${orders.length} untouched received orders; nothing to do.`);
  process.exit(0);
}

const HOLDS = ['address_unverified', 'payment_pending', 'fraud_suspected', 'customer_request'];
const NOTES = [
  'Customer asked for delivery after 6 pm.',
  'Called customer: confirmed the order on phone.',
  'Gift wrap requested; message card inside.',
  'High-value COD: verify before dispatch.',
];
const counts = { confirmed: 0, on_hold: 0, cancelled: 0, notes: 0, exceptions: 0, priority: 0 };

for (const [index, order] of orders.entries()) {
  const tags = ['demo-lifecycle'];
  if (order.totalPaise > 300000) tags.push('high-value');
  if (index % 7 === 0) tags.push('vip');
  await call('POST', `/orders/${order.id}/tags`, { tags });

  if (index % 5 === 0) {
    await call('POST', `/orders/${order.id}/notes`, {
      body: NOTES[index % NOTES.length],
      pinned: index % 10 === 0,
    });
    counts.notes++;
  }
  const bucket = index % 10;
  if (bucket <= 3) {
    // stays Received (new orders waiting on the desk)
  } else if (bucket <= 6) {
    await call('POST', `/orders/${order.id}/confirm`, {});
    counts.confirmed++;
    if (bucket === 6) {
      const fresh = await call('GET', `/orders/${order.id}`);
      await call(
        'PATCH',
        `/orders/${order.id}`,
        { priority: true },
        { 'If-Match': String(fresh.version) },
      );
      counts.priority++;
    }
  } else if (bucket <= 8) {
    await call('POST', `/orders/${order.id}/hold`, {
      reasonCode: HOLDS[index % HOLDS.length],
      note: 'Demo hold',
    });
    counts.on_hold++;
    if (bucket === 8) {
      // An address the courier cannot use → lands in the exceptions queue.
      const fresh = await call('GET', `/orders/${order.id}`);
      await call(
        'PUT',
        `/orders/${order.id}/shipping-address`,
        { ...fresh.shippingAddress, pincode: '12345' },
        { 'If-Match': String(fresh.version) },
      );
      counts.exceptions++;
    }
  } else {
    await call('POST', `/orders/${order.id}/cancel`, {
      reasonCode: 'customer_request',
      note: 'Demo cancel',
    });
    counts.cancelled++;
  }
}
console.log(JSON.stringify({ touched: orders.length, ...counts }));
