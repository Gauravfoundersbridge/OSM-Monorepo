# Progress

Session handoff file. **Read this after `CLAUDE.md` at the start of every session; update it at the end.**

## Where we are

- **Current step:** Step 1 (build like reference), **Order Management (Clickpost-style)** first.
- **Current state:** Repository restructured into the five-module layout. All services are still skeletons (health + dependency ping only). No business entities yet.
- **Next action:** Write the Order Management module spec (entities, statuses, flows modelled on Clickpost), get sign-off, then build order intake in `order-management-service`.

## Service map (after restructure)

| Module / role            | Service                                                            | Port | Came from                                             |
| ------------------------ | ------------------------------------------------------------------ | ---: | ----------------------------------------------------- |
| Order Management         | `order-management-service`                                         | 3002 | `order-api-service`                                   |
| Warehouse Management     | `warehouse-management-service`                                     | 3004 | `inventory-api-service` (+catalog)                    |
| Accounting               | `accounting-service`                                               | 3006 | `payment-api-service`                                 |
| Reconciliation           | `reconciliation-service`                                           | 3010 | new (took `catalog-api-service` slot)                 |
| Analytics & Intelligence | `analytics-service`                                                | 3012 | new                                                   |
| Platform                 | auth 3020, log-tracer 3021, cron-scheduler 3022, notification 3008 |      | unchanged                                             |
| Web shell                | `platform-web`                                                     | 3000 | `oms-ops-web`; `oms-admin-web` removed (now `/admin`) |

## Open questions (need client/lead answers)

1. Reconciliation portal: client still to send the reference product.
2. Customisations per module (step 2): pending from client.
3. Clickpost scope for v1: confirm which features (allocation, NDR, returns, tracking page, EDD) are in the first cut.
4. Step 4 placement: do portal integrations (Amazon, Flipkart, Shiprocket, Shopify) live inside the owning module (orders/couriers in order-management, settlements in reconciliation) or in a separate integration service? Decide before step 4.
5. Persistence for warehouse, reconciliation, analytics: PostgreSQL like the others, or something else for analytics?
6. Dependency vulnerabilities (CI `npm-audit` and `osv-scanner` fail, also on `main` before the restructure): ~65 advisories, fixable only by major upgrades — NestJS 10→12, Vite 5→8, Vitest 2→5, React Router 6→7, TypeORM 0.3→1, Sentry 8→11, typescript-eslint 7→8, rimraf 5→6. Needs approval (hard rule 10) and should be its own PR.

## Session log

### 2026-12-04

- Created branches from `main`: `development`, `gaurav-feat`, `nisha-feat`, `satyam-feat`; pushed to origin.
- Old uncommitted local work on `main` (ops-web dashboard page, package.json edits) was set aside in `git stash` as `stash@{0}` "pre-reset local changes 2026-12-04" — recoverable, not part of the new plan.
- Recorded client plan (5 modules, 6 steps) in `CLAUDE.md`; rewrote `TASKS.md` around it.
- Restructured services to the five-module layout (table above): renamed services/env vars/clients/k8s/compose/workflows, added `reconciliation-service` and `analytics-service`, merged the two web apps into `platform-web` with one route per module.
- Replaced `STATUS.md` with this file.
- Fixed three startup bugs inherited from the scaffold (no backend service could boot before):
  - `pino-http` (peer of `nestjs-pino`) was never installed because `.npmrc` sets `legacy-peer-deps=true`; now an explicit dependency of every backend service.
  - `notifications` Bull queue was registered in `AppModule` but injected from child modules; now registered in `OrdersModule` / `SchedulerModule`.
  - `prebuild` removed `dist` but kept `.tsbuildinfo`, so incremental rebuilds emitted partial output; `prebuild`/`clean` now remove `.tsbuildinfo` too.
- Fixed CI `trivy-config` findings (pre-existing): every k8s deployment now runs non-root with a read-only root filesystem, no privilege escalation, all capabilities dropped, RuntimeDefault seccomp and an `emptyDir` at `/tmp`. Containers listen on 8080 (non-root cannot bind 80); Services still expose 80, so in-cluster URLs are unchanged. `platform-web` uses `nginxinc/nginx-unprivileged` and writes `env.js` to `/tmp`.
- Verified: build, typecheck, lint, tests, prettier pass; all 9 backend services boot and answer `/health`; `ping-dependency` and order `ping-chain` (HTTP + Redis queue) succeed.
