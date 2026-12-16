/**
 * Made-up courier accounts, rate cards and coverage for the Phase 2 screens, used only when the
 * order service fails or is empty and sample data is on (`sampleDataEnabled`). Every screen that
 * shows them carries the "Sample data" banner. Rates are realistic for Indian B2C (Dec 2026).
 */
import { SAMPLE_LOCATIONS } from '../orders/sampleOrders';
import {
  CourierAccount,
  CourierProvider,
  Coverage,
  NewCourierAccount,
  RateCard,
  RateQuote,
  RateRequest,
  RateSlab,
  RatesResponse,
  ServiceabilityLookup,
  ServiceabilityOverride,
} from './types';

export { sampleDataEnabled } from '../oms/sample';

const apiKey = (label = 'API key') => ({ key: 'apiKey', label, secret: true });

export const SAMPLE_PROVIDERS: CourierProvider[] = [
  {
    code: 'delhivery',
    name: 'Delhivery',
    kind: 'direct',
    modes: ['surface', 'express'],
    services: ['cod', 'prepaid', 'reverse', 'heavy'],
    defaultDivisor: 5000,
    credentialFields: [
      apiKey('API token'),
      { key: 'clientName', label: 'Client name', secret: false },
    ],
  },
  {
    code: 'bluedart',
    name: 'Bluedart',
    kind: 'direct',
    modes: ['air', 'surface'],
    services: ['cod', 'prepaid', 'reverse'],
    defaultDivisor: 5000,
    credentialFields: [
      { key: 'loginId', label: 'Login ID', secret: false },
      { key: 'licenseKey', label: 'License key', secret: true },
      { key: 'customerCode', label: 'Customer code', secret: false },
    ],
  },
  {
    code: 'xpressbees',
    name: 'Xpressbees',
    kind: 'direct',
    modes: ['surface', 'air'],
    services: ['cod', 'prepaid', 'reverse', 'heavy'],
    defaultDivisor: 5000,
    credentialFields: [
      { key: 'username', label: 'Username', secret: false },
      { key: 'password', label: 'Password', secret: true },
      { key: 'businessName', label: 'Business name', secret: false },
    ],
  },
  {
    code: 'ecom_express',
    name: 'Ecom Express',
    kind: 'direct',
    modes: ['surface', 'express'],
    services: ['cod', 'prepaid', 'reverse'],
    defaultDivisor: 5000,
    credentialFields: [
      { key: 'username', label: 'Username', secret: false },
      { key: 'password', label: 'Password', secret: true },
    ],
  },
  {
    code: 'dtdc',
    name: 'DTDC',
    kind: 'direct',
    modes: ['surface', 'air'],
    services: ['cod', 'prepaid'],
    defaultDivisor: 5000,
    credentialFields: [apiKey(), { key: 'customerCode', label: 'Customer code', secret: false }],
  },
  {
    code: 'shadowfax',
    name: 'Shadowfax',
    kind: 'direct',
    modes: ['surface', 'express'],
    services: ['cod', 'prepaid', 'reverse'],
    defaultDivisor: 5000,
    credentialFields: [apiKey('API token')],
  },
  {
    code: 'ekart',
    name: 'Ekart',
    kind: 'direct',
    modes: ['surface'],
    services: ['cod', 'prepaid', 'reverse'],
    defaultDivisor: 5000,
    credentialFields: [
      { key: 'clientId', label: 'Client ID', secret: false },
      { key: 'clientSecret', label: 'Client secret', secret: true },
    ],
  },
  {
    code: 'shiprocket',
    name: 'Shiprocket',
    kind: 'aggregator',
    modes: ['surface', 'air'],
    services: ['cod', 'prepaid', 'reverse'],
    defaultDivisor: 5000,
    credentialFields: [
      { key: 'email', label: 'API user email', secret: false },
      { key: 'password', label: 'API user password', secret: true },
    ],
  },
  {
    code: 'clickpost',
    name: 'ClickPost',
    kind: 'aggregator',
    modes: ['surface', 'air', 'express'],
    services: ['cod', 'prepaid', 'reverse'],
    defaultDivisor: 5000,
    credentialFields: [{ key: 'username', label: 'Username', secret: false }, apiKey()],
  },
];

