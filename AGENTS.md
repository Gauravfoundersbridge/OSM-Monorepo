# OMS Management

## What this repo is

An npm-workspace monorepo scaffold for the Order Management System. Step 1 establishes independent service skeletons and delivery tooling; domain rules, real authentication, and database entities belong to Step 2.

## Architecture

Approved architecture; do not restructure without sign-off:

- Every backend service is an independent NestJS app with its own package, entry point, configuration, port, and container.
- `app/packages/` contains libraries only; it must never host a server or listen on a port.
- Services communicate through synchronous HTTP clients, Redis/Bull jobs, and shared auth-token verification.
- PostgreSQL/TypeORM connection scaffolding is used by auth, order, and payment services. MongoDB connectivity is intentionally deferred.
- Services emit audit records to log-tracer; outbound HTTP clients forward `Authorization` and `x-request-id`.

| Component             | Port |
| --------------------- | ---: |
| oms-ops-web           | 3000 |
| order-api-service     | 3002 |
| inventory-api-service | 3004 |
| catalog-api-service   | 3005 |
| payment-api-service   | 3006 |
| notification-service  | 3008 |
| oms-admin-web         | 5173 |
| auth-service          | 3020 |
| log-tracer            | 3021 |
| cron-scheduler        | 3022 |

## Hard rules

1. Use npm workspaces and the single root `package-lock.json`; no yarn, pnpm, or per-app lockfiles. `yarn.lock` and `pnpm-lock.yaml` stay ignored.
2. Node is pinned by `.nvmrc` to `22.23.4`; root engine and package-manager declarations are authoritative.
3. Use Turborepo 2.x for workspace tasks.
4. Keep each backend service independent; libraries only go in `app/packages/`.
5. Never commit secrets; commit `.env.example` placeholders only.
6. Do not add unapproved tools, including Husky, lint-staged, Nx, Lerna, or Terraform.
7. Check `TASKS.md` before starting new work.
8. Go step by step: one service or feature per reviewed commit.
9. `.github/workflows/<service>.yml` files are generated; edit the template/generator and rerun `python3 infra/scripts/render-workflows.py`.
10. Ask before adding deferred tooling or changing the approved architecture.

## Commands

| Command                          | Purpose                                         |
| -------------------------------- | ----------------------------------------------- |
| `npm run dev`                    | Run workspace development tasks                 |
| `npm run build`                  | Build all workspaces                            |
| `npm run lint`                   | Lint all workspaces                             |
| `npm run typecheck`              | Typecheck all workspaces                        |
| `npm test`                       | Run workspace tests                             |
| `npm run format`                 | Format supported source and documentation files |
| `npm run start:dev -w <service>` | Run one backend service in watch mode           |

## Read these, in order

1. `CLAUDE.md`
2. `STATUS.md`
3. `TASKS.md`
4. `.claude/skills/*/SKILL.md`

When in doubt: stop and ask.
