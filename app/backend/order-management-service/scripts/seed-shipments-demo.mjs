// Demo shipments for Phase 3 + 4 (Build Spec 1 §6.2–6.5) through the real API, so labels, AWBs,
// manifests, pickups, tracking events, order status sync and notifications are written exactly as
// in production. Then back-dates shipments over the last 30 days (direct SQL) and plays courier
// scans with the tracking simulator so the dashboard has history.
//
// Needs: seed:master, seed:demo, seed:couriers already run; service running.
// Re-run safe: does nothing when 60+ shipments already exist (pass --force to add more).
// Usage: npm run seed:shipments -w order-management-service
//        OMS_API_URL=http://localhost:3102/v1 npm run seed:shipments -w order-management-service
import pg from 'pg';

const BASE = process.env.OMS_API_URL ?? process.env.OMS_URL ?? 'http://localhost:3002/v1';
const ORG = process.env.ORGANISATION_ID ?? '00000000-0000-4000-8000-000000000001';
const TARGET = Number(process.env.SHIPMENT_COUNT ?? 72);
// Ages are biased to recent days so the boards have pickups pending and parcels moving.
const MAX_AGE_DAYS = Number(process.env.SEED_MAX_AGE_DAYS ?? 30);
const FORCE = process.argv.includes('--force');
const headers = { 'x-organisation-id': ORG };

let seed = 20261211;
const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
const pick = (list) => list[Math.floor(rnd() * list.length)];
const shuffle = (list) => [...list].sort(() => rnd() - 0.5);

const call = async (method, path, body) => {
  const isForm = body instanceof FormData;
  const response = await fetch(`${BASE}${path}`, {
    method,
    headers: isForm ? headers : { ...headers, 'content-type': 'application/json' },
    body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
  });
  const json = await response.json().catch(() => null);
  if (!response.ok) {
    const error = new Error(
      `${method} ${path}: ${response.status} ${JSON.stringify(json?.exceptionMessage ?? json?.message ?? json)}`,
    );
    error.status = response.status;
    throw error;
  }
  return json;
};
const itemsOf = (r) => (Array.isArray(r) ? r : (r?.items ?? []));
const todayIst = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
const addDays = (date, n) => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

// ---- 0. Already seeded? ----
const existing = await call('GET', '/shipments?tab=all&limit=1');
if ((existing.total ?? 0) >= 60 && !FORCE) {
  console.log(
    `${existing.total} shipments already exist; nothing to do (use --force to add more).`,
  );
  process.exit(0);
}
const settings = await call('GET', '/settings/tracking-page');
console.log(`Tracking page: /track/${settings.slug}/<awb>`);

// ---- 1. Enough shippable orders: import extra demo orders when short ----
const listOrders = async (status) =>
  itemsOf(await call('GET', `/orders?status=${status}&limit=200`));
