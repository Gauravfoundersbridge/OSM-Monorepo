#!/usr/bin/env node
/**
 * Seeds master data stubs (P1-09) straight into Postgres: ~170 real Indian pincodes covering
 * every state and union territory plus the metros, two demo locations and the SKUs used by
 * scripts/seed-demo-orders.mjs. Run after `npm run migration:run`. Safe to re-run: pincodes are
 * upserted, existing location and SKU codes are left alone. Development only.
 *
 *   npm run seed:master -w order-management-service
 *   ORGANISATION_ID=<uuid> node --env-file-if-exists=.env scripts/seed-master-data.mjs
 *
 * Connection: POSTGRES_HOST/PORT/USER/PASSWORD/DATABASE, same defaults as src/config/config.ts.
 *
 * The pincode list is a hand-picked starter set (head-office pincodes of major cities; district
 * names may lag recent re-organisations). The full India Post master (19,097 pincodes, Build Spec 1
 * §13) is loaded by `npm run seed:pincodes` (scripts/seed-pincodes-india-post.mjs).
 */
import pg from 'pg';

const ORG = process.env.ORGANISATION_ID ?? '00000000-0000-4000-8000-000000000001';

// GST state code, zone. Zones follow common courier practice; MP and Chhattisgarh sit in west.
const STATES = {
  'Jammu and Kashmir': ['01', 'north'],
  'Himachal Pradesh': ['02', 'north'],
  Punjab: ['03', 'north'],
  Chandigarh: ['04', 'north'],
  Uttarakhand: ['05', 'north'],
  Haryana: ['06', 'north'],
  Delhi: ['07', 'north'],
  Rajasthan: ['08', 'north'],
  'Uttar Pradesh': ['09', 'north'],
  Bihar: ['10', 'east'],
  Sikkim: ['11', 'north_east'],
  'Arunachal Pradesh': ['12', 'north_east'],
  Nagaland: ['13', 'north_east'],
  Manipur: ['14', 'north_east'],
  Mizoram: ['15', 'north_east'],
  Tripura: ['16', 'north_east'],
  Meghalaya: ['17', 'north_east'],
  Assam: ['18', 'north_east'],
  'West Bengal': ['19', 'east'],
  Jharkhand: ['20', 'east'],
  Odisha: ['21', 'east'],
  Chhattisgarh: ['22', 'west'],
  'Madhya Pradesh': ['23', 'west'],
  Gujarat: ['24', 'west'],
  'Dadra and Nagar Haveli and Daman and Diu': ['26', 'west'],
  Maharashtra: ['27', 'west'],
  Karnataka: ['29', 'south'],
  Goa: ['30', 'west'],
  Lakshadweep: ['31', 'south'],
  Kerala: ['32', 'south'],
  'Tamil Nadu': ['33', 'south'],
  Puducherry: ['34', 'south'],
  'Andaman and Nicobar Islands': ['35', 'east'],
  Telangana: ['36', 'south'],
  'Andhra Pradesh': ['37', 'south'],
  Ladakh: ['38', 'north'],
};

/** Courier "metro" set: Delhi NCR, Mumbai (with Thane/Navi Mumbai), Kolkata, Chennai,
 *  Bengaluru, Hyderabad, Pune, Ahmedabad. */
const METRO_CITIES = new Set([
  'New Delhi',
  'Delhi',
  'Gurugram',
  'Noida',
  'Ghaziabad',
  'Faridabad',
  'Mumbai',
  'Thane',
  'Navi Mumbai',
  'Kolkata',
  'Chennai',
  'Bengaluru',
  'Hyderabad',
  'Pune',
  'Ahmedabad',
]);

/** Remote pincodes where most couriers need a special mode; a hint only, not serviceability. */
const REMOTE = new Set(['682555', '194103', '744101', '790001']);