export const providerName = (code: string): string =>
  SAMPLE_PROVIDERS.find((p) => p.code === code)?.name ?? code;

const hoursAgo = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
const [loc1, loc2, loc3] = SAMPLE_LOCATIONS;

function seedAccounts(): CourierAccount[] {
  const base = {
    labelFormat: 'thermal_4x6',
    trackingMethod: 'webhook',
    volumetricDivisor: 5000,
    credentialsStatus: 'ok' as const,
    status: 'active' as const,
    version: 1,
    parentAccountId: null,
    entityId: null,
  };
  return [
    {
      ...base,
      id: 'sample-ca-1',
      provider: 'delhivery',
      kind: 'direct',
      label: 'Delhivery B2C',
      modes: ['surface', 'express'],
      services: ['cod', 'prepaid', 'reverse', 'heavy'],
      registeredLocations: [
        {
          locationId: loc1.id,
          courierCode: 'BHW-DLV-01',
          status: 'registered',
          registeredAt: hoursAgo(900),
        },
        {
          locationId: loc2.id,
          courierCode: 'GGN-DLV-02',
          status: 'registered',
          registeredAt: hoursAgo(700),
        },
      ],
      lastTestedAt: hoursAgo(20),
      lastLabelAt: hoursAgo(1),
      failuresToday: 2,
      maxCodPaise: 5000000,
      maxWeightG: 30000,
      activeRateCard: { id: 'sample-rc-1', name: 'Delhivery 2026 contract', version: 3 },
      serviceablePincodes: 18450,
    },
    {
      ...base,
      id: 'sample-ca-2',
      provider: 'bluedart',
      kind: 'direct',
      label: 'Bluedart Air',
      modes: ['air', 'surface'],
      services: ['cod', 'prepaid', 'reverse'],
      labelFormat: 'a4',
      trackingMethod: 'polling',
      registeredLocations: [
        {
          locationId: loc1.id,
          courierCode: 'BOM-BD-778',
          status: 'registered',
          registeredAt: hoursAgo(1200),
        },
      ],
      lastTestedAt: hoursAgo(50),
      lastLabelAt: hoursAgo(3),
      failuresToday: 0,
      maxCodPaise: 2500000,
      maxWeightG: 20000,
      activeRateCard: { id: 'sample-rc-2', name: 'Bluedart Apex + Surface', version: 1 },
      serviceablePincodes: 11870,
    },
    {
      ...base,
      id: 'sample-ca-3',
      provider: 'xpressbees',
      kind: 'direct',
      label: 'Xpressbees Surface',
      modes: ['surface'],
      services: ['cod', 'prepaid', 'reverse', 'heavy'],
      credentialsStatus: 'untested',
      registeredLocations: [
        { locationId: loc3.id, courierCode: null, status: 'pending', registeredAt: null },
      ],
      lastTestedAt: null,
      lastLabelAt: hoursAgo(26),
      failuresToday: 5,
      maxCodPaise: 5000000,
      maxWeightG: 50000,
      activeRateCard: { id: 'sample-rc-3', name: 'Xpressbees surface', version: 2 },
      serviceablePincodes: 21300,
    },
    {
      ...base,
      id: 'sample-ca-4',
      provider: 'shiprocket',
      kind: 'aggregator',
      label: 'Shiprocket',
      modes: ['surface', 'air'],
      services: ['cod', 'prepaid', 'reverse'],
      registeredLocations: [
        {
          locationId: loc1.id,
          courierCode: 'Primary',
          status: 'registered',
          registeredAt: hoursAgo(2000),
        },
        {
          locationId: loc2.id,
          courierCode: 'Gurugram',
          status: 'registered',
          registeredAt: hoursAgo(1800),
        },
        {
          locationId: loc3.id,
          courierCode: 'Bengaluru',
          status: 'registered',
          registeredAt: hoursAgo(1500),
        },
      ],
      lastTestedAt: hoursAgo(5),
      lastLabelAt: hoursAgo(2),
      failuresToday: 1,
      maxCodPaise: 5000000,
      maxWeightG: 25000,
      activeRateCard: { id: 'sample-rc-4', name: 'Shiprocket Advanced plan', version: 1 },
      serviceablePincodes: 24600,
    },
    {
      ...base,
      id: 'sample-ca-5',
      provider: 'ekart',
      kind: 'direct',
      parentAccountId: 'sample-ca-4',
      label: 'Shiprocket · Ekart',
      modes: ['surface'],
      services: ['cod', 'prepaid'],
      status: 'paused',
      registeredLocations: [],
      lastTestedAt: hoursAgo(5),
      lastLabelAt: hoursAgo(240),
      failuresToday: 0,
      maxCodPaise: 3000000,
      maxWeightG: 10000,
      activeRateCard: null,
      serviceablePincodes: 15200,
    },
  ];
}

