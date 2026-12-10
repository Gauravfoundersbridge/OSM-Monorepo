/**
 * Sample rows for module screens whose backend lands in a later phase, so demos and UI testing
 * show a working screen. On in local development by default; off in production builds unless
 * SAMPLE_DATA (env.js) or VITE_SAMPLE_DATA is "true". Every screen using it shows a banner.
 */
import type { ScreenConfig } from './screens';

export function sampleDataEnabled(): boolean {
  const flag = window.__ENV__?.SAMPLE_DATA ?? import.meta.env.VITE_SAMPLE_DATA;
  if (flag === 'true') return true;
  if (flag === 'false') return false;
  return import.meta.env.DEV;
}

/** Deterministic pseudo-random numbers so rows stay the same between reloads. */
function rng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const COURIERS = ['Delhivery', 'Bluedart', 'Xpressbees', 'Ecom Express', 'DTDC', 'Shadowfax'];
/** AWB prefix per courier, in COURIERS order, so a row's AWB matches its courier. */
const AWB_PREFIX = ['DL', 'BD', 'XB', 'EC', 'DT', 'SF'];
const MODES = ['Surface', 'Air', 'Express'];
const CHANNELS = ['Shopify', 'Amazon', 'Flipkart', 'Myntra', 'Manual', 'Nykaa'];
const LOCATIONS = ['Bhiwandi WH', 'Gurugram WH', 'Bengaluru WH'];
const CITIES: [string, string, string][] = [
  ['Pune', 'Maharashtra', '411001'],
  ['Jaipur', 'Rajasthan', '302001'],
  ['Lucknow', 'Uttar Pradesh', '226001'],
  ['Kochi', 'Kerala', '682001'],
  ['Indore', 'Madhya Pradesh', '452001'],
  ['Guwahati', 'Assam', '781001'],
  ['Chennai', 'Tamil Nadu', '600001'],
  ['Patna', 'Bihar', '800001'],
];
const NAMES = [
  'Aarav Mehta',
  'Diya Sharma',
  'Kabir Rao',
  'Ananya Iyer',
  'Vihaan Gupta',
  'Ishita Nair',
  'Arjun Das',
  'Meera Pillai',
];
const NDR_REASONS = [
  'Customer unavailable',
  'Address issue',
  'Rejected by customer',
  'Customer unreachable',
  'Payment issue',
  'Delivery rescheduled',
];
const RETURN_REASONS = [
  'Size issue',
  'Damaged',
  'Wrong item',
  'Not as described',
  'Changed mind',
  'Quality',
];
const SKUS = [
  'TSHIRT-BLK-M',
  'KURTA-IND-L',
  'JEANS-SLM-32',
  'SAREE-SLK-01',
  'SNKR-WHT-9',
  'BAG-TOTE-TAN',
];

const pick = <T>(r: () => number, list: readonly T[]): T => list[Math.floor(r() * list.length)];
const inr = (paise: number) =>
  `₹${(paise / 100).toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`;
const day = (offset: number) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
};
const pct = (r: () => number, lo: number, hi: number) => `${(lo + r() * (hi - lo)).toFixed(1)}%`;