// [pincode, city, district, state]
const PINCODES = [
  // Delhi
  ['110001', 'New Delhi', 'New Delhi', 'Delhi'],
  ['110002', 'Delhi', 'Central Delhi', 'Delhi'],
  ['110003', 'New Delhi', 'New Delhi', 'Delhi'],
  ['110016', 'New Delhi', 'South Delhi', 'Delhi'],
  ['110017', 'New Delhi', 'South Delhi', 'Delhi'],
  ['110019', 'New Delhi', 'South East Delhi', 'Delhi'],
  ['110020', 'New Delhi', 'South East Delhi', 'Delhi'],
  ['110024', 'New Delhi', 'South East Delhi', 'Delhi'],
  ['110027', 'Delhi', 'West Delhi', 'Delhi'],
  ['110034', 'Delhi', 'North West Delhi', 'Delhi'],
  ['110075', 'New Delhi', 'South West Delhi', 'Delhi'],
  ['110085', 'Delhi', 'North West Delhi', 'Delhi'],
  ['110092', 'Delhi', 'East Delhi', 'Delhi'],
  // Haryana
  ['122001', 'Gurugram', 'Gurugram', 'Haryana'],
  ['122002', 'Gurugram', 'Gurugram', 'Haryana'],
  ['122018', 'Gurugram', 'Gurugram', 'Haryana'],
  ['121001', 'Faridabad', 'Faridabad', 'Haryana'],
  ['132001', 'Karnal', 'Karnal', 'Haryana'],
  ['124001', 'Rohtak', 'Rohtak', 'Haryana'],
  ['125001', 'Hisar', 'Hisar', 'Haryana'],
  ['131001', 'Sonipat', 'Sonipat', 'Haryana'],
  ['133001', 'Ambala', 'Ambala', 'Haryana'],
  // Uttar Pradesh
  ['201301', 'Noida', 'Gautam Buddha Nagar', 'Uttar Pradesh'],
  ['201303', 'Noida', 'Gautam Buddha Nagar', 'Uttar Pradesh'],
  ['201001', 'Ghaziabad', 'Ghaziabad', 'Uttar Pradesh'],
  ['226001', 'Lucknow', 'Lucknow', 'Uttar Pradesh'],
  ['226010', 'Lucknow', 'Lucknow', 'Uttar Pradesh'],
  ['208001', 'Kanpur', 'Kanpur Nagar', 'Uttar Pradesh'],
  ['221001', 'Varanasi', 'Varanasi', 'Uttar Pradesh'],
  ['282001', 'Agra', 'Agra', 'Uttar Pradesh'],
  ['211001', 'Prayagraj', 'Prayagraj', 'Uttar Pradesh'],
  ['250001', 'Meerut', 'Meerut', 'Uttar Pradesh'],
  ['243001', 'Bareilly', 'Bareilly', 'Uttar Pradesh'],
  ['273001', 'Gorakhpur', 'Gorakhpur', 'Uttar Pradesh'],
  // Maharashtra
  ['400001', 'Mumbai', 'Mumbai', 'Maharashtra'],
  ['400050', 'Mumbai', 'Mumbai Suburban', 'Maharashtra'],
  ['400053', 'Mumbai', 'Mumbai Suburban', 'Maharashtra'],
  ['400076', 'Mumbai', 'Mumbai Suburban', 'Maharashtra'],
  ['400601', 'Thane', 'Thane', 'Maharashtra'],
  ['400703', 'Navi Mumbai', 'Thane', 'Maharashtra'],
  ['411001', 'Pune', 'Pune', 'Maharashtra'],
  ['411004', 'Pune', 'Pune', 'Maharashtra'],
  ['411014', 'Pune', 'Pune', 'Maharashtra'],
  ['411057', 'Pune', 'Pune', 'Maharashtra'],
  ['440001', 'Nagpur', 'Nagpur', 'Maharashtra'],
  ['422001', 'Nashik', 'Nashik', 'Maharashtra'],
  ['431001', 'Chhatrapati Sambhajinagar', 'Chhatrapati Sambhajinagar', 'Maharashtra'],
  ['416001', 'Kolhapur', 'Kolhapur', 'Maharashtra'],
  // Karnataka
  ['560001', 'Bengaluru', 'Bengaluru Urban', 'Karnataka'],
  ['560034', 'Bengaluru', 'Bengaluru Urban', 'Karnataka'],
  ['560038', 'Bengaluru', 'Bengaluru Urban', 'Karnataka'],
  ['560066', 'Bengaluru', 'Bengaluru Urban', 'Karnataka'],
  ['560100', 'Bengaluru', 'Bengaluru Urban', 'Karnataka'],
  ['570001', 'Mysuru', 'Mysuru', 'Karnataka'],
  ['575001', 'Mangaluru', 'Dakshina Kannada', 'Karnataka'],
  ['580020', 'Hubballi', 'Dharwad', 'Karnataka'],
  ['590001', 'Belagavi', 'Belagavi', 'Karnataka'],
  // Tamil Nadu
  ['600001', 'Chennai', 'Chennai', 'Tamil Nadu'],
  ['600017', 'Chennai', 'Chennai', 'Tamil Nadu'],
  ['600040', 'Chennai', 'Chennai', 'Tamil Nadu'],
  ['600096', 'Chennai', 'Chennai', 'Tamil Nadu'],
  ['641001', 'Coimbatore', 'Coimbatore', 'Tamil Nadu'],
  ['625001', 'Madurai', 'Madurai', 'Tamil Nadu'],
  ['620001', 'Tiruchirappalli', 'Tiruchirappalli', 'Tamil Nadu'],
  ['636001', 'Salem', 'Salem', 'Tamil Nadu'],
  ['627001', 'Tirunelveli', 'Tirunelveli', 'Tamil Nadu'],
  // Telangana
  ['500001', 'Hyderabad', 'Hyderabad', 'Telangana'],
  ['500034', 'Hyderabad', 'Hyderabad', 'Telangana'],
  ['500032', 'Hyderabad', 'Rangareddy', 'Telangana'],
  ['500081', 'Hyderabad', 'Rangareddy', 'Telangana'],
  ['500072', 'Hyderabad', 'Medchal-Malkajgiri', 'Telangana'],
  ['506002', 'Warangal', 'Hanumakonda', 'Telangana'],
  // West Bengal
  ['700001', 'Kolkata', 'Kolkata', 'West Bengal'],
  ['700016', 'Kolkata', 'Kolkata', 'West Bengal'],
  ['700091', 'Kolkata', 'North 24 Parganas', 'West Bengal'],
  ['711101', 'Howrah', 'Howrah', 'West Bengal'],
  ['734001', 'Siliguri', 'Darjeeling', 'West Bengal'],
  ['713101', 'Bardhaman', 'Purba Bardhaman', 'West Bengal'],
  ['721301', 'Kharagpur', 'Paschim Medinipur', 'West Bengal'],
  // Gujarat
  ['380001', 'Ahmedabad', 'Ahmedabad', 'Gujarat'],
  ['380015', 'Ahmedabad', 'Ahmedabad', 'Gujarat'],
  ['380054', 'Ahmedabad', 'Ahmedabad', 'Gujarat'],
  ['395001', 'Surat', 'Surat', 'Gujarat'],
  ['390001', 'Vadodara', 'Vadodara', 'Gujarat'],
  ['360001', 'Rajkot', 'Rajkot', 'Gujarat'],
  ['382010', 'Gandhinagar', 'Gandhinagar', 'Gujarat'],
  ['364001', 'Bhavnagar', 'Bhavnagar', 'Gujarat'],
  // Rajasthan
  ['302001', 'Jaipur', 'Jaipur', 'Rajasthan'],
  ['302017', 'Jaipur', 'Jaipur', 'Rajasthan'],
  ['342001', 'Jodhpur', 'Jodhpur', 'Rajasthan'],
  ['313001', 'Udaipur', 'Udaipur', 'Rajasthan'],
  ['324001', 'Kota', 'Kota', 'Rajasthan'],
  ['305001', 'Ajmer', 'Ajmer', 'Rajasthan'],
  ['334001', 'Bikaner', 'Bikaner', 'Rajasthan'],
  // Kerala
  ['695001', 'Thiruvananthapuram', 'Thiruvananthapuram', 'Kerala'],
  ['682001', 'Kochi', 'Ernakulam', 'Kerala'],
  ['682016', 'Kochi', 'Ernakulam', 'Kerala'],
  ['673001', 'Kozhikode', 'Kozhikode', 'Kerala'],
  ['680001', 'Thrissur', 'Thrissur', 'Kerala'],
  // Madhya Pradesh
  ['452001', 'Indore', 'Indore', 'Madhya Pradesh'],
  ['452010', 'Indore', 'Indore', 'Madhya Pradesh'],
  ['462001', 'Bhopal', 'Bhopal', 'Madhya Pradesh'],
  ['474001', 'Gwalior', 'Gwalior', 'Madhya Pradesh'],
  ['482001', 'Jabalpur', 'Jabalpur', 'Madhya Pradesh'],
  // Bihar
  ['800001', 'Patna', 'Patna', 'Bihar'],
  ['800020', 'Patna', 'Patna', 'Bihar'],
  ['846004', 'Darbhanga', 'Darbhanga', 'Bihar'],
  ['842001', 'Muzaffarpur', 'Muzaffarpur', 'Bihar'],
  ['812001', 'Bhagalpur', 'Bhagalpur', 'Bihar'],
  ['823001', 'Gaya', 'Gaya', 'Bihar'],
  // Punjab
  ['141001', 'Ludhiana', 'Ludhiana', 'Punjab'],
  ['143001', 'Amritsar', 'Amritsar', 'Punjab'],
  ['144001', 'Jalandhar', 'Jalandhar', 'Punjab'],
  ['147001', 'Patiala', 'Patiala', 'Punjab'],
  ['160062', 'Mohali', 'SAS Nagar', 'Punjab'],
  // Chandigarh
  ['160017', 'Chandigarh', 'Chandigarh', 'Chandigarh'],
  ['160022', 'Chandigarh', 'Chandigarh', 'Chandigarh'],
  // Himachal Pradesh
  ['171001', 'Shimla', 'Shimla', 'Himachal Pradesh'],
  ['175001', 'Mandi', 'Mandi', 'Himachal Pradesh'],
  ['176215', 'Dharamshala', 'Kangra', 'Himachal Pradesh'],
  ['175131', 'Manali', 'Kullu', 'Himachal Pradesh'],
  // Uttarakhand
  ['248001', 'Dehradun', 'Dehradun', 'Uttarakhand'],
  ['249401', 'Haridwar', 'Haridwar', 'Uttarakhand'],
  ['249201', 'Rishikesh', 'Dehradun', 'Uttarakhand'],
  ['263001', 'Nainital', 'Nainital', 'Uttarakhand'],
  // Jammu and Kashmir, Ladakh
  ['190001', 'Srinagar', 'Srinagar', 'Jammu and Kashmir'],
  ['180001', 'Jammu', 'Jammu', 'Jammu and Kashmir'],
  ['182301', 'Katra', 'Reasi', 'Jammu and Kashmir'],
  ['194101', 'Leh', 'Leh', 'Ladakh'],
  ['194103', 'Kargil', 'Kargil', 'Ladakh'],
  // Jharkhand
  ['834001', 'Ranchi', 'Ranchi', 'Jharkhand'],
  ['831001', 'Jamshedpur', 'East Singhbhum', 'Jharkhand'],
  ['826001', 'Dhanbad', 'Dhanbad', 'Jharkhand'],
  ['827001', 'Bokaro Steel City', 'Bokaro', 'Jharkhand'],
  // Odisha
  ['751001', 'Bhubaneswar', 'Khordha', 'Odisha'],
  ['753001', 'Cuttack', 'Cuttack', 'Odisha'],
  ['752001', 'Puri', 'Puri', 'Odisha'],
  ['769001', 'Rourkela', 'Sundargarh', 'Odisha'],
  // Chhattisgarh
  ['492001', 'Raipur', 'Raipur', 'Chhattisgarh'],
  ['490001', 'Bhilai', 'Durg', 'Chhattisgarh'],
  ['495001', 'Bilaspur', 'Bilaspur', 'Chhattisgarh'],
  // Goa
  ['403001', 'Panaji', 'North Goa', 'Goa'],
  ['403601', 'Margao', 'South Goa', 'Goa'],
  ['403802', 'Vasco da Gama', 'South Goa', 'Goa'],
  // North east
  ['781001', 'Guwahati', 'Kamrup Metropolitan', 'Assam'],
  ['781005', 'Guwahati', 'Kamrup Metropolitan', 'Assam'],
  ['786001', 'Dibrugarh', 'Dibrugarh', 'Assam'],
  ['788001', 'Silchar', 'Cachar', 'Assam'],
  ['785001', 'Jorhat', 'Jorhat', 'Assam'],
  ['793001', 'Shillong', 'East Khasi Hills', 'Meghalaya'],
  ['794001', 'Tura', 'West Garo Hills', 'Meghalaya'],
  ['795001', 'Imphal', 'Imphal West', 'Manipur'],
  ['796001', 'Aizawl', 'Aizawl', 'Mizoram'],
  ['797001', 'Kohima', 'Kohima', 'Nagaland'],
  ['797112', 'Dimapur', 'Dimapur', 'Nagaland'],
  ['799001', 'Agartala', 'West Tripura', 'Tripura'],
  ['791111', 'Itanagar', 'Papum Pare', 'Arunachal Pradesh'],
  ['790001', 'Bomdila', 'West Kameng', 'Arunachal Pradesh'],
  ['737101', 'Gangtok', 'Gangtok', 'Sikkim'],
  // Andhra Pradesh
  ['530001', 'Visakhapatnam', 'Visakhapatnam', 'Andhra Pradesh'],
  ['520001', 'Vijayawada', 'NTR', 'Andhra Pradesh'],
  ['522001', 'Guntur', 'Guntur', 'Andhra Pradesh'],
  ['517501', 'Tirupati', 'Tirupati', 'Andhra Pradesh'],
  ['524001', 'Nellore', 'Nellore', 'Andhra Pradesh'],
  // Union territories
  ['605001', 'Puducherry', 'Puducherry', 'Puducherry'],
  ['682555', 'Kavaratti', 'Lakshadweep', 'Lakshadweep'],
  ['744101', 'Sri Vijaya Puram', 'South Andaman', 'Andaman and Nicobar Islands'],
  ['396230', 'Silvassa', 'Dadra and Nagar Haveli', 'Dadra and Nagar Haveli and Daman and Diu'],
  ['396210', 'Daman', 'Daman', 'Dadra and Nagar Haveli and Daman and Diu'],
];

