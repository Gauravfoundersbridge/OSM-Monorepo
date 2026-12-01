# cron-scheduler

Independent OMS backend service. Port `3022`. Provides `GET /health` and `GET /ping-dependency` to verify its dependency (notification-service). Environment placeholders are in `.env.example`; environment reads are centralized in `src/config/config.ts`.
