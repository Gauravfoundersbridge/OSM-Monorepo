// Phase 9 demo data (design note 10): SKU costs + categories, GSTINs and invoice series per
// location, box presets, marketplace fee rules, settings for the brand, and a risk-spread set of
// orders (low / medium / high / COD limit / duplicate) created through the real API so risk,
// confirmation, expected values and invoices are exercised end to end. Re-run safe: every order
// carries a fixed channelOrderId (dedupe), presets and fee rules are skipped when present.
// Usage: npm run seed:p9 -w order-management-service  (service running on :3002)
import pg from 'pg';

const BASE = process.env.OMS_URL ?? 'http://localhost:3002/v1';
const ORG = process.env.ORGANISATION_ID ?? '00000000-0000-4000-8000-000000000001';

const call = async (method, path, body, extra = {}) => {
  const response = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      'x-organisation-id': ORG,
      'content-type': 'application/json',
      'x-user-id': 'seed',
      ...extra,
    },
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

// 1. Master data the API does not edit yet: SKU cost + category, location GSTINs.
const db = new pg.Client({
  host: process.env.POSTGRES_HOST ?? 'localhost',
  port: Number(process.env.POSTGRES_PORT ?? 5432),
  user: process.env.POSTGRES_USER ?? 'oms',
  password: process.env.POSTGRES_PASSWORD ?? 'local-development-only',
  database: process.env.POSTGRES_DATABASE ?? 'oms',
});
await db.connect();
const SKU_COST = {
  'TSHIRT-BLK-M': [22000, 'apparel'],
  'KURTA-IND-L': [65000, 'apparel'],
  'JEANS-SLM-32': [70000, 'apparel'],
  'SAREE-SLK-01': [180000, 'ethnic'],
  'SNKR-WHT-9': [120000, 'footwear'],
  'BAG-TOTE-TAN': [25000, 'accessories'],
  'MUG-CER-01': [9000, 'home'],
};
for (const [code, [cost, category]] of Object.entries(SKU_COST))
  await db.query(
    `UPDATE skus SET cost_paise = COALESCE(cost_paise, $3), category = COALESCE(category, $4)
      WHERE organisation_id = $1 AND code = $2`,
    [ORG, code, cost, category],
  );
await db.query(
  `UPDATE skus SET cost_paise = COALESCE(cost_paise, (COALESCE(mrp_paise, 50000) * 0.35)::bigint),
          category = COALESCE(category, 'general') WHERE organisation_id = $1`,
  [ORG],
);
const GSTIN = {
  'ST-MUM-01': '27AAPFU0939F1ZV',
  'ST-JAI-01': '08AAACU1234F1Z9',
  'WH-SUR-01': '24AAACU1234F1Z6',
  'WH-BLR-01': '29AAPFU0939F1ZV',
};
for (const [code, gstin] of Object.entries(GSTIN))
  await db.query(
    `UPDATE locations SET gstin = COALESCE(gstin, $3) WHERE organisation_id = $1 AND code = $2`,
    [ORG, code, gstin],
  );
const locations = (
  await db.query(`SELECT id, code, gstin FROM locations WHERE organisation_id = $1`, [ORG])
).rows;
console.log(`SKU costs set; ${locations.filter((l) => l.gstin).length} locations with a GSTIN`);

// 2. Invoice series per GSTIN.
const series = items(await call('GET', '/invoice-series'));
for (const l of locations.filter((x) => x.gstin))
  if (!series.some((s) => s.gstin === l.gstin))
    await step(`series ${l.code}`, () =>
      call('POST', '/invoice-series', {
        locationId: l.id,
        gstin: l.gstin,
        prefix: l.code.slice(0, 2) + l.code.slice(3, 4),
      }),
    );

// 3. Box presets.
const presets = items(await call('GET', '/box-presets'));
const PRESETS = [
  {
    name: 'Small mailer',
    lengthMm: 250,
    widthMm: 200,
    heightMm: 50,
    tareG: 40,
    costPaise: 1800,
    isDefault: true,
  },
  { name: 'Medium box', lengthMm: 300, widthMm: 250, heightMm: 120, tareG: 150, costPaise: 3500 },
  { name: 'Large box', lengthMm: 450, widthMm: 350, heightMm: 200, tareG: 320, costPaise: 6500 },
  { name: 'Shoe box', lengthMm: 340, widthMm: 220, heightMm: 130, tareG: 200, costPaise: 4200 },
];
for (const p of PRESETS)
  if (!presets.some((x) => x.name.toLowerCase() === p.name.toLowerCase()))
    await step(`preset ${p.name}`, () => call('POST', '/box-presets', p));