/** One sample value for a column, chosen by the column's name. */
function valueFor(column: string, r: () => number, i: number, status: string): string {
  const c = column.toLowerCase();
  const city = CITIES[i % CITIES.length];
  if (c === 'approval') return pick(r, ['Pending', 'Approved', 'Auto-approved']);
  if (c === 'status' || c === 'listing status') return status;
  if (c.includes('reverse awb') || c === 'awb')
    return `${AWB_PREFIX[i % COURIERS.length]}${String(1000000000 + Math.floor(r() * 8999999999)).slice(0, 10)}`;
  if (c.includes('order no')) return `ORD-${10240 + i}`;
  if (c.includes('return no')) return `RET-${5100 + i}`;
  if (c.includes('refund no')) return `RFD-${3300 + i}`;
  if (c.includes('manifest')) return `MF-${day(-(i % 5)).replace(' ', '')}-${(i % 3) + 1}`;
  if (c.includes('courier account') || c === 'courier' || c.startsWith('courier ·')) {
    const courier = COURIERS[i % COURIERS.length];
    return c.includes('mode') ? `${courier} · ${pick(r, MODES)}` : courier;
  }
  if (c === 'mode') return pick(r, MODES);
  if (c.includes('channel sku')) return `${pick(r, ['AMZ', 'FK', 'SHP'])}-${pick(r, SKUS)}`;
  if (c === 'master sku' || c === 'sku') return SKUS[i % SKUS.length];
  if (c.includes('listing id'))
    return pick(r, ['B0C', 'FSN', 'STY']) + String(Math.floor(r() * 1e7));
  if (c === 'title')
    return pick(r, [
      'Cotton crew tee',
      'Festive kurta',
      'Slim jeans',
      'Silk saree',
      'White sneakers',
      'Canvas tote',
    ]);
  if (c === 'channel' || c === 'channels') return CHANNELS[i % CHANNELS.length];
  if (c === 'ship-from' || c === 'location') return LOCATIONS[i % LOCATIONS.length];
  if (c === 'destination') return `${city[0]} · ${city[2]}`;
  if (c.includes('city')) return `${city[0]} · ${city[1]}`;
  if (c === 'pincode') return city[2];
  if (c === 'name' || c === 'customer') return NAMES[i % NAMES.length];
  if (c === 'phone') return `98•••••${String(100 + i * 7).slice(-3)}`;
  if (c === 'email')
    return `${NAMES[i % NAMES.length].split(' ')[0].toLowerCase()[0]}•••@gmail.com`;
  if (c === 'packages' || c === 'attempt' || c === 'attempts')
    return String(1 + Math.floor(r() * 2));
  if (c.includes('weight')) {
    const g = 300 + Math.floor(r() * 1500);
    return `${(g / 1000).toFixed(2)} / ${((g + Math.floor(r() * 200)) / 1000).toFixed(2)} kg`;
  }
  if (c.startsWith('payment'))
    return r() < 0.55 ? `COD · ${inr(50000 + Math.floor(r() * 300000))}` : 'Prepaid';
  if (c.includes('cod amount')) return inr(50000 + Math.floor(r() * 300000));
  if (c.includes('promised')) return `${day(1 + (i % 3))} / ${day(2 + (i % 3))}`;
  if (c.includes('age')) return `${1 + Math.floor(r() * 40)} h`;
  if (c.includes('freight') || c === 'expected freight') return inr(4500 + Math.floor(r() * 9000));
  if (
    c === 'amount' ||
    c === 'refund' ||
    c.includes('lifetime') ||
    c === 'price' ||
    c === 'mrp' ||
    c === 'cod fee'
  )
    return inr(49900 + Math.floor(r() * 400000));
  if (c.includes('reason') && c.includes('ndr')) return NDR_REASONS[i % NDR_REASONS.length];
  if (c === 'reason' || c === 'rto reason')
    return (c === 'rto reason' ? NDR_REASONS : RETURN_REASONS)[i % 6];
  if (
    c.includes('raised') ||
    c.includes('requested') ||
    c.includes('initiated') ||
    c.includes('closed at') ||
    c.includes('completed at') ||
    c.includes('received at') ||
    c.includes('updated') ||
    c.includes('last push') ||
    c.includes('last pushed')
  )
    return `${day(-(i % 4))}, ${9 + (i % 9)}:${String((i * 13) % 60).padStart(2, '0')}`;
  if (
    c.includes('date') ||
    c.includes('expected arrival') ||
    c.includes('deadline') ||
    c.includes('effective') ||
    c.includes('first order') ||
    c.includes('last order')
  )
    return day((i % 7) - 3);
  if (c === 'slot') return pick(r, ['10:00–13:00', '14:00–17:00']);
  if (c.includes('contact status')) return pick(r, ['Message sent', 'Read', 'Replied', 'No reply']);
  if (c.includes('customer response'))
    return pick(r, ['Deliver tomorrow', 'New address', '—', 'Cancel']);
  if (c.includes('action sent')) return pick(r, ['Re-attempt', 'Address update', '—']);
  if (c === 'items') return `${1 + (i % 3)} × ${SKUS[i % SKUS.length]}`;
  if (c === 'tracking') return pick(r, ['In transit', 'Out for pickup', 'Picked up']);
  if (c === 'qc result') return pick(r, ['Restock', 'Refurbish', 'Scrap', '—']);
  if (c === 'disposition') return pick(r, ['Restock', 'Scrap', 'Pending']);
  if (c === 'source') return pick(r, ['Gateway', 'Bank transfer', 'Marketplace', 'Store credit']);
  if (c.includes('requested by') || c.includes('closed by'))
    return pick(r, ['Riya (Ops)', 'Sameer (Support)', 'System']);
  if (c.includes('gateway refund')) return `rfnd_${Math.floor(r() * 1e9).toString(36)}`;
  if (c.includes('pickup id')) return `PU${Math.floor(r() * 1e6)}`;
  if (
    c.includes('expected shipments') ||
    c === 'shipments' ||
    c === 'orders' ||
    c.includes('orders matched')
  )
    return String(5 + Math.floor(r() * 120));
  if (c === 'returns' || c === 'rto') return String(Math.floor(r() * 4));
  if (c === 'tags') return pick(r, ['VIP', 'Repeat', '—', 'B2B']);
  if (
    c.includes('on hand') ||
    c.includes('available') ||
    c.includes('sellable') ||
    c === 'reserved' ||
    c === 'pending' ||
    c.includes('qty')
  )
    return String(Math.floor(r() * 250));
  if (c === 'buffer') return String(Math.floor(r() * 10));
  if (c === 'sync') return r() < 0.8 ? 'On' : 'Off';
  if (c === 'error') return r() < 0.8 ? '—' : 'Rate limited';
  if (c === 'version') return `v${1 + (i % 3)}`;
  if (c.includes('zone scheme')) return pick(r, ['Standard A–E', 'Custom']);
  if (c.includes('divisor')) return '5000';
  if (c.includes('fuel')) return pct(r, 8, 18);
  if (c.includes('rto rule')) return pick(r, ['Same as forward', 'Half', 'Fixed']);
  if (c === 'cod' || c === 'prepaid' || c === 'reverse') return r() < 0.85 ? 'Yes' : 'No';
  if (c.includes('tat'))
    return c.includes('avg') ? (2 + r() * 3).toFixed(1) : String(2 + Math.floor(r() * 5));
  if (
    c.includes('%') ||
    c.includes('adherence') ||
    c.includes('disputes') ||
    c.includes('ndr to delivery')
  )
    return pct(r, c.includes('delivered') ? 85 : 2, c.includes('delivered') ? 97 : 18);
  if (c === 'priority') return String(i + 1);
  if (c === 'rule name')
    return pick(r, [
      'COD above ₹3,000 to Bluedart',
      'North-east to Delhivery',
      'Heavy (>5 kg) to Xpressbees',
      'Metro express',
      'Default balanced',
    ]);
  if (c === 'conditions')
    return pick(r, [
      'Payment = COD, value > ₹3,000',
      'State in NE',
      'Weight > 5 kg',
      'Zone = Metro',
    ]);
  if (c === 'outcome')
    return pick(r, ['Bluedart · Air', 'Delhivery · Surface', 'Cheapest', 'Balanced']);
  if (c === 'document') return 'PDF';
  return '—';
}