/** [base 0–500 g, each additional 500 g] in paise for zones A–E, and TAT days per zone. */
type Grid = { mode: string; rates: [number, number][]; tat: number[] };

function slabsFrom(grids: Grid[]): RateSlab[] {
  const zones = ['A', 'B', 'C', 'D', 'E'];
  return grids.flatMap((g) =>
    zones.map((zone, i) => ({
      mode: g.mode,
      zone,
      slabFromG: 0,
      slabToG: 500,
      chargePaise: g.rates[i][0],
      additionalPerG: 500,
      additionalChargePaise: g.rates[i][1],
      tatDays: g.tat[i],
    })),
  );
}

const TERMS = {
  zoneScheme: 'standard' as const,
  volumetricDivisor: 5000,
  minChargeableG: 500,
  codFeeRule: 'higher' as const,
  rtoRule: 'same' as const,
  rtoFixedPaise: 0,
  gstPct: 18,
};

function seedRateCards(): RateCard[] {
  const delhiverySlabs = slabsFrom([
    {
      mode: 'surface',
      rates: [
        [2900, 2700],
        [3500, 3200],
        [4400, 3900],
        [5100, 4600],
        [6900, 6300],
      ],
      tat: [1, 2, 3, 4, 7],
    },
    {
      mode: 'express',
      rates: [
        [3900, 3600],
        [4700, 4300],
        [6200, 5600],
        [7100, 6500],
        [9200, 8400],
      ],
      tat: [1, 1, 2, 3, 5],
    },
  ]);
  return [
    {
      ...TERMS,
      id: 'sample-rc-1',
      courierAccountId: 'sample-ca-1',
      name: 'Delhivery 2026 contract',
      version: 3,
      effectiveFrom: '2026-10-01',
      effectiveTo: null,
      status: 'active',
      fuelSurchargePct: 12,
      codFeeFixedPaise: 3500,
      codFeePct: 1.75,
      reversePickupPaise: 6500,
      slabs: delhiverySlabs,
      zoneRules: [],
    },
    {
      ...TERMS,
      id: 'sample-rc-1b',
      courierAccountId: 'sample-ca-1',
      name: 'Delhivery 2026 contract',
      version: 2,
      effectiveFrom: '2026-04-01',
      effectiveTo: '2026-09-30',
      status: 'archived',
      fuelSurchargePct: 14,
      codFeeFixedPaise: 4000,
      codFeePct: 2,
      reversePickupPaise: 7000,
      slabs: delhiverySlabs,
      zoneRules: [],
    },
    {
      ...TERMS,
      id: 'sample-rc-1c',
      courierAccountId: 'sample-ca-1',
      name: 'Delhivery 2027 renewal',
      version: 4,
      effectiveFrom: '2027-01-01',
      effectiveTo: null,
      status: 'draft',
      fuelSurchargePct: 11,
      codFeeFixedPaise: 3500,
      codFeePct: 1.6,
      reversePickupPaise: 6500,
      slabs: delhiverySlabs.map((s) => ({ ...s, chargePaise: s.chargePaise - 100 })),
      zoneRules: [],
    },
    {
      ...TERMS,
      id: 'sample-rc-2',
      courierAccountId: 'sample-ca-2',
      name: 'Bluedart Apex + Surface',
      version: 1,
      effectiveFrom: '2026-07-01',
      effectiveTo: null,
      status: 'active',
      fuelSurchargePct: 25,
      codFeeFixedPaise: 4500,
      codFeePct: 2,
      reversePickupPaise: 9000,
      rtoRule: 'half',
      slabs: slabsFrom([
        {
          mode: 'air',
          rates: [
            [4500, 4200],
            [5600, 5100],
            [6800, 6200],
            [7900, 7200],
            [9900, 9000],
          ],
          tat: [1, 1, 2, 2, 4],
        },
        {
          mode: 'surface',
          rates: [
            [3600, 3300],
            [4200, 3800],
            [5300, 4800],
            [6100, 5500],
            [8000, 7300],
          ],
          tat: [2, 3, 4, 5, 8],
        },
      ]),
      zoneRules: [],
    },
    {
      ...TERMS,
      id: 'sample-rc-3',
      courierAccountId: 'sample-ca-3',
      name: 'Xpressbees surface',
      version: 2,
      effectiveFrom: '2026-08-15',
      effectiveTo: null,
      status: 'active',
      fuelSurchargePct: 10,
      codFeeFixedPaise: 3000,
      codFeePct: 1.5,
      reversePickupPaise: 6000,
      slabs: slabsFrom([
        {
          mode: 'surface',
          rates: [
            [2700, 2500],
            [3200, 3000],
            [4100, 3700],
            [4800, 4300],
            [6600, 6000],
          ],
          tat: [2, 3, 4, 5, 8],
        },
      ]),
      zoneRules: [],
    },
    {
      ...TERMS,
      id: 'sample-rc-4',
      courierAccountId: 'sample-ca-4',
      name: 'Shiprocket Advanced plan',
      version: 1,
      effectiveFrom: '2026-06-01',
      effectiveTo: null,
      status: 'active',
      zoneScheme: 'custom',
      fuelSurchargePct: 0,
      codFeeFixedPaise: 3800,
      codFeePct: 1.8,
      reversePickupPaise: 7500,
      slabs: slabsFrom([
        {
          mode: 'surface',
          rates: [
            [3100, 2900],
            [3700, 3400],
            [4500, 4100],
            [5400, 5000],
            [7200, 6600],
          ],
          tat: [2, 3, 3, 5, 7],
        },
        {
          mode: 'air',
          rates: [
            [4200, 3900],
            [5000, 4600],
            [6300, 5800],
            [7300, 6800],
            [9400, 8700],
          ],
          tat: [1, 2, 2, 3, 5],
        },
      ]),
      zoneRules: [
        { zone: 'E', kind: 'special_region', priority: 1 },
        { zone: 'A', kind: 'same_city', priority: 2 },
        { zone: 'B', kind: 'same_state', priority: 3 },
        { zone: 'C', kind: 'metro_metro', priority: 4 },
        { zone: 'D', kind: 'roi', priority: 5 },
      ],
    },
  ];
}

