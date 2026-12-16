# Phase 2 design note — couriers, rate cards, serviceability

Task: **P2-01** · Source: Build Spec 1 §8.4 (courier accounts), §8.5 (rate cards), §8.6 (serviceability), §9 (tables), §10 (chargeable weight, expected shipping cost), §11 (APIs), §16 #12 (rate calculator acceptance). Parity reference: ClickPost (courier accounts, rate calculator, serviceability, courier recommendation input). Tracker: `TRACKER.md`.

Phase 2 builds what allocation (P5) and shipping (P3) need: who can ship where, at what cost and how fast. No courier API is called yet (connectors are P3 Delhivery, P8 the rest); accounts, rates and coverage are entered, uploaded or seeded.

## 1. Decisions

| Topic            | Decision                                                                                                                                                                      |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Pure calculation | Zone resolution and rate calculation are pure functions in `@oms/oms-domain` (`src/shipping/`), unit-tested with hand-computed charges (§16 #12). Services only load data.    |
| Credentials      | Stored encrypted (AES-256-GCM, Node `crypto`) with key `COURIER_CREDENTIALS_KEY` from config; never returned by the API (only `credentialsStatus`). No new dependency.        |
| Unknown pincodes | Pincode master has 169 rows. The zone engine falls back to pincode prefixes (first 2 digits → state/circle, first 3 → sorting district, metro prefixes) so any pincode works. |
| Upload format    | CSV only until an xlsx library is approved (same as P1-11).                                                                                                                   |
| Aggregators      | Shiprocket / ClickPost are accounts with `kind = aggregator`; their couriers are child accounts (`parent_account_id`) selectable in rules (§8.4).                             |
| Money / weight   | Paise (integer) and grams (integer). Dimensions in cm.                                                                                                                        |

## 2. Calculation rules (§8.5, §10)

- **Volumetric weight (g)** = ceil(L × W × H (cm) ÷ divisor × 1000); divisor from the rate card (default 5000).
- **Chargeable weight** = max(dead weight, volumetric weight, rate card `min_chargeable_g`), then rounded up to the slab step.
- **Freight**: find the slab rows for (mode, zone) ordered by `slab_from_g`. Weight inside a slab → that slab's `charge_paise`. Above the last slab's `slab_to_g` → last slab charge + ceil((w − slab_to_g) ÷ `additional_per_g`) × `additional_charge_paise`.
- **COD fee** (COD only): `fixed` → fixed; `pct` → pct × COD amount; `higher` → max(fixed, pct × COD amount). Rounded to paise (half up).
- **Fuel surcharge** = `fuel_surcharge_pct` × freight.
- **GST** = `gst_pct` × (freight + fuel + COD fee).
- **Total forward** = freight + fuel + COD fee + GST.
- **RTO charge** (separate item): `same` → freight + fuel (no COD fee) + GST on it; `half` → half of that; `fixed` → `rto_fixed_paise` + GST.
- **Reverse pickup** = `reverse_pickup_paise` + GST (when the account supports reverse).
- **TAT** = slab row `tat_days` for the zone/mode.

### Standard zone scheme (zone_scheme = standard, evaluated in order)

| Zone | Rule kind      | Meaning                                                                                         |
| ---- | -------------- | ----------------------------------------------------------------------------------------------- |
| E    | special_region | Destination in North-East states, J&K, Ladakh, Andaman & Nicobar, Lakshadweep (or origin there) |
| A    | same_city      | Same city (or same 3-digit sorting district when city unknown)                                  |
| B    | same_state     | Same state                                                                                      |
| C    | metro_metro    | Both ends metro cities                                                                          |
| D    | roi            | Rest of India                                                                                   |

`custom` scheme: zone rules from `zone_rules` (rule_kind incl. `pincode_list` with params `{ pincodes }` or `{ fromPincodes, toPincodes }`), evaluated by priority; fallback `roi`.

## 3. Tables (§9) — one migration per owner

- `courier_accounts`: organisation_id, provider (catalogue code), kind (direct | aggregator), parent_account_id, label, entity_id, modes text[] (surface, air, express), services text[] (cod, prepaid, reverse, heavy), label_format (a4 | thermal_4x6), tracking_method (webhook | polling), volumetric_divisor, registered_locations jsonb `[{locationId, courierCode, status, registeredAt}]`, credentials_enc, credentials_status (missing | untested | ok | failed), last_tested_at, last_test_error, status (active | paused | disabled), last_label_at, failures_today, max_cod_paise, max_weight_g, version, created_by, timestamps.
- `rate_cards`: per §9 plus organisation_id, status (draft | active | archived); one active card per (account) per date range.
- `rate_card_slabs`, `zone_rules`: per §9 plus organisation_id.
- `serviceability`: organisation_id, courier_account_id, pincode, mode, cod, prepaid, reverse, tat_days, source (api | file | manual | seed), updated_at; unique (organisation_id, courier_account_id, pincode, mode).
- `serviceability_overrides`: organisation_id, pincode, courier_account_id, action (block | prefer), reason, created_by, created_at, expires_at.

Migration timestamps: courier accounts + rate cards `1765380000000`, serviceability `1765380100000`.

## 4. APIs (§11, all under `/v1`, tenant header required)

**Courier accounts (owner H)**

- `GET /couriers/providers` → catalogue `[{code, name, kind, modes, services, defaultDivisor, credentialFields: [{key,label,secret}]}]` (delhivery, bluedart, xpressbees, ecom_express, dtdc, shadowfax, ekart, shiprocket, clickpost).
- `GET /courier-accounts` (list shape; also served at `/couriers` for P1-17) · `POST /courier-accounts` · `GET /courier-accounts/:id` · `PATCH /courier-accounts/:id` (If-Match version).
- `PUT /courier-accounts/:id/credentials` `{values: Record<string,string>}` → `{credentialsStatus}` (stored encrypted, never echoed).
- `POST /courier-accounts/:id/test` → `{ok, message}` (P2: validates required fields are present; real call in P3/P8).
- `POST /courier-accounts/:id/register-location` `{locationId, courierCode?}` → account.
- Account response includes `activeRateCard: {id, name, version} | null` and `serviceablePincodes: number`.

**Rate cards (owner H)**

- `GET /rate-cards?courierAccountId=&status=` · `POST /rate-cards` `{courierAccountId, name, effectiveFrom, effectiveTo?, zoneScheme, …fees}` (draft, version = next for the account) · `GET /rate-cards/:id` (with slabs + zone rules) · `PATCH /rate-cards/:id` (draft only).
- `PUT /rate-cards/:id/slabs` `{slabs: RateSlab[]}` · `PUT /rate-cards/:id/zones` `{rules: ZoneRule[]}` (draft only).
- `POST /rate-cards/:id/import` multipart CSV: columns `mode,zone,slab_from_g,slab_to_g,charge,additional_per_g,additional_charge,tat_days` (rupees in file → paise) → `{imported, errors[]}`.
- `POST /rate-cards/:id/activate` (closes the previous active card's `effective_to`) · `POST /rate-cards/:id/clone` → new draft.
- `POST /shipping/rates` `{fromPincode | shipFromLocationId, toPincode, weightG, lengthCm?, widthCm?, heightCm?, paymentMode, codAmountPaise?, mode?, reverse?}` → `{zoneByAccount, quotes: [{courierAccountId, label, provider, mode, zone, serviceable, reason?, preferred, chargeableWeightG, volumetricWeightG, freightPaise, fuelPaise, codFeePaise, gstPaise, totalPaise, rtoPaise, reversePaise, tatDays, rateCardId, rateCardVersion}]}` sorted serviceable first, then total. Uses `ServiceabilityService.check` (owner I).

**Serviceability (owner I)**

- `GET /serviceability?pincode=&courierAccountId=&mode=` (list shape).
- `POST /serviceability/import` multipart CSV `pincode,mode,cod,prepaid,reverse,tat_days` + field `courierAccountId` → `{imported, updated, errors[]}`.
- `GET /shipping/serviceability?pincode=&cod=&weight=&mode=` → `{pincode, location: {city,state,zone}|null, couriers: [{courierAccountId, label, provider, mode, serviceable, cod, prepaid, reverse, tatDays, reason?, preferred}]}`.
- `GET|POST /serviceability/overrides`, `DELETE /serviceability/overrides/:id`.
- `GET /serviceability/coverage` → `{pincodesKnown, servedByZero, servedByOne, servedByMany, byAccount: [{courierAccountId,label,pincodes,cod}]}`.
- `POST /courier-accounts/:id/sync-serviceability` → `{status:'not_available', message}` until the P3/P8 connector exists.
- Exported for H: `ServiceabilityService.check(organisationId, {pincode, paymentMode, mode?, reverse?, weightG?}) → Promise<Map<courierAccountId, {serviceable, reason?, tatDays?, preferred, cod, prepaid, reverse}>>`. No row for an account/pincode = not serviceable ("No coverage data for this pincode").

## 5. Library API (owner G, `@oms/oms-domain` `src/shipping/`)

```ts
export interface PincodeInfo {
  pincode: string;
  city?: string;
  state?: string;
  isMetro?: boolean;
}
export type ZoneRuleKind =
  'same_city' | 'same_state' | 'metro_metro' | 'special_region' | 'roi' | 'pincode_list';
export interface ZoneRule {
  zone: string;
  kind: ZoneRuleKind;
  priority?: number;
  params?: Record<string, unknown>;
}
export const STANDARD_ZONE_RULES: ZoneRule[];
export function describePincode(
  pincode: string,
  known?: PincodeInfo,
): Required<PincodeInfo> & { region: string; specialRegion: boolean };
export function resolveZone(
  from: PincodeInfo,
  to: PincodeInfo,
  rules?: ZoneRule[],
): { zone: string; kind: ZoneRuleKind };
export interface RateSlab {
  mode: string;
  zone: string;
  slabFromG: number;
  slabToG: number;
  chargePaise: number;
  additionalPerG?: number | null;
  additionalChargePaise?: number | null;
  tatDays?: number | null;
}
export interface RateCardTerms {
  volumetricDivisor: number;
  minChargeableG: number;
  fuelSurchargePct: number;
  codFeeFixedPaise: number;
  codFeePct: number;
  codFeeRule: 'higher' | 'fixed' | 'pct';
  rtoRule: 'same' | 'half' | 'fixed';
  rtoFixedPaise: number;
  reversePickupPaise: number;
  gstPct: number;
  slabs: RateSlab[];
}
export interface RateRequest {
  zone: string;
  mode: string;
  deadWeightG: number;
  lengthCm?: number;
  widthCm?: number;
  heightCm?: number;
  paymentMode: 'cod' | 'prepaid' | string;
  codAmountPaise?: number;
}
export type RateQuote =
  | {
      ok: true;
      chargeableWeightG;
      volumetricWeightG;
      freightPaise;
      fuelPaise;
      codFeePaise;
      gstPaise;
      totalPaise;
      rtoPaise;
      reversePaise;
      tatDays: number | null;
      lines: { label: string; paise: number }[];
    }
  | { ok: false; reason: string };
export function volumetricWeightG(l, w, h, divisor): number;
export function calculateRate(terms: RateCardTerms, request: RateRequest): RateQuote;
export function validateSlabs(slabs: RateSlab[]): string[]; // overlaps, gaps, missing zones per mode
```

## 6. Web (owner J) — routes under `/orders`

- `/orders/couriers`: account cards (provider, label, modes, services, credentials status, registered locations, active rate card, coverage count, status) + "Add account" wizard (provider → label/modes/services → credentials → test → register locations).
- `/orders/couriers/rate-cards`: list by account with version/status; detail with fees form, slab grid editor (zones × modes), zone rules, CSV import, activate/clone; **rate calculator** (from/to pincode or location, weight, dims, payment mode, COD amount, mode) showing quotes side by side with breakdown.
- `/orders/couriers/serviceability`: pincode lookup across couriers, overrides list (block/prefer), coverage report, CSV upload per account.
- Order record: "Courier options" card on Overview calling `/shipping/rates` from ship-from location to the shipping pincode with the order's weight estimate and COD amount (read-only; allocation is P5).

## 7. Acceptance

1. Calculator equals hand-computed charges for at least six cases (each zone, COD higher/fixed/pct, volumetric beats dead weight, above last slab, min chargeable) — §16 #12.
2. Only one active rate card per account at a time; activation closes the previous card.
3. Serviceability lookup honours overrides (block hides, prefer flags) and tenant isolation.
4. Credentials are never returned by any endpoint or written to logs/events.