let confirmed = await listOrders('confirmed');
let received = await listOrders('received');
if (confirmed.length + received.length < TARGET) {
  const need = TARGET - confirmed.length - received.length + 5;
  const CUSTOMERS = [
    ['Aarav Mehta', '9811002233'],
    ['Diya Sharma', '9822003344'],
    ['Kabir Rao', '9833004455'],
    ['Ananya Iyer', '9844005566'],
    ['Vihaan Gupta', '9855006677'],
    ['Ishita Nair', '9866007788'],
    ['Arjun Das', '9877008899'],
    ['Meera Pillai', '9888009900'],
    ['Rohan Kulkarni', '9899001122'],
  ];
  const ADDRESSES = [
    ['14 FC Road', 'Pune', 'Maharashtra', '411004'],
    ['22 MI Road', 'Jaipur', 'Rajasthan', '302001'],
    ['8 Hazratganj', 'Lucknow', 'Uttar Pradesh', '226001'],
    ['9 T Nagar', 'Chennai', 'Tamil Nadu', '600017'],
    ['6 Park Street', 'Kolkata', 'West Bengal', '700016'],
    ['27 Banjara Hills', 'Hyderabad', 'Telangana', '500034'],
    ['5 Indiranagar', 'Bengaluru', 'Karnataka', '560038'],
    ['12 Sector 17', 'Chandigarh', 'Chandigarh', '160017'],
  ];
  const PRODUCTS = [
    ['TSHIRT-BLK-M', 'Cotton crew tee (M)', '6109', 499, 5, 220],
    ['KURTA-IND-L', 'Festive kurta (L)', '6211', 1299, 12, 420],
    ['SNKR-WHT-9', 'White sneakers (9)', '6404', 2499, 18, 900],
    ['BAG-TOTE-TAN', 'Canvas tote bag', '4202', 899, 18, 350],
  ];
  const header =
    'order_number,channel_order_id,order_date,payment_mode,customer_name,customer_phone,customer_email,address_line1,address_line2,landmark,city,state,pincode,shipping_amount,order_discount,notes,sku,item_name,hsn_code,quantity,unit_price,line_discount,tax_rate,weight_grams';
  const rows = [header];
  const stamp = Date.now().toString(36).toUpperCase();
  for (let i = 0; i < need; i++) {
    const [name, phone] = pick(CUSTOMERS);
    const [line1, city, state, pincode] = pick(ADDRESSES);
    const [sku, title, hsn, price, tax, grams] = pick(PRODUCTS);
    const cod = rnd() < 0.55 ? 'cod' : 'prepaid';
    rows.push(
      [
        `SHIPDEMO-${stamp}-${i}`,
        `SD${stamp}${i}`,
        todayIst(),
        cod,
        name,
        phone,
        rnd() < 0.7 ? `${name.split(' ')[0].toLowerCase()}@example.com` : '',
        line1,
        '',
        '',
        city,
        state,
        pincode,
        cod === 'cod' ? 49 : 0,
        0,
        '',
        sku,
        title,
        hsn,
        1,
        price,
        0,
        tax,
        grams,
      ].join(','),
    );
  }
  const form = new FormData();
  form.append(
    'file',
    new Blob([rows.join('\r\n') + '\r\n'], { type: 'text/csv' }),
    'shipment-demo-orders.csv',
  );
  const report = await call('POST', '/orders/import', form);
  console.log(`Imported ${report.created ?? '?'} extra demo orders.`);
  received = await listOrders('received');
}
for (const order of received) {
  if (confirmed.length >= TARGET) break;
  try {
    await call('POST', `/orders/${order.id}/confirm`, {});
    confirmed.push(order);
  } catch (error) {
    // not confirmable (e.g. needs risk confirmation); skip
  }
}
console.log(`${confirmed.length} confirmed orders available.`);

// ---- 2. Create shipments with labels ----
const accounts = itemsOf(await call('GET', '/couriers')).filter(
  (a) => a.status === 'active' && a.kind !== 'aggregator',
);
if (!accounts.length) throw new Error('No active courier accounts: run seed:couriers first.');
const created = [];
const failures = new Map();
for (const order of confirmed.slice(0, TARGET)) {
  const weight = 300 + Math.floor(rnd() * 1700);
  const packages = [
    {
      lengthMm: 250 + Math.floor(rnd() * 100),
      widthMm: 200,
      heightMm: 80 + Math.floor(rnd() * 80),
      declaredWeightG: weight,
      contents: 'Apparel and accessories',
    },
  ];
  for (const account of shuffle(accounts)) {
    try {
      const s = await call('POST', '/shipments', {
        orderId: order.id,
        courierAccountId: account.id,
        mode: account.modes.includes('surface') ? 'surface' : account.modes[0],
        packages,
        generateLabel: true,
      });
      created.push(s);
      break;
    } catch (error) {
      failures.set(
        String(error.message).slice(0, 140),
        (failures.get(String(error.message).slice(0, 140)) ?? 0) + 1,
      );
    }
  }
}
console.log(`Created ${created.length} shipments.`);
if (failures.size) console.log('Skipped attempts:', [...failures.entries()].slice(0, 5));

