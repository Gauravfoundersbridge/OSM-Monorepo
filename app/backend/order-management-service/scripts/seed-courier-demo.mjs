// Demo courier set-up for Phase 2 (Build Spec 1 §8.4–§8.6) through the real API, so accounts,
// encrypted credentials, rate cards and serviceability are written exactly as in production.
// Creates Delhivery (surface + express), Bluedart (air), Xpressbees (surface) and a Shiprocket
// aggregator with Ekart under it; registers every location; creates and activates a rate card per
// courier (zones A–E, 0–500 g base + every additional 500 g); uploads serviceability for every
// pincode in the master with a few deliberate gaps; adds one block and one prefer override.
// Re-run safe: an account whose label already exists is left as it is (no new card or upload).
// Usage: npm run seed:couriers -w order-management-service  (service running on :3002)
const BASE = process.env.OMS_URL ?? 'http://localhost:3002/v1';
const ORG = process.env.ORGANISATION_ID ?? '00000000-0000-4000-8000-000000000001';
const headers = { 'x-organisation-id': ORG };

const call = async (method, path, body) => {
  const isForm = body instanceof FormData;
  const response = await fetch(`${BASE}${path}`, {
    method,
    headers: isForm ? headers : { ...headers, 'content-type': 'application/json' },
    body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
  });
  const json = await response.json().catch(() => null);
  if (!response.ok)
    throw new Error(
      `${method} ${path}: ${response.status} ${JSON.stringify(json?.exceptionMessage ?? json)}`,
    );
  return json;
};
const itemsOf = (result) => (Array.isArray(result) ? result : (result?.items ?? []));
const rupees = (value) => Math.round(value * 100);

// ---- Pincode master (GET /pincodes returns at most 50 per search, so walk the prefixes) ----
async function allPincodes() {
  const found = new Map();
  const walk = async (prefix) => {
    const items = itemsOf(await call('GET', `/pincodes?search=${prefix}&limit=50`));
    if (items.length >= 50 && prefix.length < 6) {
      for (let d = 0; d <= 9; d++) await walk(`${prefix}${d}`);
      return;
    }
    for (const p of items) found.set(p.pincode, p);
  };
  for (let d = 1; d <= 9; d++) await walk(String(d));
  return [...found.values()].sort((a, b) => a.pincode.localeCompare(b.pincode));
}

const SPECIAL_STATES = /jammu|kashmir|ladakh/i;
const isNorthEast = (p) => p.zone === 'north_east';
const isJk = (p) => SPECIAL_STATES.test(p.state ?? '');
/** Rural/upcountry stand-in: a non-metro pincode whose number is divisible by 3 (deterministic). */
const isRural = (p) => !p.isMetro && Number(p.pincode) % 3 === 0;

const BASE_TAT = { north: 3, west: 4, south: 5, east: 5, north_east: 8 };
function tatFor(p, mode) {
  let days = BASE_TAT[p.zone] ?? 5;
  if (isJk(p)) days = 7;
  if (p.isMetro) days -= 1;
  if (mode === 'air') days -= 2;
  if (mode === 'express') days -= 1;
  return Math.max(1, days);
}

