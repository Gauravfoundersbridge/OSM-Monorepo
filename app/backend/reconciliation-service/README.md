# reconciliation-service

**Core module: Reconciliation Portal (reference: to be shared by client).** Matches orders, shipments, marketplace/courier settlements and payments; flags mismatches.

- Port: `3010`
- Endpoints: `GET /health`, `GET /ping-dependency` (calls accounting-service)
- Env placeholders: `.env.example`; all env reads live in `src/config/config.ts`.
- Plan and status: see `/CLAUDE.md` and `/PROGRESS.md` at the repo root.
