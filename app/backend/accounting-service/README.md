# accounting-service

**Core module: Accounting / Books (reference: Zoho Books; spec: D2C OS Build Spec 3).** Plan and decisions: [`docs/accounting/`](../../../docs/accounting/README.md).

- Port: `3006`
- Built so far (B0 + B1): legal entities, chart of accounts, journals, periods, posting engine, trial balance and general ledger under `/books/*` — API in [`docs/accounting/01-ledger-core.md`](../../../docs/accounting/01-ledger-core.md). Also `GET /health`, `GET /ping-dependency`.
- Tenant: `x-organisation-id` header (until auth tokens carry it); `x-user-id` is recorded as the actor.
- Database: schema `books` in the shared Postgres; `npm run build && npm run migration:run` (env from `.env.example`).
- Tests: `npm test` (unit, no database); `BOOKS_IT_DATABASE_URL=… npm run test:int` (PostgreSQL integration, non-superuser role).
- Env placeholders: `.env.example`; all env reads live in `src/config/config.ts`.
