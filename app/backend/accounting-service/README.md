# accounting-service

**Core module: Accounting (reference: Zoho Books).** Chart of accounts, invoices, bills, payments, GST/tax, ledgers and financial statements. Replaces the former payment skeleton.

- Port: `3006`
- Endpoints: `GET /health`, `GET /ping-dependency` (calls order-management-service)
- Env placeholders: `.env.example`; all env reads live in `src/config/config.ts`.
- Plan and status: see `/CLAUDE.md` and `/PROGRESS.md` at the repo root.
