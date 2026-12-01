# inventory-api-service

Independent OMS backend service. Port `3004`. Provides `GET /health` and `GET /ping-dependency` to verify its dependency (catalog-api-service). Environment placeholders are in `.env.example`; environment reads are centralized in `src/config/config.ts`.