function seedOverrides(): ServiceabilityOverride[] {
  return [
    {
      id: 'sample-ov-1',
      pincode: '400001',
      courierAccountId: 'sample-ca-3',
      action: 'block',
      reason: 'Repeated RTO: 6 returns in the last 30 days',
      createdBy: 'Riya (ops)',
      createdAt: hoursAgo(72),
      expiresAt: null,
    },
    {
      id: 'sample-ov-2',
      pincode: '781001',
      courierAccountId: 'sample-ca-1',
      action: 'prefer',
      reason: 'Best first-attempt delivery in Guwahati',
      createdBy: 'Karan (ops)',
      createdAt: hoursAgo(300),
      expiresAt: null,
    },
  ];
}

let accounts = seedAccounts();
let rateCards = seedRateCards();
let overrides = seedOverrides();

export function resetSampleCouriers(): void {
  accounts = seedAccounts();
  rateCards = seedRateCards();
  overrides = seedOverrides();
}

export const sampleAccounts = (): CourierAccount[] => accounts.map((a) => ({ ...a }));
export const sampleRateCards = (): RateCard[] => rateCards.map((c) => ({ ...c }));
export const sampleRateCard = (id: string): RateCard | null =>
  rateCards.find((c) => c.id === id) ?? null;
export const sampleOverrides = (): ServiceabilityOverride[] => overrides.map((o) => ({ ...o }));

