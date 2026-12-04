# Commerce Operations Platform (repo: oms-management)

## What this repo is

An npm-workspace monorepo for a commerce operations platform made of **five core modules**. Each core module is one independent backend service; shared concerns (auth, notifications, logging, scheduling) are platform services. One web app (`platform-web`) hosts every module as a section.

**Current focus: Order Management (Clickpost-style), Step 1.** Check `PROGRESS.md` for exactly where work stopped.

## The five core modules

| #   | Module                   | Service                        | Port | Reference product          |
| --- | ------------------------ | ------------------------------ | ---: | -------------------------- |
| 1   | Order Management         | `order-management-service`     | 3002 | Clickpost                  |
| 2   | Warehouse Management     | `warehouse-management-service` | 3004 | Unicommerce                |
| 3   | Accounting               | `accounting-service`           | 3006 | Zoho Books                 |
| 4   | Reconciliation Portal    | `reconciliation-service`       | 3010 | Client will send reference |
| 5   | Analytics & Intelligence | `analytics-service`            | 3012 | None in market (our own)   |

Platform services (shared by all modules): `auth-service` 3020, `log-tracer` 3021, `cron-scheduler` 3022, `notification-service` 3008. Web: `platform-web` 3000 (routes `/orders`, `/warehouse`, `/accounting`, `/reconciliation`, `/analytics`, `/admin`). Datastores: PostgreSQL 5432, Redis 6379.

## Client roadmap (the 6 steps)

Work proceeds in this order. Do not start a later step for a module before the earlier one is signed off.

1. **Build each module like its reference product** (Clickpost, Unicommerce, Zoho Books, client's reconciliation reference).
2. **Apply client customisations** to each module (client will provide them per module).
3. **Interlink modules** so data flows between them (e.g. order → warehouse pick → invoice in accounting → reconciliation → analytics).
4. **External portal integrations via API keys**: Amazon, Flipkart, Shiprocket, Shopify, etc. Each portal has different data points; store and map each portal's payloads/receipts per portal, never force one shape.
5. **Intelligence portal** for cross-module reporting (analytics-service).
6. **AI learning** enabled inside the intelligence portal.

## Architecture

Approved architecture (restructured 2026-12-04 to the five-module layout); do not restructure further without sign-off:

- Every backend service is an independent NestJS app with its own package, entry point, configuration, port, container, and k8s base.
- Inside a core service, each business area is a NestJS module folder under `src/<area>/` (e.g. `src/shipments/`, `src/tracking/`, `src/ndr/` in order-management). Keep areas inside the owning service; do not create a new service for a sub-area without sign-off.
- `app/packages/` contains libraries only; it must never host a server or listen on a port. Cross-service DTO/event types go in `@oms/shared-types`.
- Services communicate through typed HTTP clients (`src/clients/`), Redis/Bull jobs, and shared auth-token verification. A module never reads another module's database tables. Interlinking (step 3) uses these same channels.
- PostgreSQL/TypeORM connection scaffolding is wired in auth, order-management, and accounting. Warehouse, reconciliation, and analytics get it when their persistence is designed. MongoDB is deferred.
- Services emit audit records to log-tracer; outbound HTTP clients forward `Authorization` and `x-request-id`.
- Service list source of truth: `infra/services.json` (drives generated workflows). Adding a service means: app folder, `infra/base/<svc>`, both overlays, compose, services.json, `.vscode/settings.json`, shared-types `ServiceName`, every service's `config.ts`/`service-clients.ts`/`clients.module.ts`/`.env.example`, then rerun the workflow generator.

## Branches

- `main`: released code. `development`: integration branch.
- Personal branches: `gaurav-feat`, `nisha-feat`, `satyam-feat` (created from `main`).
- Flow: personal branch → PR into `development` → PR into `main`. Never push directly to `main`.

## Hard rules

1. Use npm workspaces and the single root `package-lock.json`; no yarn, pnpm, or per-app lockfiles. `yarn.lock` and `pnpm-lock.yaml` stay ignored.
2. Node is pinned by `.nvmrc` to `22.23.4`; root engine and package-manager declarations are authoritative.
3. Use Turborepo 2.x for workspace tasks.
4. Keep each backend service independent; libraries only go in `app/packages/`.
5. Never commit secrets; commit `.env.example` placeholders only. Portal API keys (step 4) are runtime secrets, never in code or manifests.
6. Do not add unapproved tools, including Husky, lint-staged, Nx, Lerna, or Terraform.
7. Read `PROGRESS.md` and `TASKS.md` before starting new work.
8. Go step by step: one service or feature per reviewed commit.
9. `.github/workflows/<service>.yml` files are generated; edit the template/generator and rerun `python3 infra/scripts/render-workflows.py`.
10. Ask before adding deferred tooling or changing the approved architecture.
11. **At the end of every working session, update `PROGRESS.md`** (what was done, where it stopped, next step, open questions) and tick items in `TASKS.md`.

## Commands

| Command                                     | Purpose                                         |
| ------------------------------------------- | ----------------------------------------------- |
| `npm run dev`                               | Run all services and the web app                |
| `npm run build`                             | Build all workspaces                            |
| `npm run lint`                              | Lint all workspaces                             |
| `npm run typecheck`                         | Typecheck all workspaces                        |
| `npm test`                                  | Run workspace tests                             |
| `npm run format`                            | Format supported source and documentation files |
| `npm run start:dev -w <service>`            | Run one backend service in watch mode           |
| `python3 infra/scripts/render-workflows.py` | Regenerate per-service deploy workflows         |

## Read these, in order

1. `CLAUDE.md`
2. `PROGRESS.md`
3. `TASKS.md`
4. `.claude/skills/*/SKILL.md`

When in doubt: stop and ask.