// ---- 3. Plan: age and target status per shipment ----
// Older shipments are mostly finished; recent ones are still moving (ClickPost-like mix).
const plan = created.map((s) => {
  const age = Math.floor(rnd() ** 1.4 * MAX_AGE_DAYS); // days ago
  const r = rnd();
  let to;
  if (age <= 1)
    to =
      r < 0.3 ? 'label_generated' : r < 0.45 ? 'manifested' : r < 0.7 ? 'picked_up' : 'in_transit';
  else if (age <= 4)
    to =
      r < 0.25
        ? 'in_transit'
        : r < 0.45
          ? 'out_for_delivery'
          : r < 0.6
            ? 'ndr'
            : r < 0.95
              ? 'delivered'
              : 'cancelled';
  else
    to =
      r < 0.7
        ? 'delivered'
        : r < 0.78
          ? 'rto_delivered'
          : r < 0.84
            ? 'rto_in_transit'
            : r < 0.88
              ? 'ndr'
              : r < 0.92
                ? 'in_transit'
                : r < 0.95
                  ? 'lost'
                  : r < 0.97
                    ? 'damaged'
                    : 'cancelled';
  // A quarter of deliveries succeed only on a re-attempt after an NDR (first-attempt rate < 100 %).
  const viaNdr = to === 'delivered' && rnd() < 0.25;
  return { s, age, to, viaNdr };
});

