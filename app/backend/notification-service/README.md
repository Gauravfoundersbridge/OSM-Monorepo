# notification-service

Independent OMS backend service. Port `3008`. Provides `GET /health` and `GET /ping-dependency` to verify its dependency (log-tracer). Environment placeholders are in `.env.example`; environment reads are centralized in `src/config/config.ts`.
