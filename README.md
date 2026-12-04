# Commerce Operations Platform (oms-management)

[![CI](https://github.com/Gauravfoundersbridge/OSM-Monorepo/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Gauravfoundersbridge/OSM-Monorepo/actions/workflows/ci.yml)

Monorepo for a commerce operations platform with five core modules (Order Management, Warehouse Management, Accounting, Reconciliation, Analytics & Intelligence), each an independent NestJS service, plus shared platform services and one web app. Plan, rules and module references: [CLAUDE.md](CLAUDE.md). Current state: [PROGRESS.md](PROGRESS.md).

## Repository structure

```text
app/
  backend/       5 core module services + 4 platform services (NestJS)
  frontend/      platform-web (one section per module)
  mobile/        oms-mobile-flutter (not an npm workspace)
  packages/      shared libraries only
infra/           Docker, Kustomize, deployment registry and scripts
.pipeline/       image version/build/deploy helpers
docs/runbooks/   CI/CD and local development guides
```

Services use three communication patterns: synchronous HTTP through typed clients, asynchronous Redis/Bull jobs, and auth-token verification against auth-service. Audit/request records are sent to log-tracer. PostgreSQL is wired for auth/order-management/accounting; MongoDB connectivity is intentionally deferred.

## Getting started

Use Node.js `22.23.4` (see `.nvmrc`) and npm `10` or newer:

```sh
npm ci
npm run build
npm run typecheck
npm run lint
npm test
```

To run the local datastores, configure `infra/docker/.env` from `infra/docker/.env.example`, then follow the [Docker local development runbook](docs/runbooks/docker-local-dev.md). Service-specific environment templates are in each app directory.

Generated deployment workflows are opt-in. They remain skipped until the GitHub repository variable `DEPLOYMENTS_ENABLED` is set to `true` and the AWS/OIDC and cluster configuration is complete; see the [CI/CD runbook](docs/runbooks/cicd.md).

## Commands

| Command                                         | Purpose                                             |
| ----------------------------------------------- | --------------------------------------------------- |
| `npm install`                                   | Install workspaces and update the one root lockfile |
| `npm run dev`                                   | Run workspace development tasks in parallel         |
| `npm run build`                                 | Build all workspaces                                |
| `npm run typecheck`                             | Typecheck all workspaces                            |
| `npm run lint`                                  | Lint all workspaces                                 |
| `npm test`                                      | Run workspace tests                                 |
| `npm run format` / `npm run format:check`       | Format/check supported repository files             |
| `npm run start:dev -w order-management-service` | Run one backend service                             |
| `python3 infra/scripts/render-workflows.py`     | Regenerate service deployment workflows             |

## Ports

| Component                    | Port |
| ---------------------------- | ---: |
| platform-web                 | 3000 |
| order-management-service     | 3002 |
| warehouse-management-service | 3004 |
| accounting-service           | 3006 |
| notification-service         | 3008 |
| reconciliation-service       | 3010 |
| analytics-service            | 3012 |
| auth-service                 | 3020 |
| log-tracer                   | 3021 |
| cron-scheduler               | 3022 |
| PostgreSQL                   | 5432 |
| Redis                        | 6379 |

See [CLAUDE.md](CLAUDE.md), [local Docker runbook](docs/runbooks/docker-local-dev.md), [CI gates](docs/runbooks/ci-gates.md), and [CI/CD runbook](docs/runbooks/cicd.md).
