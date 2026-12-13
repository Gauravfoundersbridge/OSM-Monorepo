# Phase 6 — NDR management

Build Spec 1 §7.1 (NDR workbench, row actions, automation, record), §6.3 (shipment record NDR history), §8.8 (NDR response SLA), §9 (`ndr_cases`, `ndr_contacts`), §11 (`/ndr*`), §12 (`oms.shipment.ndr_raised`, `oms.shipment.ndr_actioned`, consumed `platform.whatsapp.inbound`), §13 (`CourierAdapter.submitNdrAction`, per-courier NDR column), §14 (`oms.ndr.read|act|assign`), §15 (NDR analysis, scorecard NDR % and NDR→delivered), §7.6 (dashboard "NDR open by age"), §16 acceptance 7 + 8.

ClickPost parity reference: unified NDR reason buckets; customer outreach with action buttons (re-attempt date, address change, cancel); auto action push to the courier with acknowledgement; escalation to the desk on no reply; auto-RTO rules; fake-attempt flag and dispute; NDR analytics with RTO saved.

Started 14 Dec 2026.

## Decisions taken for this phase

- **One case per shipment while it is unresolved.** A failed attempt opens a case if the shipment has no active case; a further failed attempt on the same shipment adds an attempt to that case (`attempt_no` + 1) and puts it back to `open`. Unique active case per shipment (partial index where `closed_at IS NULL`).
- **Case status = the spec's 8 tabs**: `open`, `awaiting_customer`, `customer_responded`, `action_sent`, `reattempt_scheduled`, `converted_to_rto`, `delivered_after_ndr`, `closed`. The last three are final (`closed_at` set).
- **Shipment moves only on courier acceptance.** Sending a re-attempt / address update keeps the shipment in `ndr` until the courier acknowledges (API answer or desk marks the ack); then the shipment `reattempt` transition (ndr → in_transit) runs and the case becomes `reattempt_scheduled`. RTO runs the shipment `initiate_rto` at once (case `converted_to_rto`).
- **Courier side.** `CourierAdapter.submitNdrAction?(account, input)` — optional. Delhivery implements it (NDR API `POST /api/p/update`, `act` = `RE-ATTEMPT` | `DEFER_DLV` (with date) | `EDIT_DETAILS` (name / address / phone); RTO is not an NDR action at Delhivery, so RTO goes to the desk email). Sandbox adapter accepts and acks immediately. No adapter support → action logged, `action_channel = 'email'`, an email job to the courier's NDR desk (`courierNdrEmails[provider]` in NDR settings; template `courier_ndr_desk_v1`), ack stays `pending` until the desk marks it.
- **Customer prompt.** WhatsApp template `ndr_action_prompt_v1` with buttons Deliver tomorrow / Change address / Cancel order, queued on the shared `notifications` queue (notification-service only logs until the BSP is connected). Each prompt has a `context_id` (random, unique) carried in the button payload; replies come in on `POST /v1/ndr/inbound` (the shape notification-service will forward from `platform.whatsapp.inbound`). Marketplace orders are never messaged (§7.5) — the case is assigned to the desk instead. Until the BSP exists, the case record has **Simulate customer reply** (dev only).
- **Automation** runs in-process every 5 minutes (`NDR_JOB`, default on outside tests, like the SLA job) plus on events: prompt on raise; reply → action sent automatically (`autoActionOnReply`); no reply in `noReplyAssignAfterHours` → `contact_status = no_reply`, assigned to `desk`, back to `open`; `attempt_no >= autoRtoAfterAttempts` or case age `>= autoRtoAfterDays` days without a pending re-attempt → auto RTO; `refused` reason → RTO at once when `rtoImmediatelyOnRefused` (ClickPost rule, default off).
- **Settings** gain an editable `ndr` section (persisted like allocation / sla).
- **Events.** Existing `oms.shipment.ndr` (status change) stays; new `oms.shipment.ndr_raised` (case opened or new attempt) and `oms.shipment.ndr_actioned` (action sent to courier) as the spec names them.
- **Reason list** gains `fake_attempt_suspected` (spec reason list); `customer_not_contactable` is the spec's "phone unreachable".
- **Priority flag** (ClickPost priority queue): `priority = true` when COD or order value ≥ `priorityValuePaise`; workbench sorts priority first by default.
- Not in this phase: IVR, self-serve NDR page on the public tracking page (backlog, ClickPost-only), courier escalation matrix, automatic fake-attempt detection (spec "Phase 2"), permission guard (P10 with auth).

