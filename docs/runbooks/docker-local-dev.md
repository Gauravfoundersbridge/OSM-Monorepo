# Docker local development

Copy `infra/docker/.env.example` to `infra/docker/.env` and replace its placeholder. The Compose file keeps one container per backend/frontend workspace and points service URLs at Compose DNS names. MongoDB is not wired yet; data-access work is deferred.

| Datastore  | Consumers                                                      | Port |
| ---------- | -------------------------------------------------------------- | ---: |
| PostgreSQL | auth-service, order-management-service, accounting-service     | 5432 |
| Redis      | order-management-service, notification-service, cron-scheduler | 6379 |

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

Run `docker compose -f infra/docker/docker-compose.yml up -d oms-postgres oms-redis` followed by `npm run dev`. The web apps use runtime environment values from `window.__ENV__` and target `localhost` services in the browser.
