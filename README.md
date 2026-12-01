# OMS Management

OMS is an order-management monorepo scaffold. This Step 1 establishes workspace tooling, independent service skeletons, local infrastructure, and deployment templates; domain behavior and real database entities are deferred to Step 2.

## Repository structure

```text
app/
  backend/       independent NestJS services
  frontend/      oms-admin-web and oms-ops-web
  mobile/        oms-mobile-flutter (not an npm workspace)
  packages/      shared libraries only
infra/           Docker, Kustomize, deployment registry and scripts
.pipeline/       image version/build/deploy helpers
docs/runbooks/   CI/CD and local development guides
```

Services use three communication patterns: synchronous HTTP through typed clients, asynchronous Redis/Bull jobs, and auth-token verification against auth-service. Audit/request records are sent to log-tracer. PostgreSQL is wired for auth/order/payment; MongoDB connectivity is intentionally deferred.

## Commands

| Command                                     | Purpose                                             |
| ------------------------------------------- | --------------------------------------------------- |
| `npm install`                               | Install workspaces and update the one root lockfile |
| `npm run dev`                               | Run workspace development tasks in parallel         |
| `npm run build`                             | Build all workspaces                                |
| `npm run typecheck`                         | Typecheck all workspaces                            |
| `npm run lint`                              | Lint all workspaces                                 |
| `npm test`                                  | Run workspace tests                                 |
| `npm run format` / `npm run format:check`   | Format/check supported repository files             |
| `npm run start:dev -w order-api-service`    | Run one backend service                             |
| `python3 infra/scripts/render-workflows.py` | Regenerate service deployment workflows             |

## Ports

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
| PostgreSQL            | 5432 |
| Redis                 | 6379 |

See [CLAUDE.md](CLAUDE.md), [local Docker runbook](docs/runbooks/docker-local-dev.md), [CI gates](docs/runbooks/ci-gates.md), and [CI/CD runbook](docs/runbooks/cicd.md).
