# B3a — Contacts and items (backend)

Branch `satyam-books-b3a-be` (from `satyam-feat` at `b0efe04`). First part of B3 (sales); see the B3 split in `README.md`.

## In plain words

Every invoice, bill and payment needs **who** (a contact) and **what** (an item). B3a builds those two lists:

- **Contacts**: customers and vendors (one contact can be both). Name, company, email, phone, **GST treatment** (registered, composition, unregistered, consumer, overseas, SEZ, deemed export), GSTIN (checked like in B2; PAN and place of supply filled from it), billing and shipping address, contact persons, payment terms (days), credit limit and hold, own receivable/payable account if needed; for vendors: TDS deductee type (from the PAN), default TDS section, MSME type and Udyam number.
- **Items**: goods (HSN) or services (SAC, starting 99): name, SKU, unit, default tax code (GST18…), sales price and account (default **Sales 4000**), purchase price and account (default **Cost of goods sold 5000**).

## Keeping modules apart (step 3 later)

Contacts and items are Books' own lists (ADR-B001). Each has `externalRefs`, a small map of ids in other modules, e.g. `{ "oms.customerId": "c_101" }` or `{ "wms.skuId": "sku_9" }`, and a `source` (manual, import, oms, wms). When modules are interlinked, events from Order Management and Warehouse fill these, and Books finds the record with `?externalRef=oms.customerId:c_101`. Books never reads their tables.

## Where the code is

| Path                                         | What                                                                                                            |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `src/contacts/contact-rules.ts` (+ spec)     | Pure checks and defaults: GSTIN vs treatment, PAN, place of supply, deductee type, Udyam, HSN vs SAC            |
| `src/contacts/contacts.entities.ts`          | `Contact`, `Item`                                                                                               |
| `src/contacts/contacts.service.ts`           | List (role, search, treatment, active, external ref, pages), get, create, update with version, delete if unused |
| `src/contacts/items.service.ts`              | Same for items; default accounts; tax code must be an active tax of the company                                 |
| `src/contacts/contacts.controller.ts`        | `/books/contacts`, `/books/items`                                                                               |
| migration `1765612800000-BooksContactsItems` | `books.contacts`, `books.items`, forced row-level security                                                      |
| `common/books-errors.ts`                     | `BusinessRulesException`: several problems at once in `errors[]` (422)                                          |

## API (under `/books`, header `x-organisation-id`)

| Method and path                | Purpose                                                                                                                                             |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET contacts?entityId=`       | Filters `kind` (customer/vendor), `search` (name, company, GSTIN, PAN, email, phone), `gstTreatment`, `isActive`, `externalRef`, `page`, `pageSize` |
| `GET contacts/:id`             | One contact                                                                                                                                         |
| `POST contacts`                | Create; all problems returned together                                                                                                              |
| `PATCH contacts/:id`           | Change fields; send `version` (409 if someone changed it); `isActive: false` to deactivate                                                          |
| `DELETE contacts/:id`          | Only when no journal line refers to the contact                                                                                                     |
| `GET/POST/PATCH/DELETE items…` | Same pattern; filters `itemType`, `use` (sales/purchases), `search` (name, SKU, HSN), `isActive`, `externalRef`                                     |

## Rules

- GSTIN required for registered, composition, SEZ and deemed export; not allowed for the others. Format, state and check character verified; PAN taken from it (a different PAN is refused).
- Place of supply: given, else GSTIN state, else shipping state, else billing state; overseas is always 96.
- Address state codes and PIN codes (6 digits, India) checked.
- Vendors: deductee type from the PAN's 4th letter; a type that contradicts the PAN is refused; TDS section must be one Books knows; MSME needs a Udyam number (`UDYAM-MH-01-0001234`).
- One primary contact person at most. Display names unique per company (any case); SKUs unique per company.
- Items: goods take HSN (not 99…), services take SAC (99…), 4/6/8 digits; tax code must be an active tax; sales account must be income; purchase account a cost, expense, stock or asset account.
- Optimistic locking with `version` on every update.

## Verified (2026-12-10)

- 89 unit tests (11 new: contact and item rules, migration).
- Integration (`test/contacts.int-spec.ts`, real PostgreSQL, non-superuser): 11 scenarios; whole suite 45 tests pass. The B2 migration test now undoes later phases first.
- Existing database upgraded; contact and item created for an existing company; Swagger shows Books · Contacts and Books · Items.
- `docs/accounting/try-contacts.ps1` walk-through (7 steps).

## Next

- B3a screens (`satyam-books-b3a-fe`): Customers, Vendors, Items lists and forms in `/accounting`.
- B3b invoices use contacts (place of supply, terms, credit hold) and items (HSN, tax, price, account).