// ---- Rate tables (₹, typical Indian D2C 2026) ----
const ZONES = ['A', 'B', 'C', 'D', 'E'];
const card = (base, extra, tat) => ({ base, extra, tat });
const COURIERS = [
  {
    label: 'Delhivery',
    provider: 'delhivery',
    modes: ['surface', 'express'],
    services: ['cod', 'prepaid', 'reverse'],
    maxCodPaise: rupees(50_000),
    maxWeightG: 50_000,
    rates: {
      surface: card([30, 36, 45, 55, 75], [28, 33, 42, 50, 70], [1, 2, 3, 4, 6]),
      express: card([40, 50, 65, 80, 105], [38, 46, 60, 74, 98], [1, 2, 2, 3, 5]),
    },
    terms: {
      codFeeFixedPaise: 3500,
      codFeePct: 1.75,
      codFeeRule: 'higher',
      fuelSurchargePct: 12,
      rtoRule: 'same',
      reversePickupPaise: 6500,
    },
    coverage: (p, mode) => ({
      cod: true,
      prepaid: true,
      reverse: !isNorthEast(p),
      skip: mode === 'express' && isRural(p),
    }),
  },
  {
    label: 'Bluedart Air',
    provider: 'bluedart',
    modes: ['air'],
    services: ['cod', 'prepaid', 'reverse'],
    maxCodPaise: rupees(1_00_000),
    maxWeightG: 30_000,
    rates: { air: card([45, 55, 70, 85, 110], [42, 52, 66, 80, 104], [1, 1, 2, 2, 4]) },
    terms: {
      codFeeFixedPaise: 4500,
      codFeePct: 2,
      codFeeRule: 'higher',
      fuelSurchargePct: 15,
      rtoRule: 'same',
      reversePickupPaise: 9000,
    },
    // Bluedart: no rural pincodes; no COD in the North-East.
    coverage: (p) => ({
      cod: !isNorthEast(p),
      prepaid: true,
      reverse: p.isMetro,
      skip: isRural(p),
    }),
  },
  {
    label: 'Xpressbees Surface',
    provider: 'xpressbees',
    modes: ['surface'],
    services: ['cod', 'prepaid', 'reverse'],
    maxCodPaise: rupees(40_000),
    maxWeightG: 25_000,
    rates: { surface: card([28, 34, 42, 52, 72], [26, 31, 40, 48, 66], [1, 2, 3, 4, 6]) },
    terms: {
      codFeeFixedPaise: 3000,
      codFeePct: 1.5,
      codFeeRule: 'higher',
      fuelSurchargePct: 12.5,
      rtoRule: 'half',
      reversePickupPaise: 5500,
    },
    // Xpressbees: no COD in the North-East or J&K / Ladakh.
    coverage: (p) => ({
      cod: !isNorthEast(p) && !isJk(p),
      prepaid: true,
      reverse: !isNorthEast(p),
      skip: false,
    }),
  },
  {
    label: 'Shiprocket',
    provider: 'shiprocket',
    modes: ['surface', 'air', 'express'],
    services: ['cod', 'prepaid', 'reverse'],
  },
  {
    label: 'Ekart (via Shiprocket)',
    provider: 'ekart',
    parent: 'Shiprocket',
    modes: ['surface'],
    services: ['cod', 'prepaid'],
    maxCodPaise: rupees(30_000),
    rates: { surface: card([27, 33, 40, 50, 70], [25, 30, 38, 46, 64], [2, 3, 3, 4, 7]) },
    terms: {
      codFeeFixedPaise: 3200,
      codFeePct: 1.8,
      codFeeRule: 'higher',
      fuelSurchargePct: 13,
      rtoRule: 'same',
      reversePickupPaise: 0,
    },
    // Ekart: no North-East coverage; no COD in J&K / Ladakh.
    coverage: (p) => ({ cod: !isJk(p), prepaid: true, reverse: false, skip: isNorthEast(p) }),
  },
];

// ---- Brand profiles (client answer 11 Dec 2026: rate cards differ per company) ----
// BRAND_PROFILE=urban-threads: only Delhivery and Shiprocket (with Ekart), on the brand's own
// negotiated contract (RATE_MULTIPLIER, default 1.2 for that profile) and a higher COD fee.
const BRAND_PROFILE = process.env.BRAND_PROFILE ?? 'demo';
const PROFILES = {
  demo: { couriers: null, multiplier: 1, codFixedPaise: null, cardSuffix: 'standard 2026-27' },
  'urban-threads': {
    couriers: ['Delhivery', 'Shiprocket', 'Ekart (via Shiprocket)'],
    multiplier: 1.2,
    codFixedPaise: 4500,
    cardSuffix: 'Urban Threads contract 2026-27',
  },
};
const profile = PROFILES[BRAND_PROFILE] ?? PROFILES.demo;
const MULTIPLIER = Number(process.env.RATE_MULTIPLIER ?? profile.multiplier);
const scale = (values) => values.map((v) => Math.round(v * MULTIPLIER));
const SELECTED = COURIERS.filter((c) => !profile.couriers || profile.couriers.includes(c.label));
console.log(`Brand profile ${BRAND_PROFILE}: ${SELECTED.length} couriers, rates x${MULTIPLIER}.`);

// ---- Run ----
const existing = new Map(
  itemsOf(await call('GET', '/courier-accounts?limit=200')).map((a) => [a.label, a]),
);
const providers = itemsOf(await call('GET', '/couriers/providers'));
const locations = itemsOf(await call('GET', '/locations?limit=200'));
const pincodes = await allPincodes();
console.log(`Pincode master: ${pincodes.length} pincodes; locations: ${locations.length}.`);

