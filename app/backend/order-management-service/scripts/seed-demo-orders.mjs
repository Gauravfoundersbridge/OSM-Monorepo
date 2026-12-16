#!/usr/bin/env node
/**
 * Seeds demo orders into a running order-management-service through the public CSV import API,
 * so local screens have realistic data. Safe to re-run: the same order numbers are reported as
 * duplicates. Development only.
 *
 *   node scripts/seed-demo-orders.mjs [count] [baseUrl]
 *   e.g. node scripts/seed-demo-orders.mjs 60 http://localhost:3002/v1
 */
const COUNT = Number(process.argv[2] ?? 60);
const BASE = process.argv[3] ?? process.env.API_BASE_URL ?? 'http://localhost:3002/v1';
const ORG = process.env.ORGANISATION_ID ?? '00000000-0000-4000-8000-000000000001';

// ORDER_NO_PREFIX lets a second demo brand get its own order numbers (e.g. UT-WEB-2001).
const ORDER_PREFIX = process.env.ORDER_NO_PREFIX ?? 'DEMO';
let seed = 20261209 + [...ORDER_PREFIX].reduce((sum, c) => sum + c.charCodeAt(0), 0) - 293;
const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
const pick = (list) => list[Math.floor(rnd() * list.length)];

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
  ['Sneha Reddy', '9700112233'],
  ['Aditya Singh', '9711223344'],
  ['Pooja Joshi', '9722334455'],
];
const ADDRESSES = [
  ['14 FC Road', 'Pune', 'Maharashtra', '411004'],
  ['22 MI Road', 'Jaipur', 'Rajasthan', '302001'],
  ['8 Hazratganj', 'Lucknow', 'Uttar Pradesh', '226001'],
  ['3 MG Road', 'Kochi', 'Kerala', '682016'],
  ['51 Vijay Nagar', 'Indore', 'Madhya Pradesh', '452010'],
  ['17 GS Road', 'Guwahati', 'Assam', '781005'],
  ['9 T Nagar', 'Chennai', 'Tamil Nadu', '600017'],
  ['40 Boring Road', 'Patna', 'Bihar', '800001'],
  ['6 Park Street', 'Kolkata', 'West Bengal', '700016'],
  ['12 Sector 17', 'Chandigarh', 'Chandigarh', '160017'],
  ['27 Banjara Hills', 'Hyderabad', 'Telangana', '500034'],
  ['5 Indiranagar', 'Bengaluru', 'Karnataka', '560038'],
];
const PRODUCTS = [
  ['TSHIRT-BLK-M', 'Cotton crew tee (M)', '6109', 499, 5, 220],
  ['KURTA-IND-L', 'Festive kurta (L)', '6211', 1299, 12, 420],
  ['JEANS-SLM-32', 'Slim jeans (32)', '6203', 1799, 12, 650],
  ['SAREE-SLK-01', 'Silk saree', '5007', 3499, 5, 800],
  ['SNKR-WHT-9', 'White sneakers (9)', '6404', 2499, 18, 900],
  ['BAG-TOTE-TAN', 'Canvas tote bag', '4202', 899, 18, 350],
  ['MUG-CER-01', 'Ceramic mug', '6912', 349, 18, 400],
];
const PREFIXES = ['WEB', 'SHP', 'AMZ', 'FK', 'MYN'];

const csvCell = (v) =>
  /[",\r\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v);
const header =
  'order_number,channel_order_id,order_date,payment_mode,customer_name,customer_phone,customer_email,address_line1,address_line2,landmark,city,state,pincode,shipping_amount,order_discount,notes,sku,item_name,hsn_code,quantity,unit_price,line_discount,tax_rate,weight_grams';
const rows = [header];
for (let i = 0; i < COUNT; i++) {
  const [name, phone] = pick(CUSTOMERS);
  const [line1, city, state, pincode] = pick(ADDRESSES);
  const date = new Date(Date.now() - Math.floor(rnd() * 14) * 86400000).toISOString().slice(0, 10);
  const prefix = pick(PREFIXES);
  const orderNo = `${ORDER_PREFIX}-${prefix}-${2000 + i}`;
  const cod = rnd() < 0.55 ? 'cod' : 'prepaid';
  const email = rnd() < 0.6 ? `${name.split(' ')[0].toLowerCase()}@example.com` : '';
  const shipping = cod === 'cod' ? 49 : 0;
  const lineCount = 1 + Math.floor(rnd() * 3);
  const used = new Set();
  for (let l = 0; l < lineCount; l++) {
    let product = pick(PRODUCTS);
    while (used.has(product[0])) product = pick(PRODUCTS);
    used.add(product[0]);
    const [sku, title, hsn, price, tax, grams] = product;
    rows.push(
      [
        orderNo,
        `${prefix}${100000 + i}`,
        date,
        cod,
        name,
        phone,
        email,
        line1,
        '',
        '',
        city,
        state,
        pincode,
        shipping,
        0,
        '',
        sku,
        title,
        hsn,
        1 + Math.floor(rnd() * 2),
        price,
        0,
        tax,
        grams,
      ]
        .map(csvCell)
        .join(','),
    );
  }
}

const headers = { 'x-organisation-id': ORG };
const form = new FormData();
form.append(
  'file',
  new Blob([rows.join('\r\n') + '\r\n'], { type: 'text/csv' }),
  'demo-orders.csv',
);
const res = await fetch(`${BASE}/orders/import`, { method: 'POST', body: form, headers });
if (!res.ok) {
  console.error(`Import failed: HTTP ${res.status}`, await res.text());
  process.exit(1);
}
const report = await res.json();
console.log(
  JSON.stringify({ created: report.created, duplicates: report.duplicates, failed: report.failed }),
);

// Cancel about one in eight new demo orders so the status mix looks real.
const list = await (
  await fetch(`${BASE}/orders?search=${ORDER_PREFIX}-&pageSize=100`, { headers })
).json();
let cancelled = 0;
for (const order of list.items ?? []) {
  if (order.status !== 'received' || rnd() > 0.125) continue;
  const r = await fetch(`${BASE}/orders/${order.id}/cancel`, {
    method: 'POST',
    headers: { ...headers, 'content-type': 'application/json' },
    body: JSON.stringify({
      reasonCode: pick(['customer_request', 'duplicate', 'address_unserviceable']),
    }),
  });
  if (r.ok) cancelled++;
}
console.log(`Cancelled ${cancelled} demo orders.`);
