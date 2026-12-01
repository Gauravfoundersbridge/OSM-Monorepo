# log-tracer

Independent OMS backend service. Port `3021`. Provides `GET /health` and `GET /ping-dependency` to verify its dependency (auth-service). Environment placeholders are in `.env.example`; environment reads are centralized in `src/config/config.ts`.