// 4. Marketplace fee rules (Recon stand-in): Amazon, Flipkart, Myntra.
const RULES = [
  ['amazon', 'apparel', 0, null, 17.5, 2500],
  ['amazon', 'footwear', 0, null, 15, 2500],
  ['amazon', null, 0, 50000, 8, 1500],
  ['amazon', null, 50001, null, 12, 3000],
  ['flipkart', 'apparel', 0, null, 20, 2000],
  ['flipkart', null, 0, null, 12, 2000],
  ['myntra', null, 0, null, 25, 0],
];
for (const channel of ['amazon', 'flipkart', 'myntra']) {
  const have = items(await call('GET', `/channel-fee-rules?channel=${channel}`));
  for (const [c, category, min, max, pct, fixed] of RULES.filter((r) => r[0] === channel))
    if (!have.some((h) => (h.category ?? null) === category && Number(h.minPricePaise) === min))
      await step(`fee rule ${channel}`, () =>
        call('POST', '/channel-fee-rules', {
          channel: c,
          category,
          minPricePaise: min,
          maxPricePaise: max,
          commissionPercent: pct,
          fixedFeePaise: fixed,
        }),
      );
}

// 5. Brand settings for the demo.
const patch = async (section, body) => {
  const { version } = await call('GET', '/settings');
  return step(`settings ${section}`, () =>
    call('PATCH', `/settings/${section}`, { ...body, version }),
  );
};
await patch('invoicing', {
  entityName: 'Founders Demo Brand Pvt Ltd',
  signatory: 'For Founders Demo Brand',
});
await patch('pricing', {
  returnProbabilityPercent: { default: 6, byChannel: { myntra: 18, amazon: 9 } },
});

