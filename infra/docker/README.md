# Local Docker stack

The local stack uses PostgreSQL and Redis. MongoDB connectivity is intentionally deferred. Copy `.env.example` to `.env` and set a local PostgreSQL password before starting the stack. Service `.env` files are optional; their documented placeholders are in each app's `.env.example`.

| Datastore           | Consumers                                                      | Local port |
| ------------------- | -------------------------------------------------------------- | ---------: |
| PostgreSQL          | auth-service, order-management-service, accounting-service     |       5432 |
| Redis (AOF enabled) | order-management-service, notification-service, cron-scheduler |       6379 |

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

Start the datastores with `docker compose -f infra/docker/docker-compose.yml up -d oms-postgres oms-redis`. Start the service workspaces with `npm run dev`. The PostgreSQL init script creates the `oms` database; Redis persists to a named volume.
