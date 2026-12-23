# WMS — Complete Requirements and Implementation Plan

> **Single source of truth for _what_ to build, phase by phase.** Project-wide phase status lives in [`PROGRESS.md`](PROGRESS.md); session-by-session handoff lives in [`nisha-progress.md`](nisha-progress.md); background and handover notes are in [`Nisha-update.md`](Nisha-update.md).
>
> - **Source specification:** _D2C OS — WMS: Warehouse (Build Spec 2)_, Founders Bridge, 7 Dec 2026, 42 pages. Section references below are written `§n`. The user's brief gives the path as `docs/reference/D2C-OS-Spec-2-WMS-Warehouse (1).pdf`, but that folder doesn't exist in the repo. The file was read from `C:\Users\NISHA\Downloads\` (see Decision D-01).
> - **Parity reference:** Unicommerce WMS (https://unicommerce.com/products/warehouse-management-system/). The spec also names Increff for bin-level accuracy and handheld flows.
> - **Repository:** OSM-Monorepo (npm workspaces + Turborepo; NestJS services; React/Vite frontends; PostgreSQL/TypeORM; Redis/Bull).
> - **Status legend:** `[ ]` not started · `[~]` in progress · `[x]` implemented **and** tested · `[!]` blocked. Only flip a box to `[x]` when the code is merged on `nisha-feat` and its tests pass.
> - **ID scheme:** `P<phase>-<area>-<nn>` (phase 1–10, see section 17) where area is `DEC` decision, `DB` database, `BE` backend, `FE` web frontend, `FL` floor app, `INT` integration, `SEED` seed data, `QA` tests, `DOC` docs.

---

## Table of contents

1. [Scope summary](#1-scope-summary)
2. [How the spec maps onto this repository](#2-how-the-spec-maps-onto-this-repository)
3. [Decisions required before code](#3-decisions-required-before-code)
4. [Module catalogue (30 functional areas)](#4-module-catalogue-30-functional-areas)
5. [Stock model and ledger](#5-stock-model-and-ledger)
6. [Data model (PostgreSQL, schema `wms`)](#6-data-model-postgresql-schema-wms)
7. [Business rules and validations](#7-business-rules-and-validations)
8. [API catalogue](#8-api-catalogue)
9. [Events published and consumed](#9-events-published-and-consumed)
10. [Web screens (platform-web)](#10-web-screens-platform-web)
11. [Floor app screens and scan flows](#11-floor-app-screens-and-scan-flows)
12. [Roles, permissions and security](#12-roles-permissions-and-security)
13. [Reports and dashboards](#13-reports-and-dashboards)
14. [Hardware and integrations](#14-hardware-and-integrations)
15. [Non-functional requirements](#15-non-functional-requirements)
16. [Acceptance scenarios](#16-acceptance-scenarios)
17. [The 10 phases and task checklists](#17-the-10-phases-and-task-checklists)
18. [Seed / dummy data specification](#18-seed--dummy-data-specification)
19. [Out of scope](#19-out-of-scope)

---

## 1. Scope summary

The WMS runs the physical warehouse (§1):

- **Inbound.** Goods arrive against a PO, an ASN, a transfer or a return, or blind. They are counted (GRN), quality-checked and put into bins.
- **Outbound.** Orders allocated by the OMS are picked in waves and packed with weight and photo evidence, then handed to couriers on a manifest.
- **Inventory.** Stock is counted, moved, adjusted, held and transferred, and every change carries a reason.
- **Reverse.** Returns and RTOs are received and graded A–E with a disposition.
- **Ledger.** Every movement is an append-only ledger entry. OMS, Books and Recon read that ledger and never a copy of it.
- **Floor.** The floor works on a handheld, scanner-first, and keeps working offline for at least 4 hours (§8).

**Design volumes (§2):** one warehouse with 2,000 SKUs and 300 orders/day, scaling to 4 warehouses with 15,000 SKUs, 50,000 bins and 50,000 order lines/day in season.

**Peak load (§2):** 40 active handhelds per location, 2,000 scans/minute per tenant, a single wave of 2,000 orders and 5,000 bins counted per week.

**Phase-1 parity checklist (§1).** Every row is "Phase 1: Yes":

| #   | Capability                                                                                                                                             | Ref                  | Phase 2 enhancement                |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------- | ---------------------------------- |
| 1   | Multi-warehouse with zones, racks, shelves, bins; bin types and capacity                                                                               | Unicommerce          | 3D slotting                        |
| 2   | Inbound against PO or ASN; blind receipt; GRN with count, weight, batch, expiry, damage photos                                                         | Unicommerce          | Vendor ASN portal                  |
| 3   | QC with checklists per item class; QC hold; rejection with reason                                                                                      | Unicommerce          | Sampling plans                     |
| 4   | Put-away by strategy (fixed bin, zone by category, nearest empty, consolidate) with handheld task                                                      | Unicommerce, Increff | Slotting optimisation              |
| 5   | Bin-level stock with batch, mfg and expiry dates; FEFO and FIFO picking                                                                                | Unicommerce          | —                                  |
| 6   | Stock states: available, reserved, QC hold, damaged, quarantine, in transit, returns pending                                                           | Unicommerce          | —                                  |
| 7   | Reservations for allocated orders (channel buffers are handled by the OMS)                                                                             | Unicommerce          | —                                  |
| 8   | Waves by courier cut-off, channel, SLA, zone; pick lists in bin-path order; batch and cluster picking                                                  | Unicommerce          | Zone picking with consolidation    |
| 9   | Handheld picking with scan validation, short-pick handling, substitution rules                                                                         | Unicommerce, Increff | Voice                              |
| 10  | Pack station: scan every item, expected-weight range, scale capture, photo after sealing, box selection, multi-box, label and invoice printed together | Unicommerce          | Auto box recommendation            |
| 11  | Bundle and kit packing; kitting/de-kitting work orders (pack-time bundles; kitting as stock conversion)                                                | Unicommerce          | Production BOM                     |
| 12  | Manifest per courier with scan at dispatch; handover sheet; pickup confirmation                                                                        | Unicommerce          | —                                  |
| 13  | Cycle counts: scheduled, ad hoc, blind, by zone or SKU; variance approval; adjustment posting                                                          | Unicommerce          | ABC-based scheduling               |
| 14  | Stock adjustments with reason codes and approval thresholds                                                                                            | Unicommerce          | —                                  |
| 15  | Stock transfers between warehouses (STN with challan and e-way bill), in-transit, receipt at destination                                               | Unicommerce          | —                                  |
| 16  | Bin-to-bin moves and replenishment of pick faces from bulk                                                                                             | Unicommerce          | Auto replenishment triggers        |
| 17  | Returns and RTO receiving: scan AWB, identify order, grade, photo, disposition (restock, refurbish, scrap, claim)                                      | Unicommerce          | —                                  |
| 18  | Owned-but-not-controlled stock (marketplace FCs, dark stores, job workers) as locations with ledger but no bins                                        | Unicommerce          | FC inbound shipment reconciliation |
| 19  | Offline-tolerant handheld app                                                                                                                          | Increff              | —                                  |
| 20  | Station and device management; printer and scale assignment                                                                                            | Both                 | —                                  |
| 21  | Inventory valuation (FIFO by batch) tied to Books, nightly tie-out                                                                                     | Neither does well    | —                                  |
| 22  | Reports: stock summary, ageing, expiry, bin utilisation, productivity, inbound TAT, accuracy                                                           | Both                 | —                                  |

**Unicommerce terminology to keep in the UI** (from their WMS page): _facility_ (we say warehouse/location), _shelf-wise cycle count_, _manifest per logistics partner_, _sellable / non-sellable zones_, _pigeonhole sorting_ (single shipments) and _bundled sorting_ (bulk), _combo packs_, _FIFO/FEFO batching_, _unit-level traceability_, _customisable print templates_.

---

## 2. How the spec maps onto this repository

The spec is written for a **modular monolith** (`apps/api/src/modules/wms/`) on top of a "Platform Foundation" (Spec 0) that provides tenants, masters, approvals, files, a report viewer and an event bus. This repo is instead a set of **independent NestJS microservices**, and Spec 0 isn't present. The mapping below is the working assumption. Decisions that still need sign-off are listed in §3.

| Spec concept                                                                                                               | Where it goes in this repo                                                                                                                              |
| -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `modules/wms/*` (setup, inventory, inbound, outbound, counts, transfers, returns, kitting, valuation, floor-sync, reports) | **`app/backend/warehouse-management-service`** (port 3004), one Nest module per business area under `src/<area>/` (CLAUDE.md)                           |
| Schema `wms`                                                                                                               | PostgreSQL schema `wms` in the `oms` database, owned **only** by warehouse-management-service. No cross-service FKs.                                    |
| Web app `/wms/<section>/<screen>`                                                                                          | **`app/frontend/platform-web`** (port 3000), routes `/warehouse/<section>/<screen>` (the app already mounts `/warehouse`)                               |
| Floor PWA `/floor/...`                                                                                                     | Decision D-07: `/floor/...` routes inside platform-web (PWA), **or** the existing Flutter skeleton `app/mobile/oms-mobile-flutter`                      |
| Masters (SKUs, barcodes, bundles, locations) — Spec 0 §9                                                                   | Long term: `catalog-api-service` (SKUs, barcodes, bundles). Phase 1: local `wms.skus` read-model seeded in warehouse-management-service (Decision D-04) |
| Identity, users, roles, PINs                                                                                               | `auth-service` (port 3020). Real auth is still a Step 2 item (Decision D-05).                                                                           |
| OMS (Spec 1): allocation, shipments, manifests, returns                                                                    | `order-management-service` (port 3002). Stub event producer until it exists.                                                                            |
| Books (Spec 3), Recon (Spec 4)                                                                                             | Not in the repo. Stub consumers/producers (Decision D-09).                                                                                              |
| Event bus (`wms.*` / `oms.*` events)                                                                                       | Redis + Bull queues (existing pattern). Add a transactional outbox table so events are never lost.                                                      |
| Audit events (§14)                                                                                                         | Existing `AuditInterceptor` → `log-tracer` (port 3021) for request audit, plus domain audit rows.                                                       |
| Nightly jobs (ledger rebuild check, expiry/recall sweep, valuation tie-out, reservation expiry)                            | `cron-scheduler` (port 3022) enqueues Bull jobs; warehouse-management-service processes them.                                                           |
| Approvals (`approval_id`) — Spec 0                                                                                         | Local `wms.approvals` table until a platform approvals service exists                                                                                   |
| File storage (photos, labels, PDFs on S3 under the tenant prefix)                                                          | Phase 1: local disk / MinIO-compatible adapter behind a `FileStore` interface (Decision D-10)                                                           |
| Report viewer `GET /reports/wms/{code}` (Spec 0 §15)                                                                       | Implemented inside warehouse-management-service at `/reports/wms/{code}`                                                                                |
| `tenant_id` and RLS                                                                                                        | `organisation_id` column on every table (order-management convention, `x-organisation-id` header); RLS later (Decision D-06)                            |
| Money in paise                                                                                                             | `bigint` columns with a `_paise` suffix. Never use floats.                                                                                              |
| Shared contracts (enums, DTO types, event payloads, permission codes)                                                      | `@oms/shared-types` (existing library; D-03)                                                                                                            |

---

## 3. Decisions required before code

CLAUDE.md rule 10 and the `schema`/`development`/`react` skills say domain entities, new tooling and architecture changes need sign-off. None of these are approved yet.

| ID   | Decision                                                                            | Recommendation                                                                                                                                                                                                                                                                               | Blocks               |
| ---- | ----------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- |
| D-01 | Store the PDF in the repo?                                                          | Copy it to `docs/reference/` (matching the brief), or keep it outside git if confidential ("Founders Bridge · Confidential"). Owner to decide.                                                                                                                                               | Doc links only       |
| D-02 | Persistence for the warehouse module                                                | **Resolved by the approved architecture (CLAUDE.md, 2026-12-04):** `warehouse-management-service` owns schema `wms` and gets PostgreSQL/TypeORM now that its persistence is designed. Same versions and pattern as order-management-service.                                                 | P1                   |
| D-03 | Where shared WMS types live                                                         | **Resolved:** CLAUDE.md says cross-service DTO/event types go in `@oms/shared-types`. No separate `wms-contracts` package. Pure helpers (bin-pattern parser) stay inside the service.                                                                                                        | P1                   |
| D-04 | SKU master ownership                                                                | Phase 1: `wms.skus` + `wms.sku_barcodes` read-model in warehouse-management-service, seeded locally. Later: catalog-api-service owns it and publishes `masters.sku.updated` to refresh the read-model.                                                                                       | SKU screens and seed |
| D-05 | Users, roles and PINs in Phase 1                                                    | Seed the permission catalogue and role→permission map in `shared-types`. Seed demo users with location scopes in `wms.user_location_scopes`, keyed by an auth-service user id. Keep `AUTH_DISABLED=true` locally with a dev "act-as user" header until Step 2 auth lands.                    | RBAC tasks           |
| D-06 | Multi-tenancy                                                                       | **Resolved:** follow order-management: `organisation_id uuid not null` on every table, taken from the `x-organisation-id` header until platform auth lands; RLS deferred                                                                                                                     | P1                   |
| D-07 | Floor app technology: PWA in platform-web (spec) **vs** Flutter app (repo skeleton) | Follow the spec (PWA, Workbox, IndexedDB, ZXing). It needs new deps (`workbox-*`, `idb`, `@zxing/browser`), which require approval. Leave Flutter for Phase 2.                                                                                                                               | P6                   |
| D-08 | UI component approach in platform-web                                               | No new UI library in Phase 1: a small in-house component kit with CSS Modules and CSS custom properties, plus RTK Query (already part of `@reduxjs/toolkit`). Revisit if a library is approved.                                                                                              | P2–P4 frontend       |
| D-09 | Books / Recon / OMS dependencies                                                    | Build against stubs: an OMS stub event generator (§17 step 5), Books stub for POs, challans and the inventory balance                                                                                                                                                                        | P5+                  |
| D-10 | File storage                                                                        | A `FileStore` interface; a local-disk adapter for dev and an S3 adapter later                                                                                                                                                                                                                | Photos (P5+)         |
| D-11 | Opening stock / seed postings                                                       | Add reason code `opening_balance` with document kind `stock_import`. The spec's reason list has no go-live code.                                                                                                                                                                             | Seed, go-live        |
| D-12 | Aisle / rack / shelf representation                                                 | Follow §9: `aisle`, `rack`, `shelf`, `position` are **columns on `bins`**, and the tree is derived. Grouped operations (block a rack, print a shelf) work by prefix. Separate tables only if the owner insists.                                                                              | P2–P4 schema         |
| D-13 | Ledger partitioning vs `unique(client_event_id)`                                    | PostgreSQL can't enforce a unique constraint on a partitioned table unless it includes the partition key. Partition `stock_ledger` by `recorded_at` month, and enforce idempotency in a non-partitioned `wms.idempotency_keys(client_event_id pk, …)` table written in the same transaction. | P2–P4 ledger         |
| D-14 | API prefix                                                                          | **Resolved:** team convention has no `/v1` prefix; WMS routes are `/wms/...` on port 3004. A global prefix can be added later for every service at once.                                                                                                                                     | P1                   |
| D-15 | Meaning of the `reserved` state                                                     | Unpinned reservations live **only** in `reservations` (available-for-sale = available − unpinned). When a reservation is pinned to a bin and batch (strict FEFO, or pick-list release), the ledger moves `available → reserved`.                                                             | P2–P4 ledger         |

---

## 4. Module catalogue (30 functional areas)

Every area lists its spec sections, what it must do, the milestone that delivers it, and where it lives. Detailed tables, APIs, screens and rules are in §5–§15.

| #   | Area                                                      | Spec                                   | Phase                                                                 | Backend module (`warehouse-management-service/src/<area>/…`)        | Web route(s)                                                                        |
| --- | --------------------------------------------------------- | -------------------------------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| 1   | Warehouse setup                                           | §5.1                                   | **P2**                                                                | `setup/warehouses`                                                  | `/warehouse/setup/locations`                                                        |
| 2   | Warehouse, zone, aisle, rack, shelf, bin management       | §5.2                                   | **P2**                                                                | `setup/zones`, `setup/bins`                                         | `/warehouse/setup/bins`                                                             |
| 3   | Bin capacity and configuration (bin types)                | §5.2, §10 Capacity                     | **P2**                                                                | `setup/bin-types`, `setup/bins`                                     | `/warehouse/setup/bin-types`                                                        |
| 4   | SKU master and barcode management                         | §6.3, §10 Pack, §13                    | **P2** (read-model), P6 (barcode resolver)                            | `catalog` (local read-model)                                        | `/warehouse/catalogue/skus`                                                         |
| 5   | Inventory management (positions)                          | §4, §5.6–5.7                           | **P4**                                                                | `inventory/positions`                                               | `/warehouse/inventory`, `/warehouse/inventory/bins`, `/warehouse/inventory/batches` |
| 6   | Stock ledger and inventory positions                      | §4, §5.8, §9 invariants                | **P3**                                                                | `inventory/ledger`                                                  | `/warehouse/inventory/ledger`                                                       |
| 7   | Batch, expiry, FIFO and FEFO                              | §4 Batches, §10 FEFO                   | **P3** (batches, expiry views), P7–P8 (pick allocation)               | `inventory/batches`, `inventory/allocation`                         | `/warehouse/inventory/batches`                                                      |
| 8   | Inbound management (expected receipts)                    | §6.1                                   | P5                                                                    | `inbound/expectations`                                              | `/warehouse/inbound/expected`                                                       |
| 9   | Goods Receipt Note (GRN)                                  | §6.2–6.3                               | P5                                                                    | `inbound/grns`                                                      | `/warehouse/inbound/grn/:id`                                                        |
| 10  | Quality control                                           | §6.4, §5.5                             | P5                                                                    | `inbound/qc`                                                        | `/warehouse/inbound/qc`                                                             |
| 11  | Put-away                                                  | §6.5, §5.3                             | P5                                                                    | `inbound/putaway`                                                   | `/warehouse/inbound/putaway`                                                        |
| 12  | Stock adjustments and holds                               | §5.9, §10 Adjustments                  | P4 (P2–P4 has the ledger primitives)                                  | `inventory/adjustments`, `inventory/holds`                          | `/warehouse/inventory/adjustments`, `/warehouse/inventory/holds`                    |
| 13  | Stock movements and replenishment                         | §5.9, §5.3                             | P4                                                                    | `inventory/moves`, `inventory/replenishment`                        | `/warehouse/inventory/moves`, `/warehouse/inventory/replenishment`                  |
| 14  | Order allocation (reservations, ready-to-pick projection) | §4 Reservations, §7.1, §10 Reservation | **P2–P4** (reservation API), P7–P8 (ready list)                       | `inventory/reservations`, `outbound/ready`                          | `/warehouse/inventory/reservations`, `/warehouse/outbound/ready`                    |
| 15  | Wave management                                           | §7.2, §5.3 wave rules                  | P7–P8                                                                 | `outbound/waves`                                                    | `/warehouse/outbound/waves`                                                         |
| 16  | Picking and picklists                                     | §7.2–7.3                               | P7–P8                                                                 | `outbound/picklists`                                                | `/warehouse/outbound/picklists`                                                     |
| 17  | Packing and package verification                          | §7.4, §10 Pack                         | P7–P8                                                                 | `outbound/packing`                                                  | `/warehouse/outbound/pack`                                                          |
| 18  | Dispatch and manifest                                     | §7.5, §10 Manifest                     | P7–P8                                                                 | `outbound/dispatch`                                                 | `/warehouse/outbound/manifests`, `/warehouse/outbound/dispatch-log`                 |
| 19  | Returns and RTO                                           | §7.6, §10 Returns                      | P9                                                                    | `returns`                                                           | `/warehouse/returns/*`                                                              |
| 20  | Cycle counting                                            | §7.7, §10 Counts                       | P9                                                                    | `counts`                                                            | `/warehouse/counts/*`                                                               |
| 21  | Inter-warehouse transfers                                 | §7.8, §10 Transfers                    | P9                                                                    | `transfers`                                                         | `/warehouse/transfers/*`                                                            |
| 22  | Kitting and bundling                                      | §7.9, §10 Multi-box and bundles        | P9 (kitting), P7–P8 (pack-time bundles)                               | `kitting`                                                           | `/warehouse/kitting`                                                                |
| 23  | Inventory valuation (FIFO by batch)                       | §4 Valuation, §10 Valuation            | P2–P4 (cost layers on receipt), P10 (tie-out)                         | `valuation`                                                         | `/warehouse/reports/valuation`                                                      |
| 24  | Reports and analytics                                     | §15                                    | P2–P4 (dashboard), P10 (full)                                         | `reports`                                                           | `/warehouse`, `/warehouse/reports/*`                                                |
| 25  | Device and station management                             | §5.4, §8 Sign-in                       | P6                                                                    | `setup/stations`, `setup/devices`, `setup/printers`, `setup/scales` | `/warehouse/setup/stations`                                                         |
| 26  | Barcode scanning                                          | §8, §13                                | P6                                                                    | `catalog/barcode-resolver`, `lookup`                                | `/floor/*`, `/floor/lookup`                                                         |
| 27  | Offline floor operations                                  | §8 Offline design                      | P6                                                                    | `floor-sync`                                                        | `/floor/*`                                                                          |
| 28  | Role-based access control                                 | §2 Roles, §14                          | P2–P4 (catalogue + scopes), P6 (PIN/device), every milestone (guards) | `security`                                                          | `/warehouse/setup/users`                                                            |
| 29  | Audit logs                                                | §14 Audit events                       | P2–P4 (ledger + setup audit), every milestone                         | `audit`                                                             | `/warehouse/setup/audit`                                                            |
| 30  | Integrations and event processing                         | §11 interfaces, §12, §13               | P2–P4 (outbox + InventoryQuery/Command), P5–P10                       | `events`, `integrations/*`                                          | —                                                                                   |

Also required (spec items outside the 30 headings):

| Area                                                                                                     | Spec           | Phase                                                 |
| -------------------------------------------------------------------------------------------------------- | -------------- | ----------------------------------------------------- |
| Owned-but-not-controlled locations (marketplace FCs, dark stores, job workers): ledger + states, no bins | §1, §4         | P2–P4 (location kind), P9 (transfers to them)         |
| Reason codes, QC checklists, thresholds                                                                  | §5.5           | P2–P4 (reason codes + thresholds), P5 (QC checklists) |
| Put-away rules, pick strategies, wave rules, replenishment rules                                         | §5.3           | P5/P4/P7–P8                                           |
| Packaging and boxes (box presets with tare)                                                              | §3 Setup, §7.4 | P7–P8                                                 |
| Label templates (ZPL/PDF: bin, put-away, tote, courier, package 1 of N)                                  | §3 Setup, §13  | P2–P4 (bin labels), P5, P7–P8                         |
| Unpack and cancel                                                                                        | §10 Unpack     | P7–P8                                                 |
| Recall flow                                                                                              | §4, §16 #11    | P4                                                    |

---

## 5. Stock model and ledger

**Definition (§4).** Stock is a quantity of one SKU, in one batch, in one bin, in one state. Only a stock-ledger entry changes that quantity. Each entry carries a reason and a document, and the ledger is append-only. `inventory_items` is a materialised sum of the ledger, rebuilt from it in tests and checked every night.

### 5.1 Stock states (`inventory_items.state`)

| State        | Meaning                                                                                                                                                   | Sellable                | Entered by                                                    |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- | ------------------------------------------------------------- |
| `expected`   | On an open PO/ASN, not yet received. **Recommendation:** this lives in `inbound_expectation_lines`, not in the ledger. Nothing physical has happened yet. | No                      | Inbound expectation                                           |
| `received`   | Counted at the dock, not yet put away; sits in a receiving bin                                                                                            | No                      | GRN                                                           |
| `qc_hold`    | Awaiting quality check                                                                                                                                    | No                      | GRN with QC required                                          |
| `available`  | In a storage or pick bin, passed QC, not reserved                                                                                                         | **Yes** (only this one) | Put-away, count, return restock, transfer receipt             |
| `reserved`   | Allocated to an order line or transfer and pinned to a bin and batch; still in its bin (see D-15)                                                         | No                      | `InventoryCommand.reserve` (strict FEFO) or pick-list release |
| `picked`     | In a picker's tote                                                                                                                                        | No                      | Pick confirmation                                             |
| `packed`     | In a sealed package awaiting dispatch                                                                                                                     | No                      | Pack close                                                    |
| `dispatched` | Handed to a courier, or in transit between warehouses (location = in-transit)                                                                             | No                      | Manifest close or STN dispatch                                |
| `returned`   | Received back (customer return or RTO), awaiting grading ("returns pending")                                                                              | No                      | Return receipt                                                |
| `damaged`    | Graded damaged, QC failed, or found damaged in a count; in a quarantine/damaged bin                                                                       | No                      | QC, grading, adjustment                                       |
| `scrapped`   | Written off (terminal)                                                                                                                                    | No                      | Disposition with approval                                     |

The §1 capability list also names `quarantine` and `in_transit`. These are modelled as **zone kind `quarantine` plus holds**, and as **`dispatched` at the virtual in-transit location**. Holds remove stock from available without changing its state (§5.9).

### 5.2 Ledger reason codes (`stock_ledger.reason_code`)

`receipt`, `putaway`, `pick`, `pack`, `dispatch`, `return_receipt`, `grade`, `adjust_count`, `adjust_damage`, `adjust_found`, `transfer_out`, `transfer_in`, `kit_build`, `kit_break`, `scrap`. Proposed additions: `opening_balance` (D-11), `reserve`/`unreserve` (D-15), `unpack`, `move`, `replenish`, `qc_accept`, `qc_reject`. All additions need approval.

### 5.3 Document kinds (`stock_ledger.document_kind`)

`grn`, `picklist`, `package`, `manifest`, `count`, `adjustment`, `stn`, `return_receipt`, `kitting_order`. Proposed: `stock_import`, `move_task`, `replenishment_task`, `putaway_task`, `reservation`.

### 5.4 Formulae

- **Available for sale (location)** = Σ `available` in pickable bins at a sellable location − Σ active reservations **not pinned to a bin**. The OMS reads only this, through `InventoryQuery.available` / `GET /wms/inventory/available`. It never computes it from raw rows.
- **Valuation.** Every receipt creates a FIFO cost layer per SKU per location. Each outbound movement consumes the oldest layers first and stamps `unit_cost_paise` and `cost_layer_id` on the ledger row. The nightly tie-out compares Σ(qty_remaining × unit_cost) with the Books inventory balance and raises a task when they differ by more than ₹1 (100 paise).

### 5.5 Invariants (tests + nightly job)

1. `inventory_items` = ledger sum per (location, bin, sku, batch, state).
2. No negative quantity in any state.
3. Reservations ≤ available + picked per SKU and location.
4. Every packed quantity belongs to a package.
5. Every ledger row has a document.
6. Σ `cost_layers.qty_remaining` = on-hand per SKU and location.
7. `stock_ledger` and `floor_events` have no UPDATE or DELETE.

If the nightly rebuild finds a mismatch, it pages on-call (§14).

---

## 6. Data model (PostgreSQL, schema `wms`)

**Standard columns on every table** (Spec 0 §7, assumed): `id uuid pk default gen_random_uuid()`, `organisation_id uuid not null`, `created_at timestamptz`, `created_by uuid`, `updated_at timestamptz`, `updated_by uuid`, and `version int` on editable records (optimistic locking). Every operational table also has `location_id`, which scopes queries.

**Conventions:** snake_case; money as `bigint *_paise`; weights as `int *_g`; lengths as `int *_mm`; volumes as `bigint *_cm3`; enums as `text` with `CHECK` constraints (simpler TypeORM migrations than PG enums); arrays as `text[]`/`uuid[]`; flexible settings as `jsonb`.

### 6.1 Setup

| Table                                                                              | Columns                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Constraints / indexes                                                                                                                                  |
| ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `tenants` (local, D-06)                                                            | `id`, `code`, `name`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | One seeded row                                                                                                                                         |
| `locations` (local stand-in for Spec 0 masters)                                    | `code`, `name`, `kind` (`warehouse`, `owned_not_controlled`, `in_transit`), `sub_kind` (`marketplace_fc`, `dark_store`, `job_worker`)?, `address jsonb`, `gstin`, `state_code`, `pincode`, `timezone`, `is_sellable`, `is_default_ship_from`, `status` (`active`, `closed`)                                                                                                                                                                                                                                                                 | unique (`organisation_id`, `code`)                                                                                                                     |
| `warehouse_profiles`                                                               | `location_id` (pk/fk), `operating_hours jsonb`, `holidays date[]`, `courier_cutoffs jsonb` (cached from OMS), `receiving_bin_id`, `qc_policy` (`none`, `by_item_class`, `all`), `putaway_strategy_id`, `pick_strategy_id`, `count_policy jsonb`, `weight_tolerance_pct numeric(5,2)`, `photo_required bool default true`, `manual_qty_threshold int`, `adjustment_approval_paise bigint`, `adjustment_owner_approval_paise bigint`, `count_variance_pct numeric(5,2)`, `reservation_expiry_hours int`, `strict_fefo bool`, `settings jsonb` | One per warehouse location                                                                                                                             |
| `zones`                                                                            | `location_id`, `code`, `name`, `kind` (`receiving`, `qc`, `bulk`, `pick`, `packing`, `staging`, `returns`, `quarantine`, `damaged`), `temperature_class` (`ambient`, `cool`, `cold`, `frozen`), `pick_sequence_start int`, `is_sellable_zone bool`, `status`                                                                                                                                                                                                                                                                                | unique (`location_id`, `code`)                                                                                                                         |
| `bin_types`                                                                        | `code`, `name`, `kind` (`pallet`, `shelf`, `carton_flow`, `tote_slot`, `floor`), `length_mm`, `width_mm`, `height_mm`, `default_capacity_units`, `default_capacity_volume_cm3`, `default_capacity_weight_g`, `capacity_measure` (`units`, `volume`, `weight`)                                                                                                                                                                                                                                                                               | unique (`organisation_id`, `code`)                                                                                                                     |
| `bins`                                                                             | `location_id`, `zone_id`, `code` (human + barcode, e.g. `A-01-01-A-1`), `barcode`, `aisle`, `rack`, `shelf`, `position`, `bin_type_id`, `pick_sequence int`, `capacity_units`, `capacity_volume_cm3`, `capacity_weight_g`, `temperature_class`, `allowed_item_classes text[]`, `is_pickable`, `is_receivable`, `mixed_sku_allowed`, `mixed_batch_allowed`, `status` (`active`, `blocked`, `full`), `block_reason`, `over_capacity bool`, `fixed_sku_id?`, `last_counted_at`                                                                 | unique (`location_id`, `code`); unique (`location_id`, `barcode`); index (`location_id`, `pick_sequence`); index (`zone_id`, `aisle`, `rack`, `shelf`) |
| `reason_codes`                                                                     | `kind` (`adjustment`, `damage`, `short_pick`, `override`, `return_grade`, `hold`, `block`, `close_short`, `return_to_oms`), `code`, `label`, `requires_photo`, `requires_approval`, `is_active`                                                                                                                                                                                                                                                                                                                                             | unique (`organisation_id`, `kind`, `code`)                                                                                                             |
| `qc_checklists` (P5)                                                               | `item_class`, `name`, `steps jsonb` (step, type pass/fail/measure, photo_required, min/max)                                                                                                                                                                                                                                                                                                                                                                                                                                                 |                                                                                                                                                        |
| `putaway_rules`, `pick_strategies`, `wave_rules`, `replenishment_rules` (P5–P7–P8) | `location_id`, `name`, `priority`, `conditions jsonb`, `outcome jsonb`, `is_active`, `version`                                                                                                                                                                                                                                                                                                                                                                                                                                              | index (`location_id`, `priority`)                                                                                                                      |
| `box_presets` (P7–P8)                                                              | `location_id?`, `code`, `name`, `length_mm`, `width_mm`, `height_mm`, `tare_g`, `max_weight_g`, `is_active`                                                                                                                                                                                                                                                                                                                                                                                                                                 |                                                                                                                                                        |
| `label_templates` (P2–P4 bin labels, later others)                                 | `kind` (`bin`, `putaway`, `tote`, `package`, `courier`), `name`, `format` (`zpl`, `pdf`), `body text`, `variables text[]`, `is_default`                                                                                                                                                                                                                                                                                                                                                                                                     |                                                                                                                                                        |
| `stations` (P6)                                                                    | `location_id`, `code`, `kind` (`packing`, `receiving`), `zone_id`, `printer_id`, `document_printer_id`, `scale_id`, `camera_mode` (`device`, `usb_webcam`), `box_set jsonb`, `status`, `last_activity_at`, `last_print_failure_at`                                                                                                                                                                                                                                                                                                          |                                                                                                                                                        |
| `floor_devices` (P6)                                                               | `location_id`, `label`, `device_token_hash`, `token_rotated_at`, `os`, `model`, `app_version`, `battery_pct`, `pending_events`, `last_seen_at`, `last_sync_at`, `trusted`, `revoked_at`, `is_certified`                                                                                                                                                                                                                                                                                                                                     |                                                                                                                                                        |
| `printers`, `scales` (P6)                                                          | `location_id`, `name`, `model`, `kind` (printer: `thermal_4x6_zpl`, `laser_a4`), `connection` (`browser`, `print_agent`, `web_serial`, `web_bluetooth`, `manual`), `address`, `protocol`, `unit`, `tolerance_g`, `status`                                                                                                                                                                                                                                                                                                                   |                                                                                                                                                        |
| `user_location_scopes` (D-05)                                                      | `user_id` (auth-service id), `employee_code`, `display_name`, `role_code`, `location_id`, `approval_limit_paise`, `pin_hash` (P6), `pin_failed_count`, `locked_until`                                                                                                                                                                                                                                                                                                                                                                       | unique (`user_id`, `location_id`, `role_code`)                                                                                                         |

### 6.2 Catalogue read-model (D-04)

| Table               | Columns                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Notes                                                                           |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `skus`              | `code`, `name`, `category`, `sub_category`, `brand`, `item_class` (`general`, `fragile`, `liquid`, `cosmetic`, `food`, `supplement`, `electronics`, `apparel`), `uom` (`each`), `weight_g`, `weight_needs_review`, `length_mm`, `width_mm`, `height_mm`, `mrp_paise`, `standard_cost_paise`, `hsn_code`, `image_url`, `is_batch_tracked`, `is_expiry_tracked`, `is_serial_captured`, `min_shelf_life_days`, `is_bundle`, `abc_class`, `status`, `source_version` | unique (`organisation_id`, `code`). Later refreshed from `masters.sku.updated`. |
| `sku_barcodes`      | `sku_id`, `barcode`, `kind` (`unit`, `inner`, `case`, `gtin`), `qty_per int`                                                                                                                                                                                                                                                                                                                                                                                     | unique (`organisation_id`, `barcode`)                                           |
| `bundle_components` | `bundle_sku_id`, `component_sku_id`, `qty`                                                                                                                                                                                                                                                                                                                                                                                                                       |                                                                                 |

### 6.3 Inventory core (Phase 1)

| Table                                | Columns                                                                                                                                                                                                                                                                                                                                     | Constraints / notes                                                                                                                                                                                                                                                                                                                                                                         |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `batches`                            | `sku_id`, `batch_no`, `manufactured_on`, `expires_on`, `received_on`, `supplier_party_id`, `unit_cost_paise` (landed), `status` (`active`, `expired`, `recalled`, `blocked`), `source_kind` (`grn`, `return`, `kit`, `opening`), `source_grn_id`                                                                                            | unique (`organisation_id`, `sku_id`, `batch_no`); index (`sku_id`, `expires_on`); CHECK `expires_on >= manufactured_on`                                                                                                                                                                                                                                                                     |
| `stock_ledger`                       | `id`, `location_id`, `sku_id`, `batch_id`, `from_bin_id`, `to_bin_id`, `from_state`, `to_state`, `qty numeric(14,3) > 0`, `uom`, `reason_code`, `document_kind`, `document_id`, `document_line_id`, `unit_cost_paise`, `cost_layer_id`, `actor_user_id`, `device_id`, `station_id`, `occurred_at`, `recorded_at`, `client_event_id`, `note` | **Append-only:** `REVOKE UPDATE, DELETE`, plus a trigger that raises on UPDATE/DELETE. `PARTITION BY RANGE (recorded_at)` monthly; PK (`id`, `recorded_at`); indexes (`location_id`, `sku_id`, `recorded_at`), (`document_kind`, `document_id`), (`batch_id`), (`from_bin_id`), (`to_bin_id`). CHECK: at least one of from_state/to_state is set. Idempotency in `idempotency_keys` (D-13). |
| `idempotency_keys`                   | `client_event_id text pk`, `scope`, `result jsonb`, `created_at`                                                                                                                                                                                                                                                                            | Written in the same transaction as the ledger rows                                                                                                                                                                                                                                                                                                                                          |
| `inventory_items`                    | `location_id`, `bin_id` (null for owned-not-controlled), `sku_id`, `batch_id`, `state`, `qty numeric(14,3) CHECK (qty >= 0)`, `uom`, `last_movement_at`                                                                                                                                                                                     | unique (`location_id`, `bin_id`, `sku_id`, `batch_id`, `state`) with `NULLS NOT DISTINCT` (PG 15+; compose uses PG 16)                                                                                                                                                                                                                                                                      |
| `stock_summary`                      | `location_id`, `sku_id`, `available_qty`, `reserved_unpinned_qty`, `qc_hold_qty`, `damaged_qty`, `returned_qty`, `in_transit_qty`, `on_hand_qty`, `updated_at`                                                                                                                                                                              | PK (`location_id`, `sku_id`); the row locked by `SELECT … FOR UPDATE` in `reserve()` (§10 Reservation)                                                                                                                                                                                                                                                                                      |
| `cost_layers`                        | `location_id`, `sku_id`, `batch_id`, `source_kind`, `source_id`, `received_at`, `qty_in`, `qty_remaining CHECK (>= 0)`, `unit_cost_paise`                                                                                                                                                                                                   | index (`location_id`, `sku_id`, `received_at`) for FIFO consumption                                                                                                                                                                                                                                                                                                                         |
| `reservations`                       | `location_id`, `sku_id`, `batch_id?`, `bin_id?`, `qty`, `picked_qty`, `owner_kind` (`order_line`, `transfer_line`, `kitting`), `owner_id`, `status` (`active`, `picked`, `released`, `expired`, `consumed`), `expires_at`, `created_by`                                                                                                     | index (`owner_kind`, `owner_id`); partial index on `status='active'`                                                                                                                                                                                                                                                                                                                        |
| `holds`                              | `location_id`, `scope_kind` (`bin`, `batch`, `sku`, `item`), `scope_id`, `reason_code`, `note`, `placed_by`, `placed_at`, `released_by`, `released_at`, `release_reason`                                                                                                                                                                    | Partial index on active holds                                                                                                                                                                                                                                                                                                                                                               |
| `approvals` (local, Spec 0 stand-in) | `subject_kind`, `subject_id`, `required_permission`, `amount_paise`, `status` (`pending`, `approved`, `rejected`), `requested_by`, `decided_by`, `decided_at`, `note`                                                                                                                                                                       |                                                                                                                                                                                                                                                                                                                                                                                             |
| `outbox_events`                      | `event_id uuid`, `event_type`, `aggregate_kind`, `aggregate_id`, `payload jsonb`, `occurred_at`, `published_at`, `attempts`, `last_error`                                                                                                                                                                                                   | Written in the posting transaction; drained to Bull                                                                                                                                                                                                                                                                                                                                         |
| `audit_entries`                      | `action`, `subject_kind`, `subject_id`, `actor_user_id`, `supervisor_user_id?`, `device_id?`, `before jsonb`, `after jsonb`, `reason`, `occurred_at`                                                                                                                                                                                        | Append-only                                                                                                                                                                                                                                                                                                                                                                                 |

### 6.4 Later milestones (from §9)

| Table                                                 | Columns (spec)                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Phase                              |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------- |
| `inbound_expectations` / `inbound_expectation_lines`  | `kind` (`po`, `asn`, `transfer`, `return`, `blind`), `reference_no`, `source_kind`, `source_id`, `vendor_party_id`, `expected_on`, `appointment_at`, `dock`, `status` (`expected`, `partially_received`, `received`, `closed`, `overdue`), `notes` / lines (`sku_id`, `expected_qty`, `received_qty`, `unit_cost_paise`, `batch_required`)                                                                                                                                                 | P5                                 |
| `grns`                                                | `grn_no`, `expectation_id?`, `kind`, `vendor_party_id`, `vehicle_no`, `docket_no`, `received_by`, `started_at`, `completed_at`, `status` (`open`, `counting`, `qc_pending`, `qc_done`, `putaway_pending`, `posted`, `cancelled`), `qc_required`, `posted_at`, `posted_by`, `notes`                                                                                                                                                                                                         | P5                                 |
| `grn_lines`                                           | `grn_id`, `sku_id`, `expected_qty`, `received_qty`, `accepted_qty`, `rejected_qty`, `batch_id`, `expires_on`, `unit_weight_g`, `damage_photo_ids uuid[]`, `qc_required`, `qc_status`, `putaway_status`, `unit_cost_paise`, `receiving_bin_id`, `serials text[]`, `notes`                                                                                                                                                                                                                   | P5                                 |
| `qc_checks`                                           | `grn_line_id?`, `return_item_id?`, `checklist_id`, `results jsonb`, `sample_size`, `outcome`, `accepted_qty`, `rejected_qty`, `reason_code`, `checked_by`, `checked_at`                                                                                                                                                                                                                                                                                                                    | P5                                 |
| `putaway_tasks` / `putaway_task_lines`                | `grn_line_id`, `label_no`, `sku_id`, `batch_id`, `qty`, `from_bin_id`, `suggested_bin_id`, `rule_id`, `assigned_to`, `status` (`open`, `in_progress`, `done`, `exception`), `started_at`, `completed_at` / (`to_bin_id`, `qty`, `override_reason`)                                                                                                                                                                                                                                         | P5                                 |
| `move_tasks`, `replenishment_tasks` (implied by §5.9) | `from_bin_id`, `to_bin_id`, `sku_id`, `batch_id`, `qty`, `source` (`manual`, `min_max`, `wave_shortfall`), `assigned_to`, `status`                                                                                                                                                                                                                                                                                                                                                         | P4                                 |
| `adjustments` / `adjustment_lines`                    | `adjustment_no`, `kind` (`count`, `damage`, `found`, `scrap`, `correction`), `reason_code`, `status` (`draft`, `pending_approval`, `approved`, `posted`, `rejected`), `total_value_paise`, `approval_id`, `posted_at` / (`sku_id`, `bin_id`, `batch_id`, `qty_delta`, `unit_cost_paise`, `photo_file_ids`, `note`)                                                                                                                                                                         | P4                                 |
| `outbound_orders`                                     | `order_id` (OMS), `channel_id`, `courier_account_id`, `cutoff_at`, `priority`, `ship_by`, `status` (`ready`, `waved`, `picking`, `picked`, `packing`, `packed`, `dispatched`, `returned_to_oms`), `wave_id`, `lines jsonb` (snapshot)                                                                                                                                                                                                                                                      | P7–P8                              |
| `waves`                                               | `wave_no`, `kind` (`single`, `batch`, `cluster`, `transfer`), `rule_id`, `status` (`draft`, `released`, `picking`, `picked`, `packing`, `complete`, `cancelled`), `order_count`, `line_count`, `unit_count`, `created_by`, `released_at`, `completed_at`                                                                                                                                                                                                                                   | P7–P8                              |
| `picklists` / `picklist_lines`                        | `wave_id`, `picklist_no`, `kind`, `assigned_to`, `tote_ids text[]`, `status`, `started_at`, `completed_at`, `bin_visits`, `duration_s` / (`sequence`, `order_id`, `order_line_id`, `sku_id`, `bin_id`, `batch_id`, `qty_to_pick`, `qty_picked`, `tote_slot`, `status`, `short_reason`, `picked_at`, `picked_by`)                                                                                                                                                                           | P7–P8                              |
| `totes`                                               | `code`, `status`, `current_picklist_id?`, `current_order_id?`                                                                                                                                                                                                                                                                                                                                                                                                                              | P7–P8                              |
| `packages` / `package_items`                          | `order_id`, `shipment_id`, `package_no`, `station_id`, `packed_by`, `box_preset_id`, `length_mm`, `width_mm`, `height_mm`, `weight_g`, `weight_source` (`scale`, `manual`), `expected_weight_min_g`, `expected_weight_max_g`, `weight_override_by`, `weight_override_reason`, `photo_file_ids uuid[]`, `label_file_id`, `status` (`open`, `closed`, `manifested`, `dispatched`, `unpacked`), `closed_at`, `manifest_id` / (`order_line_id`, `sku_id`, `batch_id`, `qty`, `serials text[]`) | P7–P8                              |
| `manifest_scans`, `dispatch_signatures`               | `manifest_id` (OMS), `package_id`, `awb`, `scanned_by`, `scanned_at`, `device_id` / `manifest_id`, `signature_file_id`, `courier_rep_name`, `signed_at`                                                                                                                                                                                                                                                                                                                                    | P7–P8                              |
| `return_receipts` / `return_receipt_items`            | `source_kind` (`return`, `rto`, `unexpected`), `oms_return_id?`, `oms_shipment_id?`, `awb`, `order_id?`, `received_by`, `received_at`, `status` / (`order_line_id?`, `sku_id`, `qty`, `grade` A–E, `reason_code`, `photo_file_ids`, `disposition`, `to_bin_id`, `batch_id`)                                                                                                                                                                                                                | P9                                 |
| `count_plans`, `count_tasks`, `count_lines`           | `name`, `scope jsonb`, `schedule jsonb`, `blind`, `tolerance_pct`, `status` / `plan_id`, `bin_id`, `assigned_to`, `status`, `started_at`, `submitted_at`, `recount_of?` / (`sku_id`, `batch_id`, `expected_qty`, `counted_qty`, `variance_qty`, `variance_value_paise`, `status`, `approved_by`, `adjustment_id`)                                                                                                                                                                          | P9                                 |
| `transfers` / `transfer_lines`                        | `stn_no`, `from_location_id`, `to_location_id`, `status` (`draft`, `approved`, `picking`, `dispatched`, `in_transit`, `received`, `closed`, `disputed`), `challan_no`, `challan_file_id`, `eway_bill_no`, `vehicle_no`, `dispatched_at`, `received_at`, `approval_id` / (`sku_id`, `batch_id`, `qty`, `dispatched_qty`, `received_qty`, `unit_cost_paise`)                                                                                                                                 | P9                                 |
| `kitting_orders` / `kitting_lines`                    | `kind` (`build`, `break`), `bundle_sku_id`, `qty`, `output_bin_id`, `output_batch_id`, `labour_cost_paise`, `status` / (`component_sku_id`, `batch_id`, `from_bin_id`, `qty`)                                                                                                                                                                                                                                                                                                              | P9                                 |
| `floor_events`                                        | `client_event_id`, `device_id`, `user_id`, `task_id`, `kind`, `payload jsonb`, `occurred_at`, `received_at`, `result` (`applied`, `duplicate`, `rejected`), `error`                                                                                                                                                                                                                                                                                                                        | P6. Append-only; 1-year retention. |
| `files`                                               | `kind` (`photo`, `label`, `signature`, `document`), `storage_key`, `content_type`, `size_bytes`, `sha256`, `owner_kind`, `owner_id`                                                                                                                                                                                                                                                                                                                                                        | P5 (D-10)                          |
| `valuation_snapshots`                                 | `as_of`, `sku_id`, `qty`, `value_paise`, `books_balance_paise`, `difference_paise`                                                                                                                                                                                                                                                                                                                                                                                                         | P10                                |

### 6.5 Migrations plan

- TypeORM migrations in `app/backend/warehouse-management-service/src/database/migrations/`, timestamp-named, each reversible (`up`/`down`), with `synchronize: false`.
- Partitions, triggers, grants and `NULLS NOT DISTINCT` are written as raw SQL inside migrations.
- A monthly partition-creation job (cron-scheduler) creates the next 3 months ahead. A default partition catches strays.
- Order for Phase 1: `0001-create-schema-wms-and-tenant` → `0002-locations-profiles` → `0003-zones-bin-types-bins` → `0004-catalog-read-model` → `0005-batches` → `0006-ledger-partitioned-append-only` → `0007-inventory-items-stock-summary` → `0008-cost-layers` → `0009-reservations-holds` → `0010-reason-codes-approvals-audit-outbox` → `0011-user-location-scopes` → `0012-label-templates`.

---

## 7. Business rules and validations

### 7.1 Setup (P2–P4)

- Location `code` is unique per tenant. A warehouse can't be closed (`is_sellable=false` → `status=closed`) while it holds `picked` or `packed` stock or open tasks; closing only stops new allocation.
- Only one location per tenant can be `is_default_ship_from`. Setting it on one clears it on the others, inside a transaction.
- **Clone configuration** copies the profile, zones, bin types, rules, reason codes and thresholds, but never stock or bins with stock.
- Zone `code` is unique per location. A zone with bins can't be deleted, only deactivated.
- Bin `code` and `barcode` are unique per location. The barcode defaults to the code. Allowed characters are `A-Z 0-9 -`, max 32 (Code 128-safe).
- **Bulk create pattern (§5.2).** Input is zone, aisles from..to, racks from..to, shelves A..Z range, and bins from..to. The code format is `{zone}-{aisle:02}-{rack:02}-{shelf}-{bin}`, e.g. `A-01-01-A-1`.
  - Sequence is auto-assigned in a **serpentine walk**: ascending racks on odd aisles, descending on even aisles. Bins within a shelf go ascending, and the sequence starts at `zone.pick_sequence_start`.
  - Hard cap is 10,000 bins per request. The request is all-or-nothing.
  - The response reports `created`, `skipped_existing` and `conflicts`.
  - A `dry_run` flag returns a preview of codes and count.
- **Import from Excel/CSV.** Validate every row before writing anything, and return row-level errors.
- **Block/unblock** needs a reason code. A blocked bin is excluded from put-away suggestions and pick allocation, and its stock stays in its state but is unavailable to pick.
- **Capacity (§10).** A bin's capacity is units, volume or weight, whichever its bin type measures.
  - Utilisation = Σ (qty × unit metric) over states `received`, `qc_hold`, `available`, `reserved`, `returned` and `damaged` in the bin ÷ capacity.
  - Put-away suggestions skip full bins.
  - A forced put-away past capacity needs a reason and sets `over_capacity=true`.
  - `status=full` is set automatically at ≥ 100% and cleared below.
  - Mixed-SKU and mixed-batch are enforced on every ledger posting **into** a bin unless the bin allows them.
- Temperature class and `allowed_item_classes` are enforced on put-away and moves (warn in Phase 1 UI, block in API).

### 7.2 Ledger and positions (P2–P4)

- Each ledger posting is one DB transaction:
  1. Validate.
  2. Lock the affected `inventory_items` and `stock_summary` rows (in a deterministic order to avoid deadlocks).
  3. Insert the ledger rows.
  4. Upsert positions; `CHECK qty >= 0` rejects overdraws.
  5. Update the summary.
  6. Consume or create cost layers.
  7. Write the idempotency key and outbox event.
- `qty > 0` always; direction comes from the from/to fields.
- A `from_*` pair without a `to_*` pair is an exit (scrap). A `to_*` pair without a `from_*` pair is an entry (receipt, found, opening_balance).
- Batch-tracked SKUs require `batch_id` on every row. Expiry-tracked SKUs require the batch to have `expires_on`.
- A posting can't target a blocked bin, a bin at a different location, or a non-receivable bin (for receipts).
- `occurred_at` is client time and `recorded_at` is server time. Offline events keep their original `occurred_at`.
- The ledger is never corrected by editing. Mistakes are reversed with a compensating posting (`correction` adjustment).

### 7.3 Batches, expiry, FIFO/FEFO (P2–P4 data, P7–P8 allocation)

- A SKU flagged `is_batch_tracked` requires a batch on every receipt. `is_expiry_tracked` requires an expiry date and enables FEFO and expiry blocks.
- Batch number is unique per SKU. Expiry must be ≥ manufactured date and in the future on receipt, unless a supervisor overrides.
- **FEFO:** earliest `expires_on`, then lowest `pick_sequence`. **FIFO:** earliest `received_on`, then pick faces before bulk, then lowest `pick_sequence`.
- A batch within `min_shelf_life_days` of expiry (per SKU, or per channel from OMS settings) isn't allocated to that channel.
- A nightly job blocks expired and recalled batches from picking, moves them to quarantine, and creates an adjustment draft. A recalled batch is blocked everywhere, including in-transit and owned-not-controlled locations.
- Expiry buckets: expired; 0–30; 31–60; 61–90; 90+ days.

### 7.4 Reservations (P2–P4)

- `reserve(ownerKind, ownerId, sku, location, qty)` is atomic. It does `SELECT … FOR UPDATE` on `stock_summary`, fails with 409 `INSUFFICIENT_AVAILABLE` if available is short, and is idempotent per (owner_kind, owner_id, sku).
- Strict FEFO pins batch and bin at reservation and moves the ledger `available → reserved`. Otherwise FEFO is applied at pick-list release.
- Reservations for pending-confirmation orders expire after N hours (`reservation_expiry_hours`) and are released with `wms.stock.released`.
- A reservation is consumed by pick confirmation and closed at pack. A short pick releases the short quantity.

### 7.5 Holds and adjustments (P4)

- A hold on a bin, batch, SKU or item removes stock from available **immediately** and triggers a `wms.stock.changed` channel push. Release needs a reason. Held stock keeps its state.
- Adjustments: a draft holds lines (SKU, bin, batch, ±qty, reason, note, photo).
  - Value = |qty| × FIFO cost.
  - Negative above the threshold needs a Manager; above the higher threshold it needs the Owner.
  - Positive (found) above the threshold needs a Manager.
  - Posting writes ledger rows and publishes `wms.stock.adjusted`.
- Moves and replenishment are covered in §4 areas 13 and the §5.3 rules: min/max per pick face; below min creates a task from bulk; wave shortfalls create tasks too.

### 7.6 Inbound, QC, put-away (P5)

- A GRN can't post with a line missing batch or expiry when the SKU requires them.
- Excess over the PO beyond tolerance needs Manager approval.
- A GRN against a closed PO is blind by definition and gets flagged.
- Barcodes for inner and case units multiply by `qty_per`.
- When a SKU has no weight on file, a sample weigh writes `weight_g` and sets `weight_needs_review`.
- Rejected QC quantity goes to `damaged` or to vendor-return staging. A QC fail can hold the whole batch.
- Put-away rules are evaluated in priority order.
  - Conditions: item class, category, SKU, batch-tracked, expiry within N days, qty received, vendor.
  - Targets: fixed bin for the SKU; same bin as existing stock; zone by category; nearest empty bin to receiving in walk order; bulk zone if qty exceeds pick-face capacity, else pick face.
  - An override needs a reason (`bin_full`, `damaged`, `wrong_zone`) and moves to the next suggestion. A put-away can be split across bins.
- **Stock becomes sellable only at put-away completion.** Received-but-not-put-away for more than N hours raises a dashboard alert.
- Transfer receipts use the same GRN flow. Variance creates a transfer discrepancy for both managers.

### 7.7 Outbound (P7–P8)

- **Ready list.** Built from `oms.order.allocated`. "Return to OMS" needs a reason and releases the reservation.
- **Wave rules.**
  - Cut-off window: all orders for a courier whose cut-off is within N hours.
  - Caps on max orders and lines per wave.
  - Single-line and multi-line orders are separated.
  - Channel or priority grouping, and cluster size (orders per cart).
- **Pick list modes.** Single-order (one tote), batch (one SKU across many single-line orders, sorted at packing) and cluster (N orders, one tote slot each).
- **Pick path.** Lines are ordered by zone, then `pick_sequence`. Cluster picks interleave orders by bin. The app never shows two bins at once.
- **Scan validation.**
  - A wrong bin blocks.
  - A wrong SKU blocks.
  - A wrong batch blocks under strict FEFO and warns otherwise.
  - Typed quantity above the threshold needs a supervisor PIN.
- **Short pick.** A reason is required. The app offers the same SKU and batch in the nearest other pickable bin. If none, it records the short, publishes `wms.picklist.short_pick`, creates a count task on the bin and releases the short reservation. OMS then decides split, hold or cancel.
- **Pack verification.**
  - Every unit is scanned. Unit, inner and case barcodes are multiplied.
  - Bundles need every component scanned.
  - A wrong item blocks with a loud error.
  - The batch must match the picked batch when the SKU is batch-tracked.
- **Expected weight.**
  - Expected = Σ(SKU `weight_g` × qty) + box tare. Tolerance = max(`weight_tolerance_pct` × expected, 20 g).
  - Outside tolerance, printing is blocked until a supervisor PIN and reason are given.
  - After 3 overrides on the same SKU, its weights are flagged for review.
- **Photo after sealing** is required by default. The label prints only after the photo is stored locally.
- **Multi-box.** N packages, each with its own weight, photo and "1 of N" label.
- **Manifest.**
  - A package scans only onto the open manifest of its shipment's courier at its location; a wrong courier is refused.
  - Close requires all packed packages scanned, or a supervisor accepting the exceptions list.
  - Packed but not dispatched within 24 h is an exception.
  - Dispatch makes the package read-only.
- **Unpack.** An OMS cancel after packing creates an unpack task; items return to a returns-to-stock or original bin. A manifested package can't be unpacked (it becomes an RTO).

### 7.8 Returns, counts, transfers, kitting (P9)

- **Grades and dispositions** (from settings):

  | Grade | Meaning             | Disposition                                    |
  | ----- | ------------------- | ---------------------------------------------- |
  | A     | Restock as new      | `available` in the returns zone, then put-away |
  | B     | Refurbish / repack  | Refurbish bin                                  |
  | C     | Damaged             | `damaged`                                      |
  | D     | Missing             | Claim                                          |
  | E     | Wrong item returned | Quarantine                                     |
  - Photos are mandatory for B–E. (§10 says C and D; §7.6 says B to E. Use the stricter B–E.)
  - Unexpected returns go to quarantine as a desk exception.
  - Restocked units keep their original batch when known; otherwise a new batch dated today with `source = return`.
  - Restocked units re-enter at their original cost.

- **Counts.**
  - Blind counts hide expected quantities.
  - Variance above tolerance triggers a recount by a different user.
  - Approval thresholds are set per role by value. Approved variances post `adjust_count` and update `last_counted_at`.
  - Bins are locked for picking during an active count, or reconciled with moves, per setting.
  - Accuracy = bins with zero variance ÷ bins counted.
  - Offline counts are evaluated as of their `occurred_at`.
- **Transfers.**
  - Stock leaves the source at dispatch (`dispatched` at in-transit, owned by the source).
  - Approval is needed above the value threshold.
  - In transit beyond expected days + 3 raises an alert.
  - Discrepancies are resolved by an adjustment at the source (lost in transit) or a found at the destination, with approval.
  - Inter-entity moves are B2B orders, not transfers.
- **Kitting.** Build consumes components FEFO and outputs a new batch whose expiry is the earliest component expiry. Cost = Σ component FIFO costs + labour per kit. Break reverses it.

### 7.9 Floor (P6)

- Device registration uses a QR code. Device tokens rotate every 90 days and can be revoked.
- PIN is 4–6 digits; 5 failures lock the account.
- The session lasts a shift (8 h) and idle-locks after 10 min.
- A supervisor override is a separate short-lived token, logged as the supervisor's action.
- After 4 h without sync, the app blocks new tasks. The outbox is cleared only by a successful sync.
- **Conflict rules (§8):**
  - An offline pick is accepted if the ledger still holds the quantity; otherwise it becomes a short pick with reason `conflict`.
  - A put-away into a now-full bin is accepted with a warning.
  - An offline count is accepted as of `occurred_at`.
  - When two devices claim the same task, the first server-accepted claim wins.

---

## 8. API catalogue

All routes are under `/wms/...` with no version prefix (D-14) and require a location scope: `location_id` is a filter on lists and a field on creates. Errors use the repo's standard exception shape: `{ statusCode, serverName, timestamp, path, exceptionMessage }`. Validation uses `class-validator` DTOs.

**Proposed list convention** (Spec 0 §6 isn't available): `?page=1&page_size=25&sort=field:asc&q=…`, returning `{ data: [], meta: { page, page_size, total } }`. The ledger uses keyset pagination (`?cursor=`).

**Paths marked † are inferred.** The PDF's Setup API table (p. 29) lists `GET POST` rows with no path for rules, stations, printers/scales and reason codes.

### 8.1 Setup

| Method & path                                                                                                                                         | Purpose                                                 | Phase    |
| ----------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- | -------- |
| `GET /wms/warehouses`, `GET/PATCH /wms/warehouses/{locationId}`                                                                                       | Warehouse profiles                                      | P2–P4    |
| `POST /wms/warehouses` †                                                                                                                              | Create a location + profile (masters stand-in)          | P2–P4    |
| `POST /wms/warehouses/{id}/open`, `/close`, `/default-ship-from`, `/clone` †                                                                          | Actions from §5.1                                       | P2–P4    |
| `GET/POST /wms/zones`, `PATCH /wms/zones/{id}`                                                                                                        | Zones                                                   | P2–P4    |
| `GET/POST /wms/bin-types`, `PATCH /wms/bin-types/{id}` †                                                                                              | Bin types                                               | P2–P4    |
| `GET/POST /wms/bins`, `GET/PATCH /wms/bins/{id}`, `POST /wms/bins/bulk-create`, `POST /wms/bins/import`, `POST /wms/bins/{id}/block` (+ `/unblock` †) | Bins                                                    | P2–P4    |
| `GET /wms/bins/tree?location_id=` †                                                                                                                   | Zone → aisle → rack → shelf → bin tree with utilisation | P2–P4    |
| `POST /wms/bins/labels` †                                                                                                                             | Bulk bin-label PDF/ZPL                                  | P2–P4    |
| `GET/POST /wms/reason-codes`, `PATCH /wms/reason-codes/{id}` †                                                                                        | Reason codes                                            | P2–P4    |
| `GET/PATCH /wms/thresholds?location_id=` † (stored in `warehouse_profiles`)                                                                           | Thresholds                                              | P2–P4    |
| `GET/POST /wms/rules/putaway`, `/rules/pick`, `/rules/wave`, `/rules/replenishment` †                                                                 | Rules                                                   | P5–P7–P8 |
| `GET/POST /wms/qc-checklists` †                                                                                                                       | QC checklists                                           | P5       |
| `GET/POST /wms/box-presets` †                                                                                                                         | Packaging                                               | P7–P8    |
| `GET/POST /wms/label-templates`, `POST /wms/label-templates/{id}/preview` †                                                                           | Label templates                                         | P2–P4/P5 |
| `GET/POST /wms/stations`, `PATCH /wms/stations/{id}` †                                                                                                | Stations                                                | P6       |
| `GET/POST /wms/devices`, `POST /wms/devices/{id}/revoke`, `GET /wms/devices/{id}/status`, `POST /wms/devices/register` (QR bootstrap)                 | Devices                                                 | P6       |
| `GET/POST /wms/printers`, `/wms/scales`, `POST …/{id}/test` †                                                                                         | Printers and scales                                     | P6       |

### 8.2 Inventory

| Method & path                                                                                                             | Purpose                                 | Phase                           |
| ------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- | ------------------------------- |
| `GET /wms/inventory` (by SKU), `GET /wms/inventory/bins`, `GET /wms/inventory/batches`, `GET /wms/inventory/skus/{skuId}` | Positions                               | P2–P4                           |
| `GET /wms/inventory/available?sku_id=&location_id=`                                                                       | Available-for-sale (p95 < 50 ms)        | P2–P4                           |
| `GET /wms/ledger` (+ `/export`)                                                                                           | Ledger with filters on all fields       | P2–P4                           |
| `GET/POST /wms/reservations`, `POST /wms/reservations/{id}/release`                                                       | Reservations                            | P2–P4                           |
| `GET /wms/batches`, `PATCH /wms/batches/{id}` (block, recall, unblock)                                                    | Batches                                 | P2–P4 (read), P4 (block/recall) |
| `POST /wms/stock/opening-balance` † (seed/go-live, D-11)                                                                  | Opening stock import through the ledger | P2–P4                           |
| `GET /wms/dashboard/summary?location_id=` †                                                                               | Dashboard KPIs                          | P2–P4                           |
| `GET/POST /wms/holds`, `POST /wms/holds/{id}/release`                                                                     | Holds                                   | P4                              |
| `GET/POST /wms/adjustments`, `GET /wms/adjustments/{id}`, `POST /wms/adjustments/{id}/submit` (+ `/approve`, `/reject` †) | Adjustments                             | P4                              |
| `GET/POST /wms/moves`, `POST /wms/moves/{id}/execute`                                                                     | Moves                                   | P4                              |
| `GET /wms/replenishment`, `POST /wms/replenishment/generate`                                                              | Replenishment                           | P4                              |
| `GET /wms/valuation?as_of=`, `GET /wms/valuation/tie-out`                                                                 | Valuation                               | P10                             |
| `GET/POST /wms/catalogue/skus`, `GET /wms/catalogue/barcodes/{code}` †                                                    | SKU read-model + barcode resolver       | P2–P4/P6                        |

### 8.3 Inbound (P5)

`GET/POST /wms/inbound/expectations`, `GET /wms/inbound/expectations/{id}`, `POST /wms/inbound/expectations/import`, `POST …/{id}/appointment`, `POST …/{id}/close` · `GET/POST /wms/grns`, `GET /wms/grns/{id}`, `POST /wms/grns/{id}/lines`, `PATCH /wms/grns/{id}/lines/{lineId}`, `POST /wms/grns/{id}/labels`, `POST /wms/grns/{id}/send-to-qc`, `POST /wms/grns/{id}/post`, `POST /wms/grns/{id}/cancel` · `GET /wms/qc`, `POST /wms/qc/{grnLineId}/result` · `GET /wms/putaway`, `POST /wms/putaway/{id}/assign`, `POST /wms/putaway/{id}/complete`.

### 8.4 Outbound (P7–P8)

`GET /wms/outbound/ready`, `POST /wms/outbound/ready/{orderId}/return-to-oms` · `GET/POST /wms/waves`, `GET /wms/waves/{id}`, `POST /wms/waves/preview`, `POST /wms/waves/{id}/release` · `GET /wms/picklists`, `GET /wms/picklists/{id}`, `POST /wms/picklists/{id}/assign` (+ `claim`) · `GET /wms/pack-queue`, `POST /wms/packages`, `GET /wms/packages/{id}`, `POST /wms/packages/{id}/items`, `/weight`, `/photo`, `/close`, `/unpack`, `/override-weight` · `POST /wms/dispatch/scan`, `POST /wms/dispatch/{manifestId}/signature`, `GET /wms/dispatch/log`.

### 8.5 Returns, counts, transfers, kitting (P9)

`GET /wms/returns/expected`, `POST /wms/returns/receipts`, `GET /wms/returns/receipts/{id}`, `POST …/{id}/items`, `POST …/{id}/grade`, `POST …/{id}/post` · `GET/POST /wms/count-plans`, `POST /wms/count-plans/{id}/generate`, `GET /wms/count-tasks`, `POST /wms/count-tasks/{id}/claim` (+ `/submit`, `/variances/{id}/approve` †) · `GET/POST /wms/transfers`, `GET /wms/transfers/{id}`, `POST /wms/transfers/{id}/approve` (+ `/dispatch`, `/receive`, `/dispute` †) · `GET/POST /wms/kitting`, `POST /wms/kitting/{id}/execute`.

### 8.6 Floor (P6)

`POST /floor/login` (device token + PIN) · `POST /floor/supervisor-pin` (short-lived override token) · `GET /floor/bootstrap?location_id=` · `POST /floor/sync` (≤ 200 events; per-event `applied`/`duplicate`/`rejected` + task deltas) · `GET /floor/tasks?since=` · `POST /floor/claim` · `POST /floor/release` · `POST /floor/print` · `POST /floor/heartbeat`.

### 8.7 Reports (P10)

`GET /reports/wms/{code}` (+ export). Codes are listed in §13.

### 8.8 Service interfaces (exposed over HTTP + typed clients, since there's no in-process monolith)

`InventoryQuery { available, positions, batches }` · `InventoryCommand { reserve, release, consume }` · `OutboundQuery { packageByShipment }` · `ReturnsCommand { expectReturn }` · `ValuationQuery { costOf(sku, location) }`. Add an `InventoryApiServiceClient` to the order-management-service typed clients, and contract tests on both sides.

**Public API scopes:** `inventory:read`, `inventory:write` (adjustments through approval), `inbound:write` (ASN), `wms:read`.

---

## 9. Events published and consumed

**Transport:** a transactional `outbox_events` table drained to Redis/Bull queues. Every consumer is idempotent on `event_id` and retries with backoff when a referenced entity isn't present yet. Payload types live in `@oms/shared-types`.

**Published by WMS**

| Event                                                            | Payload                                                                                           | Consumers                                               | Phase |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- | ------------------------------------------------------- | ----- |
| `wms.stock.changed`                                              | location, sku, batch, state deltas, available after                                               | OMS (channel push), Books, Recon                        | P2–P4 |
| `wms.stock.reserved`, `wms.stock.released`                       | owner, sku, location, qty                                                                         | OMS                                                     | P2–P4 |
| `wms.grn.created`, `wms.grn.qc_completed`, `wms.grn.posted`      | grn id, expectation ref, vendor, lines with accepted/rejected qty, batches, unit cost             | Books (GRNI accrual, three-way match, debit note draft) | P5    |
| `wms.putaway.completed`                                          | grn line, bin, qty                                                                                | Reports                                                 | P5    |
| `wms.stock.adjusted`                                             | adjustment id, lines with qty delta, reason, cost                                                 | Books                                                   | P4    |
| `wms.stock.moved`                                                | from bin, to bin, sku, qty                                                                        | Reports                                                 | P4    |
| `wms.picklist.created`, `.completed`, `.short_pick`              | picklist id, orders, lines, short lines with reason                                               | OMS                                                     | P7–P8 |
| `wms.package.packed`                                             | order, shipment, package no, weight, source, dims, photo ids, items with batches, station, packer | OMS, Recon                                              | P7–P8 |
| `wms.package.unpacked`                                           | package id, order id                                                                              | OMS                                                     | P7–P8 |
| `wms.manifest.scanned`, `wms.dispatch.completed`                 | manifest id, package ids, signature                                                               | OMS                                                     | P7–P8 |
| `wms.return.received`, `wms.return.graded`, `wms.rto.received`   | receipt id, OMS return/shipment id, items with grade, disposition, photos                         | OMS (refund), Books (credit note), Recon (claims)       | P9    |
| `wms.count.posted`                                               | count task, variances, adjustment id                                                              | Books                                                   | P9    |
| `wms.transfer.approved`, `.dispatched`, `.received`, `.disputed` | stn id, lines, from, to, challan                                                                  | Books (challan, e-way bill)                             | P9    |
| `wms.kitting.completed`                                          | bundle sku, qty, components, cost                                                                 | Books, OMS                                              | P9    |
| `wms.batch.blocked`, `wms.batch.recalled`                        | batch, sku, reason                                                                                | OMS (listing hold)                                      | P4    |
| `wms.valuation.tied_out`, `wms.valuation.mismatch`               | as_of, differences                                                                                | Books task                                              | P10   |

**Consumed by WMS:** `oms.order.allocated` (creates an `outbound_orders` projection) · `oms.order.deallocated`, `oms.order.cancelled` (remove from ready, release, unpack task if packed) · `oms.order.updated` (flag the pick list if picking has started) · `oms.shipment.created`, `oms.shipment.label_generated` (label at pack, AWB for dispatch) · `oms.shipment.rto_initiated`, `oms.shipment.rto_delivered` (expected RTO) · `oms.return.approved` (expected return with reverse AWB) · `books.purchase_order.approved` (expected receipt) · `books.landed_cost.posted` (cost-layer revaluation) · `masters.sku.updated` (refresh cached masters).

---

## 10. Web screens (platform-web)

**Layout.** App shell with a collapsible sidebar (sections below), a header with a **location switcher** (scoped to the user's locations), a user menu and environment badge, and breadcrumbs. All lists are server-paginated with search, filters, sort and export.

| Section   | Screens (route)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Phase                      |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- |
| Dashboard | Warehouse dashboard (`/warehouse`): inbound expected vs received today, outbound by stage against cut-offs, open tasks by type, station health, short picks, count variances pending, returns pending, stock by state, bin utilisation, near-expiry. Phase 1 shows the KPIs it can compute; the rest are "Available from P5/P7–P8" empty states, not fake numbers.                                                                                                                                                                  | P2–P4 → grows              |
| Setup     | Warehouses and locations (`/warehouse/setup/locations`, `/new`, `/:id`, `/:id/edit`) · Zones (`/warehouse/setup/zones`) · Zones, racks, bins tree + bin list (`/warehouse/setup/bins`, `/warehouse/setup/bins/:id`, bulk-create wizard, import) · Bin types (`/warehouse/setup/bin-types`) · Reason codes · Thresholds · Users & scopes (read-only in P2–P4) · Put-away rules, pick strategies (P5/P7–P8) · Packaging & boxes (P7–P8) · Stations, devices, printers & scales (P6) · Label templates (P2–P4/P5) · QC checklists (P5) | P2–P4–P7–P8                |
| Catalogue | SKU list + SKU detail with barcodes, batch flags, weights (`/warehouse/catalogue/skus`, `/:id`)                                                                                                                                                                                                                                                                                                                                                                                                                                     | P2–P4                      |
| Inventory | Stock by SKU (`/warehouse/inventory`, expandable rows → bins and batches) · Stock by bin (`/warehouse/inventory/bins`) · Stock by batch with expiry tabs (`/warehouse/inventory/batches`) · Stock ledger (`/warehouse/inventory/ledger`) · Reservations (`/warehouse/inventory/reservations`) · Holds and quarantine · Adjustments · Bin moves · Replenishment tasks                                                                                                                                                                | P2–P4 (first 5), P4 (rest) |
| Inbound   | Expected receipts · Receipts (GRNs) · GRN record · QC queue · Put-away tasks                                                                                                                                                                                                                                                                                                                                                                                                                                                        | P5                         |
| Outbound  | Ready to pick · Waves · Pick lists · Pack queue · Packed · Manifests · Dispatch log                                                                                                                                                                                                                                                                                                                                                                                                                                                 | P7–P8                      |
| Returns   | Expected returns · Receive return/RTO · Grading queue · Graded · Dispositions                                                                                                                                                                                                                                                                                                                                                                                                                                                       | P9                         |
| Counts    | Count plans · Count tasks · Variances · Count history                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | P9                         |
| Transfers | STNs · STN record · In-transit · Receive transfer                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | P9                         |
| Kitting   | Kitting orders (build/break)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | P9                         |
| Reports   | All §13 reports through a shared report viewer                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | P10                        |

**Column specs** (Stock by SKU, §5.6): image, code, name, on hand (all states), available, reserved, QC hold, damaged, returned pending, in transit, days of cover (from OMS, read-only; shows "—" until OMS exists), bins count, nearest expiry, last movement.

- Filters: location, zone, category, state, expiry within N days, batch-tracked, zero available, negative risk (reservations > available), ABC class.
- Row actions: adjust, move, hold, release, count now, print bin labels, view ledger.

**Stock by bin (§5.7):** bin code, zone, type, capacity used, SKUs and quantities with states and batches, last counted, variance history. Actions: count, block, print label.

**Stock by batch (§5.7):** batch no, SKU, expiry, qty by state and bin, cost (finance only), supplier, status. Actions: block (recall), unblock, write off. Tabs: expired / ≤30 / ≤60 / ≤90 days.

**Stock ledger (§5.8):** time, SKU, batch, from bin and state, to bin and state, qty, reason, document link, actor, device, cost (finance only). Filters on everything; export. Drilling down from any stock figure opens the ledger filtered to the rows that produced it.

**Reusable components (D-08):** `AppShell`, `Sidebar`, `Header`, `LocationSwitcher`, `PageHeader`, `Breadcrumbs`, `DataTable` (server sort/paginate, column chooser, row expand, sticky header), `Pagination`, `SearchInput` (debounced), `FilterBar`, `StatusBadge` (one palette per state), `CapacityBar`, `KpiCard`, `ExpiryBadge`, `Drawer`, `Modal`, `ConfirmDialog`, `FormField`/`TextInput`/`Select`/`NumberInput`/`DateInput`/`Checkbox`, `Toast`, `EmptyState`, `Skeleton`/`Spinner`, `ErrorState` (renders `exceptionMessage`), `Tabs`, `Tree`, `DownloadButton`, `PermissionGate`.

---

## 11. Floor app screens and scan flows

Requirements are in §8. Milestone P6 builds the shell; each functional phase adds its flow.

| Screen   | Sequence                                                                                                                                    | Phase |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ----- |
| Sign-in  | Device token + employee code + PIN; shows user, location, station, offline status                                                           | P6    |
| Home     | My tasks + pullable queues (receive, put-away, pick, pack, count, return, move) with counts; sync status; Help                              | P6    |
| Lookup   | Scan anything (item, bin, tote, AWB) → what it is, where, quantities, recent movements (no valuation)                                       | P6    |
| Settings | Scanner test, printer test, scale test, language, log out                                                                                   | P6    |
| Receive  | Scan PO/ASN (or Blind) → item → qty (scan each / type) → batch+expiry → optional weight, photo → Done line → Finish → print put-away labels | P5    |
| QC       | Scan put-away label → checklist steps → result → photo if fail → Done                                                                       | P5    |
| Put-away | Scan label or tote → suggested bin + path → scan bin → confirm qty (or split) → Done                                                        | P5    |
| Move     | Scan from-bin → item → qty → scan to-bin → Done                                                                                             | P4    |
| Pick     | Pull list → bin → scan bin → scan item → qty → (cluster: tote slot) → next → short-pick flow → Complete → scan drop-off                     | P7–P8 |
| Pack     | Scan tote/order → scan each item (bundle components listed) → box → weight → photo → Print → scan printed AWB → Close (or Add box)          | P7–P8 |
| Dispatch | Select courier manifest → scan AWBs → count → Close (supervisor) → courier signature                                                        | P7–P8 |
| Count    | Scan bin → item → qty → next → Bin done (empty bin confirm)                                                                                 | P9    |
| Return   | Scan AWB/order → expected items → scan item → grade → photo → suggested bin → scan bin → Done                                               | P9    |

**Principles.** Every action starts with a scan. One screen per task; Pause is the only navigation. Large type. Feedback: short beep for success, double beep for warning, long buzz plus red screen for error.

**Input.** Keyboard-wedge scanners feed a hidden focused input and Enter-terminated keystrokes; the soft keyboard is suppressed. ZXing camera fallback.

**Barcode formats.** Parse GS1-128 / GS1 DataMatrix (AIs 01 GTIN, 10 batch, 17 expiry, 21 serial), EAN-13, UPC-A, Code 128 and QR.

**Offline.**

- Workbox service worker.
- IndexedDB outbox `floor_events`: `client_event_id` ULID, `kind`, `payload`, `occurred_at`, `device_id`, `user_id`, `task_id`, `status`.
- Bootstrap prefetch, with incremental master refresh every 15 min.

**Performance.** Scan feedback under 150 ms; task list opens in under 1 s.

---

## 12. Roles, permissions and security

**Roles (§2)**

| Role                                                    | Scope                                                                                                                                                    |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Warehouse manager                                       | Setup of their locations; approves variances, adjustments above threshold, weight overrides; assigns tasks; reads all reports; scoped to their locations |
| Supervisor                                              | Creates waves, assigns pick lists, resolves short picks, closes manifests, approves counts within limit; floor app + web                                 |
| Floor (receiver, picker, packer, counter)               | Floor app only; executes assigned or pulled tasks; can't see costs, other locations or reports                                                           |
| QC                                                      | Inbound and returns quality checks; holds and releases                                                                                                   |
| Ops head                                                | Reads everything across locations; configures put-away and pick strategies with the manager                                                              |
| Finance / Accountant                                    | Reads stock valuation, adjustments, transfer documents; no execution                                                                                     |
| Admin                                                   | Stations, devices, printers, scales, users                                                                                                               |
| Owner (implied by §10 Adjustments; not in the §2 table) | Approves negative adjustments above the higher threshold                                                                                                 |

**Permission codes (§14):** `wms.read`, `wms.setup.manage`, `wms.inbound.receive`, `wms.inbound.qc`, `wms.inbound.post_grn`, `wms.putaway.execute`, `wms.stock.adjust`, `wms.stock.approve_adjustment` (amount limit), `wms.stock.hold`, `wms.stock.move`, `wms.batches.block`, `wms.waves.manage`, `wms.picking.execute`, `wms.picking.assign`, `wms.packing.execute`, `wms.packing.override_weight`, `wms.packing.unpack`, `wms.dispatch.scan`, `wms.dispatch.close`, `wms.returns.receive`, `wms.returns.grade`, `wms.counts.manage`, `wms.counts.execute`, `wms.counts.approve` (variance value limit), `wms.transfers.create`, `wms.transfers.approve` (amount limit), `wms.transfers.dispatch`, `wms.transfers.receive`, `wms.kitting.execute`, `wms.valuation.read`, `wms.devices.supervisor_override`, `wms.reports.read`.

**Default role → permission map** (proposed; owner to confirm):

| Permission group                                                 | Manager           | Supervisor               | Floor       | QC    | Ops head        | Finance | Admin                                  | Owner        |
| ---------------------------------------------------------------- | ----------------- | ------------------------ | ----------- | ----- | --------------- | ------- | -------------------------------------- | ------------ |
| `wms.read`                                                       | ✔                 | ✔                        | ✔ (no cost) | ✔     | ✔ all locations | ✔       | ✔                                      | ✔            |
| `wms.setup.manage`                                               | ✔ own locations   | —                        | —           | —     | rules only      | —       | stations/devices/printers/scales/users | ✔            |
| Inbound receive/putaway                                          | ✔                 | ✔                        | ✔           | —     | —               | —       | —                                      | —            |
| `wms.inbound.qc`                                                 | ✔                 | —                        | —           | ✔     | —               | —       | —                                      | —            |
| `wms.inbound.post_grn`                                           | ✔                 | ✔                        | —           | —     | —               | —       | —                                      | —            |
| Stock adjust / move / hold                                       | ✔                 | ✔                        | move only   | hold  | —               | —       | —                                      | ✔            |
| `wms.stock.approve_adjustment`                                   | ✔ (limit)         | —                        | —           | —     | —               | —       | —                                      | ✔ (no limit) |
| `wms.batches.block`                                              | ✔                 | —                        | —           | ✔     | —               | —       | —                                      | ✔            |
| Waves / picking assign                                           | ✔                 | ✔                        | —           | —     | —               | —       | —                                      | —            |
| Picking / packing / dispatch scan execute                        | ✔                 | ✔                        | ✔           | —     | —               | —       | —                                      | —            |
| `wms.packing.override_weight`, `wms.devices.supervisor_override` | ✔                 | ✔                        | —           | —     | —               | —       | —                                      | —            |
| `wms.dispatch.close`, `wms.packing.unpack`                       | ✔                 | ✔                        | —           | —     | —               | —       | —                                      | —            |
| Returns receive / grade                                          | ✔                 | ✔                        | ✔           | grade | —               | —       | —                                      | —            |
| Counts manage / execute / approve                                | ✔ / ✔ / ✔ (limit) | ✔ / ✔ / ✔ (within limit) | execute     | —     | —               | —       | —                                      | ✔            |
| Transfers create / approve / dispatch / receive                  | ✔                 | dispatch, receive        | —           | —     | —               | —       | —                                      | ✔            |
| `wms.kitting.execute`                                            | ✔                 | ✔                        | ✔           | —     | —               | —       | —                                      | —            |
| `wms.valuation.read`                                             | —                 | —                        | —           | —     | ✔               | ✔       | —                                      | ✔            |
| `wms.reports.read`                                               | ✔                 | ✔                        | —           | ✔     | ✔               | ✔       | —                                      | ✔            |

**Scopes.** Every permission is scoped by `location_ids`. A floor user has exactly one location. Cross-location transfers need the permission at the source to dispatch and at the destination to receive.

**Data visibility.**

- Floor users see no costs and no customer PII beyond what the label needs (the address appears only on the printed label).
- Cost columns are stripped server-side, not just hidden in the UI.
- Pack photos can be accessed only with `wms.read` at that location, by OMS shipment viewers, and by Recon case handlers. Downloads are audited.

**Audit events (§14):** GRN post/cancel, QC results, adjustments (draft/approve/post), holds, batch blocks/recalls, weight overrides with supervisor id, unpacks, count approvals, transfer approvals/disputes, device registration/revocation, rule changes, manual quantity entries above threshold. Setup CRUD (warehouses, zones, bins, bin types, reason codes, thresholds) is also audited from P2–P4.

**Integrity.** `stock_ledger` and `floor_events` have no UPDATE/DELETE grants. A nightly rebuild compares `inventory_items` with the ledger and pages on mismatch. Tenant leak tests run on every endpoint.

---

## 13. Reports and dashboards

Report codes are `reports.wms.<name>`, all scoped by location. Every list exports its current filter. Ledger export is capped at 1 M rows per job. The valuation export includes cost layers for auditors.

| Code                     | Measures                                                                                               | Group by / filters                          | Phase                  |
| ------------------------ | ------------------------------------------------------------------------------------------------------ | ------------------------------------------- | ---------------------- |
| `stock_summary`          | On hand, available, reserved, QC hold, damaged, returned, in transit by SKU with value (finance depth) | Location, zone, category, SKU, state, as-of | P2–P4 (no value) → P10 |
| `stock_by_bin`           | Bins with contents, utilisation, empty bins, over-capacity bins                                        | Zone, bin type                              | P2–P4                  |
| `batch_expiry`           | Qty by expiry bucket (expired, 0–30, 31–60, 61–90, 90+), recalled and blocked batches                  | SKU, location                               | P2–P4                  |
| `stock_ageing`           | Days since receipt by bucket with value                                                                | SKU, category                               | P10                    |
| `stock_ledger`           | Movements                                                                                              | All ledger fields                           | P2–P4                  |
| `inbound_performance`    | Receipts, lines, units, dock-to-stock hours, QC rejection rate, put-away ageing, vendor fill rate      | Vendor, week                                | P10                    |
| `outbound_performance`   | Orders picked/packed/dispatched per day, order-to-pack hours, cut-off adherence, packages/hour/station | Courier, channel, station, day              | P10                    |
| `productivity`           | Lines and units per hour per user, short pick rate, wrong scans                                        | User, shift, day                            | P10                    |
| `short_picks_exceptions` | Short picks by reason/SKU/bin, unpacks, weight overrides                                               | Reason, SKU                                 | P10                    |
| `pack_evidence_quality`  | Scale vs manual weight, with vs without photo, override rate                                           | Station, packer                             | P10                    |
| `count_accuracy`         | Bins counted, variance count and value, accuracy %, recount rate                                       | Zone, counter, plan                         | P10                    |
| `adjustments_register`   | Adjustments by reason with value and approver                                                          | Reason, month                               | P10                    |
| `transfers_register`     | STNs with qty, in-transit days, discrepancies                                                          | Lane                                        | P10                    |
| `returns_receiving`      | Received, graded by grade, disposition, time to grade                                                  | Channel, grade                              | P10                    |
| `valuation`              | FIFO value by SKU and location, tie-out differences                                                    | Location, as-of                             | P10                    |
| `replenishment`          | Pick-face stock-outs avoided, open replenishment tasks                                                 | Zone                                        | P10                    |

**Phase 1 dashboard KPIs** (all computed live from the DB): total warehouses/zones/bins; bins by status; utilisation % per zone; SKUs active; units on hand; units by state (available, reserved, qc_hold, damaged, returned); open reservations; active holds; batches expiring ≤ 30/60/90 days and expired; top 10 SKUs by on-hand; ledger movements in the last 7 days by reason; zero-available SKUs; negative-risk SKUs.

---

## 14. Hardware and integrations

| Item                    | Phase 1 approach                                                                                                                                                                                   |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Barcode scanners        | Keyboard wedge (Zebra TC, Honeywell, Urovo handhelds; Bluetooth ring; USB at desks); GS1 parsing; ZXing camera fallback; scanner test screen                                                       |
| Label printers          | Zebra/TSC 4×6 ZPL via a local signed, auto-updating print agent (Node, localhost HTTPS → printer IP:9100), or the browser print dialog with PDF. Cloud print relay in Phase 2.                     |
| Document printers       | A4 laser via browser print or the agent                                                                                                                                                            |
| Scales                  | Web Serial / Web Bluetooth parsers (Essae, Phoenix, Mettler Toledo basic, generic ASCII); the agent can bridge serial; manual entry is flagged `manual_weight` (weaker evidence for Recon)         |
| Cameras                 | `getUserMedia`; photos compressed below 300 KB; queued offline; uploaded within 5 min                                                                                                              |
| Label formats           | ZPL templates: courier label, bin label, put-away label, tote label, package "1 of N"; editable variables; preview                                                                                 |
| Pincode / GS1           | Pincode master from platform; GTIN parsing rules                                                                                                                                                   |
| Books                   | POs (event), GRNI (event), landed cost (event), challans/e-way bills (event), valuation tie-out (query): **stubbed**                                                                               |
| OMS                     | Allocation and reservation (interface), packed packages and manifests (events), returns and RTO (events): **stub generator until order-management-service domain exists**                          |
| Recon                   | Evidence by reference through the OMS shipment; FC inventory reconciliation against owned-not-controlled positions                                                                                 |
| External WMS (Phase 3)  | A connected location has no bins; adapters write `package.packed`/`dispatch.completed`; screens become read-only                                                                                   |
| Certified hardware list | To be confirmed with the pilot brand in `docs/hardware.md`: 2 handhelds, 1 ring scanner, 1 USB scanner, 2 thermal printers, 2 scales, 1 webcam. Uncertified hardware runs degraded and is flagged. |

---

## 15. Non-functional requirements

| Requirement                    | Target                                                                                                                |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| Scan feedback                  | < 150 ms locally; server confirmation asynchronous                                                                    |
| Offline operation              | Receive, put-away, pick, pack (local label cache), count, move for ≥ 4 h; no scan lost                                |
| Sync                           | 200 events/request; 2,000 queued events drain in < 60 s                                                               |
| Wave release                   | 2,000 orders / 6,000 lines into pick lists in < 30 s                                                                  |
| Reservation throughput         | 50/s per tenant, no deadlocks                                                                                         |
| Available query                | p95 < 50 ms                                                                                                           |
| Ledger write                   | < 20 ms; monthly partitions; 12 months online, older archived to S3 Parquet and queryable                             |
| Photos                         | < 300 KB; uploaded within 5 min of connectivity                                                                       |
| Device fleet                   | 40 concurrent handhelds per location, 200 per tenant                                                                  |
| Retention                      | Ledger and packages 8 years; photos 3 years then archived; floor events 1 year                                        |
| Phase 1 web targets (proposed) | List endpoints p95 < 300 ms at seed volume ×10; bulk create of 960 bins < 5 s; first paint of dashboard < 2 s locally |

---

## 16. Acceptance scenarios

These live in `tests/e2e/wms` with a simulated handheld driver. In this repo that means `app/backend/warehouse-management-service/test/wms/`.

1. **Setup:** a warehouse with 3 zones and 480 bins from a pattern; print bin labels; register 2 devices and a station with a printer and scale.
2. **Inbound:** PO for 10 SKUs; 8 full, 1 short, 1 excess beyond tolerance (approval); batch and expiry for 3 SKUs; QC fails 5 units with photos; GRN posts; ledger shows received/QC hold/available/damaged; Books consumes `grn.posted`; put-away follows rules; one override with reason.
3. **Allocation and picking:** 300 allocated orders; a cut-off wave creates single, batch and cluster lists; 2 pickers offline for 20 min; scans sync in order; one short pick → `picklist.short_pick`, count task, OMS split.
4. **Packing:** scale; one package outside tolerance blocked until supervisor override; photo; label; 2-box order; bundle requires all components; `package.packed` carries weight, dims, photos; OMS updated.
5. **Dispatch:** 298 packages on 2 courier manifests; a wrong-courier scan is refused; close with 2 exceptions accepted by a supervisor; signature; ledger → dispatched.
6. **Returns:** 3 returns + 2 RTOs by AWB; grades A, B, C with photos; 1 unexpected return quarantined; OMS (refund) and Books (credit note) consume `return.graded`; restocked units sellable.
7. **Counts:** blind zone count with 3 variances; 1 above tolerance recounted; approvals by threshold; adjustments post; accuracy report updates.
8. **Transfer:** STN of 50 units; dispatch with challan and e-way bill from Books; receipt 2 short; dispute resolved by an adjustment at source.
9. **Kitting:** build 100 gift boxes from 3 components; component ledger entries; new batch with earliest expiry; cost roll-up.
10. **FEFO:** 3 batches with different expiries; the pick list chooses the earliest; a batch inside the channel's minimum shelf life is skipped.
11. **Recall:** block a batch; units in bins, in transit and at an FC all show blocked; OMS stops selling; adjustment draft created.
12. **Valuation:** nightly tie-out equals the Books balance; a deliberate mismatch raises a task.
13. **Idempotency:** replay a full device outbox; no duplicate ledger rows; `inventory_items` rebuilt from the ledger equals the live table.
14. **Permissions and leak:** a floor user sees only their location and no costs; a manager can't approve above their limit; no endpoint returns another tenant's data.

**Parity sign-off:** the §1 checklist demonstrated in a pilot warehouse on real stock for one full day of operations.

**Definition of done (§17):** all screens in §5–8 of the spec; schema with RLS, partitions and invariants; endpoints in OpenAPI with permissions; events with schemas; hardware tested on the certified list; permissions seeded; reports; scenarios green; runbooks for device replacement, printer failure, sync backlog and ledger rebuild.

---

## 17. The 10 phases and task checklists

The order follows spec §17 and CLAUDE.md rule 8 (one service or feature per reviewed commit). **Each phase ends with a demo, green tests and review before the next starts.** Session-by-session progress goes in [`nisha-progress.md`](nisha-progress.md); phase status for the whole project goes in [`PROGRESS.md`](PROGRESS.md).

| #   | Phase                                                      | Spec sections                                                                  | Acceptance scenarios (§16) |
| --- | ---------------------------------------------------------- | ------------------------------------------------------------------------------ | -------------------------- |
| P1  | Foundation and module shell                                | §2, §3, §9 standard columns, §14                                               | —                          |
| P2  | Warehouse setup                                            | §5.1–5.5, §9 setup tables                                                      | 1 (setup part)             |
| P3  | Stock ledger core and the OMS contract                     | §4, §9 inventory tables, §10 sellable / reservation / FEFO, §11 inventory APIs | 13 (ledger part)           |
| P4  | Inventory screens and operations                           | §5.6–5.9, §10 adjustments and holds                                            | 11                         |
| P5  | Inbound: expectations, GRN, QC, put-away (web)             | §6, §10 capacity                                                               | 2                          |
| P6  | Stations, devices and the floor app                        | §5.4, §8, §13, §14 floor security                                              | 1 (devices part), 13       |
| P7  | Outbound I: ready list, waves, pick lists, picking         | §7.1–7.3, §10 pick path and short picks                                        | 3, 10                      |
| P8  | Outbound II: packing, unpack, manifests, dispatch          | §7.4–7.5, §10 pack verification, multi-box, dispatch                           | 4, 5                       |
| P9  | Returns, cycle counts, transfers, kitting                  | §7.6–7.9, §10 counts, transfers, grading                                       | 6, 7, 8, 9                 |
| P10 | Valuation, reports, dashboard, acceptance, parity sign-off | §4 valuation, §15, §16, §17 definition of done                                 | 12, 14, all                |

Earlier drafts used milestones M0–M8. Mapping: M0 → decisions in §3 · M1 → P1–P4 · M2 → P6 · M3 → P5 · M4 → P4 · M5 → P7–P8 · M6 → P9 · M7 → P10 · M8 → P10.

### P1 — Foundation and module shell

**Goal:** the service can store data, and `platform-web` has an empty WMS shell to fill.

Database and backend (`warehouse-management-service`)

- [x] P1-DB-01 Add `@nestjs/typeorm`, `typeorm`, `pg` (same versions as order-management-service) through the root lockfile; wire `TypeOrmModule.forRootAsync` with `synchronize: false`, `autoLoadEntities: true`, schema `wms`
- [x] P1-DB-02 `src/database/data-source.ts` for CLI migrations, reading only from `src/config/config.ts`; scripts `migration:run`, `migration:revert`, `migration:show`, `seed`
- [x] P1-DB-03 Migration 0001: `CREATE SCHEMA wms`, `pgcrypto`; shared tables `outbox_events`, `audit_entries`, `approvals`, `idempotency_keys`, `user_location_scopes`
- [x] P1-DB-04 Every migration has a working `down`; run up → down → up
- [x] P1-BE-01 `OrganisationId` decorator (`x-organisation-id`, as in order-management) and request context (acting user via dev header `x-wms-user` until platform auth lands, D-05)
- [x] P1-BE-02 `LocationScopeGuard` + `@RequirePermission()` decorator; deny by default; cost-field stripping for roles without `wms.valuation.read`
- [x] P1-BE-03 Pagination / sort / filter helper and standard list response
- [x] P1-BE-04 Error codes inside the standard exception shape: 400, 403, 404, 409 (`DUPLICATE_CODE`, `INSUFFICIENT_AVAILABLE`, `VERSION_CONFLICT`, `BIN_HAS_STOCK`), 422 (`CAPACITY_EXCEEDED`, `MIXED_SKU_NOT_ALLOWED`, `BATCH_REQUIRED`, `EXPIRY_REQUIRED`, `BIN_BLOCKED`)
- [x] P1-BE-05 Outbox relay → Bull queue `wms-events`
- [x] P1-BE-06 `FileStore` interface with a local-disk adapter (D-10)
- [x] P1-BE-07 `.env.example` additions (placeholders only): `POSTGRES_*`, `WMS_EVENTS_QUEUE`, `FILE_STORE_DIR`
- [x] P1-BE-08 `@oms/shared-types`: WMS enums (stock states, reason codes, document kinds, statuses), event payload types, permission codes and role → permission map

Frontend (`platform-web`, `/warehouse`)

- [x] P1-FE-01 Runtime config for the warehouse API base URL (port 3004) and an API client that forwards `Authorization`, `x-request-id`, `x-organisation-id`
- [x] P1-FE-02 `WarehouseSection` layout: sidebar (Dashboard, Inbound, Inventory, Counts, Transfers, Outbound, Returns, Kitting, Setup, Reports), header with location switcher, breadcrumbs; placeholder pages per section
- [x] P1-FE-03 Shared components (D-08): `DataTable`, `Pagination`, `SearchInput`, `FilterBar`, `StatusBadge`, `CapacityBar`, `KpiCard`, `Drawer`, `Modal`, `ConfirmDialog`, form fields, `Toast`, `EmptyState`, `Skeleton`, `ErrorState`, `Tabs`, `Tree`, `PermissionGate`

Tests

- [x] P1-QA-01 Unit tests for decorator, guard, pagination helper, outbox relay; migrations up/down on a clean DB
- [x] P1-QA-02 Vitest for layout and shared components
- [x] P1-QA-03 `npm run build`, `lint`, `typecheck`, `test`, `format:check` green

### P2 — Warehouse setup

**Goal:** a warehouse can be fully configured, like Unicommerce's facility setup.

- [x] P2-DB-01 Migration: `locations` (read-model; kind warehouse / owned-not-controlled / in-transit; `is_sellable`), `warehouse_profiles` (with thresholds in `settings`)
- [x] P2-DB-02 Migration: `zones`, `bin_types`, `bins` (unique code per location, index (`location_id`, `pick_sequence`), CHECKs)
- [x] P2-DB-03 Migration: `skus`, `sku_barcodes`, `bundle_components` (local read-model, D-04)
- [x] P2-DB-04 Migration: `reason_codes`, `qc_checklists`, `label_templates`
- [x] P2-BE-01 Warehouses: list, get, create, update profile, open/close for allocation, set default ship-from, clone configuration
- [x] P2-BE-02 Zones: list, create, update, deactivate (blocked while bins exist)
- [x] P2-BE-03 Bin types: CRUD
- [x] P2-BE-04 Bins: list (filters zone / type / status / pickable / utilisation band / search), get with contents, create, update, block/unblock with reason
- [x] P2-BE-05 Bin bulk create: pattern parser (zone A, aisles 1–10, racks 1–6, shelves A–D, bins 1–4 → `A-01-01-A-1`), walk-order sequence, dry-run preview, 10k cap, transactional, conflict report
- [x] P2-BE-06 Bin import from CSV (row validation report); XLSX needs a dependency approval _(2026-12-11: CSV done; XLSX still needs dependency approval)_
- [x] P2-BE-07 Bin tree endpoint (zone → aisle → rack → shelf → bin) with utilisation roll-ups
- [x] P2-BE-08 Capacity service: utilisation per measure (units / volume / weight), auto `full`, `over_capacity` on forced posts, mixed SKU / batch enforcement
- [x] P2-BE-09 Bin labels: PDF and ZPL for selected bins _(2026-12-11: ZPL + printable HTML with Code 128 SVG instead of PDF — no PDF library without approval)_
- [x] P2-BE-10 SKU read-model: list/detail, barcodes (unit / inner / case with `qty_per`), filters (category, item class, batch / expiry flags)
- [x] P2-BE-11 Reason codes CRUD; QC checklists CRUD; thresholds get/update
- [x] P2-BE-12 Domain audit entries for every setup change
- [x] P2-SEED-01 Deterministic seed runner (refuses in production) with reference data: organisation, reason codes, bin types, label template, roles and permissions
- [x] P2-SEED-02 Locations, profiles, zones, bins (through the bulk-create service), SKUs, barcodes, bundles (section 18)
- [x] P2-FE-01 Warehouses list, create/edit form, detail with actions (`/warehouse/setup/locations`)
- [x] P2-FE-02 Zones, bin types screens
- [x] P2-FE-03 Bins: tree + list with filters and capacity bars, bin detail, block/unblock, print labels (`/warehouse/setup/bins`)
- [x] P2-FE-04 Bulk-create wizard (pattern → preview → confirm → result) and CSV import (upload → validation report → confirm)
- [x] P2-FE-05 SKU list and detail (`/warehouse/catalogue/skus`)
- [x] P2-FE-06 Reason codes, QC checklists, thresholds (`/warehouse/setup/reasons`)
- [x] P2-QA-01 Unit: pattern parser, walk sequence, capacity calc
- [ ] P2-QA-02 E2E: warehouse → 3 zones → bulk-create 480 bins → labels (scenario 1, setup part); bulk create of 960 bins under 5 s _(open: bulk create + labels covered by integration test `test/stock-engine.e2e-spec.ts`; the 960-bins-under-5-s timing test is not written)_
- [x] P2-QA-03 Vitest for every P2 screen

### P3 — Stock ledger core and the OMS contract

**Goal:** every unit is explained by an append-only ledger, and the OMS can ask "how many can I sell?" and reserve.

- [x] P3-DB-01 Migration: `batches` (unique `organisation_id`, `sku_id`, `batch_no`)
- [x] P3-DB-02 Migration: `stock_ledger` partitioned by `recorded_at` month (+ default partition), append-only trigger, `REVOKE UPDATE, DELETE`; idempotency through `idempotency_keys` (D-13)
- [x] P3-DB-03 Migration: `inventory_items` (unique on location, bin, SKU, batch, state with `NULLS NOT DISTINCT`; `qty >= 0`), `stock_summary` (lock row per SKU + location)
- [x] P3-DB-04 Migration: `cost_layers`, `reservations`, `holds`
- [ ] P3-DB-05 Partition-maintenance function + cron-scheduler job (create next 3 months) _(open: `wms.ensure_ledger_partitions()` done and run every 6 h in-process; cron-scheduler job not wired yet)_
- [x] P3-DB-06 View `v_ledger_positions` and function `wms.check_invariants()`
- [x] P3-BE-01 **`LedgerService.post()`** — the single entry point for every stock change: validation, deterministic locking, ledger insert, position upsert, summary update, cost layer create / consume (FIFO), idempotency key, outbox event, audit
- [x] P3-BE-02 Opening-balance posting (`opening_balance` / `stock_import`, D-11) for seed and go-live
- [x] P3-BE-03 Batches: list with expiry buckets, get, create with validation (batch / expiry required per SKU flags)
- [x] P3-BE-04 FEFO / FIFO chooser (expiry first, then received date, pick faces before bulk, then `pick_sequence`; min shelf life per channel)
- [ ] P3-BE-05 Reservations: reserve (atomic, `SELECT … FOR UPDATE` on `stock_summary`), list, release, consume; strict-FEFO pin path (D-15); expiry job _(open: reserve / list / release / strict-FEFO pin / expiry job done; **consume** arrives with picking in P7)_
- [x] P3-BE-06 `GET /wms/inventory/available?sku_id=&location_id=` (p95 < 50 ms) = available − unpinned reservations _(2026-12-11: `GET /wms/inventory/available?sku_ids=&location_id=`; p95 not measured yet)_
- [x] P3-BE-07 Positions APIs: `/wms/inventory` (by SKU), `/inventory/bins`, `/inventory/batches`, `/inventory/skus/{id}` _(2026-12-11: `/wms/inventory`, `/wms/inventory/positions`, `/wms/batches`, `/wms/inventory/skus/{id}`)_
- [x] P3-BE-08 `GET /wms/ledger` with filters on every field, keyset pagination, streamed CSV export _(2026-12-11: CSV export is buffered up to 50k rows, not streamed)_
- [x] P3-BE-09 Events `wms.stock.changed`, `wms.stock.reserved`, `wms.stock.released`
- [ ] P3-BE-10 `InventoryQuery` / `InventoryCommand` contract in `@oms/shared-types` + typed client for order-management-service (agree with Gaurav) _(open: contract types added to `@oms/shared-types`; OMS typed client needs agreement with Gaurav)_
- [ ] P3-BE-11 Nightly invariant job (cron-scheduler → Bull → warehouse service) _(open: invariant check runs in-process every 6 h + `GET /wms/system/invariants`; cron-scheduler → Bull wiring pending)_
- [x] P3-SEED-01 Batches across expiry buckets; stock posted **only** through `LedgerService` (opening balances → put-away moves → state spread → reservations); run `check_invariants()` at the end _(2026-12-11: ≈60k units, 120 batches, 150 reservations; holds are P4 so not seeded; ≈1,080 ledger rows vs ≈2,500 target)_
- [x] P3-QA-01 Unit: FEFO / FIFO sort, available formula
- [x] P3-QA-02 Integration (real Postgres): every posting path and rejection; idempotent replay; append-only trigger blocks UPDATE / DELETE
- [x] P3-QA-03 Invariant suite: rebuild `inventory_items` from the ledger after seed and after random postings = live table; Σ cost layers = on hand
- [ ] P3-QA-04 Concurrency: 50 reservations/s, no oversell, no deadlock _(open: 30 concurrent reservations → no oversell passes; the 50/s load test is not written)_
- [ ] P3-QA-05 Contract test for `available`, `reserve`, `release` _(open)_

### P4 — Inventory screens and operations

- [x] P4-FE-01 Stock by SKU (`/warehouse/inventory`): every §5.6 column, filters, expandable bins and batches, row actions
- [x] P4-FE-02 Stock by bin; stock by batch with expiry tabs (expired, ≤30, ≤60, ≤90, all)
- [x] P4-FE-03 Stock ledger (`/warehouse/inventory/ledger`): filters, load more, export, drill-down from any figure
- [x] P4-FE-04 Reservations list (release with confirm, permission-gated)
- [x] P4-BE-01 Holds on bin / batch / SKU / item: stock leaves available at once, `stock.changed`; release with reason
- [x] P4-BE-02 Adjustments: draft, lines, value, approval chain (manager / owner thresholds), post, `wms.stock.adjusted`
- [x] P4-BE-03 Moves: web-initiated tasks + supervisor direct moves; `wms.stock.moved`
- [x] P4-BE-04 Replenishment rules (min/max per pick face), generation, execution
- [x] P4-BE-05 Batch block / recall / unblock; nightly expiry and recall sweep → quarantine + adjustment draft; `wms.batch.*` events
- [x] P4-FE-05 Holds and quarantine, Adjustments (+ approval inbox), Moves, Replenishment screens
- [x] P4-FE-06 Permission-aware UI: hidden / disabled actions; cost columns hidden when not permitted
- [x] P4-QA-01 Approval-threshold tests; scenario 11 (recall) for in-bin stock; Vitest for every screen

### P5 — Inbound: expectations, GRN, QC, put-away (web)

- [x] P5-DB-01 Migration: `inbound_expectations` (+ lines), `grns`, `grn_lines`, `qc_checks`, `putaway_rules`, `putaway_tasks` (+ lines), `files`
- [x] P5-BE-01 Expectations CRUD, manual ASN form, CSV import, appointment, close short with reason, overdue status job _(2026-12-13: overdue job runs in-process hourly until cron-scheduler wiring)_
- [x] P5-BE-02 GRN lifecycle (open → counting → qc_pending → qc_done → putaway_pending → posted / cancelled) and posting rules (batch / expiry required, excess over tolerance needs approval, GRN against a closed PO is blind)
- [x] P5-BE-03 Ledger: receipt → `received` / `qc_hold`; cost layers at unit cost; `wms.grn.*` events; debit-note draft event
- [x] P5-BE-04 QC queue, checklist execution, partial accept / reject, batch hold on fail, `wms.grn.qc_completed`
- [x] P5-BE-05 Put-away rule engine (fixed bin, same-SKU bin, zone by category, nearest empty, bulk vs pick face), suggestion, override with reason, split, capacity warnings
- [x] P5-BE-06 Put-away completion → `available`; `wms.putaway.completed`; ageing alert
- [x] P5-BE-07 Damage / QC photos through `FileStore`; put-away labels (PDF / ZPL) _(2026-12-13: ZPL + printable HTML, no PDF library without approval)_
- [ ] P5-INT-01 Books stub: `books.purchase_order.approved` → expectation; consumes `wms.grn.posted` _(open: idempotent intake via `POST /wms/integrations/books/purchase-order-approved` done; `wms.grn.posted` / `debit_note_requested` are published but have no consumer until Books exists — step 3)_
- [x] P5-FE-01 Expected receipts, GRN list, GRN record, QC queue, put-away tasks (`/warehouse/inbound/...`) _(2026-12-13: plus put-away rules in Setup, inbound dashboard KPIs + ageing alert, P5 thresholds)_
- [x] P5-QA-01 Scenario 2 end-to-end through the API _(2026-12-13: `test/inbound.e2e-spec.ts` on Postgres + HTTP smoke on :3104; screens covered by `inbound.test.tsx` and checked against the seeded API)_

### P6 — Stations, devices and the floor app

- [x] P6-DEC-01 Approve floor-app dependencies (D-07) _(2026-12-18: decided to build with browser APIs only — no Workbox, idb or ZXing; hand-written service worker, IndexedDB, native BarcodeDetector. The three packages can still be approved later)_
- [x] P6-DB-01 Migration: `stations`, `floor_devices`, `printers`, `scales`, `box_presets`, `floor_events` (append-only), PIN fields on `user_location_scopes` _(2026-12-13; + floor_sessions, floor_task_claims, floor_rate_limits; floor role one warehouse)_
- [x] P6-BE-01 Device register (QR), revoke, token rotation (90 days), status _(2026-12-13; QR = one-time code, `POST /wms/devices/register` alias)_
- [x] P6-BE-02 `/floor/login` (device token + PIN, lockout after 5 failures), `/floor/supervisor-pin` _(2026-12-13; durations proposed, founder approval pending — P6-D5)_
- [x] P6-BE-03 `/floor/bootstrap`, `/floor/tasks?since=`, `/floor/claim`, `/floor/release`, `/floor/heartbeat` _(2026-12-14; first claim wins via unique open-claim index → 409 TASK_CLAIMED)_
- [x] P6-BE-04 `/floor/sync`: idempotent per `client_event_id`, per-task `occurred_at` order, per-event result, §8 conflict rules _(2026-12-14; events: receive.start/line/finish, qc.result, putaway.complete, move; max 200 per batch; over-capacity put-away applied with BIN_OVER_CAPACITY warning per §7.9)_
- [x] P6-BE-05 Barcode resolver (unit / inner / case / GTIN, GS1 AI 01/10/17/21) and Lookup API _(2026-12-14; `/floor/lookup` + web `/wms/lookup`; quantities only, no cost)_
- [x] P6-BE-06 Label rendering (ZPL + PDF) and `/floor/print`; print-agent contract documented _(2026-12-14; PDF written by hand, no new dependency; contract in `warehouse-management-service/docs/print-agent.md`; web `/wms/labels/print`)_
- [x] P6-FL-01 `/floor` PWA shell: service worker, install, offline indicator _(2026-12-18; `public/floor-sw.js`, `floor.webmanifest`, outside the platform shell)_
- [x] P6-FL-02 Sign-in, idle lock (10 min), shift session (8 h), quick user switch, supervisor override _(2026-12-18; offline unlock checks a PBKDF2 hash of the PIN kept on the device)_
- [x] P6-FL-03 Scanner input (keyboard wedge + camera fallback), success / warning / error tones and haptics _(2026-12-18; camera = native BarcodeDetector where the device has it)_
- [x] P6-FL-04 IndexedDB outbox + sync worker + exceptions inbox + 4-hour offline block _(2026-12-18)_
- [x] P6-FL-05 Home (task queues), Lookup, Settings (scanner / printer / scale tests) _(2026-12-18)_
- [x] P6-FL-06 Receive, QC, Put-away and Move floor flows (offline) _(2026-12-18; QC checklist steps and photos stay on the web — no floor photo upload API yet)_
- [x] P6-FE-01 Web: Stations, Devices (health, battery, pending outbox, last seen), Printers and scales (`/warehouse/setup/stations`) _(2026-12-14; + web Lookup screen at `/warehouse/inventory/lookup`)_
- [x] P6-QA-01 Simulated handheld driver; sync idempotency; 20-minute offline replay; scenario 1 devices part _(2026-12-14; `test/floor-work.e2e-spec.ts`, 6 tests)_

_P6 notes (2026-12-13):_

- Built beyond the checklist: hardware setup APIs (`/wms/stations`, `/wms/printers`, `/wms/scales`,
  `/wms/box-presets`) as the backend for P6-FE-01 (screens not built, so FE-01 stays open);
  `/wms/floor-users` PIN admin; `/floor/unlock`, `/floor/logout`, `/floor/me`, `/floor/device`,
  `/floor/devices/rotate-token`.
- Spec deviations, decided by Nisha: D1 QR carries a one-time code (alias `POST /wms/devices/register`);
  D2 standalone `floor_devices`; D4 `code` on printers/scales optional, station `name` defaults to code;
  D7 floor role limited to one active warehouse (DB-enforced).
- Extra tables: `floor_sessions`, `floor_task_claims`, `floor_rate_limits`.
- P6-D5 security durations are **proposed, awaiting founder approval**
  (see `Nisha-update.md` §17).

### P7 — Outbound I: ready list, waves, pick lists, picking

- [x] P7-DB-01 Migration: `outbound_orders`, `pick_strategies`, `wave_rules`, `waves`, `picklists` (+ lines), `totes`
- [x] P7-INT-01 OMS stub event generator (`oms.order.allocated / deallocated / cancelled / updated`) until order-management emits them
- [x] P7-BE-01 Ready-to-pick projection, stock check, return-to-OMS (releases reservation)
- [x] P7-BE-02 Wave rules, preview (simulation), create, release (FEFO / FIFO allocation; single, batch and cluster pick lists in bin-path order)
- [x] P7-BE-03 Pick confirmation, short pick with reason, next-bin suggestion, count task creation, `wms.picklist.*` events
- [x] P7-FE-01 Ready to pick, Waves, Pick lists (`/warehouse/outbound/...`)
- [x] P7-FL-01 Pick floor flow (bin → item → qty → tote slot; short pick; skip and return)
- [x] P7-QA-01 Scenarios 3 and 10; wave of 2,000 orders / 6,000 lines released in under 30 s _(2026-12-18; `test/wms/outbound-p7.devdb-spec.ts`, `npm run test:devdb`: release of 2,000 orders / 6,235 lines in 6.9–8.3 s (164 lists, auto) and 2,000 / 6,187 in 12.4–12.7 s (2,000 single lists); `test/outbound.e2e-spec.ts` still needs a CREATEDB role)_

### P8 — Outbound II: packing, unpack, manifests, dispatch

- [x] P8-DB-01 Migration: `packages` (+ items), `manifest_scans`, `dispatch_signatures` _(2026-12-19; `1797552000000-CreatePacking`, plus WMS-side `manifests`, invariant 4 "packed = package items" in `check_invariants`)_
- [x] P8-BE-01 Pack queue; packages; scan every unit; bundle explosion; expected weight + tolerance; supervisor override (flags SKU weights after 3 overrides); photo; label + invoice; multi-box "1 of N"; close → `packed`, `wms.package.packed` _(2026-12-19; stub AWB until OMS sends `oms.shipment.label_generated`; "invoice" = packing slip PDF, the tax invoice stays with OMS/Books)_
- [x] P8-BE-02 Unpack on OMS cancel after packing; refused once manifested; `wms.package.unpacked` _(2026-12-19; also put-back of picked units after an OMS cancel, P7 Q9)_
- [x] P8-BE-03 Dispatch scan, wrong-courier refusal, close with exceptions, signature, `packed → dispatched`; 24-hour exception job; dispatch log _(2026-12-19)_
- [x] P8-FE-01 Pack queue, Packed, Manifests, Dispatch log _(2026-12-19; + desk pack station, unpack / put-back, weight flags, dashboard packing and dispatch panel)_
- [x] P8-FL-01 Pack (scale via Web Serial / Web Bluetooth, manual flagged; camera photo) and Dispatch floor flows _(2026-12-19; browser APIs only (D-07); not yet tried on real scales)_
- [x] P8-QA-01 Scenarios 4 and 5 _(2026-12-19; `test/wms/outbound-p8.devdb-spec.ts` via `npm run test:devdb` green; `test/outbound-p8.e2e-spec.ts` written, needs a CREATEDB role to run)_

### P9 — Returns, cycle counts, transfers, kitting

- [ ] P9-DB-01 Migration: `return_receipts` (+ items), `count_plans`, `count_tasks` (+ lines), `adjustments` (+ lines) if not done in P4, `transfers` (+ lines), `kitting_orders` (+ lines)
- [ ] P9-BE-01 Returns: expected (from `oms.return.approved` / RTO events), receipt, grading A–E with photos, dispositions, unexpected → quarantine, `wms.return.*`, `wms.rto.received`
- [ ] P9-BE-02 Counts: plans (scope, schedule, blind / informed, tolerance), task generation, claim, submit, recount above tolerance, variance approval by role limit, `adjust_count`, bin lock, accuracy
- [ ] P9-BE-03 Transfers: STN, approval, transfer wave, dispatch to in-transit, Books challan / e-way bill stub, receipt via GRN, disputes, in-transit alert; owned-not-controlled destinations
- [ ] P9-BE-04 Kitting build / break with FEFO components, new batch with earliest expiry, cost roll-up, `wms.kitting.completed`
- [ ] P9-FE-01 Returns, Counts, Transfers, Kitting screens
- [ ] P9-FL-01 Return and Count floor flows
- [ ] P9-QA-01 Scenarios 6, 7, 8, 9

### P10 — Valuation, reports, dashboard, acceptance, parity sign-off

- [ ] P10-BE-01 Cost-layer consumption on every outbound; landed-cost revaluation; scrap write-off
- [ ] P10-BE-02 Nightly valuation snapshot + tie-out vs Books stub; mismatch task above ₹1
- [ ] P10-BE-03 Report engine `/reports/wms/{code}` + exports (1M-row cap, async job) for all 16 reports in section 13
- [ ] P10-BE-04 Dashboard summary endpoint (one round trip)
- [ ] P10-BE-05 Ledger archival (12 months online)
- [ ] P10-FE-01 Report viewer + all reports; dashboard with every KPI; Devices health view
- [ ] P10-DOC-01 `docs/hardware.md` certified list; runbooks: device replacement, printer failure, sync backlog, ledger rebuild
- [ ] P10-QA-01 All 14 acceptance scenarios green in CI
- [ ] P10-QA-02 Performance: wave of 2,000; 40 devices; 50 reservations/s; available p95 < 50 ms; ledger write < 20 ms
- [ ] P10-QA-03 Permission and tenant-leak suite on every endpoint
- [ ] P10-QA-04 OpenAPI complete with permissions; event schemas published
- [ ] P10-QA-05 Pilot-warehouse parity day (§1 checklist)

**Phase-level acceptance for P1–P3 (first demo)**

1. On a fresh database, `migration:run` + `seed` produce the dataset in section 18 below, and `wms.check_invariants()` returns zero violations.
2. Every P2 screen loads its data from warehouse-management-service; search, filters, sort and pagination are server-side.
3. Creating, editing and deactivating warehouses, zones, bin types and bins works end to end with validation messages.
4. Ledger rows can't be updated or deleted, even by the service user; replaying a posting with the same `client_event_id` creates no new rows.
5. Concurrent reservations never exceed available; the available endpoint p95 is under 50 ms at seed volume.

---

## 18. Seed / dummy data specification

Rules:

- The seed is generated **only** by the backend seed script, through the domain services, so it obeys every rule and invariant. **No arrays in React.**
- It's deterministic: a fixed PRNG seed gives the same output on every run, and dates are relative to the seed run date.

| Entity              | Volume                                                     | Detail                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------- | ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tenant              | 1                                                          | `Demo D2C Brand`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Locations           | 3 warehouses + 1 owned-not-controlled + virtual in-transit | `BLR-WH1` Bengaluru (Hoskote), main FC, default ship-from · `DEL-WH2` Gurugram (Bilaspur) · `MUM-WH3` Bhiwandi (smaller, temperature-controlled cool zone) · `AMZ-BLR8` Amazon FC (owned-not-controlled, no bins) · `IN-TRANSIT`                                                                                                                                                                                                                                                                                                                                  |
| Zones per warehouse | 9 kinds                                                    | `RCV` receiving, `QC`, `BLK` bulk, `PCK-A`/`PCK-B` pick faces, `PAK` packing, `STG` dispatch staging, `RET` returns, `QRN` quarantine, `DMG` damaged (MUM-WH3 adds `COOL` cool pick)                                                                                                                                                                                                                                                                                                                                                                              |
| Bin types           | 6                                                          | `PALLET` (weight-measured), `SHELF-S`, `SHELF-L` (units), `CARTON-FLOW` (volume), `TOTE-SLOT`, `FLOOR`                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Bins                | ≈ 1,100 total                                              | BLR: pick A aisles 1–4 × racks 1–3 × shelves A–D × bins 1–4 = 192; pick B 96; bulk 48 pallets; 4–8 staging/receiving/returns/QC/quarantine/damaged floor bins each. DEL ≈ 300; MUM ≈ 220. 3–5 bins blocked (reason codes), 4–6 at ≥ 95% utilisation, 2 over capacity.                                                                                                                                                                                                                                                                                             |
| SKUs                | 48                                                         | 8 categories × 6: **Skincare** (expiry), **Haircare** (expiry), **Personal care** (expiry), **Nutrition & supplements** (batch + expiry, min shelf life 90 d), **Packaged foods** (batch + expiry, min shelf life 30 d), **Home & kitchen** (no expiry), **Apparel** (sizes, no batch), **Electronics accessories** (serial captured, no expiry). Plus 3 bundle SKUs (gift box, starter kit, combo pack) with components. Each SKU has unit EAN-13, some inner/case barcodes (`qty_per` 6/12/24), weights and dims, MRP and standard cost in paise, an ABC class. |
| Batches             | ≈ 120                                                      | 2–4 per batch-tracked SKU, spread across the buckets: expired (≈ 5), ≤ 30 d (≈ 10), 31–60 d (≈ 12), 61–90 d (≈ 15), > 90 d (rest); 2 `blocked`, 1 `recalled`                                                                                                                                                                                                                                                                                                                                                                                                      |
| Stock               | ≈ 60,000 units                                             | Posted as `opening_balance` into receiving bins, then `putaway` moves into pick and bulk bins. Then distribute by state: ≈ 80% available, ≈ 8% reserved (pinned), ≈ 5% qc_hold (in QC zone), ≈ 3% damaged (DMG zone), ≈ 2% returned (RET zone), ≈ 1% in transit (BLR → DEL via `IN-TRANSIT`), plus FC stock at `AMZ-BLR8` with no bins                                                                                                                                                                                                                            |
| Reservations        | ≈ 150                                                      | `owner_kind=order_line`, `owner_id=SEED-ORD-xxxx-L1`; mix of pinned (reserved state) and unpinned; 5 expiring within the hour; 3 SKUs deliberately in **negative risk** (reservations > available)                                                                                                                                                                                                                                                                                                                                                                |
| Holds               | 4                                                          | 1 bin (investigation), 1 batch (recall), 1 SKU (quality complaint), 1 released                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Ledger              | ≈ 2,500 rows                                               | Opening balances, put-aways, QC moves, damage adjustments, reserve/unreserve, a few moves, back-dated over the last 30 days so the "last 7 days" chart is non-trivial; every row has a document                                                                                                                                                                                                                                                                                                                                                                   |
| Cost layers         | 1 per opening receipt                                      | Unit cost = SKU standard cost ± 5%, so FIFO consumption is visible                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Reason codes        | ≈ 30                                                       | Adjustment, damage, short pick, override, return grade A–E, hold, block, close short, return to OMS                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Users               | 9                                                          | `mgr.blr` (Warehouse manager, BLR), `sup.blr`, `pick.blr1`, `pack.blr1`, `qc.blr`, `mgr.del`, `opshead` (all locations), `finance` (all, read valuation), `admin`; PINs only in P6; no real credentials committed                                                                                                                                                                                                                                                                                                                                                 |
| Thresholds          | per warehouse                                              | Adjustment approval ₹5,000 / Owner ₹50,000; count variance 2%; weight tolerance 5%; manual qty threshold 10; reservation expiry 24 h; strict FEFO off (on for MUM-WH3)                                                                                                                                                                                                                                                                                                                                                                                            |

**Dashboard stats come from these records:** `/wms/dashboard/summary` aggregates the live tables. Nothing is precomputed in the seed.

---

## 19. Out of scope

Out of scope for spec Phase 1 (§2):

- Purchase orders and vendor management (a light `inbound_expectations` record stands in).
- Production work orders and BOM consumption.
- Job-work challans and ITC-04.
- External WMS adapters (Phase 3).
- 3PL billing.
- Yard and dock scheduling.
- Serialised tracking beyond capturing serial numbers on receipt and pack.

**Phase 2 enhancements** (also out of scope): 3D slotting, vendor ASN portal, sampling plans, slotting optimisation, zone picking with consolidation, voice, auto box recommendation, production BOM, ABC-based scheduling, auto replenishment triggers, FC inbound shipment reconciliation, OCR batch/expiry capture, cloud print relay.
