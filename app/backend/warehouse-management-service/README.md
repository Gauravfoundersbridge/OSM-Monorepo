# warehouse-management-service

**Core module: Warehouse Management (reference: Unicommerce).** Catalog/SKUs, inventory across locations, inward (GRN), picking, packing, dispatch. Absorbs the former inventory and catalog skeletons.

- Port: `3004`
- Endpoints: `GET /health`, `GET /ping-dependency` (calls order-management-service)
- Env placeholders: `.env.example`; all env reads live in `src/config/config.ts`.
- Plan and status: see `/CLAUDE.md` and `/PROGRESS.md` at the repo root.
