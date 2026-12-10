# B3a screens — Customers, Vendors, Items

Branch `satyam-books-b3a-fe` (from `satyam-feat` at `dd09e68`). Screens for the B3a backend (`06-b3a-contacts-items.md`).

## Where the code lives

All under `app/frontend/platform-web/src/accounting/contacts/`:

| Path                                | What                                                                                                    |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `contactTypes.ts`, `contactsApi.ts` | Shapes and typed calls for `/books/contacts` and `/books/items`                                         |
| `contactForm.ts`                    | Contact form state ↔ API input, checks (all problems at once), labels (treatments, payment terms, MSME) |
| `itemForm.ts`                       | Item form state ↔ API input, HSN vs SAC checks, units                                                   |
| `pages/ContactsPage.tsx`            | Customers or vendors list (one component, `kind` prop)                                                  |
| `pages/ContactFormPage.tsx`         | New / edit customer or vendor                                                                           |
| `pages/ContactDetailPage.tsx`       | One customer or vendor                                                                                  |
| `pages/ItemsPage.tsx`               | Items list and the item form (modal)                                                                    |

Menu: **Items** under Overview; **Sales** → Customers; **Purchases** → Vendors (Zoho order). Later B3 parts add invoices, payments and credit notes to Sales; B4 adds bills to Purchases.

## Screens

| Route                               | Screen                                                                                                                                                                                                                                                                                                                                                                    |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/accounting/customers`, `/vendors` | Active / inactive / all tabs, search (name, GSTIN, PAN, email, phone), GST treatment filter, pages; customers show payment terms, credit limit and hold; vendors show TDS section                                                                                                                                                                                         |
| `…/new`, `…/:id/edit`               | Details and customer/vendor ticks; GST treatment, GSTIN with live check (fills PAN and place of supply), place of supply; billing and shipping address (copy billing); contact persons with one primary; payment terms (Net 15/30/45/60/90 or custom days), credit limit and hold; vendor tax details (deductee type, default TDS section, MSME and Udyam); notes; active |
| `…/:id`                             | Details, addresses, contact persons, linked ids from other modules; Edit, Mark inactive/active, Delete (refused with a clear message if the contact has transactions)                                                                                                                                                                                                     |
| `/accounting/items`                 | Active / goods / services / inactive tabs, search (name, SKU, HSN); form: goods or service, name, SKU, unit, HSN or SAC, GST rate, sales (price, account, description) and purchase (price, account, description) sections; delete                                                                                                                                        |

## Verified (2026-12-10)

- Tests: `forms.test.ts` (contact and item form rules), `ContactFormPage.test.tsx` (GSTIN check fills PAN and place of supply, copy address, terms and credit limit sent in paise; all problems shown before calling the service), `ItemsPage.test.tsx` (list, SAC refused for a wrong code, service saved). Web total 48 tests.
- Root `lint`, `typecheck`, `test`, `build` pass.
- Browser run against a real `accounting-service` and a fresh database: company set up → empty customers → registered customer with GSTIN check, addresses, contact person, Net 30, ₹5 lakh limit → detail page → missing name and GSTIN shown → consumer customer → duplicate name refused by the service → vendor with PAN (type Individual/HUF), 194C, MSME and Udyam → edit phone, mark inactive and active → goods item with HSN, GST 18%, prices → service with a wrong SAC refused, then saved → item made inactive and found in the Inactive tab. No console or server errors except the expected 409.

## Next

- B3b invoices (backend, then screens): invoices use the customer's place of supply, terms and credit hold, and the item's HSN, tax, price and account.
