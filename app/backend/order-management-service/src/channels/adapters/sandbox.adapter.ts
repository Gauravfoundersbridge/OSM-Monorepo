import { createHash } from 'node:crypto';
import {
  ChannelAdapter,
  ChannelListingInput,
  ChannelOrder,
  InventoryPush,
  PushResult,
  ShipmentWriteBack,
} from './channel-adapter';

/**
 * Demo channel (design note 11): "Sync now" generates realistic orders from the brand's own SKUs
 * and the pincode master, so channel flows (ingest, mapping, risk, push) can be shown before the
 * client's real channel accounts exist. Deterministic per (connection, sync number, index).
 */
export interface SandboxCatalog {
  skus: { code: string; title: string; mrpPaise: number | null; taxRate: number }[];
  pincodes: { pincode: string; city: string; state: string }[];
}

const FIRST = [
  'Aarav',
  'Diya',
  'Ishaan',
  'Ananya',
  'Kabir',
  'Meera',
  'Rohan',
  'Saanvi',
  'Vihaan',
  'Tara',
  'Arjun',
  'Kavya',
];
const LAST = [
  'Sharma',
  'Iyer',
  'Patel',
  'Reddy',
  'Gupta',
  'Nair',
  'Singh',
  'Das',
  'Menon',
  'Khan',
  'Joshi',
  'Rao',
];
const STREETS = [
  'MG Road',
  'Station Road',
  'Park Street',
  'Linking Road',
  'Ring Road',
  'Main Bazaar',
  'Lake View',
  'Temple Street',
];
const BUILDINGS = [
  'Sunshine Apartments',
  'Green Park Society',
  'Shanti Niketan',
  'Lotus Residency',
  'Orchid Towers',
  'Silver Oak',
];

/** Small seeded PRNG (mulberry32). */
function rng(seed: string) {
  let a = createHash('sha256').update(seed).digest().readUInt32LE(0);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function generateSandboxOrders(
  catalog: SandboxCatalog,
  count: number,
  seed: string,
  prefix = 'SBX',
): ChannelOrder[] {
  if (!catalog.skus.length || !catalog.pincodes.length) return [];
  return Array.from({ length: count }, (_, i) => {
    const r = rng(`${seed}:${i}`);
    const pick = <T>(xs: T[]) => xs[Math.floor(r() * xs.length)];
    const place = pick(catalog.pincodes);
    const name = `${pick(FIRST)} ${pick(LAST)}`;
    const lineCount = 1 + Math.floor(r() * 2.4);
    const used = new Set<string>();
    const lines = Array.from({ length: lineCount }, (_, j) => {
      let sku = pick(catalog.skus);
      for (let k = 0; k < 5 && used.has(sku.code); k++) sku = pick(catalog.skus);
      used.add(sku.code);
      const price = sku.mrpPaise ?? (299 + Math.floor(r() * 30) * 100) * 100;
      return {
        externalLineId: `${seed}-${i}-${j}`,
        channelSku: sku.code,
        title: sku.title,
        qty: r() < 0.8 ? 1 : 2,
        unitPricePaise: Math.round(price * (r() < 0.3 ? 0.9 : 1)),
        discountPaise: 0,
        taxRate: sku.taxRate,
        priceIncludesTax: true,
      };
    });
    // A few orders use an unknown channel SKU, so the Unmapped tab has something to map.
    if (r() < 0.12)
      lines.push({
        externalLineId: `${seed}-${i}-x`,
        channelSku: `SBX-NEW-${Math.floor(r() * 90 + 10)}`,
        title: 'New listing from the channel',
        qty: 1,
        unitPricePaise: 49_900,
        discountPaise: 0,
        taxRate: 12,
        priceIncludesTax: true,
      });
    const cod = r() < 0.45;
    const digit = 6 + Math.floor(r() * 4);
    const phone = `${digit}${String(Math.floor(r() * 1e9)).padStart(9, '0')}`;
    const weak = r() < 0.1;
    const id = `${prefix}-${seed.slice(0, 6).toUpperCase()}-${String(i + 1).padStart(3, '0')}`;
    return {
      externalId: id,
      orderNo: id,
      orderDate: new Date(Date.now() - Math.floor(r() * 6 * 3600_000)).toISOString(),
      paymentMode: cod ? 'cod' : 'prepaid',
      paymentMethod: cod ? undefined : pick(['upi', 'card', 'upi', 'wallet']),
      fulfilment: 'self',
      cancelled: false,
      customer: { name, phone, email: `${name.split(' ')[0].toLowerCase()}@example.com` },
      shipping: {
        name,
        line1: weak ? 'Near temple' : `Flat ${1 + Math.floor(r() * 900)}, ${pick(BUILDINGS)}`,
        line2: weak ? undefined : pick(STREETS),
        city: place.city,
        state: place.state,
        pincode: place.pincode,
        phone,
      },
      lines,
      shippingPaise: r() < 0.5 ? 0 : 4_900,
      codChargePaise: cod && r() < 0.5 ? 4_900 : 0,
      discountPaise: 0,
      tags: ['sandbox'],
      raw: { sandbox: true, seed, index: i },
    };
  });
}

export class SandboxAdapter implements ChannelAdapter {
  readonly provider = 'sandbox';
  constructor(
    private readonly catalog: SandboxCatalog = { skus: [], pincodes: [] },
    private readonly perSync = 5,
  ) {}

  async verify() {
    return { ok: true, detail: 'Sandbox channel (demo orders, no external calls).' };
  }

  async fetchOrders(ctx: { connection: { id: string } }, since: Date): Promise<ChannelOrder[]> {
    return generateSandboxOrders(
      this.catalog,
      this.perSync,
      `${ctx.connection.id}:${since.getTime()}:${Date.now()}`,
    );
  }

  async fetchListings(): Promise<ChannelListingInput[]> {
    return this.catalog.skus.map((s) => ({
      channelSku: s.code,
      listingId: `SBX-${s.code}`,
      title: s.title,
      sellingPricePaise: s.mrpPaise ?? undefined,
      mrpPaise: s.mrpPaise ?? undefined,
      status: 'active' as const,
    }));
  }

  async pushInventory(_ctx: unknown, items: InventoryPush[]): Promise<PushResult[]> {
    return items.map((i) => ({
      channelSku: i.channelSku,
      ok: true,
      response: { sandbox: true, qty: i.qty },
    }));
  }

  async writeBackShipment(_ctx: unknown, w: ShipmentWriteBack) {
    return { sandbox: true, awb: w.awb };
  }
}