/**
 * Brand profiles (client answer 11 Dec 2026: each brand gives its own pickup addresses).
 * BRAND_PROFILE=urban-threads seeds the second demo brand's own warehouse and store.
 */
const BRAND_PROFILE = process.env.BRAND_PROFILE ?? 'demo';
const PROFILE_LOCATIONS = {
  'urban-threads': [
    {
      code: 'WH-SUR-01',
      name: 'Surat fulfilment centre',
      type: 'warehouse',
      gstin: '24AAACU1234F1Z6',
      contact: ['Hetal Shah', '+91 98250 44110', 'surat-wh@urbanthreads.in'],
      isDefault: true,
      address: {
        line1: 'Unit 7, Sachin GIDC, Road No. 4',
        city: 'Surat',
        state: 'Gujarat',
        pincode: '394230',
        country: 'IN',
      },
    },
    {
      code: 'ST-JAI-01',
      name: 'Jaipur MI Road store',
      type: 'store',
      gstin: '08AAACU1234F1Z9',
      contact: ['Arjun Meena', '+91 94140 22781', 'jaipur-store@urbanthreads.in'],
      isDefault: false,
      address: {
        line1: '41 MI Road, near Panch Batti',
        city: 'Jaipur',
        state: 'Rajasthan',
        pincode: '302001',
        country: 'IN',
      },
    },
  ],
};

