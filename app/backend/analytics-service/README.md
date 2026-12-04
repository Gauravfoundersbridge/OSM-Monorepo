# analytics-service

**Core module: Analytics & Intelligence (no market reference).** Cross-module reporting (step 5) and AI learning (step 6).

- Port: `3012`
- Endpoints: `GET /health`, `GET /ping-dependency` (calls order-management-service)
- Env placeholders: `.env.example`; all env reads live in `src/config/config.ts`.
- Plan and status: see `/CLAUDE.md` and `/PROGRESS.md` at the repo root.