export function sampleCreateAccount(input: NewCourierAccount): CourierAccount {
  const account: CourierAccount = {
    ...input,
    id: `sample-ca-${Date.now()}`,
    entityId: input.entityId ?? null,
    parentAccountId: null,
    registeredLocations: [],
    credentialsStatus: 'missing',
    status: 'active',
    version: 1,
    failuresToday: 0,
    activeRateCard: null,
    serviceablePincodes: 0,
  };
  accounts = [...accounts, account];
  return account;
}

export function sampleUpdateAccount(id: string, changes: Partial<CourierAccount>): CourierAccount {
  const current = accounts.find((a) => a.id === id);
  if (!current) throw new Error('This sample account no longer exists.');
  const next = { ...current, ...changes, version: current.version + 1 };
  accounts = accounts.map((a) => (a.id === id ? next : a));
  return next;
}

export function sampleUpdateRateCard(id: string, changes: Partial<RateCard>): RateCard {
  const current = rateCards.find((c) => c.id === id);
  if (!current) throw new Error('This sample rate card no longer exists.');
  const next = { ...current, ...changes };
  rateCards = rateCards.map((c) => (c.id === id ? next : c));
  return next;
}

export function sampleActivateRateCard(id: string): RateCard {
  const card = rateCards.find((c) => c.id === id);
  if (!card) throw new Error('This sample rate card no longer exists.');
  const today = new Date().toISOString().slice(0, 10);
  rateCards = rateCards.map((c) =>
    c.courierAccountId === card.courierAccountId && c.status === 'active'
      ? { ...c, status: 'archived', effectiveTo: today }
      : c,
  );
  const active = sampleUpdateRateCard(id, { status: 'active' });
  accounts = accounts.map((a) =>
    a.id === card.courierAccountId
      ? { ...a, activeRateCard: { id, name: card.name, version: card.version } }
      : a,
  );
  return active;
}

export function sampleCloneRateCard(id: string): RateCard {
  const card = rateCards.find((c) => c.id === id);
  if (!card) throw new Error('This sample rate card no longer exists.');
  const version =
    Math.max(
      ...rateCards
        .filter((c) => c.courierAccountId === card.courierAccountId)
        .map((c) => c.version),
    ) + 1;
  const clone: RateCard = {
    ...card,
    id: `sample-rc-${Date.now()}`,
    version,
    status: 'draft',
    effectiveTo: null,
    slabs: card.slabs?.map((s) => ({ ...s })),
  };
  rateCards = [...rateCards, clone];
  return clone;
}

export function sampleAddOverride(
  input: Omit<ServiceabilityOverride, 'id' | 'createdAt' | 'createdBy'>,
): ServiceabilityOverride {
  const row = {
    ...input,
    id: `sample-ov-${Date.now()}`,
    createdAt: new Date().toISOString(),
    createdBy: 'You',
  };
  overrides = [row, ...overrides];
  return row;
}

export function sampleDeleteOverride(id: string): void {
  overrides = overrides.filter((o) => o.id !== id);
}

// ---- Sample zone + rate engine (mirrors design note 04 §2; real one is in @oms/oms-domain) ----

const METRO_PREFIXES = ['110', '400', '560', '600', '700', '500', '411', '380'];
const SPECIAL_PREFIXES = ['18', '19', '78', '79', '744', '682555'];
const CITY_BY_PREFIX: Record<string, [string, string]> = {
  '110': ['New Delhi', 'Delhi'],
  '122': ['Gurugram', 'Haryana'],
  '400': ['Mumbai', 'Maharashtra'],
  '421': ['Bhiwandi', 'Maharashtra'],
  '411': ['Pune', 'Maharashtra'],
  '560': ['Bengaluru', 'Karnataka'],
  '600': ['Chennai', 'Tamil Nadu'],
  '700': ['Kolkata', 'West Bengal'],
  '500': ['Hyderabad', 'Telangana'],
  '302': ['Jaipur', 'Rajasthan'],
  '226': ['Lucknow', 'Uttar Pradesh'],
  '781': ['Guwahati', 'Assam'],
  '190': ['Srinagar', 'Jammu and Kashmir'],
  '682': ['Kochi', 'Kerala'],
  '452': ['Indore', 'Madhya Pradesh'],
  '800': ['Patna', 'Bihar'],
};