const DEMO_LOCATIONS = [
  {
    code: 'WH-BLR-01',
    gstin: '29AABCD1234E1Z5',
    contact: ['Ravi Kumar', '+91 98450 12345', 'blr-wh@demobrand.in'],
    isDefault: true,
    name: 'Bengaluru main warehouse',
    type: 'warehouse',
    address: {
      line1: 'Plot 14, Electronics City Phase 1',
      city: 'Bengaluru',
      state: 'Karnataka',
      pincode: '560100',
      country: 'IN',
    },
  },
  {
    code: 'ST-MUM-01',
    gstin: '27AABCD1234E1Z1',
    contact: ['Sneha Patil', '+91 98200 33456', 'andheri@demobrand.in'],
    isDefault: false,
    name: 'Andheri store',
    type: 'store',
    address: {
      line1: '22 Lokhandwala Complex, Andheri West',
      city: 'Mumbai',
      state: 'Maharashtra',
      pincode: '400053',
      country: 'IN',
    },
  },
];

const LOCATIONS = PROFILE_LOCATIONS[BRAND_PROFILE] ?? DEMO_LOCATIONS;

// Same codes, titles, HSN, price (₹ → MRP in paise), tax and weight as seed-demo-orders.mjs.
// Dimensions are packed size in mm.
const SKUS = [
  ['TSHIRT-BLK-M', 'Cotton crew tee (M)', '6109', 499, 5, 220, [300, 250, 30]],
  ['KURTA-IND-L', 'Festive kurta (L)', '6211', 1299, 12, 420, [350, 280, 40]],
  ['JEANS-SLM-32', 'Slim jeans (32)', '6203', 1799, 12, 650, [350, 300, 50]],
  ['SAREE-SLK-01', 'Silk saree', '5007', 3499, 5, 800, [380, 300, 60]],
  ['SNKR-WHT-9', 'White sneakers (9)', '6404', 2499, 18, 900, [330, 220, 120]],
  ['BAG-TOTE-TAN', 'Canvas tote bag', '4202', 899, 18, 350, [400, 350, 40]],
  ['MUG-CER-01', 'Ceramic mug', '6912', 349, 18, 400, [150, 120, 120]],
];

