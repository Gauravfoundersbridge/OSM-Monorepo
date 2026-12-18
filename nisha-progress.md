# Nisha — Session Handoff (Warehouse Management)

> **What this file is for:** one session = one task. At the end of every session, update **Start here** and add a log entry, so the next session can pick up without re-reading everything.
>
> **Where the rest lives:**
>
> - **What to build** (phases, task IDs, data model, rules): [`task.md`](task.md) — the 10 phases are in section 17.
> - **Project-wide status** (all modules, phase table for WMS): [`PROGRESS.md`](PROGRESS.md) → "Module status".
> - **Spec:** _D2C OS — WMS: Warehouse (Build Spec 2)_, 7 Dec 2026, local copy `C:\Users\NISHA\Downloads\D2C-OS-Spec-2-WMS-Warehouse.pdf` (Confidential, not in git).
>
> **Branch:** `nisha-feat` only. Never commit or push to `main` or `development`.
> **Done rule:** a task is done only when it is on `nisha-feat`, its tests pass, and `npm run build`, `lint`, `typecheck` and `test` are green.

---

## Start here (next session)

> **2026-12-19 (Session 14):** P8 is complete (all seven boxes ticked). Not committed — Sessions 11–14 await review. Migration `CreatePacking1797552000000` is applied on the dev DB; `npm run test:devdb -w warehouse-management-service` runs P7 and P8 checks; reseed with `npm run db:setup -w warehouse-management-service`. Next: P9 (returns, counts, transfers, kitting).

> **2026-12-18 (Session 13):** P7 is complete (QA-01 ticked, dashboard P7 tiles live). Not committed yet — Sessions 11–13 await review. P7 checks against the dev DB: `npm run test:devdb -w warehouse-management-service` (writes a throwaway tenant into `wms`; reseed with `npm run db:setup -w warehouse-management-service`). Next: P8 (packing, manifests, dispatch).

> **2026-12-18:** P6 floor app built (P6-FL-01…06) in `platform-web` `/floor`, with browser APIs only (D-07: no new packages) — see Session 10. Not committed yet. Open on a handheld or a phone-sized browser at `http://localhost:3000/floor`; register it from Warehouse → Setup → Stations & devices. Next: P7.

