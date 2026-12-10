import { INestApplicationContext } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { WmsZoneKind } from '@oms/shared-types';
import { CreateSkuDto, SkusService } from '../../catalogue/skus/skus';
import { Ctx } from '../../common/request-context';
import { BinTypesService } from '../../setup/bin-types/bin-types';
import { BinsService } from '../../setup/bins/bins.service';
import { LabelTemplate } from '../../setup/entities/label-template.entity';
import { QcChecklist } from '../../setup/entities/qc-checklist.entity';
import { ReasonCode } from '../../setup/entities/reason-code.entity';
import { ReferenceDataService } from '../../setup/reasons/reference-data';
import { WarehousesService } from '../../setup/warehouses/warehouses.service';
import { ZonesService } from '../../setup/zones/zones';

/** Small deterministic PRNG (mulberry32) so every seed run produces the same data. */
export function prng(seed: number): () => number {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface SeedSku {
  id: string;
  code: string;
  category: string;
  batch: boolean;
  expiry: boolean;
  costPaise: number;
  volumeCm3: number;
  weightG: number;
}

export interface SeedSetup {
  locations: Record<string, string>;
  zones: Record<string, Record<string, string>>;
  skus: SeedSku[];
  summary: string;
}

const REASONS: [ReasonCode['kind'], string, string, boolean?][] = [
  ['adjustment', 'count_correction', 'Count correction'],
  ['adjustment', 'found_stock', 'Found stock'],
  ['adjustment', 'system_error', 'System error correction'],
  ['adjustment', 'theft_loss', 'Theft / loss', true],
  ['damage', 'damaged_in_handling', 'Damaged in handling', true],
  ['damage', 'damaged_in_transit', 'Damaged in transit', true],
  ['damage', 'water_damage', 'Water damage', true],
  ['damage', 'expired', 'Expired'],
  ['short_pick', 'not_found', 'Not found in bin'],
  ['short_pick', 'damaged_at_pick', 'Damaged at pick'],
  ['short_pick', 'wrong_item_in_bin', 'Wrong item in bin'],
  ['override', 'weight_mismatch_ok', 'Weight mismatch accepted'],
  ['override', 'capacity_override', 'Capacity override'],
  ['override', 'fefo_override', 'FEFO override'],
  ['return_grade', 'grade_a', 'Grade A: resellable as new'],
  ['return_grade', 'grade_b', 'Grade B: resellable, open box'],
  ['return_grade', 'grade_c', 'Grade C: refurbish'],
  ['return_grade', 'grade_d', 'Grade D: return to vendor'],
  ['return_grade', 'grade_e', 'Grade E: scrap'],
  ['hold', 'investigation', 'Under investigation'],
  ['hold', 'quality_complaint', 'Quality complaint'],
  ['hold', 'recall', 'Recall'],
  ['block', 'damaged_rack', 'Damaged rack'],
  ['block', 'cycle_count', 'Cycle count in progress'],
  ['block', 'pest_control', 'Pest control'],
  ['block', 'maintenance', 'Maintenance'],
  ['close_short', 'supplier_short', 'Supplier short-shipped'],
  ['close_short', 'cancelled_line', 'Line cancelled'],
  ['return_to_oms', 'unfulfillable', 'Cannot fulfil'],
  ['return_to_oms', 'address_issue', 'Address issue'],
];

const BIN_TYPES = [
  {
    code: 'PALLET',
    name: 'Pallet position',
    kind: 'pallet',
    capacityMeasure: 'weight',
    defaultCapacityUnits: 5000,
    defaultCapacityWeightG: '1000000',
    lengthMm: 1200,
    widthMm: 1000,
    heightMm: 1500,
  },
  {
    code: 'SHELF-S',
    name: 'Small shelf bin',
    kind: 'shelf',
    capacityMeasure: 'units',
    defaultCapacityUnits: 200,
    lengthMm: 400,
    widthMm: 300,
    heightMm: 300,
  },
  {
    code: 'SHELF-L',
    name: 'Large shelf bin',
    kind: 'shelf',
    capacityMeasure: 'units',
    defaultCapacityUnits: 400,
    lengthMm: 600,
    widthMm: 400,
    heightMm: 400,
  },
  {
    code: 'CARTON-FLOW',
    name: 'Carton flow lane',
    kind: 'carton_flow',
    capacityMeasure: 'volume',
    defaultCapacityUnits: 1000,
    defaultCapacityVolumeCm3: '400000',
    lengthMm: 1200,
    widthMm: 400,
    heightMm: 300,
  },
  {
    code: 'TOTE-SLOT',
    name: 'Tote slot',
    kind: 'tote_slot',
    capacityMeasure: 'units',
    defaultCapacityUnits: 80,
    lengthMm: 600,
    widthMm: 400,
    heightMm: 300,
  },
  {
    code: 'FLOOR',
    name: 'Floor area',
    kind: 'floor',
    capacityMeasure: 'units',
    defaultCapacityUnits: 4000,
  },
] as const;

const ZONES: [string, string, WmsZoneKind][] = [
  ['RCV', 'Receiving', 'receiving'],
  ['QC', 'Quality check', 'qc'],
  ['BLK', 'Bulk storage', 'bulk'],
  ['PCK-A', 'Pick face A', 'pick'],
  ['PCK-B', 'Pick face B', 'pick'],
  ['PAK', 'Packing', 'packing'],
  ['STG', 'Dispatch staging', 'staging'],
  ['RET', 'Returns', 'returns'],
  ['QRN', 'Quarantine', 'quarantine'],
  ['DMG', 'Damaged', 'damaged'],
];

/** Bin layout per warehouse: zone → [binType, aisles, racks, shelves (A..x), bins]. */
const LAYOUT: Record<string, Record<string, [string, number, number, string, number]>> = {
  'BLR-WH1': {
    'PCK-A': ['SHELF-S', 6, 3, 'D', 4],
    'PCK-B': ['SHELF-L', 3, 3, 'D', 4],
    BLK: ['PALLET', 6, 3, 'A', 4],
    RCV: ['FLOOR', 1, 1, 'A', 8],
    QC: ['FLOOR', 1, 1, 'A', 6],
    STG: ['FLOOR', 1, 1, 'A', 8],
    RET: ['FLOOR', 1, 1, 'A', 6],
    QRN: ['FLOOR', 1, 1, 'A', 4],
    DMG: ['FLOOR', 1, 1, 'A', 4],
    PAK: ['TOTE-SLOT', 1, 1, 'A', 6],
  },
  'DEL-WH2': {
    'PCK-A': ['SHELF-S', 4, 3, 'D', 4],
    'PCK-B': ['CARTON-FLOW', 1, 3, 'D', 4],
    BLK: ['PALLET', 2, 3, 'A', 4],
    RCV: ['FLOOR', 1, 1, 'A', 6],
    QC: ['FLOOR', 1, 1, 'A', 4],
    STG: ['FLOOR', 1, 1, 'A', 6],
    RET: ['FLOOR', 1, 1, 'A', 4],
    QRN: ['FLOOR', 1, 1, 'A', 2],
    DMG: ['FLOOR', 1, 1, 'A', 2],
    PAK: ['TOTE-SLOT', 1, 1, 'A', 4],
  },
  'MUM-WH3': {
    'PCK-A': ['SHELF-S', 3, 3, 'D', 4],
    'PCK-B': ['SHELF-L', 1, 2, 'D', 4],
    COOL: ['SHELF-S', 2, 2, 'D', 4],
    BLK: ['PALLET', 1, 3, 'A', 4],
    RCV: ['FLOOR', 1, 1, 'A', 4],
    QC: ['FLOOR', 1, 1, 'A', 3],
    STG: ['FLOOR', 1, 1, 'A', 4],
    RET: ['FLOOR', 1, 1, 'A', 3],
    QRN: ['FLOOR', 1, 1, 'A', 2],
    DMG: ['FLOOR', 1, 1, 'A', 2],
    PAK: ['TOTE-SLOT', 1, 1, 'A', 3],
  },
};

const CATEGORIES: {
  name: string;
  itemClass: CreateSkuDto['itemClass'];
  batch: boolean;
  expiry: boolean;
  serial?: boolean;
  minShelf?: number;
  items: string[];
  prefix: string;
  brand: string;
  hsn: string;
}[] = [
  {
    name: 'Skincare',
    prefix: 'SKN',
    brand: 'Glowleaf',
    hsn: '3304',
    itemClass: 'cosmetic',
    batch: true,
    expiry: true,
    items: [
      'Vitamin C Serum 30ml',
      'Hydrating Face Wash 100ml',
      'SPF 50 Sunscreen 50g',
      'Night Repair Cream 50g',
      'Niacinamide Toner 150ml',
      'Aloe Gel 200g',
    ],
  },
  {
    name: 'Haircare',
    prefix: 'HAR',
    brand: 'Rootwise',
    hsn: '3305',
    itemClass: 'liquid',
    batch: true,
    expiry: true,
    items: [
      'Onion Hair Oil 200ml',
      'Argan Shampoo 300ml',
      'Keratin Conditioner 250ml',
      'Hair Serum 100ml',
      'Anti-Dandruff Shampoo 200ml',
      'Hair Mask 200g',
    ],
  },
  {
    name: 'Personal care',
    prefix: 'PER',
    brand: 'Daily Ritual',
    hsn: '3307',
    itemClass: 'cosmetic',
    batch: true,
    expiry: true,
    items: [
      'Charcoal Body Wash 250ml',
      'Roll-on Deodorant 50ml',
      'Herbal Toothpaste 150g',
      'Hand Cream 75g',
      'Lip Balm 4.5g',
      'Beard Oil 30ml',
    ],
  },
  {
    name: 'Nutrition & supplements',
    prefix: 'NUT',
    brand: 'FitRoots',
    hsn: '2106',
    itemClass: 'supplement',
    batch: true,
    expiry: true,
    minShelf: 90,
    items: [
      'Whey Protein 1kg',
      'Multivitamin 60 tabs',
      'Omega-3 60 caps',
      'Plant Protein 500g',
      'Biotin Gummies 30',
      'Electrolyte Mix 20 sachets',
    ],
  },
  {
    name: 'Packaged foods',
    prefix: 'FOD',
    brand: 'Harvest Lane',
    hsn: '2008',
    itemClass: 'food',
    batch: true,
    expiry: true,
    minShelf: 30,
    items: [
      'Peanut Butter 1kg',
      'Granola 500g',
      'Trail Mix 200g',
      'Millet Cookies 150g',
      'Green Tea 100 bags',
      'Dark Chocolate 100g',
    ],
  },
  {
    name: 'Home & kitchen',
    prefix: 'HOM',
    brand: 'Nestwell',
    hsn: '3924',
    itemClass: 'fragile',
    batch: false,
    expiry: false,
    items: [
      'Glass Jar Set of 3',
      'Steel Water Bottle 1L',
      'Bamboo Cutting Board',
      'Ceramic Mug 350ml',
      'Silicone Spatula Set',
      'Cotton Kitchen Towels 4',
    ],
  },
  {
    name: 'Apparel',
    prefix: 'APP',
    brand: 'Threadline',
    hsn: '6109',
    itemClass: 'apparel',
    batch: false,
    expiry: false,
    items: [
      'Cotton Tee Black M',
      'Cotton Tee Black L',
      'Cotton Tee White M',
      'Joggers Grey M',
      'Joggers Grey L',
      'Crew Socks 3-pack',
    ],
  },
  {
    name: 'Electronics accessories',
    prefix: 'ELE',
    brand: 'VoltEdge',
    hsn: '8544',
    itemClass: 'electronics',
    batch: false,
    expiry: false,
    serial: true,
    items: [
      'USB-C Cable 1m',
      '20W Fast Charger',
      'Wireless Earbuds',
      'Power Bank 10000mAh',
      'Phone Stand',
      'Smartwatch Strap',
    ],
  },
];

/** EAN-13 with a valid check digit. */
function ean13(base12: string): string {
  const sum = [...base12].reduce((s, d, i) => s + Number(d) * (i % 2 ? 3 : 1), 0);
  return base12 + ((10 - (sum % 10)) % 10);
}

export async function seedSetup(app: INestApplicationContext, ctx: Ctx): Promise<SeedSetup> {
  const rand = prng(20261210);
  const dataSource = app.get(DataSource);
  const refs = app.get(ReferenceDataService);
  const warehouses = app.get(WarehousesService);
  const zonesSvc = app.get(ZonesService);
  const types = app.get(BinTypesService);
  const bins = app.get(BinsService);
  const skusSvc = app.get(SkusService);

  for (const [kind, code, label, approval] of REASONS)
    await refs.create(ctx, ReasonCode, 'reason_code', {
      kind,
      code,
      label,
      requiresApproval: approval ?? false,
      requiresPhoto: kind === 'damage',
    });
  await refs.create(ctx, QcChecklist, 'qc_checklist', {
    itemClass: 'cosmetic',
    name: 'Cosmetics inbound QC',
    steps: [
      { step: 'Seal intact', type: 'pass_fail', photoRequired: true },
      { step: 'Batch and expiry printed', type: 'pass_fail' },
      { step: 'Days to expiry', type: 'measure', min: 90 },
    ],
  });
  await refs.create(ctx, QcChecklist, 'qc_checklist', {
    itemClass: 'electronics',
    name: 'Electronics inbound QC',
    steps: [
      { step: 'Box undamaged', type: 'pass_fail', photoRequired: true },
      { step: 'Serial label present', type: 'pass_fail' },
      { step: 'Powers on', type: 'pass_fail' },
    ],
  });
  await refs.create(ctx, LabelTemplate, 'label_template', {
    kind: 'bin',
    name: 'Bin label 100×50 (ZPL)',
    format: 'zpl',
    isDefault: true,
    variables: ['code', 'barcode', 'location', 'zone'],
    body: '^XA^CI28^FO40,30^A0N,60,60^FD{{code}}^FS^FO40,110^BY3^BCN,110,N,N,N^FD{{barcode}}^FS^FO40,240^A0N,30,30^FD{{location}} / Zone {{zone}}^FS^XZ',
  });

  const typeIds: Record<string, string> = {};
  for (const t of BIN_TYPES) typeIds[t.code] = (await types.create(ctx, { ...t } as never)).id;

  const locations: Record<string, string> = {};
  const create = async (
    code: string,
    name: string,
    kind: 'warehouse' | 'owned_not_controlled' | 'in_transit',
    extra: Record<string, unknown> = {},
  ) =>
    (locations[code] = (await warehouses.create(ctx, { code, name, kind, ...extra } as never)).id);
  await create('BLR-WH1', 'Bengaluru FC (Hoskote)', 'warehouse', {
    stateCode: '29',
    pincode: '562114',
    gstin: '29ABCDE1234F1Z5',
    address: { line1: 'Plot 14, KIADB Industrial Area', city: 'Hoskote', state: 'Karnataka' },
  });
  await create('DEL-WH2', 'Gurugram FC (Bilaspur)', 'warehouse', {
    stateCode: '06',
    pincode: '122413',
    gstin: '06ABCDE1234F1Z9',
    address: { line1: 'Khasra 221, NH-48', city: 'Bilaspur, Gurugram', state: 'Haryana' },
  });
  await create('MUM-WH3', 'Bhiwandi FC (cool chain)', 'warehouse', {
    stateCode: '27',
    pincode: '421302',
    gstin: '27ABCDE1234F1Z3',
    address: { line1: 'Gala 7, Rajlaxmi Complex', city: 'Bhiwandi', state: 'Maharashtra' },
  });
  await create('AMZ-BLR8', 'Amazon FC BLR8', 'owned_not_controlled', {
    subKind: 'marketplace_fc',
    stateCode: '29',
    pincode: '562149',
  });
  await create('IN-TRANSIT', 'In transit (stock transfers)', 'in_transit', { isSellable: false });
  await warehouses.setDefaultShipFrom(ctx, locations['BLR-WH1']);
  const mum = await warehouses.getThresholds(ctx, locations['MUM-WH3']);
  await warehouses.updateThresholds(ctx, locations['MUM-WH3'], {
    version: mum.version,
    strictFefo: true,
  });

  const zones: Record<string, Record<string, string>> = {};
  let binCount = 0;
  for (const [loc, layout] of Object.entries(LAYOUT)) {
    zones[loc] = {};
    const list =
      loc === 'MUM-WH3'
        ? [...ZONES, ['COOL', 'Cool pick (2–8 °C)', 'pick'] as [string, string, WmsZoneKind]]
        : ZONES;
    for (const [code, name, kind] of list) {
      const zone = await zonesSvc.create(ctx, {
        locationId: locations[loc],
        code,
        name,
        kind,
        temperatureClass: code === 'COOL' ? 'cool' : 'ambient',
        pickSequenceStart: (list.findIndex((z) => z[0] === code) + 1) * 1000,
      });
      zones[loc][code] = zone.id;
      const [type, aisles, racks, lastShelf, perShelf] = layout[code];
      const result = await bins.bulkCreate(ctx, {
        locationId: locations[loc],
        zoneId: zone.id,
        binTypeId: typeIds[type],
        aisles: { from: 1, to: aisles },
        racks: { from: 1, to: racks },
        shelves: { from: 'A', to: lastShelf },
        bins: { from: 1, to: perShelf },
      });
      binCount += result.created;
    }
  }

  const skus: SeedSku[] = [];
  let n = 0;
  for (const [ci, cat] of CATEGORIES.entries()) {
    for (const [ii, item] of cat.items.entries()) {
      n += 1;
      const code = `${cat.prefix}-${String(ii + 1).padStart(3, '0')}`;
      const mrp = Math.round((149 + rand() * 2350) / 10) * 1000; // ₹149–₹2,499 in paise, rounded to ₹10
      const cost = Math.round(mrp * (0.35 + rand() * 0.2));
      const dims = [
        80 + Math.floor(rand() * 160),
        50 + Math.floor(rand() * 100),
        30 + Math.floor(rand() * 120),
      ];
      const weightG = 60 + Math.floor(rand() * 1100);
      const unit = ean13(`890${String(ci + 1).padStart(2, '0')}${String(n).padStart(7, '0')}`);
      const barcodes: CreateSkuDto['barcodes'] = [{ barcode: unit, kind: 'unit', qtyPer: 1 }];
      if (ii % 2 === 0)
        barcodes.push({
          barcode: ean13(`891${String(ci + 1).padStart(2, '0')}${String(n).padStart(7, '0')}`),
          kind: 'case',
          qtyPer: [6, 12, 24][ii % 3],
        });
      if (ii % 3 === 0)
        barcodes.push({
          barcode: ean13(`892${String(ci + 1).padStart(2, '0')}${String(n).padStart(7, '0')}`),
          kind: 'inner',
          qtyPer: 6,
        });
      const sku = await skusSvc.create(ctx, {
        code,
        name: `${cat.brand} ${item}`,
        category: cat.name,
        brand: cat.brand,
        itemClass: cat.itemClass,
        weightG,
        lengthMm: dims[0],
        widthMm: dims[1],
        heightMm: dims[2],
        mrpPaise: String(mrp),
        standardCostPaise: String(cost),
        hsnCode: cat.hsn,
        isBatchTracked: cat.batch,
        isExpiryTracked: cat.expiry,
        isSerialCaptured: cat.serial ?? false,
        minShelfLifeDays: cat.minShelf,
        abcClass: ii < 2 ? 'A' : ii < 4 ? 'B' : 'C',
        barcodes,
      });
      skus.push({
        id: sku.id,
        code,
        category: cat.name,
        batch: cat.batch,
        expiry: cat.expiry,
        costPaise: cost,
        volumeCm3: (dims[0] * dims[1] * dims[2]) / 1000,
        weightG,
      });
    }
  }
  const bundles: [string, string, [string, number][]][] = [
    [
      'BND-GIFT-001',
      'Glowleaf Festive Gift Box',
      [
        ['SKN-001', 1],
        ['SKN-004', 1],
        ['PER-005', 2],
      ],
    ],
    [
      'BND-KIT-002',
      'FitRoots Starter Kit',
      [
        ['NUT-001', 1],
        ['NUT-002', 1],
        ['HOM-002', 1],
      ],
    ],
    [
      'BND-CMB-003',
      'Threadline Tee Combo (2)',
      [
        ['APP-001', 1],
        ['APP-003', 1],
      ],
    ],
  ];
  for (const [i, [code, name, components]] of bundles.entries())
    await skusSvc.create(ctx, {
      code,
      name,
      category: 'Bundles',
      brand: 'Demo D2C',
      itemClass: 'general',
      mrpPaise: String(99900 + i * 50000),
      standardCostPaise: String(45000 + i * 20000),
      barcodes: [
        { barcode: ean13(`89399${String(i + 1).padStart(7, '0')}`), kind: 'unit', qtyPer: 1 },
      ],
      components: components.map(([componentCode, qty]) => ({ componentCode, qty })),
    });

  await dataSource.query(`SELECT 1`);
  return {
    locations,
    zones,
    skus,
    summary: `${REASONS.length} reason codes, ${BIN_TYPES.length} bin types, ${Object.keys(locations).length} locations, ${binCount} bins, ${skus.length + bundles.length} SKUs`,
  };
}
