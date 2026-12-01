# Local Docker stack

The local stack uses PostgreSQL and Redis. MongoDB connectivity is intentionally deferred. Copy `.env.example` to `.env` and set a local PostgreSQL password before starting the stack. Service `.env` files are optional; their documented placeholders are in each app's `.env.example`.

| Datastore           | Consumers                                               | Local port |
| ------------------- | ------------------------------------------------------- | ---------: |
| PostgreSQL          | auth-service, order-api-service, payment-api-service    |       5432 |
| Redis (AOF enabled) | order-api-service, notification-service, cron-scheduler |       6379 |

| Component             | Port |
| --------------------- | ---: |
| oms-admin-web         | 5173 |
| oms-ops-web           | 3000 |
| order-api-service     | 3002 |
| inventory-api-service | 3004 |
| catalog-api-service   | 3005 |
| payment-api-service   | 3006 |
| notification-service  | 3008 |
| auth-service          | 3020 |
| log-tracer            | 3021 |
| cron-scheduler        | 3022 |

Start the datastores with `docker compose -f infra/docker/docker-compose.yml up -d oms-postgres oms-redis`. Start the service workspaces with `npm run dev`. The PostgreSQL init script creates the `oms` database; Redis persists to a named volume.
