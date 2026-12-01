# payment-api-service

Independent OMS backend service. Port `3006`. Provides `GET /health` and `GET /ping-dependency` to verify its dependency (order-api-service). Environment placeholders are in `.env.example`; environment reads are centralized in `src/config/config.ts`.