// ---- 4. Back-date shipments (API stamps now) ----
const client = new pg.Client({
  host: process.env.POSTGRES_HOST ?? 'localhost',
  port: Number(process.env.POSTGRES_PORT ?? 5432),
  user: process.env.POSTGRES_USER ?? 'oms',
  password: process.env.POSTGRES_PASSWORD ?? 'replace-me',
  database: process.env.POSTGRES_DATABASE ?? 'oms',
});
await client.connect();
try {
  for (const p of plan) {
    const hours = p.age * 24 + 1 + Math.floor(rnd() * 10);
    await client.query(
      `UPDATE shipments SET
         created_at = now() - make_interval(hours => $2),
         label_generated_at = CASE WHEN label_generated_at IS NULL THEN NULL ELSE now() - make_interval(hours => $2) + interval '40 minutes' END,
         status_changed_at = now() - make_interval(hours => $2) + interval '40 minutes',
         promised_delivery_date = ((now() - make_interval(hours => $2)) AT TIME ZONE 'Asia/Kolkata')::date + COALESCE(tat_days, 4) + 1,
         expected_delivery_date = ((now() - make_interval(hours => $2)) AT TIME ZONE 'Asia/Kolkata')::date + COALESCE(tat_days, 4) + 1
       WHERE id = $1 AND organisation_id = $3`,
      [p.s.id, hours, ORG],
    );
    await client.query(
      `UPDATE shipment_status_history SET changed_at = now() - make_interval(hours => $2) + interval '40 minutes' WHERE shipment_id = $1`,
      [p.s.id, hours],
    );
  }

  // ---- 5. Manifests (recent shipments) and pickups ----
  const toManifest = plan.filter((p) => p.age <= 1 && p.to !== 'label_generated');
  const groups = new Map();
  for (const p of toManifest) {
    const key = `${p.s.shipFromLocationId}|${p.s.courierAccountId}`;
    groups.set(key, [...(groups.get(key) ?? []), p]);
  }
  let manifests = 0;
  for (const [key, list] of groups) {
    const [locationId, courierAccountId] = key.split('|');
    try {
      const m = await call('POST', '/shipments/manifests', {
        locationId,
        courierAccountId,
        pickupDate: todayIst(),
      });
      await call('POST', `/shipments/manifests/${m.id}/items`, {
        shipmentIds: list.map((p) => p.s.id),
      });
      await call('POST', `/shipments/manifests/${m.id}/close`, {});
      manifests++;
    } catch (error) {
      console.warn(`Manifest ${key}: ${error.message}`);
    }
    try {
      await call('POST', '/shipments/pickups', {
        locationId,
        courierAccountId,
        pickupDate: todayIst(),
        slot: '14:00-18:00',
      });
    } catch (error) {
      console.warn(`Pickup ${key}: ${error.message}`);
    }
  }
  // An open manifest for tomorrow with label-only shipments (pickup pending on screens).
  const pending = plan.filter((p) => p.to === 'label_generated').slice(0, 3);
  if (pending.length) {
    const s = pending[0].s;
    try {
      const m = await call('POST', '/shipments/manifests', {
        locationId: s.shipFromLocationId,
        courierAccountId: s.courierAccountId,
        pickupDate: addDays(todayIst(), 1),
      });
      await call('POST', `/shipments/manifests/${m.id}/items`, {
        shipmentIds: pending
          .filter(
            (p) =>
              p.s.courierAccountId === s.courierAccountId &&
              p.s.shipFromLocationId === s.shipFromLocationId,
          )
          .map((p) => p.s.id),
      });
      await call('POST', '/shipments/pickups', {
        locationId: s.shipFromLocationId,
        courierAccountId: s.courierAccountId,
        pickupDate: addDays(todayIst(), 1),
      });
    } catch (error) {
      console.warn(`Open manifest: ${error.message}`);
    }
  }
  console.log(`Closed ${manifests} manifests.`);

  // ---- 6. Play courier scans ----
  const counts = {};
  for (const p of plan) {
    try {
      if (p.to === 'cancelled')
        await call('POST', `/shipments/${p.s.id}/cancel`, {
          reason: pick([
            'Customer cancelled before dispatch',
            'Duplicate shipment',
            'Address could not be verified',
          ]),
        });
      else if (p.to !== 'label_generated' && p.to !== 'manifested') {
        if (p.viaNdr) await call('POST', `/tracking/simulate/${p.s.id}`, { to: 'ndr' });
        await call('POST', `/tracking/simulate/${p.s.id}`, { to: p.to });
      }
      counts[p.to] = (counts[p.to] ?? 0) + 1;
    } catch (error) {
      console.warn(`Shipment ${p.s.shipmentNo} → ${p.to}: ${error.message}`);
    }
  }
  console.log('Statuses played:', counts);

  // ---- 7. Tidy timestamps written at "now" by the API ----
  await client.query(
    `UPDATE shipments SET status_changed_at = COALESCE(last_event_at, status_changed_at)
     WHERE organisation_id = $1 AND last_event_at IS NOT NULL`,
    [ORG],
  );
  await client.query(
    `UPDATE shipments SET cancelled_at = created_at + interval '3 hours', status_changed_at = created_at + interval '3 hours'
     WHERE organisation_id = $1 AND status = 'cancelled' AND id = ANY($2::uuid[])`,
    [ORG, plan.filter((p) => p.to === 'cancelled').map((p) => p.s.id)],
  );
  // Notifications: sent time follows the scan that triggered them.
  await client.query(
    `UPDATE shipment_notifications n SET created_at = s.status_changed_at, sent_at = CASE WHEN n.sent_at IS NULL THEN NULL ELSE s.status_changed_at + interval '1 minute' END
     FROM shipments s WHERE s.id = n.shipment_id AND n.organisation_id = $1 AND n.created_at > now() - interval '1 hour'`,
    [ORG],
  );
} finally {
  await client.end();
}

const dash = await call('GET', '/shipping/dashboard');
console.log('Dashboard:', JSON.stringify({ totals: dash.totals, rates: dash.rates }));
console.log(
  `Try the public page: /track/${settings.slug}/${created.find((s) => s.awb)?.awb ?? '<awb>'}`,
);