const accounts = new Map();
const created = [];
for (const courier of SELECTED) {
  if (existing.has(courier.label)) {
    accounts.set(courier.label, existing.get(courier.label));
    console.log(`= ${courier.label} exists; left unchanged.`);
    continue;
  }
  const parent = courier.parent ? accounts.get(courier.parent) : undefined;
  const account = await call('POST', '/courier-accounts', {
    provider: courier.provider,
    label: courier.label,
    modes: courier.modes,
    services: courier.services,
    ...(courier.maxCodPaise ? { maxCodPaise: courier.maxCodPaise } : {}),
    ...(courier.maxWeightG ? { maxWeightG: courier.maxWeightG } : {}),
    ...(parent ? { parentAccountId: parent.id } : {}),
  });
  accounts.set(courier.label, account);
  created.push(courier.label);

  if (!parent) {
    // Dummy credentials (never real keys): one value per field the provider asks for.
    const fields = providers.find((p) => p.code === courier.provider)?.credentialFields ?? [];
    const values = Object.fromEntries(
      fields.map((f) => [f.key, `demo-${courier.provider}-${f.key}`]),
    );
    await call('PUT', `/courier-accounts/${account.id}/credentials`, { values });
    await call('POST', `/courier-accounts/${account.id}/test`).catch((e) =>
      console.warn(`  test: ${e.message}`),
    );
    for (const location of locations)
      await call('POST', `/courier-accounts/${account.id}/register-location`, {
        locationId: location.id,
        courierCode: `${courier.provider.toUpperCase()}-${location.code}`,
      });
  }

  if (courier.rates) {
    const rateCard = await call('POST', '/rate-cards', {
      courierAccountId: account.id,
      name: `${courier.label} ${profile.cardSuffix}`,
      effectiveFrom: new Date().toISOString().slice(0, 10),
      zoneScheme: 'standard',
      volumetricDivisor: 5000,
      gstPct: 18,
      ...courier.terms,
      ...(profile.codFixedPaise ? { codFeeFixedPaise: profile.codFixedPaise } : {}),
    });
    const slabs = Object.entries(courier.rates).flatMap(([mode, r]) =>
      ZONES.map((zone, i) => ({
        mode,
        zone,
        slabFromG: 0,
        slabToG: 500,
        chargePaise: rupees(scale(r.base)[i]),
        additionalPerG: 500,
        additionalChargePaise: rupees(scale(r.extra)[i]),
        tatDays: r.tat[i],
      })),
    );
    await call('PUT', `/rate-cards/${rateCard.id}/slabs`, { slabs });
    await call('POST', `/rate-cards/${rateCard.id}/activate`, {});

    const lines = ['pincode,mode,cod,prepaid,reverse,tat_days'];
    for (const p of pincodes)
      for (const mode of courier.modes) {
        const c = courier.coverage(p, mode);
        if (c.skip) continue;
        const yn = (v) => (v ? 'yes' : 'no');
        lines.push(
          [p.pincode, mode, yn(c.cod), yn(c.prepaid), yn(c.reverse), tatFor(p, mode)].join(','),
        );
      }
    const form = new FormData();
    form.append('courierAccountId', account.id);
    form.append('source', 'seed');
    form.append(
      'file',
      new Blob([lines.join('\n')], { type: 'text/csv' }),
      `${courier.provider}.csv`,
    );
    const result = await call('POST', '/serviceability/import', form);
    console.log(
      `+ ${courier.label}: rate card v${rateCard.version ?? 1} active; serviceability ${result.imported} new, ${result.updated} updated, ${result.errors.length} errors.`,
    );
  } else console.log(`+ ${courier.label} (aggregator) created.`);
}

// One block (repeated RTO) and one prefer override; POST replaces an existing one, so re-runs are safe.
const xb = accounts.get('Xpressbees Surface');
const bd = accounts.get('Bluedart Air');
const blockAt = pincodes.find((p) => !p.isMetro && !isNorthEast(p)) ?? pincodes[0];
const preferAt =
  pincodes.find((p) => /mumbai/i.test(p.city)) ?? pincodes.find((p) => p.isMetro) ?? pincodes[0];
if (xb && blockAt)
  await call('POST', '/serviceability/overrides', {
    pincode: blockAt.pincode,
    courierAccountId: xb.id,
    action: 'block',
    reason: 'Repeated RTO in the last 30 days (demo)',
  });
if (bd && preferAt)
  await call('POST', '/serviceability/overrides', {
    pincode: preferAt.pincode,
    courierAccountId: bd.id,
    action: 'prefer',
    reason: 'Fastest delivery for this area (demo)',
  });

const coverage = await call('GET', '/serviceability/coverage');
console.log(
  `Created: ${created.length ? created.join(', ') : 'nothing new'}. Overrides: block ${xb?.label} @ ${blockAt?.pincode}, prefer ${bd?.label} @ ${preferAt?.pincode}.`,
);
console.log(
  `Coverage: ${coverage.pincodesKnown} pincodes known; served by 0 / 1 / many couriers: ${coverage.servedByZero} / ${coverage.servedByOne} / ${coverage.servedByMany}.`,
);