const isSpecial = (p: string) => SPECIAL_PREFIXES.some((x) => p.startsWith(x));
const isMetro = (p: string) => METRO_PREFIXES.includes(p.slice(0, 3));
/** Maharashtra spans 40–44; elsewhere the first two digits stand in for the state. */
const stateKey = (p: string) => (/^4[0-4]/.test(p) ? 'MH' : p.slice(0, 2));

export function sampleZone(from: string, to: string): string {
  if (isSpecial(from) || isSpecial(to)) return 'E';
  if (from.slice(0, 3) === to.slice(0, 3)) return 'A';
  if (stateKey(from) === stateKey(to)) return 'B';
  if (isMetro(from) && isMetro(to)) return 'C';
  return 'D';
}

const pct = (value: number, percent: number) => Math.round((value * percent) / 100);

function sampleQuote(
  account: CourierAccount,
  card: RateCard | undefined,
  zone: string,
  req: RateRequest,
  mode: string,
): RateQuote {
  const empty = {
    courierAccountId: account.id,
    label: account.label,
    provider: account.provider,
    mode,
    zone,
    preferred: false,
    chargeableWeightG: null,
    volumetricWeightG: null,
    freightPaise: null,
    fuelPaise: null,
    codFeePaise: null,
    gstPaise: null,
    totalPaise: null,
    rtoPaise: null,
    reversePaise: null,
    tatDays: null,
    rateCardId: card?.id ?? null,
    rateCardVersion: card?.version ?? null,
  };
  if (!card) return { ...empty, serviceable: false, reason: 'No active rate card' };
  if (req.paymentMode === 'cod' && !account.services.includes('cod'))
    return { ...empty, serviceable: false, reason: 'COD not offered on this account' };
  if (account.maxWeightG && req.weightG > account.maxWeightG)
    return {
      ...empty,
      serviceable: false,
      reason: `Over the ${account.maxWeightG / 1000} kg limit`,
    };
  const slabs = (card.slabs ?? [])
    .filter((s) => s.mode === mode && s.zone === zone)
    .sort((a, b) => a.slabFromG - b.slabFromG);
  if (!slabs.length)
    return { ...empty, serviceable: false, reason: `No ${mode} rate for zone ${zone}` };
  const volumetric =
    req.lengthCm && req.widthCm && req.heightCm
      ? Math.ceil(((req.lengthCm * req.widthCm * req.heightCm) / card.volumetricDivisor) * 1000)
      : 0;
  const step = slabs[0].additionalPerG || 500;
  const raw = Math.max(req.weightG, volumetric, card.minChargeableG);
  const chargeable = Math.ceil(raw / step) * step;
  const inside = slabs.find((s) => chargeable > s.slabFromG && chargeable <= s.slabToG);
  const last = slabs[slabs.length - 1];
  const freight = inside
    ? inside.chargePaise
    : last.chargePaise +
      Math.ceil((chargeable - last.slabToG) / (last.additionalPerG || step)) *
        (last.additionalChargePaise ?? 0);
  const fuel = pct(freight, card.fuelSurchargePct);
  const codAmount = req.codAmountPaise ?? 0;
  const codFee =
    req.paymentMode !== 'cod'
      ? 0
      : card.codFeeRule === 'fixed'
        ? card.codFeeFixedPaise
        : card.codFeeRule === 'pct'
          ? pct(codAmount, card.codFeePct)
          : Math.max(card.codFeeFixedPaise, pct(codAmount, card.codFeePct));
  const gst = pct(freight + fuel + codFee, card.gstPct);
  const rtoBase = freight + fuel;
  const rto =
    card.rtoRule === 'fixed'
      ? card.rtoFixedPaise + pct(card.rtoFixedPaise, card.gstPct)
      : card.rtoRule === 'half'
        ? Math.round((rtoBase + pct(rtoBase, card.gstPct)) / 2)
        : rtoBase + pct(rtoBase, card.gstPct);
  const reverse = account.services.includes('reverse')
    ? card.reversePickupPaise + pct(card.reversePickupPaise, card.gstPct)
    : null;
  return {
    ...empty,
    serviceable: true,
    chargeableWeightG: chargeable,
    volumetricWeightG: volumetric,
    freightPaise: freight,
    fuelPaise: fuel,
    codFeePaise: codFee,
    gstPaise: gst,
    totalPaise: freight + fuel + codFee + gst,
    rtoPaise: rto,
    reversePaise: reverse,
    tatDays: (inside ?? last).tatDays ?? null,
  };
}