> **2026-12-14 (evening):** client UI design applied to the warehouse module and platform shell, draft-edit for adjustments, typecheck fix — see Session 9. Run locally: API `:3104` (this checkout's `.env`), web with `VITE_WAREHOUSE_API_BASE_URL=http://localhost:3104 npm run dev -w platform-web`.

> **2026-12-14 update:** P6 BE-03…06, FE-01, QA-01 done and pushed to `nisha-feat`. Next: approval of P6-DEC-01 (D-07) to start the floor PWA (P6-FL-01…06), and P6-D5 sign-off. Details in Session 8 below; the table that follows is from 2026-12-13.

| Item                              | Value                                                                                                                                                                                                                                                                     |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Current phase                     | **P6 in progress (2026-12-13)**: P6-DB-01, BE-01, BE-02 + hardware setup APIs done locally, **not committed**. P5 committed (`0a87508`, `5037b7f`).                                                                                                                       |
| Next task                         | Review and commit P6-BE-01/02; founder sign-off on P6-D5 durations; then P6-BE-03 (bootstrap, tasks, claim, release, heartbeat).                                                                                                                                          |
| Run locally                       | Docker Desktop → Postgres + Redis · `npm run db:setup -w warehouse-management-service` (build → migrate → seed incl. P4 + P5 data) · API on :3004 · web on :3000. The :3004 process from the morning still runs the P4 build; this session ran the P5 build on **:3104**. |
| Integration tests                 | `POSTGRES_DATABASE=postgres npm run test:e2e -w warehouse-management-service` (DBs `wms_it`, `wms_it_ops`, `wms_it_inbound`, `wms_it_floor`; the admin connection never touches `oms`)                                                                                    |
| Read first                        | `task.md` §17 P6 · §7.9 · §8.6 · §11                                                                                                                                                                                                                                      |
| Blockers                          | None.                                                                                                                                                                                                                                                                     |
| Open questions waiting on someone | P6-D5 security durations (founder); D-07 floor-app deps (PWA paused); P5-Q1…Q4; D-18 Owner role; approval thresholds (D-05/Q5); OMS typed client (Gaurav); cron wiring; Express `trust proxy` for rate limits                                                             |

--------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Current phase | **P1–P3 done (2026-12-11), merged to `development` via PR #23 on 2026-12-11** → next **P4 — Inventory screens, holds, adjustments** |
| Next task | Review P2/P3 locally. Then the P3 leftovers (see Session 3 "Open"), then **P4-FE-01** stock by SKU. |
| Run locally | Postgres + Redis up · DB: `npm run db:setup -w warehouse-management-service` (build → migrate → full §18 seed, ≈40 s) · API: `npm run start:dev -w warehouse-management-service` · Web: `npm run dev -w platform-web` → /warehouse. This session ran them on **API :3104** and **web :3100** (`VITE_WAREHOUSE_API_BASE_URL=http://localhost:3104`) because older processes hold 3004/3000. |
| Integration tests | `npm run test:e2e -w warehouse-management-service` — creates and migrates a throwaway DB `wms_it` (dropped and recreated every run) |
| Read first | `task.md` §17 P4 · §5.6 stock columns · §7.2 holds/adjustments |
| Blockers | None |
| Open questions waiting on someone | OMS typed client for the inventory contract (Gaurav, P3-BE-10); cron-scheduler wiring for partitions + invariants (P3-DB-05, P3-BE-11); XLSX import and PDF labels need dependency approval; floor-app deps (D-07, P6); approval thresholds (D-05/Q5, P4) |

---

## Session log

Newest first. Each entry: task ID(s), what changed, test evidence, where it stopped.

### Session 14 — 2026-12-19 — P8 outbound II: packing, unpack, manifests, dispatch

- **Tasks ticked:** P8-DB-01, P8-BE-01, P8-BE-02, P8-BE-03, P8-FE-01, P8-FL-01, P8-QA-01. P8 is complete.
- **Migration** `1797552000000-CreatePacking` (up → down → up on the `oms` wms schema): `manifests`, `packages`, `package_items`, `manifest_scans`, `dispatch_signatures`; sequences `package_ref_seq`, `manifest_no_seq`, `awb_stub_seq`; `warehouse_profiles.pack_photo_required` (default on), `skus.weight_flagged_at` / `weight_reviewed_at`, `outbound_orders.packed_at` / `dispatched_at` / `put_back_at`; floor claims accept `pack` and `dispatch`; `check_invariants` now wraps the old function (`check_invariants_core`) and adds `packed_in_packages`.
- **Backend:** `src/outbound/packing-rules.ts` (pure: expected weight, scan allocation, whole bundles, stub AWB), `packing-docs.ts` (4×6 label ZPL + PDF "k of N", packing slip PDF), `packing.service.ts`, `dispatch.service.ts` (15-min 24-hour exception timer, off under NODE_ENV=test), `packing.controller.ts`, `packing.dto.ts`. OMS consumer explodes bundle lines into component lines (same order line id) and consumes `oms.shipment.label_generated`; stub orders can include a bundle (`bundleSkuIds`, `bundleEvery`). OMS cancel during packing now drops open packages, marks sealed ones for unpack and cancels the order (manifested → flagged for RTO). Dashboard `outbound.packing` / `outbound.dispatch`. Floor: `pack.start/item/box/weight/photo/close`, `dispatch.scan/signature` sync events; `GET /floor/pack/:orderId`, `/floor/packages/:id`, `POST /floor/packages/:id/label`, `/override-weight`, `GET/POST /floor/manifests`, `/floor/manifests/:id/close`, `GET /floor/dispatch/couriers`, `POST /floor/files`; bootstrap `packing` (boxes, scales, station, rules).
- **Endpoints (web):** `GET /wms/pack-queue`, `/pack-queue/:orderId`, `/unpack-queue`, `/packages`, `/packages/:id`, `/packing/weight-flags`; `POST /wms/packages`, `/packages/:id/items` (+ `DELETE …/items/:itemId`), `/box`, `/weight`, `/override-weight`, `/photo`, `/label`, `/close`, `/unpack`, `/outbound/orders/:orderId/put-back`, `/packing/weight-flags/:skuId/clear`; `GET/POST /wms/manifests`, `GET /wms/manifests/:id`, `POST /wms/manifests/:id/close`, `GET /wms/dispatch/couriers`, `POST /wms/dispatch/scan`, `POST /wms/dispatch/:manifestId/signature`, `GET /wms/dispatch/log`, `GET /wms/dispatch/exceptions`, `POST /wms/dispatch/exceptions/run`.
- **Web:** `/warehouse/outbound/pack` (+ `pack/:orderId` desk pack station), `packed`, `manifests`, `manifests/:id`, `dispatch-log`; dashboard "Packing and dispatch" panel replaces the P8 placeholder.
- **Floor:** `/floor/task/pack/:id`, `/floor/task/dispatch/:id`, queues for both; `lib/scale.ts` (Essae, Phoenix, Mettler basic, generic ASCII; Web Serial and Web Bluetooth), `lib/media.ts` (photo < 300 KB via canvas), `SignaturePad`, `WeighPanel`.
- **Decisions (need sign-off):** R1 packed stock stays on the bin it was picked from (extends Q1); R2 pack posts picked → packed at close (an open package holds no stock), dispatch posts packed → dispatched (no bin) at the courier signature, unpack posts packed → available (cancelled order; original bin or chosen bin) or packed → picked (live order); put-back of picked units uses reason `unpack`; R3 WMS keeps its own `manifests` (OMS id optional); close needs `wms.dispatch.close`; the floor uses the supervisor token when the user lacks it; R4 AWB from `oms.shipment.label_generated`, else a stub AWB (courier prefix + 9 digits) at label time; R5 "invoice" = packing slip PDF (tax invoice stays with OMS / Books; no customer address in WMS); R6 one open package per order; adding a box marks earlier labels stale and they must be reprinted ("k of N"); R7 bundle lines are exploded at allocation and a box must hold whole bundles; R8 a SKU with no weight makes the check `unchecked` (label allowed); R9 reservations become `consumed` at dispatch and `released` at unpack / put-back; R10 orders `packed` once every picked unit is sealed (totes freed then), waves `complete` when no order is still picking / packing; R11 the 24-hour exception is a flag + `wms.package.dispatch_exception`, not a block; R12 web weights are entered as `manual`.
- **Fixed on the way:** `/floor/tasks?kind=…` returned rows without `kind/ref/title/detail/qty` whenever the chosen kind was not the first part of the UNION (pick, qc, put-away, pack, dispatch); every part now names its columns.
- **Seed:** box presets, a scale and station PAK-01 at BLR-WH1; a second wave picked in full; packed orders (one in two boxes, one weight override, a gift-box bundle), one manifest closed with an accepted exception and signed, one open manifest with a scan, one order still being packed, one left picked, one OMS cancel after packing (unpack task). `npm run db:setup` → invariants hold.
- **Tests:** service jest **188** (new: `packing-rules.spec.ts` 6, `floor-pack.spec.ts` 7, `CreatePacking.spec.ts` 4, dashboard +1); web vitest **397** (new: `outbound-p8.test.tsx` 15, `PackFlow.test.tsx` 3, `DispatchFlow.test.tsx` 1, `lib/pack.test.ts` 5, `lib/scale.test.ts` 8, layout +1). `npx turbo run build lint typecheck test --filter=platform-web --filter=warehouse-management-service --filter=@oms/shared-types` → 12/12 green (one first-run flake in `go-live.test.tsx` under load; green on re-run). `npm run test:devdb -w warehouse-management-service` → **6/6** (P7 4 + P8 2: scenario 4; scenario 5 with 300 orders → 298 dispatched on 2 manifests, 2 exceptions accepted and flagged by the 24-hour job). `test/outbound-p8.e2e-spec.ts` (`wms_it_packing`) written, not run: needs a CREATEDB role. Prettier clean on touched files.
- **Dev DB:** migration applied on `oms` (wms schema only); after the suite, `npm run db:setup -w warehouse-management-service` reseeded `wms`.
- **Open / notes:** not tried on real scales, printers or handhelds; the floor signature step needs a connection; serial capture at pack is accepted by the API but has no input on web / floor; label printing goes through the PDF / ZPL download (print agent still a later deliverable).
- **Commit:** none — waiting for review.

### Session 13 — 2026-12-18 — P7 close-out: QA-01 load check, scenarios 3 and 10, dashboard tiles

- **Tasks ticked:** P7-QA-01. P7 is complete.
- **QA suite (new, opt-in):** `test/wms/outbound-p7.devdb-spec.ts` with its own config `test/jest-devdb.json`, script `npm run test:devdb` (not part of `npm test` or `test:e2e`). Boots the full `AppModule` over HTTP against the `.env` database and works in a **new tenant per run** (warehouse, 2 pick zones × 120 bins, 73 SKUs, batches, opening stock, users, totes), so it needs no CREATEDB. Refuses to run with pending migrations (`showMigrations()` can't see them under AppModule, so it compares `wms_typeorm_migrations` with `WMS_MIGRATIONS`). Clears the loopback `register:ip` / `pin:ip` rate-limit buckets before enrolling handhelds (dev DB only).
  - **Scenario 10:** three batches (20 / 120 / 400 days); order without shelf-life rule gets the earliest, 60-day order skips it, 200-day order gets the latest; checked in the preview and on the pinned reservations after release.
  - **Scenario 3:** 300 stub orders, cut-off wave (`auto`, cluster size chosen from the preview so one order is left over) → single, batch and cluster lists; two handhelds registered + signed in, 4 lists claimed, 20 minutes of queued `pick.*` events synced in order (all `applied`, replay all `duplicate`), ledger `pick` rows carry device time in order; one short pick → one `wms.picklist.short_pick` (order, qty, reason), one open count task on that bin, order `has_short`; 4 `wms.picklist.completed`; invariants clean.
  - **Load (§15):** 2,000 stub orders (seeded generator, 1–10 lines) released through `POST /wms/waves/:id/release`. Measured on this Mac, local Postgres: **auto lists 2,000 orders / 6,235 lines → 164 lists in 6.9 s, 6.9 s, 7.0 s, 8.3 s** (four runs); **one list per order (worst case) 2,000 / 6,187 → 2,000 lists in 12.4–12.7 s**. Stub generation ≈ 14 s, wave create ≈ 0.15 s. Target < 30 s met with no code change, so no profiling fix or index migration was needed.
- **Dashboard (P7 tiles):** `InventoryQueryService.dashboard` returns `outbound`: `stages` (ready, waved, picking, picked, packing, packed; orders, units, past cut-off, due within 2 h, next cut-off; zero-filled by `outboundStages`), `draftWaves`, `openPicklists`, `unassignedPicklists`, `shortLinesToday`, `shortUnitsToday`, `openShortCounts`, `ordersWithShort`, `flaggedOrders`. Same rules as the other blocks: `wms.read`, scoped to the caller's locations / `location_id`, no cost fields. Web: "Outbound flow" panel (Ready to pick → In a wave → Picking → Picked, links into the ready list by status, next cut-off, draft-wave button) and "Needs attention" rows for orders past cut-off, short picks today, unassigned pick lists. "Coming next" now lists P8 packing / dispatch instead of the two P7 tiles.
- **Tests:** service jest **170** (new `src/inventory/inventory-dashboard.spec.ts` 3); web vitest **364** (`WarehouseLayout.test.tsx` +2, one updated); `npm run test:devdb -w warehouse-management-service` **4/4** (also asserts the dashboard block for a floor user against the real DB). `npx turbo run build lint typecheck test --filter=platform-web --filter=warehouse-management-service --filter=@oms/shared-types` → 12/12 green. Prettier clean on touched files.
- **Dev DB:** migration `AllowPickFloorTasks1797465600000` was still pending on `oms` (ran `migration:run`); after the suite, `npm run db:setup -w warehouse-management-service` reseeded `wms` (invariants hold). Other schemas untouched.
- **Open / notes:** `test/outbound.e2e-spec.ts` (`wms_it_outbound`) still needs a CREATEDB role. The seed's own pending-migration check uses `showMigrations()` under AppModule and so can't see pending migrations either (not changed).
- **Commit:** none — waiting for review.

### Session 12 — 2026-12-18 — P7 web screens and floor pick flow

- **Tasks ticked:** P7-FE-01, P7-FL-01. Open: P7-QA-01 (2,000-order / 6,000-line release under 30 s; scenarios 3 and 10 e2e still needs a CREATEDB role).
- **Web (`platform-web`, `/warehouse/outbound/...`):** Outbound placeholder replaced by real sub-nav (`nav.ts`, `WarehouseSection.tsx`). `ready` (KPIs, filters: status, cut-off, single/multi line, stock check, courier, channel; expandable lines; select orders → plan wave; Return to OMS with `return_to_oms` reason + note), `waves` (status tabs), `waves/new` (rule + criteria overrides → Preview simulation with totals, caps, pick lists and left-out orders; Create draft only for the criteria last previewed), `waves/:id` (Release with confirm; Cancel draft with reason; orders; pick lists with progress), `picklists` (My lists / Unassigned / All open / Done / Short picks · count tasks; Take; Assign), `picklists/:id` (progress, next bin, totes, short picks, path-ordered lines). RTK Query endpoints + types in `src/warehouse/api`, kit in `pages/outbound/OutboundKit.tsx`.
- **Floor (`src/floor`):** Pick queue tile on Home; `screens/PickScreen.tsx` at `/floor/task/pick/:id`: totes (cluster: one per slot) → go to bin → scan bin (wrong bin blocks) → scan item (wrong SKU / GS1 batch mismatch blocks) → qty (scan each or type) → cluster: scan the slot's tote → next bin → Complete → optional drop-off scan. Short pick needs a `short_pick` reason; online it offers the nearest other bin (whole untouched line); "Skip bin" sends the bin to the end. The list is cached in the floor store (`pick:<id>`) and every action is an outbox event (`pick.totes / confirm / short / skip / complete`), applied locally by `lib/pick.ts`, so the path works offline and replays on reconnect.
- **Backend change (smallest needed):** floor task kind `pick` (`/floor/tasks` lists open pick lists free or mine; claim assigns the list via `PickingService.assign` and drops the claim if that fails; pausing an untouched list returns it to the pool); `/floor/sync` events `pick.*` → `PickingService` (confirm/short pass the `clientEventId`); `GET /floor/picklists/:id` and `/lines/:lineId/alternatives`; migration `1797465600000-AllowPickFloorTasks` widens `ck_wms_floor_task_claims_kind`; shared-types `WMS_FLOOR_TASK_KINDS` gains `pick`.
- **Decisions:** wrong scanned batch is blocked on the handheld (no offline batch swap); typed-qty supervisor PIN threshold not enforced on pick yet (not in bootstrap, server doesn't enforce it either); drop-off scan optional until P8 pack stations; in-progress list paused stays with its picker; assigning to another person needs `/wms/users` (`wms.setup.manage`), otherwise Take / assign to me; per-line confirms for single/cluster, one confirm per SKU per bin for batch lists.
- **Tests:** `npx turbo run build lint typecheck test --filter=platform-web --filter=warehouse-management-service --filter=@oms/shared-types` → 12/12 green. Web vitest 362 passed (new: `pages/__tests__/outbound.test.tsx` 11, `floor/PickFlow.test.tsx` 3 incl. short pick and offline replay, `floor/lib/pick.test.ts` 4). Service jest 167 passed (new: `floor/work/floor-pick.spec.ts` 10, migration spec 3). Prettier clean on touched files.
- **Commit:** none — waiting for review.
- **Stopped at:** P7 open only on QA-01.

### Session 11 — 2026-12-18 — P7 backend (outbound I: ready list, waves, picking)

- **Tasks ticked:** P7-DB-01, P7-INT-01, P7-BE-01, P7-BE-02, P7-BE-03. Open: P7-FE-01 (web), P7-FL-01 (floor pick flow; D-07 now settled in Session 10), P7-QA-01 (2,000-order load test; e2e spec for scenarios 3 and 10 written, see below).
- **Migration** `1797379200000-CreateOutbound`: `pick_strategies`, `wave_rules`, `waves`, `outbound_orders` (unique per OMS order), `totes`, `picklists`, `picklist_lines`, minimal `count_tasks` (one open short-pick task per bin; P9 adds plans/lines), sequences `wave_no_seq`, `picklist_no_seq`, `count_task_no_seq`. Up → down → up checked on the `oms` wms schema (only this migration was pending there).
- **Backend `src/outbound/`:** pure `wave-planner.ts` (order selection by cut-off / courier / channel / priority / single-multi with caps; FEFO / FIFO by pick strategy; channel minimum shelf life; whole-order allocation; single / batch / cluster / auto grouping; zone → pick-sequence path with tote slots; next stop; nearest alternative bin). Services: `oms-events` (idempotent consumer of `oms.order.allocated / deallocated / cancelled / updated` + stub generator), `ready` (list with live stock check `ok / at_risk / not_reserved`, detail, return to OMS), `waves` (preview without writes, create draft, release: pins reservations to bin + batch via ledger `reserve`, writes pick lists; cancel draft), `picking` (assign / claim, totes, confirm with WRONG_BIN / WRONG_SKU / WRONG_BATCH, idempotent `clientEventId`, short pick, skip, alternatives, completion roll-up), `outbound-setup` (wave rules, pick strategies, totes).
- **Endpoints:** `GET /wms/outbound/ready`, `GET /wms/outbound/ready/:orderId`, `POST …/:orderId/return-to-oms` · `GET/POST /wms/rules/wave`, `PATCH /wms/rules/wave/:id`, same for `/wms/rules/pick` · `GET/POST /wms/totes` · `GET/POST /wms/waves`, `POST /wms/waves/preview`, `GET /wms/waves/:id`, `POST /wms/waves/:id/release`, `/cancel` · `GET /wms/picklists`, `GET /wms/picklists/:id`, `/next`, `POST /wms/picklists/:id/assign`, `/claim`, `/totes`, `/confirm`, `GET …/lines/:lineId/alternatives`, `POST …/lines/:lineId/short`, `/skip` · `GET /wms/count-tasks` · `POST /wms/integrations/oms/events`, `POST /wms/integrations/oms/stub-orders`.
- **Shared types:** P7 enums, wave / pick-strategy rule shapes, consumed OMS payloads, `wms.picklist.created / completed / short_pick`, `wms.wave.*`, `wms.outbound.returned_to_oms`, `wms.count_task.created`; errors `WRONG_BIN`, `WRONG_SKU`, `WRONG_BATCH`, `ORDER_NOT_READY`, `TOTE_IN_USE`.
- **Seed (`seed-outbound.ts`):** BLR wave rules + pick strategies, 20 totes, 30 stub orders (reserved through WMS), 1 returned to OMS, 1 released wave (one list picked, one with a short pick → count task + hold, one open), 1 draft wave, 16 ready. Invariants hold.
- **P7 decisions (need sign-off):** Q1 picked stock stays recorded on its source bin (no tote bin; totes tracked on lines); Q2 a short pick releases the short qty reserved → available and puts an item hold on it until the count (P9) settles it, so phantom stock is never sold or re-allocated; bins with an open count task are skipped by allocation; Q3 a wave line short at release leaves the whole order on the ready list (no partial orders); Q4 allocation happens at release (create only drafts); only draft waves can be cancelled; Q5 waves of more than one list mode get kind `mixed`; Q6 `auto` mode = same-SKU single-line orders → batch, the rest → cluster, a lone leftover → single; Q7 the OMS consumer never reserves (OMS / the stub reserves first; unreserved lines show `not_reserved`); Bull wiring to `wms.events` deferred until OMS reserves through WMS (P3-BE-10); Q8 a different batch under non-strict FEFO is swapped only for a whole, untouched line; Q9 OMS cancel after release cancels open lines and flags picked units for put-back (P8); Q10 new events `wms.wave.*`, `wms.outbound.returned_to_oms`, `wms.count_task.created`.
- **Tests:** unit **154/154** (16 new: planner 14, migration 2); turbo build / lint / typecheck / test green for the service and shared-types; Prettier clean on touched files. New `test/outbound.e2e-spec.ts` (DB `wms_it_outbound`, 7 tests) **not run here**: `.env` has the placeholder password, so every DB e2e suite skips (`POSTGRES_DATABASE=postgres npm run test:e2e` → 1 passed, 55 skipped), and the `oms` role has no CREATEDB. Covered instead by the seed (real services, invariants) and an HTTP smoke on :3104 (wrong bin / SKU, alternatives, OMS cancel after release + duplicate event, batch confirm + replay, draft release, permissions); data reseeded afterwards.
- **Stopped at:** P7 backend done, not committed. Next: run the outbound e2e where a CREATEDB role is available; P7-FE-01.

### Session 10 — 2026-12-18 — P6 floor app (offline handheld PWA)

- **Tasks:** P6-DEC-01, P6-FL-01, P6-FL-02, P6-FL-03, P6-FL-04, P6-FL-05, P6-FL-06.
- **Decision (D-07, chosen by Nisha 18 Dec):** build the floor app with browser APIs only instead of adding `workbox-*`, `idb` and `@zxing/browser`. No change to `package.json` or `package-lock.json`. The packages can still be approved later and swapped in behind the same modules (`lib/store.ts`, `lib/camera.ts`, `public/floor-sw.js`).
- **Done (`app/frontend/platform-web`):**
  - Route `/floor/*` in `App.tsx`, outside `PlatformShell` (full-screen handheld UI). All code in `src/floor/`; styles scoped under `.floor` in `floor.css`.
  - **FL-01 shell:** `public/floor-sw.js` (hand-written service worker, scope `/floor`; caches `index.html`, `env.js` and every `/assets/` file at install; network-first navigations, cache-first assets; never touches API calls), `public/floor.webmanifest`, `public/floor-icon.svg`, install button in Settings (`lib/pwa.ts`). Service worker registers in production builds only. Online / offline, unsent count and last sync on every screen.
  - **FL-02 sign-in:** register from the QR JSON or the typed 10-character code (`/floor/devices/register`); sign-in with employee code + PIN keypad (`/floor/login`); device and session tokens in localStorage (`lib/credentials.ts`). Idle lock after `idleLockMinutes` without touch or key, and also when the server answers `SESSION_IDLE_LOCKED`; unlock with `/floor/unlock`, or **offline** against a PBKDF2-SHA-256 (100k) hash of the PIN made at sign-in (5 wrong tries end the shift). Shift end at `expiresAt` signs out. "Switch user" on the lock screen. `SESSION_INVALID` → sign-in; `DEVICE_REVOKED` / `DEVICE_UNKNOWN` / `DEVICE_TOKEN_EXPIRED` → registration. Supervisor override dialog (`components/SupervisorOverride.tsx`, `/floor/supervisor-pin`), tested from Settings; the P8 weight override will use it. Token renewal button in the last 14 days.
  - **FL-03 scanning:** `components/ScanInput.tsx` (hidden focused input, `inputMode="none"`, Enter/Tab ends a scan; "Type code"; "Camera" via native `BarcodeDetector` where the device has one). `lib/barcode.ts` is a copy of the server's GS1 / EAN / UPC reader plus lookups against the cached masters (case and inner barcodes count as their pack size). Tones and vibration in `lib/feedback.ts` (beep / double beep / long buzz) with a red or amber screen flash; mute in Settings.
  - **FL-04 offline:** IndexedDB database `wms-floor` (stores `floor_events` and `kv`; in-memory fallback where IndexedDB is missing) in `lib/store.ts`. Outbox in `lib/outbox.ts`: monotonic ULIDs as `clientEventId` (same-millisecond actions keep their order), batches of `maxSyncBatch`, applied / duplicate removed, rejected (or a replay of a rejected one) kept in the **Exceptions** inbox with the server's reason until dismissed; a failed call changes nothing. Each event carries the user who did it and is sent only under that user's session. Sync on every action, every 30 s, on reconnect and on "Sync now"; task deltas via `since`. Masters refresh every `masterRefreshMinutes` with `bootstrap?since=`. **4-hour block:** no successful sync for `offlineBlockHours` → new tasks and moves are refused; work in hand can still be finished.
  - **FL-05 screens:** Home (my tasks, queues with counts for Receive / QC / Put-away / Move by permission; Pick / Pack / Count / Return shown as coming in P7–P9; Sync now), queue lists with claim (`/floor/claim`, 409 → "taken"), Lookup (online `/floor/lookup`; offline names the item or bin from the masters), Settings (scanner test with GS1 breakdown, tone test, printer test via `/floor/print`, scale test via Web Serial, language (English only), device facts, install, log out with an unsent-work warning), Help, Exceptions.
  - **FL-06 flows:** Receive (open GRN by id, expected receipt or blind via `receive.start`; lines refer to it by `grnClientEventId` until applied; scan each or type qty; batch + expiry prefilled from GS1 and required when the SKU tracks them; Finish → `receive.finish`), QC (scan to confirm the SKU, accepted / rejected, damage reason, rejected-to, hold batch, note → `qc.result`), Put-away (scan label, suggested bin, scan bin, override reason when different, split across up to 20 bins → one `putaway.complete`), Move (from-bin → item → qty → to-bin → `move`). Pause releases the claim; finishing releases it too (expected-receipt claims are not closed by the server).
- **Tests:** `npx turbo run build lint typecheck test --filter=platform-web` → 4/4 green; web vitest **151 passed** (19 new: `src/floor/lib/lib.test.ts` barcode / ULID / PIN hash / outbox / block / task merge; `src/floor/FloorApp.test.tsx` register → sign-in → Home, put-away offline then sync with override reason, QC with rejection, refused move in Exceptions, 4-hour block, idle lock + unlock, revoked device). Prettier clean on the new files. Read-only probe: running API on :3004 answers `/floor/device` with `401 DEVICE_UNKNOWN` in the format the app parses; web :3000 serves `/floor`, `/floor-sw.js`, `/floor.webmanifest`.
- **Bug found by the tests and fixed:** ULIDs made in the same millisecond were not ordered, so two quick actions could sync out of order. ULIDs are now monotonic.
- **Commit:** none yet — waiting for review.
- **Stopped at:** P6 tasks all ticked; P6 waits only on the P6-D5 founder sign-off.
- **Notes / questions:**
  - Not yet tried on a real handheld against a registered device (needs a device created on the web Devices screen; that writes to the dev DB, so it was not done without asking).
  - After more than 10 minutes with no server contact, the server treats the session as idle; the first sync after reconnecting asks for the PIN once (by design of `authenticateSession`).
  - QC checklist steps and photos are web-only for now: the floor API has no photo upload. A reason that needs a photo is refused on the handheld with a pointer to the web QC queue.
  - The server's `FloorTask` doesn't say whether a receive task is a GRN or an expected receipt; the app reads it from `detail` ("expected …"). A `source` field on the task would be cleaner (small backend change, not made).
  - The camera fallback works only where the browser has `BarcodeDetector` (Chrome on Android); elsewhere the hardware scanner or "Type code" is used.

### Session 9 — 2026-12-14 — Client UI design for the warehouse module

- **Why:** the client shared a target design (orders list screenshot); Order Management moved to it the same day; applied here so both modules look the same. Existing structure, components and routes kept.
- **Look:** new `src/shell/client-design.css` (loaded last in `main.tsx`) maps `--cos-*` and `--wms-*` to the client palette (warm paper ground, deep-green ink) and restyles top bar, buttons (pills), tabs and sub-nav (pill row, active in ink), cards, KPI tiles, tables, empty states. Warehouse/theme CSS files are not edited.
- **Shell:** `PlatformShell.tsx` — light top bar (module chip, breadcrumbs, search, help, alerts, **+ New** create menu: product, expected receipt, blind GRN, stock adjustment, warehouse, bins bulk, order) and a floating module dock (Home, Orders, Warehouse, Books, Recon, AI, Settings; `nav[aria-label=Modules]` kept). Search in the warehouse opens Lookup with the code.
- **Warehouse layout:** `WarehouseLayout.tsx` — card sidebar with collapsible sections from `layout/nav.ts` (built from `sections.ts`; Inbound, Inventory, Setup expand into their screens; planned sections keep their phase badge), auto icon rail below 1360 px, location + acting-user bar kept; pages fill the screen (last panel stretches) with motion (off under reduced motion). Icons in `src/shell/icons.tsx`.
- **Dashboard redesigned** (`pages/DashboardPage.tsx`, same data and permissions): headline stock strip with **Show all metrics**, inbound flow as a 4-step pipeline (due → receiving → QC → put-away), units by stock state beside a **Needs attention** list (negative risk, near-expiry, approvals, blocked batches, overdue receipts, expiring reservations; each links to its filtered list), then expiry / movements / coming next; system and foundation checks folded into a collapsible **System status**. All ledger reason codes now have readable labels.
- **Pending work done:** P4 "draft-edit UI" — `adjustments/:id/edit` reuses the new-adjustment form (reason, note, lines; kind and warehouse fixed), saves via `PUT /wms/adjustments/:id` with the version check; **Edit draft** button on the draft's record. `Select` gained an optional `hint`. Lookup accepts `?code=`; Expected receipts `?new=1` and GRNs `?blind=1` open their create forms (used by + New).
- **Fixed:** `nisha-feat` HEAD failed `tsc -b` (13 errors in `StationsPage.tsx` / `UsersPage.tsx`: `errorText` / `Loading` required `error` but RTK results make it optional). Type-only fix.
- **Tests:** web typecheck, lint, 132/132 (one assertion in `setup.test.tsx` scoped to the page, since the sidebar now links the same setup screens). Screenshots of 16 warehouse pages at 1440 px against the local API.
- **Not changed:** backend, API calls, routes other than the new edit route, data.

### Session 8 — 2026-12-14 — Product setup, users, go-live, platform UI, P6 floor backend + web screens

- **Tasks:** P6-BE-03, P6-BE-04, P6-BE-05, P6-BE-06, P6-FE-01, P6-QA-01; plus SKU form, product CSV import, Users & roles, opening stock upload, platform UI shell (no task IDs; asked for directly).
- **Done (products and go-live):**
  - SKU create/edit form (`/warehouse/catalogue/skus/new`, `/:id/edit`); `PATCH` SKU with tracking-change guard.
  - Product CSV import (`GET /wms/catalogue/skus/import-template`, `POST /wms/catalogue/skus/import`), row-level report.
  - Users & roles (`/wms/users`, screen `/warehouse/setup/users`); grant ladder owner > admin > ops_head > warehouse_manager.
  - Opening stock upload with dry run (`dryRun` on opening balance; nothing is written on a dry run).
- **Done (platform UI):** one shell for every module (`src/shell/PlatformShell.tsx`, `src/theme.css`), Home page at `/`, login at `/login`; warehouse styles now use the shared `--cos-*` tokens. `src/orders/*` not edited (styled through `theme.css` only).
- **Done (P6 backend, `src/floor/`):**
  - `lookup/barcode.ts`: GTIN check digit, GS1 parser (AI 00/01/02/10/11/13/15/17/21/22/240/241/30/37, GS separators, symbology prefixes), GTIN candidate forms.
  - `labels/labels.ts`: ZPL for bin / SKU / put-away / tote (org template overrides), PDF 1.4 written by hand with Code 128 bars (no new dependency).
  - `work/floor-work.service.ts`: bootstrap, tasks (`since` delta), claim (first claim wins, 409 TASK_CLAIMED), release, heartbeat, lookup, print.
  - `work/floor-sync.service.ts`: `/floor/sync`, idempotent per `client_event_id` (replays return `duplicate` with the first result), per-task `occurredAt` order, per-event result, max 200 per batch; events receive.start/line/finish, qc.result, putaway.complete, move. Over-capacity put-away is applied with a `BIN_OVER_CAPACITY` warning (§7.9).
  - Web endpoints `GET /wms/lookup`, `POST /wms/labels/print`. Print-agent contract: `app/backend/warehouse-management-service/docs/print-agent.md`.
- **Done (P6 web):** `/warehouse/setup/stations` (tabs: handheld devices with health, battery, unsynced scans, last seen, add device → one-time code, new code, revoke with reason; stations; printers; scales) and `/warehouse/inventory/lookup`.
- **Tests:** backend unit **138/138**, e2e **49/49** (incl. new `test/floor-work.e2e-spec.ts`, 6 tests: bootstrap, lookup, offline receipt replay, 201-event batch rejected, concurrent claim 200/409, over-capacity warning, heartbeat + ZPL/PDF print), lint, typecheck, build green. Web **132/132** (18 files), lint, typecheck green. Both floor e2e specs now provide a `FILE_STORE` stub because `FloorModule` imports `InboundModule`.
- **Run locally:** API :3004 (rebuilt, P6 endpoints live), web :3009. Smoke: `/wms/devices`, `/wms/stations`, `/wms/printers`, `/wms/lookup`, `/wms/users` → 200.
- **Commit:** this session's work committed and pushed to `nisha-feat` (see `git log`).
- **Stopped at:** P6 backend and web screens done. Progress: **92 of 142 WMS tasks (≈65%)**.
- **Blocked / open:**
  - P6-FL-01…06 (the `/floor` PWA) blocked on **P6-DEC-01 / D-07**: approve floor-app dependencies (service worker, IndexedDB, camera scanning).
  - P6-D5 security durations still await founder approval.
  - The print agent itself is a later deliverable; until then print PDF from the browser.
  - Prettier warnings in `seed.ts`, `warehouse-profile.entity.ts`, `warehouses.dto.ts` were already there at HEAD; left alone.

### Session 7 (continued) — 2026-12-13 — P6 review, verification and record-keeping

- **Review before wiring auth (10 points):** spec + task.md review, extra tables justified
  (floor_sessions, floor_task_claims, floor_rate_limits — no clash with spec tables), rate limits,
  enumeration (one identical PIN failure answer + dummy hash), flows, AUTH_DISABLED, access levels,
  isolation, transaction safety. Deviations D1–D8 reported and decided (see Session 7).
- **Approved diffs applied:** `ServiceAuthGuard` hands `/floor/*` to `FloorAuthGuard` before the
  AUTH_DISABLED check; `FloorModule` in app.module; shared-types `WmsDeviceStatus` formatting.
  New `service-auth.guard.spec.ts` tests the real guard (AUTH_DISABLED on and off, `/FLOOR`, `/flooring`).
- **e2e now uses the real guards:** the stand-in `ProposedPlatformGate` was removed from
  `test/floor.e2e-spec.ts`; `ServiceAuthGuard` + `WmsAccessGuard` run in app order, and a stub
  `AuthClient` fails if ever called.
- **D1/D4/D7 applied:** `POST /wms/devices/register` alias (one-time code only, never a token);
  printer/scale `code` optional (unique when set), station `name` defaults to code; floor role =
  one active warehouse (CHECK `ck_wms_user_location_scopes_floor_location` + unique index
  `uq_wms_user_location_scopes_one_floor`), sign-in ignores all-location floor rows
  (`usableAtDevice`); floor at BLR + qc at DEL both sign in, each with only that warehouse's role.
- **D5 durations:** marked PROPOSED, awaiting founder approval, in shared-types, `floor-secrets.ts`,
  `floor-rate-limiter.ts` and these notes.
- **Verification (final run):** shared-types build, service build (548 dist files), typecheck, lint
  (`--max-warnings=0`), Prettier on touched files — all green. Unit 116/116 (20 suites). e2e 43/43
  with `POSTGRES_DATABASE=postgres`: floor 18, P3 11, P4 10, P5 3, health 1. Migration up → down →
  up on throwaway `wms_mig_check` (dropped after). `oms` still has migrations 0001–0005 only;
  CreateFloor not applied there. `ts-jest` "allowJs" warnings are warnings only.
- **Build/test safety notes:** `npm run build` removes only git-ignored `dist/` + `.tsbuildinfo`;
  e2e suites drop/recreate only `wms_it`, `wms_it_ops`, `wms_it_inbound`, `wms_it_floor`.
- **Record-keeping:** the "Start here" rows (Current phase, Next task, Integration tests, Read first,
  Open questions) were updated earlier today with approval; their previous text is in commit `5037b7f`.
  From now on this file is append-only: the older "Start here" block from 2026-12-11 and all past
  entries stay as they are; corrections go in new dated entries.
- **Still open:** P6-D5 founder approval; D-07 PWA dependencies; Express `trust proxy` for rate limits;
  rate-limit row cleanup; unused `PIN_LOCKED` / `PIN_NOT_SET` codes; pre-existing case-sensitive
  `/wms` check in WmsAccessGuard.
- **Git:** `nisha-feat`, HEAD `5037b7f`, nothing committed or pushed; P6 work is 6 modified code files
  (additions only) + 29 new files.
- **Stopped at:** P6-BE-01/02 done and verified locally. Next: review/commit, then P6-BE-03.

### Session 7 — 2026-12-13 — P6 backend: devices, PIN sign-in, hardware setup

- **D-07:** backend first; `/floor` PWA paused until floor-app dependencies are approved.
- **Migration** `1797292800000-CreateFloor` (not yet on `oms`): printers, scales (code optional,
  unique when set), box_presets, stations (name defaults to code), floor_devices (token, previous-token
  and registration-code hashes), floor_sessions (shift / supervisor; one open shift per device),
  floor_task_claims (one open claim per task), floor_events (append-only), floor_rate_limits;
  `user_location_scopes.pin_set_at`; floor role = exactly one active warehouse (CHECK + unique index).
  Up → down → up checked on a throwaway DB.
- **Backend `src/floor/`:** `/wms/devices` (+ `POST /wms/devices/register` spec alias; QR carries a
  one-time 24 h code, never the device token), re-issue code, edit, revoke, status; `/floor/devices/register`,
  `rotate-token`, `device`, `login`, `unlock`, `logout`, `supervisor-pin`, `me`; `/wms/floor-users` PIN admin;
  stations, printers, scales, box presets. `FloorAuthGuard` (deny by default); `ServiceAuthGuard` hands
  `/floor/*` to it before the AUTH_DISABLED check; `FloorModule` in app.module.
- **Security:** scrypt PINs, SHA-256 tokens, one identical PIN-failure answer + dummy hash, 5-failure
  lockout, Postgres rate limits, sessions pinned to the device's warehouse, override audited under the
  supervisor, no self-override.
- **Tests:** unit 116 (20 suites); e2e 43 (floor 18, P3 11, P4 10, P5 3, health 1), run with
  `POSTGRES_DATABASE=postgres`. Build, typecheck, lint green.
- **P6 decisions (2026-12-13, Nisha):** D1 option A + admin alias; D2 standalone floor_devices; D3 keep
  PIN admin API; D4 hardware codes optional; D6 extra protections kept; D7 floor role one warehouse,
  other roles elsewhere allowed; D8 test print / read in BE-06 / FL-05.
- **P6-D5 — PROPOSED, awaiting founder approval:** PIN lockout 30 min after 5 failures (or admin reset);
  shift 8 h; idle lock 10 min; supervisor override 5 min; device token 90 days, rotation offered in the
  last 14; old token valid 60 min or until the new one is first used; registration code 24 h single use;
  offline after 15 min; rate limits registration 10/15 min per address, PIN 10/5 min per device and
  60/5 min per address.
- **Found, not fixed (pre-existing):** WmsAccessGuard's `/wms` prefix check is case-sensitive.
- **Stopped at:** P6-BE-01/02 done locally, nothing committed. P6-BE-03 not started.

### Session 6 — 2026-12-13 — P5-FE-01 inbound screens

- **Pushed earlier today:** `b44aff4` (P5 backend) and `ccb3535` (docs) to `nisha-feat`.
- **Web (`platform-web /warehouse/inbound`):**
  - Expected receipts: tabs open / due today / overdue / next 7 days / closed; new receipt form; CSV import with "Check file" before "Import".
  - Expected receipt record: Receive / Continue GRN, unloading slot, close short with a reason.
  - GRN list: blind and excess flags; receive without a PO.
  - GRN record: barcode scan (case multiplier), manual SKU entry, line edit (qty, batch, expiry, sample weight), excess banner with Manager approve / reject, problems list, complete count, post, cancel, HTML / ZPL labels, QC results, put-away tasks, trail.
  - QC queue: checklist steps, rejected units, damage reason, photo upload (`POST /wms/files`), vendor return, batch hold.
  - Put-away: my / unassigned / open / ageing / done; take, re-suggest, complete with split bins, override reason, supervisor overfill, client event id.
  - Setup → Put-away rules (conditions → zone / bin / strategy).
  - Thresholds: excess tolerance % and put-away ageing hours.
  - Dashboard: inbound today (received / expected), receiving, QC queue, put-away open, ageing alert; P5 placeholder removed.
- **Backend additions:**
  - Dashboard `inbound` block.
  - Profile entity/DTO expose `receiptExcessTolerancePct` and `putawayAgeingHours`.
  - A GRN started against an overdue receipt sets it back to expected, and the hourly overdue job skips receipts with a GRN.
  - The seed resets wms sequences, so document numbers start at 1001 on every reseed. This affects P4 numbers too.
- **Tests:** web 102 (10 new + dashboard); backend unit 74, integration 25 (dashboard + late-arrival checks added). Typecheck / lint clean.
- **Checked in the browser:** headless screenshots of every inbound screen against the reseeded API.
- **Bugs found and fixed:**
  - QC outcome values are `pass` / `fail` / `partial`.
  - Invalid `<div>` inside `<p>`.
  - Late-arriving receipts stayed "Overdue".
- **Known, not mine:** 22 non-warehouse web files fail `prettier --check` locally (CRLF checkout), like shared-types `index.ts`.
- **Running:** my API on :3104 and web on :3100 (VITE_WAREHOUSE_API_BASE_URL=http://localhost:3104); the :3004 / :3000 processes are untouched and still run older builds.
- **Stopped at:** P5 complete and verified; P5-FE-01 work not committed.

### Session 5 — 2026-12-13 — P5 backend (inbound)

- **Housekeeping:** P4 was already committed (`aa4c987`, docs `ca510b4`); the "not committed" note above was stale.
- **Tasks ticked:** P5-DB-01, P5-BE-01…07. Open: P5-INT-01 (no Books consumer yet), P5-QA-01 (screen-level), P5-FE-01.
- **Migration:** `1797206400000-CreateInbound` — `files`, `inbound_expectations` (+ lines, idempotent `source_id`), `grns`, `grn_lines`, `qc_checks`, `putaway_rules`, `putaway_tasks` (+ lines), 3 sequences; `warehouse_profiles.receipt_excess_tolerance_pct` (5) and `putaway_ageing_hours` (24). Up → down → up on the dev DB.
- **Backend (`src/inbound/`):** pure `grn-rules.ts` + `putaway-engine.ts` (unit-tested); expectations (create, CSV import with dry run and row report, appointment, close short, hourly overdue job, Books PO stub); GRNs (blind when no / closed PO, scan with case/inner multiplier, line edits, sample weigh → `weight_needs_review`, excess approval by a Manager (no self-approval), batch/expiry check, `receipt` posting into received / qc_hold, post → `wms.grn.posted` + `wms.grn.debit_note_requested` + put-away tasks, cancel before booking, ZPL/HTML labels); QC (checklist results, partial accept/reject, photo rule, reject → DMG/QRN bin, optional batch hold, `wms.grn.qc_completed`); put-away (rules CRUD, ranked suggestions that count bins planned for other open tasks, assign, re-suggest, split completion with override reasons, supervisor capacity override, replay-safe `clientEventId`, GRN → `posted` when all tasks done, `wms.putaway.completed`, ageing). `POST/GET /wms/files` (multer from platform-express, 10 MB, JPEG/PNG/WebP/PDF, downloads audited).
- **Shared types:** inbound kinds/statuses, put-away targets/conditions, payloads for `grn.posted`, `debit_note_requested`, `putaway.completed`; errors `EXCESS_APPROVAL_REQUIRED`, `OVERRIDE_REASON_REQUIRED`, `QC_INCOMPLETE`.
- **Seed (`seed-inbound.ts`):** 3 rules, override + `qc_failed` reasons; BLR: 9 expected receipts (today with appointment, overdue ×2, future via CSV and Books stub, closed short), 7 GRNs (counting, excess pending, QC pending, part put away with override and QC photo, posted, blind, cancelled); DEL: 1. Invariants hold.
- **Tests:** unit 74 (10 new); integration 25 (3 new: scenario 2, closed-PO blind GRN, CSV + Books idempotency + overdue). turbo build/typecheck/test + service lint green. HTTP smoke on :3104.
- **Bugs found and fixed:** list queries put `CROSS JOIN` after `WHERE`; put-away replay was rejected by the qty check before reaching the ledger; Postgres typed the SKU-volume parameter as integer; every task got the same empty bin (suggestions now count planned bins).
- **Known, not mine:** `shared-types` `prettier --check` fails locally on `src/index.ts` because of CRLF in this checkout (committed file is fine).
- **P5 decisions taken (need sign-off):** P5-Q1 stock books to the ledger when counting ends (send-to-qc), and excess must be approved _before_ that, so the ledger never holds unapproved excess; P5-Q2 GRN status `posted` means "fully put away" (`posted_at` = the post action); P5-Q3 excess approval uses `wms.stock.approve_adjustment` (Manager/Owner); P5-Q4 QC rejects go to state `damaged` (DMG bin, or QRN for vendor return) — there is no separate vendor-return state.
- **Stopped at:** P5 backend complete and verified; web screens not started. Nothing committed.

### Session 4 — 2026-12-13 — P4 (inventory screens and operations)

- **Tasks ticked:** all P4 (P4-FE-01…06, P4-BE-01…05, P4-QA-01).
- **Migration:** `1797120000000-CreateInventoryOperations` (holds uniqueness + `position_held()`, `held_qty`, batch status columns, adjustments + lines, replenishment rules, move tasks, sequences).
- **Backend:** `src/inventory/operations/` — holds, adjustments (approval chain, FIFO valuation, posting), moves, replenishment (pure planner `replenishment-plan.ts`), batch control + sweep; `ledger.service` allows found-stock into non-receivable bins; strict-FEFO pinning skips held stock; `GET /wms/inventory/bins`; dashboard `operations` block.
- **Web:** `src/warehouse/pages/inventory/` (9 screens + dialogs), sub-nav, routes, dashboard KPIs.
- **Seed:** `seed-operations.ts`; Owner user added to `demo-users.ts`.
- **Tests:** backend unit 64; integration 22 (`test/inventory-ops.e2e-spec.ts` new: holds, thresholds/limit/self/owner, moves, replenishment, scenario 11 recall, expiry sweep, invariants); web 92 (`inventory.test.tsx` new). Typecheck + lint clean for both.
- **Bugs fixed:** sweep destructured `UPDATE … RETURNING` wrongly (pg returns `[rows, count]`); ledger load-more duplicated page 1.
- **Not done:** commit/PR; migration revert on dev DB; draft-edit UI; cron wiring for sweep.
- **Stopped at:** P4 running locally (API :3004 restarted with the new build, web :3000) for the founder demo.

### Session 3 — 2026-12-10/11 — P2 (warehouse setup) + P3 (stock ledger core)

- **Tasks ticked:** all P2 except P2-QA-02; P3-DB-01…04, 06, P3-BE-01…04, 06…09, P3-SEED-01, P3-QA-01…03.
- **Migrations:** `1796947200000-CreateSetupAndCatalogue` (locations, warehouse_profiles, zones, bin_types, bins with `used_*`, skus, sku_barcodes, bundle_components, reason_codes, qc_checklists, label_templates) and `1797033600000-CreateInventoryCore` (batches, partitioned append-only `stock_ledger` + `ensure_ledger_partitions()`, inventory_items, stock_summary, cost_layers, reservations, holds, `refresh_stock_summary()`, `refresh_bin_usage()`, `v_ledger_positions`, `check_invariants()`). Both up → down → up tested.
- **P2 backend** (`src/setup/`, `src/catalogue/skus/`): warehouses (list/get/create/update/open/close/default ship-from/clone, thresholds), zones, bin types, bins (filters incl. aisle/rack/shelf and utilisation band, detail with contents + history, block/unblock with reason code, bulk create with dry run/10k cap/conflicts, CSV import with row report, tree with roll-ups, labels as ZPL or printable HTML with a Code 128 encoder), reason codes, QC checklists, label templates, SKU read-model (list/detail/categories/barcode lookup/create). Every write audited; optimistic `version`.
- **P3 backend** (`src/inventory/`): `LedgerService.post()` — the only way stock changes: validation (batch/expiry flags, bins at the location, blocked/receivable/fixed-SKU, mixing, capacity → `CAPACITY_EXCEEDED` unless forced → `over_capacity`), idempotency via `idempotency_keys`, deterministic locking, ledger rows per posting, positions, summary, bin usage, FIFO cost layers, audit + `wms.stock.changed` outbox event. Reservations (claim on sellable stock; pinned via FEFO + ledger `reserve` at strict-FEFO warehouses; release; expiry job; events). Read APIs: `/wms/inventory`, `/inventory/positions`, `/inventory/available`, `/inventory/skus/:id`, `/batches` with expiry buckets, `/ledger` (keyset + CSV), `/dashboard/summary`, `/system/invariants`. Opening-balance posting. OMS contract types in `@oms/shared-types`.
- **Seed (§18, through the services, deterministic):** 30 reason codes, 6 bin types, label template, 2 QC checklists, BLR-WH1 (default ship-from), DEL-WH2, MUM-WH3 (cool zone, strict FEFO), AMZ-BLR8, IN-TRANSIT; 1,111 bins; 48 SKUs + 3 bundles with EAN-13s; 120 batches across expiry buckets (2 blocked, 1 recalled); ≈60k units via opening balance → put-away → QC / damaged / returned / in-transit / FC; 5 near-full and 2 over-capacity bins; 150 reservations (5 expiring soon, pinned at MUM) and 3 negative-risk SKUs (their pick bins blocked). Users bound to BLR/DEL. Ends with `check_invariants()` = healthy.
- **Web (P2 screens + live dashboard):** setup home, locations list/form/detail, zones, bin types, bins tree + list + detail, bulk-create wizard, CSV import, reason codes / QC, thresholds, SKU catalogue list + detail, working location switcher, Catalogue in sidebar. Dashboard now shows live stock KPIs, units by state, batches by expiry, 7-day movements, negative-risk SKUs (inventory value only with `wms.valuation.read`).
- **Bugs found by tests and fixed:** oversell race — `refresh_stock_summary` computed its values before waiting for the row lock (now plpgsql: lock, then compute); mixing check used `DISTINCT` in a window function; SKU list parameter numbering.
- **Tests:** turbo build/lint/typecheck/test for the 3 workspaces **12/12 green**; backend unit **55**; integration (real Postgres) **12** — posting, idempotent replay, append-only, insufficient stock writes nothing, batch/expiry/capacity/mixing/blocked rules, sellable excludes blocked bins and expired batches, FIFO layers, 30 concurrent reservations → no oversell, strict-FEFO pin + release, bulk create/CSV report, invariants; web vitest **78**. Headless-Chrome screenshots of dashboard, bins and SKUs reviewed.
- **Open (not done):** P2-QA-02 timing test; P3-DB-05 / P3-BE-11 cron-scheduler wiring (runs in-process every 6 h for now); P3-BE-05 consume (comes with picking, P7); P3-BE-10 OMS client (Gaurav); P3-QA-04 50/s load test; P3-QA-05 contract test; holds not seeded (P4). Deviations: labels are printable HTML not PDF; ledger CSV buffered (≤50k rows) not streamed; ≈1,080 seed ledger rows vs ≈2,500 target.
- **Commit:** `7bc1838` P1, `adc7452` P2, `dd9be33` P3 on feature branch `nisha-feat-wms-p1-p3` → fast-forwarded into `nisha-feat` → pushed → PR #23 into `development`, merged (merge commit `63863a1`). Only `dd9be33` builds on its own (shared wiring is in the P3 commit).
- **Stopped at:** P2 + P3 running locally for review.

### Session 2 — 2026-12-10 — P1 (all 18 tasks)

- **Tasks:** P1-DB-01…04, P1-BE-01…08, P1-FE-01…03, P1-QA-01…03.
- **Done (backend, `warehouse-management-service`):**
  - TypeORM + `pg` added (same ranges as order-management, root lockfile). `TypeOrmModule.forRootAsync` (`synchronize: false`, `autoLoadEntities`, entities declare schema `wms`), BullModule.
  - `src/database/data-source.ts`, migration `1796860800000-CreateWmsSchemaAndShared` (schema `wms`, `pgcrypto`, `tenants`, `outbox_events`, `audit_entries` (append-only trigger), `approvals`, `idempotency_keys`, `user_location_scopes` (`UNIQUE NULLS NOT DISTINCT`)). Migration history table is `wms_typeorm_migrations`, so it doesn't collide with order-management's `typeorm_migrations` in the shared `oms` DB.
  - Scripts: `migration:run|revert|show`, `seed`, `db:setup`. CLI loads `.env` via `node --env-file-if-exists`. `predev`/`prestart:dev` delete the stale `.tsbuildinfo` (without it, watch mode emitted nothing and crashed on `dist/main`).
  - `access/`: `WmsAccessGuard` (global, `/wms/*` only): deny by default, `@RequirePermission`, `x-wms-user` dev header only while `AUTH_DISABLED=true`, location scope on params, query and body. `CostStripInterceptor` strips cost/valuation fields without `wms.valuation.read`.
  - `common/`: `OrganisationId` decorator, `WmsError` (stable codes → 409/422 in `exceptionMessage`), list query helper (`page`, `page_size` ≤ 200, whitelisted `sort`, `q`) + `{ data, meta }` envelope.
  - `outbox/`: `OutboxService.enqueue(manager, …)` + `OutboxRelayService` (SKIP LOCKED batches → Bull `wms-events`, job id = event id, records `last_error`). `audit/AuditService`. `files/` `FileStore` + `LocalDiskFileStore` (path-traversal safe; `FILE_STORE_DIR`, `var/` gitignored).
  - Endpoints: `GET /wms/dev/users` (dev only), `GET /wms/me`, `GET /wms/system/status`, `POST /wms/system/ping-event` (`wms.setup.manage`).
  - Seed (P1 scope): tenant `Demo D2C Brand` (id = platform-web `DEV_ORGANISATION_ID`) + 9 demo users from §18. Refuses unless `NODE_ENV=development`.
- **Done (shared-types):** `src/wms.ts`: stock states, reason codes, document kinds, zone/location/bin enums, 32 permission codes, 8 roles + role→permission map (§12, proposed), error codes, event envelope, list response.
- **Done (web, `platform-web` `/warehouse`):** `src/warehouse/` (same pattern as `src/orders/`, which settles D-16): axios `warehouseClient` (Authorization, x-request-id, x-organisation-id, x-wms-user) + RTK Query `warehouseApi` in the store; `WAREHOUSE_API_BASE_URL` in `env.sh`/`vite-env.d.ts`/`.env.example`. Layout with collapsible sidebar (10 sections + UI kit), location switcher (disabled until P2), dev "acting as" switcher, env badge, breadcrumbs. Dashboard: live foundation checks + 10 operations KPIs shown as "Available from Pn" (no fake numbers). Placeholder page per section with phase + spec §. Kit: DataTable, Pagination, SearchInput, FilterBar, StatusBadge/ExpiryBadge, CapacityBar, KpiCard, Drawer, Modal, ConfirmDialog (reason select), form fields, Toast, EmptyState, ErrorState, Skeleton/Spinner, Tabs, Tree, PermissionGate, PageHeader/Breadcrumbs. Styles are plain CSS scoped under `.wms` (matches `orders.css`; no CSS Modules).
- **Tests:** `turbo run build lint typecheck test` for warehouse-management-service, platform-web, shared-types: **12/12 tasks green**; backend jest **41 passed** (migration SQL, errors, pagination, guard, cost strip, outbox relay, file store, health); web vitest **34 passed** (kit + shell). Prettier check clean on changed files. Against real Postgres 16: migration up → down → up OK; seed OK; UPDATE/DELETE on `audit_entries` rejected by trigger; seed refuses `NODE_ENV=production`. Live smoke: 401 without user, 403 unknown user, 403 picker on ping-event, admin ping → outbox → Redis queue. Headless-Chrome screenshots of dashboard + kit reviewed.
- **Commit:** included in `7bc1838` (see session 3).
- **Stopped at:** P1 complete, running locally for review.
- **Notes / questions:**
  - Location-scoped demo users (mgr.blr etc.) currently see all locations because locations don't exist yet; P2 seed binds them.
  - `wms-events` jobs stay "waiting" until consumers exist (OMS/Books, P3+). Expected.
  - The dev DB has one manual `audit_entries` row (`action = 'test'`) from the append-only trigger check; it can't be deleted by design (TRUNCATE if needed).
  - An older WMS process (pre-P1 build) was already holding port 3004 and an older Vite was on 3000 before this session; they were not stopped.

### Session 1 — 2026-12-10 — Plan

- **Tasks:** planning only (no task ID).
- **Done:**
  - Read the full spec (42 pp.) and checked the repo after the five-module restructure: `warehouse-management-service` (port 3004) is still a skeleton; `platform-web` mounts `/warehouse` as a placeholder.
  - Rewrote `task.md` around **10 phases (P1–P10)** with task IDs `P<n>-<area>-<nn>`. Retargeted from the old names (`inventory-api-service`, `oms-ops-web`, `wms-contracts`) to `warehouse-management-service`, `platform-web` and `@oms/shared-types`. Resolved D-02, D-03, D-06, D-14 by following the approved architecture and order-management conventions (`organisation_id` from `x-organisation-id`, no `/v1` prefix).
  - Added "Module status" and the WMS phase table to `PROGRESS.md`.
  - Turned this file into the session handoff file.
- **Tests:** none (documentation only).
- **Stopped at:** plan complete; no WMS code written.
- **Notes:** untracked leftover folders from before the restructure (`app/backend/inventory-api-service`, `order-api-service`, `catalog-api-service`, `payment-api-service`, `app/frontend/oms-ops-web`, `oms-admin-web`, `app/packages/wms-contracts`) are not used. They can be deleted locally once confirmed nothing is needed from them.

---

## Session template (copy for each new session)

```markdown
### Session N — YYYY-MM-DD — <task ID(s)>

- **Tasks:** P?-??-??
- **Done:** what changed (files, endpoints, screens, migrations)
- **Tests:** commands run and results (build / lint / typecheck / test)
- **Commit:** <hash> <message>
- **Stopped at:** exact point
- **Notes / questions:** anything the next session must know
```

After the entry: update **Start here**, tick the task boxes in `task.md`, and update the phase row in `PROGRESS.md` when a phase finishes.
