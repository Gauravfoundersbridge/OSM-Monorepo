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
- [ ] Order intake: create/import orders (manual, CSV, API), order + line items persistence (tables + migration done, G-P4)
- [ ] Courier partners: courier master, serviceability by pincode, credentials per courier
- [ ] Courier allocation rules engine (cost, SLA, zone, priority)
- [ ] Shipment creation: AWB, labels, manifests, pickup scheduling
- [ ] Tracking: status sync from couriers, unified status model, tracking page
- [ ] Notifications on status change (via notification-service)
- [ ] NDR management (non-delivery actions, re-attempts)
- [ ] RTO and returns / reverse pickup
- [ ] Order management UI in `platform-web` `/orders`

## Step 1 — other modules (after Order Management)

- [ ] Warehouse Management (Unicommerce-style): catalog/SKUs, inventory by location, GRN, pick/pack/dispatch
- [ ] Accounting (Zoho Books-style, Spec 3; plan in `docs/accounting/README.md`, owner Satyam)
  - [x] B0 foundation: `books` schema, RLS, paise money, numbering, legal entities
  - [x] B1 ledger core: chart of accounts, journals, periods and locks, posting engine, trial balance, general ledger
  - [x] B1 Zoho parity (backend): account types, templates, recurring journals, clone/bulk, balances, ledger lookups
  - [x] B1 screens in `platform-web` `/accounting` (`docs/accounting/03-b1-screens.md`)
  - [x] B2 tax engine backend: GST, TDS, TCS, GST registrations (`docs/accounting/04-b2-tax.md`)
  - [x] B2 screens in `platform-web` `/accounting` (`docs/accounting/05-b2-screens.md`)
  - [ ] B3 sales (five parts, ADR-B011)
    - [x] B3a contacts and items backend (`docs/accounting/06-b3a-contacts-items.md`)
    - [x] B3a screens (`docs/accounting/07-b3a-screens.md`)
    - [x] B3b invoices backend (`docs/accounting/08-b3b-invoices.md`)
    - [x] B3b invoice screens (`docs/accounting/09-b3b-screens.md`)
    - [x] B3c payments received and credit notes backend (`docs/accounting/10-b3c-payments-credit-notes.md`)
    - [x] B3c screens (`docs/accounting/11-b3c-screens.md`)
    - [x] B3d estimates, sales orders, delivery challans, recurring invoices backend (`docs/accounting/12-b3d-sales-documents.md`)
    - [x] B3d screens (`docs/accounting/13-b3d-screens.md`)
    - [x] B3e PDFs, statements, sending, reminders, import/export backend (`docs/accounting/14-b3e-documents-messaging.md`)
    - [x] B3e screens (`docs/accounting/15-b3e-screens.md`)
  - [x] B4 purchases backend: POs, goods received, bills (three-way match, GRNI, landed cost, TDS), vendor credits, payments made, expenses, payment runs (`docs/accounting/16-b4-purchases.md`)
  - [x] B4 screens: Purchases menu, three-way match handling, payment runs, vendor bank details (`docs/accounting/17-b4-screens.md`)
  - [ ] B4 documents inbox (OCR): waits on provider and file storage
  - [x] B5 banking backend: accounts and opening balances, CSV statement import (HDFC, ICICI, generic), rules, matching, reconciliation, transfers, loans (`docs/accounting/18-b5-banking.md`)
  - [x] B5 screens: Banking menu, line panel, statement import, reconciliation, rules, transfers, loans (`docs/accounting/19-b5-screens.md`)
  - [ ] B5 account-aggregator feeds: waits on a TSP
  - [x] B6 GST and compliance backend: GSTR-1 JSON and lock, GSTR-3B set-off, 2B matching, ITC register, RCM, e-invoice, e-way bill, filing calendar, TDS challans, 26Q, 26AS, TCS (`docs/accounting/21-b6-gst-compliance.md`)
  - [x] B6 screens (`docs/accounting/22-b6-screens.md`)
  - [x] B7 backend: §9 default rules with OMS invoices and credit notes, tie-outs, close checklist, foreign currency, opening balances, Tally (`docs/accounting/23-b7-automation-close.md`)
  - [x] B7 screens (`docs/accounting/24-b7-screens.md`)
  - [x] B8a backend: report viewer, P&L, balance sheet, cash flow, AR/AP ageing, exports, views, schedules (`docs/accounting/25-b8a-reports.md`)
  - [x] B8a screens (`docs/accounting/26-b8a-screens.md`)
  - [x] B8b rest of the report catalogue (`docs/accounting/27-b8b-reports.md`)
  - [x] B8c auditor pack and auditor access (`docs/accounting/28-b8c-audit.md`)
  - [x] B8d acceptance scenarios and performance (`docs/accounting/29-b8d-acceptance-performance.md`)
  - [ ] Books parity sign-off on a pilot brand (Spec 3 §17) · [ ] scenario 14 and roles after B-14
  - [ ] B6 with a GSP (when one is chosen)
  - [x] Books screens in the platform design of 14 Dec (`docs/accounting/20-books-design.md`)
  - [ ] Mount Books in the platform shell (route, `modules.ts`, shared files) — with Gaurav/Nisha
  - [x] B6 GST outputs: e-invoice, e-way bill, GSTR-1/3B, 2B reconciliation, TDS returns data
  - [ ] B7 automatic postings from OMS/WMS/Recon events, control tie-outs, period close, opening balances, Tally
  - [ ] B8 report catalogue, auditor pack, acceptance scenarios, performance
  - [ ] Accounting screens in `platform-web` `/accounting`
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