/** Same ordering as the API: serviceable first, then total. */
export function sortQuotes(quotes: RateQuote[]): RateQuote[] {
  return [...quotes].sort(
    (a, b) =>
      Number(b.serviceable) - Number(a.serviceable) ||
      (a.totalPaise ?? Infinity) - (b.totalPaise ?? Infinity),
  );
}

export function sampleRates(req: RateRequest): RatesResponse {
  const from =
    req.fromPincode ||
    SAMPLE_LOCATIONS.find((l) => l.id === req.shipFromLocationId)?.pincode ||
    SAMPLE_LOCATIONS.find((l) => l.isDefault)?.pincode ||
    '421302';
  const zone = sampleZone(from, req.toPincode);
  const zoneByAccount: Record<string, string> = {};
  const quotes: RateQuote[] = [];
  for (const account of accounts.filter((a) => a.status === 'active')) {
    const card = rateCards.find((c) => c.courierAccountId === account.id && c.status === 'active');
    zoneByAccount[account.id] = zone;
    const modes = req.mode ? [req.mode] : account.modes;
    for (const mode of modes) {
      const quote = sampleQuote(account, card, zone, req, mode);
      const override = overrides.find(
        (o) => o.pincode === req.toPincode && o.courierAccountId === account.id,
      );
      if (override?.action === 'block')
        quotes.push({ ...quote, serviceable: false, reason: `Blocked: ${override.reason}` });
      else quotes.push({ ...quote, preferred: override?.action === 'prefer' });
    }
  }
  return { zoneByAccount, quotes: sortQuotes(quotes), sample: true };
}

export function sampleServiceability(
  pincode: string,
  cod: boolean,
  mode?: string,
): ServiceabilityLookup {
  const city = CITY_BY_PREFIX[pincode.slice(0, 3)];
  const couriers = accounts
    .filter((a) => a.status === 'active')
    .flatMap((a) =>
      (mode ? a.modes.filter((m) => m === mode) : a.modes).map((m) => {
        const override = overrides.find(
          (o) => o.pincode === pincode && o.courierAccountId === a.id,
        );
        const noCoverage = a.provider === 'xpressbees' && isSpecial(pincode);
        const codOk =
          a.services.includes('cod') && !(a.provider === 'bluedart' && isSpecial(pincode));
        let reason: string | undefined;
        if (override?.action === 'block') reason = `Blocked: ${override.reason}`;
        else if (noCoverage) reason = 'No coverage data for this pincode';
        else if (cod && !codOk) reason = 'COD not available at this pincode';
        return {
          courierAccountId: a.id,
          label: a.label,
          provider: a.provider,
          mode: m,
          serviceable: !reason,
          cod: codOk && !noCoverage,
          prepaid: !noCoverage,
          reverse: a.services.includes('reverse') && !noCoverage,
          tatDays: noCoverage ? null : 2 + (isSpecial(pincode) ? 4 : 0) + (m === 'surface' ? 1 : 0),
          reason,
          preferred: override?.action === 'prefer',
        };
      }),
    );
  return {
    pincode,
    location: city ? { city: city[0], state: city[1] } : null,
    couriers,
    sample: true,
  };
}

export function sampleCoverage(): Coverage {
  return {
    pincodesKnown: 26150,
    servedByZero: 1550,
    servedByOne: 3920,
    servedByMany: 20680,
    byAccount: accounts.map((a) => ({
      courierAccountId: a.id,
      label: a.label,
      pincodes: a.serviceablePincodes ?? 0,
      cod: Math.round((a.serviceablePincodes ?? 0) * 0.86),
    })),
    sample: true,
  };
}
