# Tasks

Roadmap order is defined in `CLAUDE.md` (steps 1–6). Tick items as they merge into `development`.

## Done: scaffold and restructure

- [x] Root npm workspace, Turborepo, TypeScript, formatting, CI gates, generated deploy workflows, Kubernetes base/overlays
- [x] Shared JSON logger and shared types packages
- [x] Platform services: auth, notification, cron-scheduler, log-tracer (skeletons)
- [x] Restructure into five core module services + one `platform-web` shell (2026-12-04)

## Step 1 — Order Management (Clickpost-style) ← current

Scope to confirm with client before building; customisations come in step 2.

- [x] Write module spec: entities, statuses, flows (reference: Clickpost) — `docs/order-management/` (awaiting client sign-off)
- [x] Order intake: create/import orders (manual, CSV, API), order + line items persistence — Phase 1 (10 Dec, local)
- [x] Courier partners: courier master, serviceability by pincode, credentials per courier — Phase 2 (10 Dec, local; live courier APIs in Phase 3/8)
- [x] Courier allocation rules engine (cost, SLA, zone, priority) — Phase 5 (14 Dec, committed locally, validated 14 Dec): warehouse + courier allocation, rules + simulation, SLA
- [x] Shipment creation: AWB, labels, manifests, pickup scheduling — Phase 3 (11 Dec, local; Delhivery sandbox until staging account)
- [x] Tracking: status sync from couriers, unified status model, tracking page — Phase 4 (11 Dec, local)
- [x] Notifications on status change (via notification-service) — Phase 4 (11 Dec; WhatsApp/SES providers not connected)
- [x] NDR management (non-delivery actions, re-attempts) — Phase 6 (14 Dec, committed locally, validated 14 Dec; WhatsApp BSP not connected)
- [ ] RTO and returns / reverse pickup
- [ ] Order management UI in `platform-web` `/orders`

## Step 1 — other modules (after Order Management)

- [ ] Warehouse Management (Unicommerce-style): catalog/SKUs, inventory by location, GRN, pick/pack/dispatch
- [ ] Accounting (Zoho Books-style): chart of accounts, invoices, bills, payments, GST, ledgers, reports
- [ ] Reconciliation portal: waiting for client reference
- [ ] Analytics & Intelligence: base reporting skeleton (full build is step 5)

## Later steps

- [ ] Step 2: client customisations per module
- [ ] Step 3: interlink modules (events/clients for order → warehouse → accounting → reconciliation → analytics)
- [ ] Step 4: external portal integrations with API keys (Amazon, Flipkart, Shiprocket, Shopify, …), per-portal data mapping and receipts
- [ ] Step 5: intelligence portal reporting
- [ ] Step 6: AI learning in the intelligence portal

## Platform backlog

- [ ] Real authentication, users/roles, JWT policy (design: `docs/platform/login-and-roles.md`)
- [ ] Notification delivery and retry policy
- [ ] Decide whether and where MongoDB is needed
- [ ] Mobile app screens (`app/mobile/oms-mobile-flutter`)