for (const [pincode, , , state] of PINCODES)
  if (!STATES[state]) throw new Error(`Unknown state "${state}" for ${pincode}`);

const client = new pg.Client({
  host: process.env.POSTGRES_HOST ?? 'localhost',
  port: Number(process.env.POSTGRES_PORT ?? 5432),
  user: process.env.POSTGRES_USER ?? 'oms',
  password: process.env.POSTGRES_PASSWORD ?? 'replace-me',
  database: process.env.POSTGRES_DATABASE ?? 'oms',
});
await client.connect();
try {
  await client.query('BEGIN');
  // The India Post master (seed:pincodes) supersedes the starter list: skip it when loaded.
  const { rows: pinRows } = await client.query('SELECT count(*)::int AS n FROM "pincodes"');
  const skipPincodes = process.env.SKIP_PINCODES === 'true' || pinRows[0].n > 1000;
  for (const [pincode, city, district, state] of skipPincodes ? [] : PINCODES) {
    const [stateCode, zone] = STATES[state];
    await client.query(
      `INSERT INTO "pincodes" ("pincode", "city", "district", "state", "state_code", "zone", "is_metro", "is_serviceable_hint")
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT ("pincode") DO UPDATE SET "city" = EXCLUDED."city", "district" = EXCLUDED."district",
         "state" = EXCLUDED."state", "state_code" = EXCLUDED."state_code", "zone" = EXCLUDED."zone",
         "is_metro" = EXCLUDED."is_metro", "is_serviceable_hint" = EXCLUDED."is_serviceable_hint",
         "updated_at" = now()`,
      [
        pincode,
        city,
        district,
        state,
        stateCode,
        zone,
        METRO_CITIES.has(city),
        !REMOTE.has(pincode),
      ],
    );
  }
  let locations = 0;
  for (const l of LOCATIONS) {
    const r = await client.query(
      `INSERT INTO "locations" ("organisation_id", "code", "name", "type", "address", "pincode",
         "gstin", "contact_name", "contact_phone", "contact_email", "is_default")
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       ON CONFLICT ("organisation_id", "code") DO UPDATE SET
         "gstin" = COALESCE("locations"."gstin", EXCLUDED."gstin"),
         "contact_name" = COALESCE("locations"."contact_name", EXCLUDED."contact_name"),
         "contact_phone" = COALESCE("locations"."contact_phone", EXCLUDED."contact_phone"),
         "contact_email" = COALESCE("locations"."contact_email", EXCLUDED."contact_email")`,
      [
        ORG,
        l.code,
        l.name,
        l.type,
        JSON.stringify(l.address),
        l.address.pincode,
        l.gstin ?? null,
        l.contact?.[0] ?? null,
        l.contact?.[1] ?? null,
        l.contact?.[2] ?? null,
        // Default only when the brand has no default yet (one per organisation).
        false,
      ],
    );
    locations += r.rowCount ?? 0;
  }
  let skus = 0;
  for (const [code, title, hsn, rupees, tax, grams, [length, breadth, height]] of SKUS) {
    const r = await client.query(
      `INSERT INTO "skus" ("organisation_id", "code", "title", "hsn_code", "weight_g", "length_mm", "breadth_mm", "height_mm", "mrp_paise", "tax_rate")
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) ON CONFLICT ("organisation_id", "code") DO NOTHING`,
      [ORG, code, title, hsn, grams, length, breadth, height, rupees * 100, tax],
    );
    skus += r.rowCount ?? 0;
  }
  const preferred = LOCATIONS.find((l) => l.isDefault);
  if (preferred)
    await client.query(
      `UPDATE "locations" SET "is_default" = true
       WHERE "organisation_id" = $1 AND "code" = $2
         AND NOT EXISTS (SELECT 1 FROM "locations" WHERE "organisation_id" = $1 AND "is_default")`,
      [ORG, preferred.code],
    );
  await client.query('COMMIT');
  console.log(
    JSON.stringify({
      brandProfile: BRAND_PROFILE,
      pincodes: skipPincodes ? 'skipped (master already loaded)' : PINCODES.length,
      newLocations: locations,
      newSkus: skus,
    }),
  );
} catch (error) {
  await client.query('ROLLBACK');
  console.error(`Seeding master data failed: ${error.message}`);
  process.exitCode = 1;
} finally {
  await client.end();
}
