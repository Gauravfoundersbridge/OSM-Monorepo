# order-management-service

**Core module: Order Management (reference: Clickpost).** Order intake from channels, courier allocation, shipment creation/labels, tracking, NDR and RTO/returns. Built first.

- Port: `3002`
- Endpoints: `GET /health`, `GET /ping-dependency` (calls warehouse-management-service)
- Env placeholders: `.env.example`; all env reads live in `src/config/config.ts`.
- Plan and status: see `/CLAUDE.md` and `/PROGRESS.md` at the repo root.