// 6. Risk-spread demo orders.
const addr = (line1, city, state, pincode, line2) => ({ line1, line2, city, state, pincode });
const line = (sku, title, qty, rupees, taxRate) => ({
  sku,
  title,
  qty,
  unitPricePaise: rupees * 100,
  taxRate,
});
const ORDERS = [
  [
    'P9-LOW-PREPAID',
    'Asha Rao',
    '9876500001',
    'prepaid',
    'shopify',
    addr('Flat 12, Sunshine Apartments', 'Mumbai', 'Maharashtra', '400053', 'Andheri West'),
    [line('KURTA-IND-L', 'Festive kurta (L)', 1, 1899, 12)],
  ],
  [
    'P9-LOW-PREPAID-2',
    'Kiran Patel',
    '9876500002',
    'prepaid',
    'website',
    addr('B-204, Shanti Residency, SG Highway', 'Ahmedabad', 'Gujarat', '380015'),
    [
      line('SNKR-WHT-9', 'White sneakers (9)', 1, 3499, 18),
      line('BAG-TOTE-TAN', 'Canvas tote bag', 1, 899, 18),
    ],
  ],
  [
    'P9-LOW-COD',
    'Rohit Verma',
    '9876500003',
    'cod',
    'shopify',
    addr('House 21, Sector 15, Vashi', 'Navi Mumbai', 'Maharashtra', '400703'),
    [line('MUG-CER-01', 'Ceramic mug', 2, 349, 18)],
  ],
  [
    'P9-DESK-COD',
    'Meena Sharma',
    '9876500004',
    'cod',
    'website',
    addr('House 4, Boring Road', 'Patna', 'Bihar', '800001'),
    [line('JEANS-SLM-32', 'Slim jeans (32)', 2, 1999, 12)],
  ],
  [
    'P9-MEDIUM-COD',
    'Sameer Khan',
    '9876500005',
    'cod',
    'shopify',
    addr('Near temple', 'Jaipur', 'Rajasthan', '302001'),
    [line('SAREE-SLK-01', 'Silk saree', 1, 5499, 5)],
  ],
  [
    'P9-MEDIUM-COD-2',
    'Neha Gupta',
    '9876500006',
    'cod',
    'amazon',
    addr('Opp bus stand', 'Lucknow', 'Uttar Pradesh', '226001'),
    [line('KURTA-IND-L', 'Festive kurta (L)', 2, 1899, 12)],
    { billingAddress: addr('12 MG Road', 'Delhi', 'Delhi', '110001') },
  ],
  [
    'P9-HIGH-COD-1',
    'Anil B',
    '9000000001',
    'cod',
    'website',
    addr('abc', 'Guwahati', 'Assam', '781001'),
    [line('SNKR-WHT-9', 'White sneakers (9)', 3, 3499, 18)],
    { billingAddress: addr('x road 1', 'Kolkata', 'West Bengal', '700001') },
  ],
  [
    'P9-HIGH-COD',
    'Anil B',
    '9000000001',
    'cod',
    'website',
    addr('abc', 'Guwahati', 'Assam', '781001'),
    [line('SNKR-WHT-9', 'White sneakers (9)', 3, 3499, 18)],
    { billingAddress: addr('x road 1', 'Kolkata', 'West Bengal', '700001') },
  ],
  [
    'P9-COD-LIMIT',
    'Vikram Rao',
    '9876500008',
    'cod',
    'website',
    addr('Villa 9, Palm Grove', 'Shillong', 'Meghalaya', '793001'),
    [line('SAREE-SLK-01', 'Silk saree', 4, 5499, 5)],
  ],
  [
    'P9-MARKETPLACE',
    'Pooja Nair',
    '9876500009',
    'prepaid',
    'flipkart',
    addr('Flat 3C, Lake View Towers, HSR Layout', 'Bengaluru', 'Karnataka', '560102'),
    [
      line('JEANS-SLM-32', 'Slim jeans (32)', 1, 1999, 12),
      line('TSHIRT-BLK-M', 'Cotton crew tee (M)', 2, 599, 5),
    ],
  ],
  [
    'P9-B2B',
    'Retail Partner LLP',
    '9876500010',
    'prepaid',
    'manual',
    addr('Unit 5, Industrial Estate, Peenya', 'Bengaluru', 'Karnataka', '560058'),
    [line('TSHIRT-BLK-M', 'Cotton crew tee (M)', 40, 450, 5)],
    {
      isB2b: true,
      poNumber: 'PO-7781',
      billingAddress: {
        ...addr('Unit 5, Industrial Estate, Peenya', 'Bengaluru', 'Karnataka', '560058'),
        gstin: '29AABCR1234K1Z2',
      },
    },
  ],
];
const created = [];
const already = new Map(
  (
    await db.query(
      `SELECT channel_order_id, id, status FROM orders WHERE organisation_id = $1 AND channel_order_id LIKE 'P9-%'`,
      [ORG],
    )
  ).rows.map((r) => [r.channel_order_id, r]),
);
for (const [
  ref,
  customerName,
  customerPhone,
  paymentMode,
  channel,
  shippingAddress,
  lines,
  extra,
] of ORDERS) {
  if (already.has(ref)) {
    created.push({ ref, ...already.get(ref) });
    continue;
  }
  const r = await step(`order ${ref}`, () =>
    call('POST', '/orders', {
      channel: channel === 'manual' ? 'manual' : 'api',
      channelOrderId: ref,
      customerName,
      customerPhone,
      paymentMode,
      shippingAddress,
      lines,
      ...(extra ?? {}),
    }),
  );
  const o = r?.order ?? r;
  if (!o?.id) continue;
  // Channel orders arrive through channel connections (P10); the demo sets the channel directly.
  if (!['manual', 'api'].includes(channel)) {
    await db.query(`UPDATE orders SET channel = $2 WHERE id = $1 AND channel <> $2`, [
      o.id,
      channel,
    ]);
    await step(`expected ${ref}`, () => call('POST', `/orders/${o.id}/expected-values/recompute`));
  }
  created.push({ ref, ...o });
}
// A duplicate of the medium order (same phone + SKU in 24 h) → duplicate rule fires.
if (!already.has('P9-DUPLICATE'))
  await step('duplicate', () =>
    call('POST', '/orders', {
      channel: 'api',
      channelOrderId: 'P9-DUPLICATE',
      customerName: 'Sameer Khan',
      customerPhone: '9876500005',
      paymentMode: 'cod',
      shippingAddress: addr('Near temple', 'Jaipur', 'Rajasthan', '302001'),
      lines: [line('SAREE-SLK-01', 'Silk saree', 1, 5499, 5)],
    }),
  );

// 7. Invoices for the confirmed ones (prepaid + low COD) so the register has rows.
for (const o of created.filter((x) => x.status === 'confirmed' || x.status === 'allocated'))
  await step(`invoice ${o.ref}`, () => call('POST', `/orders/${o.id}/invoice`));

const summary = await call('GET', '/orders?limit=50&q=P9-');
console.log('Orders:');
for (const o of created) {
  const fresh = await call('GET', `/orders/${o.id}`);
  console.log(
    `  ${o.ref.padEnd(18)} ${String(fresh.status).padEnd(22)} risk ${String(fresh.riskScore ?? '-').padStart(3)} ${String(fresh.riskBand ?? '-').padEnd(6)} ${String(fresh.confirmationStatus ?? '').padEnd(18)} invoice ${fresh.invoiceNo ?? '-'}`,
  );
}
void summary;
await db.end();