export interface SampleRow {
  id: string;
  tab: string;
  cells: string[];
}

/** Rows for a table screen; each row belongs to one status tab (never the first "All"-style tab). */
export function sampleRows(screen: ScreenConfig, count = 24): SampleRow[] {
  const columns = screen.columns ?? [];
  const tabs = screen.tabs ?? [];
  const specific = tabs.length > 1 && /^All|^By /.test(tabs[0]) ? tabs.slice(1) : tabs;
  const r = rng(screen.path.split('').reduce((a, ch) => a * 31 + ch.charCodeAt(0), 7));
  return Array.from({ length: count }, (_, i) => {
    const tab = specific.length ? specific[Math.floor(r() * specific.length)] : '';
    return {
      id: `${screen.path}-${i}`,
      tab,
      cells: columns.map((col) => valueFor(col, r, i, tab)),
    };
  });
}

/** True when the first tab shows every row ("All"), or tabs are views over the same rows ("By …"). */
export const firstTabShowsAll = (screen: ScreenConfig) => /^All$|^By /.test(screen.tabs?.[0] ?? '');

/** Providers shown as connected in sample mode. */
export const SAMPLE_CONNECTED = new Set([
  'Delhivery',
  'Xpressbees',
  'Shiprocket',
  'Shopify',
  'Amazon',
]);
