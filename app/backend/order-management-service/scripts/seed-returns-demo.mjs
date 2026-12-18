// Phase 7 demo returns, refunds, RTO and customers (design note 08 "Seeds") through the real
// API: returns in every status on delivered demo orders (reverse pickups booked through the
// sandbox couriers and moved by simulated scans), refunds by gateway / bank transfer / store
// credit, RTO cases (backfill + one received), a blocklisted customer and a pending merge.
// Demo deliveries are older than the 7-day window, so returns are created with a desk override.
// Re-run safe: orders that already have a return are skipped.
// Usage: npm run seed:returns -w order-management-service  (service running on :3002)
const BASE = process.env.OMS_URL ?? 'http://localhost:3002/v1';
const ORG = process.env.ORGANISATION_ID ?? '00000000-0000-4000-8000-000000000001';

const call = async (method, path, body, user = 'seed') => {
  const response = await fetch(`${BASE}${path}`, {
    method,
    headers: { 'x-organisation-id': ORG, 'content-type': 'application/json', 'x-user-id': user },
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
const step = async (label, fn) => {
  try {
    return await fn();
  } catch (error) {
    console.warn(`  ${label}: ${error.message}`);
    return null;
  }
};

console.log('RTO backfill:', await call('POST', '/returns/rto/backfill'));

const delivered = itemsOf(await call('GET', '/orders?status=delivered&limit=200'));
const existing = new Set(
  itemsOf(await call('GET', '/returns?tab=all&limit=200')).map((r) => r.orderId),
);
const candidates = delivered.filter(
  (o) =>
    !existing.has(o.id) &&
    !['amazon', 'flipkart', 'myntra', 'meesho', 'ajio', 'nykaa'].includes(o.channel),
);
const prepaid = candidates.filter((o) => o.paymentMode !== 'cod');
const cod = candidates.filter((o) => o.paymentMode === 'cod');

// target status, reason, payment pool
const PLAN = [
  ['requested', 'size', prepaid],
  ['requested', 'damaged', cod],
  ['rejected', 'changed_mind', prepaid],
  ['approved', 'wrong_item', prepaid],
  ['pickup_scheduled', 'not_as_described', cod],
  ['picked_up', 'quality', prepaid],
  ['in_transit', 'size', cod],
  ['received', 'damaged', prepaid],
  ['qc_failed', 'quality', prepaid],
  ['refunded', 'size', prepaid],
  ['closed', 'wrong_item', prepaid],
  ['refund_pending', 'damaged', cod], // COD → bank transfer waiting for the payment run
];

const created = [];
for (const [target, reason, pool] of PLAN) {
  const order = pool.shift();
  if (!order) {
    console.warn(`  no delivered order left for ${target}`);
    continue;
  }
  const record = await call('GET', `/orders/${order.id}`);
  const line = record.lines.find((l) => l.qtyOrdered - l.qtyCancelled > 0);
  const ret = await step(`create for ${order.orderNo}`, () =>
    call('POST', '/returns', {
      orderId: order.id,
      source: target === 'requested' ? 'customer' : 'desk',
      reasonCode: reason,
      comment: {
        size: 'Too small, need one size up',
        damaged: 'Box was crushed, item cracked',
        wrong_item: 'Received a different colour',
        not_as_described: 'Material is not cotton as listed',
        quality: 'Stitching came off after one wash',
        changed_mind: 'No longer needed',
      }[reason],
      items: [{ orderLineId: line.id, qty: 1 }],
      overridePolicy: true,
      overrideNote: 'Demo data: delivery is older than the return window',
    }),
  );
  if (!ret) continue;
  const id = ret.id;
  const go = (path, body) =>
    step(`${ret.returnNo} ${path}`, () => call('POST', `/returns/${id}/${path}`, body));
  if (target === 'rejected')
    await go('reject', { reason: 'Product used and tags removed (photos attached)' });
  else if (target !== 'requested') {
    await go('approve', {});
    if (
      [
        'pickup_scheduled',
        'picked_up',
        'in_transit',
        'received',
        'qc_failed',
        'refunded',
        'closed',
        'refund_pending',
      ].includes(target)
    )
      await go('schedule-pickup', {});
    if (target === 'picked_up') await go('simulate-reverse', { step: 'picked_up' });
    if (target === 'in_transit') await go('simulate-reverse', { step: 'in_transit' });
    if (['received', 'qc_failed', 'refunded', 'closed', 'refund_pending'].includes(target))
      await go('simulate-reverse', { step: 'delivered' });
    if (['qc_failed', 'refunded', 'closed', 'refund_pending'].includes(target)) {
      const full = await call('GET', `/returns/${id}`);
      const grade = target === 'qc_failed' ? 'scrap' : 'restock';
      await go('grade', {
        items: full.items.map((i) => ({
          itemId: i.id,
          grade,
          notes: grade === 'scrap' ? 'Liquid damage, not resellable' : 'As new',
        })),
      });
    }
    if (target === 'qc_failed')
      await go('raise-claim', { note: 'Courier damaged the parcel in transit; photos from QC' });
    if (target === 'closed') await go('close', { note: 'Refund confirmed by customer' });
  }
  const after = await call('GET', `/returns/${id}`);
  created.push(
    `${after.returnNo} ${after.status}${after.refund ? ` (refund ${after.refund.refundNo} ${after.refund.status})` : ''}`,
  );
}
console.log('returns:', created);

// Refunds: COD bank transfer needs bank details → add them so it sits in the payment-run export.
for (const r of itemsOf(await call('GET', '/refunds?tab=all&source=bank_transfer&limit=50'))) {
  const full = await call('GET', `/refunds/${r.id}`);
  if (!full.bankDetails)
    await step(`bank details ${r.refundNo}`, () =>
      call('PATCH', `/refunds/${r.id}/bank-details`, {
        accountName: r.customerName,
        accountNumber: '50100234567891',
        ifsc: 'HDFC0001234',
      }),
    );
  if (full.status === 'approved')
    await step(`execute ${r.refundNo}`, () => call('POST', `/refunds/${r.id}/execute`));
}
// A goodwill store-credit refund and a large refund waiting for two approvals.
const spare = prepaid.shift();
if (spare) {
  await step('store credit', () =>
    call('POST', '/refunds', {
      orderId: spare.id,
      source: 'store_credit',
      amountPaise: 20000,
      reason: 'goodwill',
      note: 'Late delivery apology',
    }),
  );
}
const big = prepaid.find((o) => o.paidPaise > 100000);
if (big)
  await step('needs approval', () =>
    call(
      'POST',
      '/refunds',
      {
        orderId: big.id,
        amountPaise: Math.min(big.paidPaise, 150000),
        reason: 'partial',
        note: 'Part of the set missing',
      },
      'asha',
    ),
  );

// RTO: receive one delivered-back parcel into stock.
const rtoWaiting = itemsOf(await call('GET', '/returns/rto?tab=delivered_not_received&limit=5'))[0];
if (rtoWaiting)
  await step('rto receive', () =>
    call('POST', `/returns/rto/${rtoWaiting.id}/receive`, {
      disposition: 'restock',
      notes: 'Sealed, back to shelf',
    }),
  );

// Customers: one COD blocklist, one pending merge request.
const customers = itemsOf(await call('GET', '/customers?sort=-orders_count&limit=20'));
const risky = customers.find((c) => c.rtoCount > 0 && !c.blocked) ?? customers[0];
if (risky)
  await step('blocklist', () =>
    call('POST', `/customers/${risky.id}/block`, {
      scope: 'cod',
      reason: 'Refused COD parcels repeatedly',
    }),
  );
const pending = itemsOf(await call('GET', '/customers/merge-requests?status=pending'));
if (!pending.length && customers.length > 3)
  await step('merge request', () =>
    call(
      'POST',
      `/customers/${customers[1].id}/merge-requests`,
      { mergeId: customers[3].id, reason: 'Same person, second phone number' },
      'asha',
    ),
  );

console.log('refunds:', await call('GET', '/refunds/summary'));
console.log('rto:', await call('GET', '/returns/rto/summary'));