## Tables (migration `1765420000000-NdrManagement`)

- `ndr_cases` — id, organisation_id, shipment_id, order_id, awb, courier_account_id, location_id, destination_pincode, attempt_no int, courier_reason_raw text, reason_code varchar(40), raised_at, last_attempt_at, deadline_at null (courier's next-attempt cut-off: next business day 18:00 IST), status varchar(24), contact_status varchar(16) (`none` | `message_sent` | `delivered` | `read` | `replied` | `no_reply` | `call_logged`), customer_response varchar(16) null (`deliver_on_date` | `new_address` | `cancel`), customer_response_at, response_payload jsonb, action varchar(16) null (`reattempt` | `update_address` | `rto`), action_payload jsonb, action_sent_at, action_channel varchar(8) null (`api` | `email` | `log`), courier_ack varchar(10) null (`pending` | `accepted` | `rejected`), courier_ack_at, courier_reference, assigned_to varchar(128) null, outcome varchar(16) null (`delivered` | `rto` | `closed`), closed_at, fake_attempt bool, fake_attempt_note, priority bool, cod_amount_paise bigint, order_value_paise bigint, version int, created_at, updated_at. Indexes: unique (shipment_id) where closed_at is null; (organisation_id, status, raised_at desc); (organisation_id, reason_code).
- `ndr_contacts` — id, organisation_id, case_id, channel (`whatsapp` | `sms` | `email` | `call`), direction (`out` | `in`), template null, context_id uuid null unique, status (`queued` | `sent` | `delivered` | `read` | `replied` | `failed` | `logged`), outcome null (calls: `answered_will_accept` | `answered_reschedule` | `answered_new_address` | `answered_cancel` | `no_answer` | `switched_off` | `wrong_number`), body jsonb, provider_message_id null, created_at, created_by.
- `ndr_case_events` — id, organisation_id, case_id, kind (`raised` | `attempt` | `contact` | `response` | `action` | `courier_ack` | `assign` | `note` | `status` | `automation` | `fake_attempt` | `closed`), summary text, data jsonb, at, by. Record timeline.

## API (all under `/v1`, header `x-organisation-id`, money in paise)

`NdrCaseRow` (list item):

```ts
{
  (id,
    shipmentId,
    orderId,
    orderNo,
    awb,
    courierAccountId,
    courierName,
    attemptNo,
    reasonCode,
    reasonLabel,
    courierReasonRaw,
    raisedAt,
    lastAttemptAt,
    ageHours,
    status,
    contactStatus,
    customerResponse,
    action,
    actionSentAt,
    actionChannel,
    courierAck,
    deadlineAt,
    codAmountPaise,
    orderValuePaise,
    paymentMode,
    priority,
    fakeAttempt,
    assignedTo,
    locationId,
    locationName,
    destinationPincode,
    destinationCity,
    channel);
}
```

`NdrCaseRecord` = `NdrCaseRow` + `{ customer: { name, phoneMasked, city, state, pincode }, shippingAddress (city/state/pincode only + line1 masked), responsePayload, actionPayload, courierReference, outcome, closedAt, fakeAttemptNote, version,
  attempts: [{ attemptNo, at, reasonCode, reasonLabel, courierRemark, location }],
  contacts: [{ id, channel, direction, template, status, outcome, body, createdAt, createdBy }],
  events: [{ id, kind, summary, data, at, by }], availableActions: string[] }`.

| Method    | Path                          | Body / notes                                                                                                                                                                                                                                                                                                                                                                                                           |
| --------- | ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET       | `/ndr`                        | `?tab=open                                                                                                                                                                                                                                                                                                                                                                                                             | awaiting_customer | customer_responded                                                                                                                                                                                                                                                   | action_sent                                                                                                                           | reattempt_scheduled | converted_to_rto | delivered_after_ndr | closed | all`(default`open`… `all`= every active),`courierAccountId, reason, attempt (1 | 2   | 3+), ageBucket (0_24h | 24_48h | 48_72h | 72h_plus), responseStatus (contact_status), locationId, pincode, assignedTo, priority=true, q (AWB / order no), sort (-raisedAt default, priority, age, deadline), cursor, limit`→`{ items: NdrCaseRow[], nextCursor, total, facets: { tab: Record<tab, number> } }` |
| GET       | `/ndr/summary`                | `?from&to` → `{ open, byTab, byAge: { '0_24h', '24_48h', '48_72h', '72h_plus' }, byReason: [{ reasonCode, label, count }], byCourier: [{ courierAccountId, name, cases, deliveredAfterNdr, rto, conversionRate }], byAttempt: { '1', '2', '3+' }, responseRate, avgHoursToAction, conversionRate, rtoSavedPaise, fakeAttemptRate }` (§15 NDR analysis; ClickPost RTO saved = order value of cases delivered after NDR) |
| GET       | `/ndr/:id`                    | `NdrCaseRecord`                                                                                                                                                                                                                                                                                                                                                                                                        |
| GET       | `/shipments/:id/ndr`          | Cases of a shipment (record NDR tab) → `NdrCaseRecord[]` newest first                                                                                                                                                                                                                                                                                                                                                  |
| POST      | `/ndr/:id/contact`            | `{ channel: 'whatsapp'                                                                                                                                                                                                                                                                                                                                                                                                 | 'sms'             | 'email', template? }`sends the prompt; or`{ channel: 'call', outcome, note? }`logs a call (an answered outcome also records the customer response:`answered_will_accept`→ deliver_on_date tomorrow,`answered_new_address`needs`address`, `answered_cancel` → cancel) |
| POST      | `/ndr/:id/reattempt`          | `{ date?: 'YYYY-MM-DD', instructions?, slot? }` (date default = next day)                                                                                                                                                                                                                                                                                                                                              |
| POST      | `/ndr/:id/update-address`     | `{ line1, line2?, landmark?, city?, state?, pincode, phone? }` → also updates the order shipping address (audited), then re-attempt with address                                                                                                                                                                                                                                                                       |
| POST      | `/ndr/:id/rto`                | `{ reason? }`                                                                                                                                                                                                                                                                                                                                                                                                          |
| POST      | `/ndr/:id/mark-fake`          | `{ statement }` (customer's statement) → `fake_attempt=true`, reason `fake_attempt_suspected`, dispute sent to courier (email channel), then re-attempt                                                                                                                                                                                                                                                                |
| POST      | `/ndr/:id/courier-ack`        | `{ accepted: boolean, reference?, note? }` (desk marks the courier's answer for email/log actions)                                                                                                                                                                                                                                                                                                                     |
| POST      | `/ndr/:id/assign`             | `{ assignedTo: string                                                                                                                                                                                                                                                                                                                                                                                                  | null }`           |
| POST      | `/ndr/:id/note`               | `{ note }`                                                                                                                                                                                                                                                                                                                                                                                                             |
| POST      | `/ndr/:id/close`              | `{ note? }` (manual close; outcome `closed`)                                                                                                                                                                                                                                                                                                                                                                           |
| POST      | `/ndr/bulk/:action`           | `action ∈ prompt                                                                                                                                                                                                                                                                                                                                                                                                       | reattempt         | rto                                                                                                                                                                                                                                                                  | assign`; `{ ids (≤500), date?, instructions?, assignedTo?, reason? }`→`{ results: [{ id, ok, status?, error? }], succeeded, failed }` |
| POST      | `/ndr/inbound`                | Customer reply (from notification-service / BSP): `{ contextId, button: 'deliver_tomorrow'                                                                                                                                                                                                                                                                                                                             | 'change_address'  | 'cancel_order', date?, address?, text? }`→ 200`{ caseId, status }`; unknown context → 404                                                                                                                                                                            |
| POST      | `/ndr/:id/simulate-reply`     | Dev only (404 in production): same body without `contextId`; uses the case's latest prompt                                                                                                                                                                                                                                                                                                                             |
| POST      | `/ndr/backfill`               | Dev only: opens cases for shipments already in `ndr` (from their history), for demo data                                                                                                                                                                                                                                                                                                                               |
| GET/PATCH | `/settings` / `/settings/ndr` | New editable section `ndr` (below)                                                                                                                                                                                                                                                                                                                                                                                     |

`availableActions` per status: open / awaiting_customer / customer_responded → `contact, reattempt, update_address, rto, mark_fake, assign, note, close`; action_sent → `courier_ack, rto, assign, note, close`; reattempt_scheduled → `rto, assign, note, close`; final → `note`.

Errors: action on a final case → 409 ("This NDR is already …"); shipment no longer in `ndr` for reattempt/update-address → 409.

### NDR settings (`settings.ndr`, `PATCH /settings/ndr` with `If-Match`)

```ts
{ autoPrompt: true, promptChannels: ['whatsapp'], autoActionOnReply: true,
  noReplyAssignAfterHours: 4, autoRtoAfterAttempts: 3, autoRtoAfterDays: 7,
  rtoImmediatelyOnRefused: false, priorityValuePaise: 500000, defaultReattemptSlot: null,
  courierNdrEmails: Record<string /* provider */, string> }
```

### Status flow

```
failed attempt ──► open ──prompt──► awaiting_customer ──reply──► customer_responded ──auto/desk action──► action_sent
                     ▲                    │ no reply N h → open (no_reply, desk)                          │ ack accepted
                     │                    ▼                                                             ▼
           new failed attempt ◄──── reattempt_scheduled ◄────────────────────────────────────── (shipment ndr → in_transit)
delivered scan → delivered_after_ndr · RTO (desk / customer cancel / M attempts / K days / refused rule) → converted_to_rto · close → closed
```

## Hooks

- `TrackingIngestService.apply` (inside its transaction, after statuses are applied): `NdrService.onTracking(manager, shipment, reachedStatuses, latestNdrScan)` — opens / re-opens the case on `ndr`, closes it on `delivered` (→ `delivered_after_ndr`), `rto_*` (→ `converted_to_rto`), `lost` / `damaged` / `cancelled` (→ `closed`). Prompt + auto-RTO-on-refused run after commit.
- Manual shipment `reattempt` / `convert-rto` on the shipment record go through the case when one is active.
- SLA job `ndr_response` breaches already read `shipments.status = 'ndr'`; resolved when the case leaves `open`/`awaiting_customer`.

## Web (`platform-web`)

- `/orders/ndr` — workbench: summary tiles (open, awaiting customer, action sent, open by age 0–24/24–48/48–72/72 h+, response rate, NDR→delivered %, RTO saved), the 8 tabs with counts, filters (courier, reason, attempt, age, response status, location, pincode, assigned to, priority), table with the spec columns, priority marker, row selection + bulk (Send prompt, Re-attempt, RTO, Assign), search.
- `/orders/ndr/:id` — NDR record: header (AWB, order link, courier, attempt, reason raw + normalised, status chip, deadline countdown, COD), action bar from `availableActions` with dialogs (send prompt / log call with outcome, re-attempt with date + instructions, update address, RTO with reason, mark fake with statement, courier ack, assign, note, close), **Simulate customer reply** (dev), tabs: Attempts, Customer contact, Actions & timeline.
- `/orders/settings/ndr` — NDR automation settings.
- Shipment record NDR tab lists the shipment's cases with a link to the record.
- Control tower: "NDR open by age" card linking to the workbench.

## Seeds

`npm run seed:ndr -w order-management-service` (service running): `POST /ndr/backfill`, then pushes NDR scans through the tracking simulator on a few in-transit / out-for-delivery shipments with different reasons, then simulates a customer reply on one and a call log on another, so every tab has rows. Re-run safe.

## Acceptance (this phase)

1. Courier NDR scan → case opens (attempt 1, reason normalised), prompt queued (website orders), `oms.shipment.ndr_raised` in the outbox.
2. Customer picks Deliver tomorrow → re-attempt sent to courier (sandbox ack) → shipment in transit → delivered scan → case `delivered_after_ndr` (§16.7).
3. No reply for N h → assigned to desk; second failed attempt; at M attempts → auto RTO → case `converted_to_rto` (§16.8 up to RTO).
4. Desk actions: call log, re-attempt with date, update address (order address updated), RTO, mark fake, courier ack, assign, note, close; final cases refuse actions (409).
5. Workbench tabs, filters, counts and summary match the cases; tenant-leak check covers the new endpoints.

## Implementation notes (14 Dec 2026)

Built as specified above. Verified live on local Postgres: acceptance 1–5 of this note, §16.7 (prompt → Deliver tomorrow → re-attempt accepted → delivered → `delivered_after_ndr`) and §16.8 up to RTO delivered (no reply → desk; second failed attempt; auto RTO at the attempt limit). The WMS receipt and Books reversal in §16.8 belong to P7 / step 3.

Differences from the contract: `POST /ndr/run-automation` (dev only) added to run the job on demand; booking a re-attempt moves `deadline_at` to 18:00 IST on the booked date; `GET /shipments/:id/ndr` answers 404 for another brand's shipment.
