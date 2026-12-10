# OMS ClickPost replica — phase tracker

Source: `D2C-OS-Spec-1-OMS-Orders-and-Shipping.pdf` (Build Spec 1, 7 Dec 2026). Phases 1–8 = ClickPost replica; 9–10 complete the spec.
Status: `[ ]` to do · `[~]` in progress · `[x]` done. Tick tasks here as they merge.

| Phase | Name                                           | Spec §                       | Est. days | Target end  | Status                  |
| ----- | ---------------------------------------------- | ---------------------------- | --------: | ----------- | ----------------------- |
| P1    | Foundation, order spine and all module screens | §3–5, §9, §12                |        20 | 5 Jan 2027  | In progress (5/19 done) |
| P2    | Couriers, rate cards, serviceability           | §8.4–8.6                     |        11 | 20 Jan 2027 | —                       |
| P3    | Shipping core and Delhivery                    | §6.2–6.4, §13                |      11.5 | 5 Feb 2027  | —                       |
| P4    | Tracking and notifications                     | §6.5                         |       6.5 | 16 Feb 2027 | —                       |
| P5    | Allocation and SLA                             | §6.1, §8.7, §10              |         9 | 1 Mar 2027  | —                       |
| P6    | NDR management                                 | §7.1                         |       6.5 | 10 Mar 2027 | —                       |
| P7    | Returns, RTO, refunds, customers               | §7.2–7.5                     |       9.5 | 24 Mar 2027 | —                       |
| P8    | All couriers and aggregators                   | §13                          |       9.5 | 7 Apr 2027  | —                       |
| P9    | Risk, expected values, invoicing, settings     | §6.6, §8.8, §10              |        10 | 21 Apr 2027 | —                       |
| P10   | Channels, dashboard, reports, API, sign-off    | §7.6, §8.1–8.3, §11, §14–§17 |      27.5 | 31 May 2027 | —                       |

## Phase 1 tasks

Last updated 9 Dec 2026. Next: P1-03, then P1-06, P1-07.

Design note: `03-phase-1-foundation-and-order-spine.md`.

- [x] P1-01 Design note: tables, endpoints, transitions, acceptance tests (§4, §5, §9, §12)
- [x] P1-02 `@oms/oms-domain`: 12 order states, 7 line states, guarded transitions, derived order status, exhaustive tests (§4)
- [ ] P1-03 Status-machine helper: history row + outbox event in one transaction (§4, §9)
- [ ] P1-04 Event envelope in shared-types, outbox dispatcher to per-service Bull queues, idempotent consumers, DLQ (§12)
- [x] P1-05 Migration to spec order model: statuses, `_paise bigint`, line qty\_\* + status, tax split, flags, SLA fields, version; convert demo orders (§9)
- [ ] P1-06 `/v1` prefix; list helper: filters, sort, cursor pagination, status-tab facets, trigram search (§5.1, §11)
- [ ] P1-07 Transitions API: confirm, hold, release, cancel, complete; bulk up to 1,000 (§10, §11)
- [ ] P1-08 Holds, notes, tags, merged timeline, audit (§5.2, §9)
- [ ] P1-09 Master data stubs (locations, SKUs) + India pincode master (§13, §17)
- [ ] P1-10 Customers v1: party, identities, masked PII, hashes (§7.5, §14)
- [ ] P1-11 Import v2 backend: mappings, preview, job, errors file (§5.4) — Excel needs a dependency approval
- [x] P1-12 Web navigation for the full module map (§3)
- [ ] P1-13 Orders list v2: status tabs with counts, spec columns, filters, bulk actions, saved views, shortcuts (§5.1)
- [ ] P1-14 Order record v2: action bar from status machine, 9 tabs (§5.2)
- [ ] P1-15 Create order v2 + import v2 screens (§5.3, §5.4)
- [ ] P1-16 Tests: status combinations, tenant leak test, e2e (§16 #15, #16)
- [ ] P1-17 Backend folder per sub-module with list endpoint (§3)
- [x] P1-18 Every module screen in the web app with spec layout (§3, §6–§8)
- [ ] P1-19 Order edits: header, lines, shipping address; exceptions queue (§5.2, §11)

Later phases' tasks: see the live tracker sheet (https://claude.ai/artifact/1YZgrZCU5rs183qjrpn9tU) and the phase plan doc (https://claude.ai/artifact/Dc53H7wmfWvhDWeGodZxVL).

## Decisions

- Web routes stay `/orders/...` (decided 9 Dec 2026).
- ClickPost parity: shipment statuses carry ClickPost unified status codes; NDR reasons follow ClickPost's 17 NDR buckets (P6-02).

### Still open

- Excel parsing library for import and rate-card upload (new dependency).
- Spec 0 document; Delhivery sandbox; WhatsApp BSP + SES; Shopify dev store; Amazon SP-API app; WMS and Accounting contracts.

## ClickPost features found outside the spec (backlog, decide later)

COD-to-prepaid conversion and pre-dispatch COD confirmation calls; customer self-service order edit before dispatch; preferred delivery location from the tracking page; middle-mile hub scans; partial delivery and partial RTO; exchange-first returns; WhatsApp opt-in per shipment; POD PDF and manual POD upload; pre-assigned AWB upload; async report exports; audit log of daily shipment counts.
