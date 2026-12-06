# order-management-service

**Core module: Order Management (reference: Clickpost).** Order intake from channels, courier allocation, shipment creation/labels, tracking, NDR and RTO/returns. Built first.

- Port: `3002`
- Endpoints: `GET /health`, `GET /orders/ping-dependency`, `GET /orders/ping-chain`
- Env placeholders: `.env.example`; all env reads live in `src/config/config.ts`.
- Migrations: `npm run build` then `npm run migration:run` / `migration:revert` / `migration:show` (Postgres settings from the shell env).

## Orders API (G-P6)

Every call sends `x-organisation-id: <uuid>` (temporary until real login, B-14; then it comes from the token).

| Method | Path                      | Purpose                                                                                                                                                                                                                                                                                      |
| ------ | ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| POST   | `/orders`                 | Create an order with line items. Totals are computed server-side. `201` new, `200` when `channelOrderId` already exists (existing order returned), `409` duplicate `orderNumber`                                                                                                             |
| GET    | `/orders`                 | List: `status`, `paymentMode`, `channel`, `search` (order no., channel id, name, phone), `from`, `to`, `page`, `pageSize` (≤100) → `{ items, total, page, pageSize }`                                                                                                                        |
| GET    | `/orders/stats`           | Dashboard figures: totals by status and payment mode, booked value, pending COD, average order value, orders today, last 14 days (IST)                                                                                                                                                       |
| GET    | `/orders/import/template` | Sample CSV (one row per line item; rows sharing `order_number` form one order)                                                                                                                                                                                                               |
| POST   | `/orders/import`          | `multipart/form-data`, field `file` (.csv, ≤2 MB, ≤5,000 rows, ≤1,000 orders). Always `200` with `{ totalRows, totalOrders, created, duplicates, failed, results[] }`; each result lists its file line numbers and errors. Re-uploading a file returns `duplicate` instead of creating twice |
| GET    | `/orders/:id`             | One order with its lines                                                                                                                                                                                                                                                                     |
| POST   | `/orders/:id/cancel`      | `{ reason }`; allowed before pickup (`new` … `pickup_scheduled`), else `409`                                                                                                                                                                                                                 |

Validation errors return `400` with the standard error shape plus `errors: string[]`.

Totals: subtotal = Σ qty × unit price; line tax on (qty × price − line discount); total = subtotal − discounts + tax + shipping; COD amount = total for COD orders.

- Plan and status: see `/CLAUDE.md` and `/PROGRESS.md` at the repo root.
