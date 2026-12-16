# 20 — Books screens in the platform design (16 Dec 2026)

Books now uses the same client design as Order Management (`gaurav-feat`) and Warehouse (`nisha-feat`), both restyled by Gaurav on 14 Dec. This is a screens-only change. Business logic, API calls and URLs are unchanged. ADR-B017.

## What changed for the user

| Before                                | Now                                                                                                                                                                                |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Grey page, plain left menu, all links | Warm paper page; a white **card sidebar** like Warehouse: Dashboard, Items, then groups (Sales, Purchases, Banking, GST & TDS, Accountant, Documents, Reports) that open and close |
| Company switcher in the menu          | A **context bar** at the top of the page: Company (pill), + Add company, "Local dev · auth off"                                                                                    |
| No breadcrumb                         | **Breadcrumb** above every title: `Books / Sales / Invoices / Details`                                                                                                             |
| Square buttons, boxy tabs             | Pill buttons (primary in deep green), pill tabs with the active one in ink and a count chip                                                                                        |
| Plain badges                          | Status pills with a coloured dot (green paid, red overdue, amber waiting, purple info)                                                                                             |
| Plain figure boxes                    | KPI tiles with a coloured top edge in turn (green, orange, teal, purple), lifted on hover                                                                                          |

- **Collapse:** the round `‹` button at the top of the sidebar shrinks it to an icon rail and back. The choice is kept in the browser (`books.sidebar`). Below 1360 px wide the rail is on by default, as in Warehouse. In the rail, clicking a group opens its first screen. Below 960 px the rail becomes one row of icons above the page.
- **Groups remember** which ones you opened (`books.sidebar.open`). The group of the screen you are on always opens.
- **Motion:** pages rise in, rows fade in, dialogs drop in. All motion is off when the computer asks for reduced motion.
- **Printing** hides the sidebar, context bar, breadcrumb and page buttons.

## How it is built

- `accounting/menu.ts`: one list of every Books screen (`TOP_LINKS`, `MENU` groups). `linkFor(path)` gives the active link (longest match) and `crumbsFor(path)` gives the breadcrumb. Tested in `menu.test.ts`.
- `components/BooksSidebar.tsx`: the card sidebar, with the same class names as Warehouse (`side`, `side-head`, `side-item`, `side-sub`, `side-leaf`, `icon-btn`). `components/Icons.tsx` holds its line icons (no icon library).
- `useRail.ts`: the collapse state (stored choice, otherwise narrow screens).
- `AccountingSection.tsx`: frame = sidebar + `books-main` (context bar, then `books-page` with breadcrumb and routes).
- `accounting.css`: rewritten. Everything is under `.accounting`, so no other module changes.

**Tokens.** Colours, radii, shadows and the font are the platform tokens with the same names and values as the shared theme (`--bg`, `--surface`, `--text`, `--accent`, `--ink`, `--good`/`--warn`/`--critical`/`--info` with their `-bg`, `--radius`…). Books declares them inside `:where(:root)`, which has zero weight: once the shared theme is loaded it wins, including its dark mode. Font: Inter / system. The three `@fontsource` fonts of the 13 Dec trial are **not** added, so no new dependencies.

**Robust inside a shell.** Gaurav's `app.css` styles bare `label`, `input`, `button`, `table`… globally, and `shell.css` styles `.page-inner` and its only child. Books therefore sets every property it relies on, uses its own `books-page` class, and its frame selector carries extra weight (`.accounting.books[class]`). Checked in both shells (screenshots below).

**Dropdowns.** Books draws its own arrow (the one on Orders' filter chips) instead of the browser's, so dropdowns look the same on Windows and Mac. Text is normal weight, and a long choice ends in "…" before the arrow. The list that opens is the operating system's own, as in every module. The company picker matches Warehouse's location picker (38 px, 10 px corners).

Checked against Warehouse inside the platform shell by measuring each element (position, size, font, colours, spacing): the sidebar, menu items, context bar, breadcrumb, title, subtitle and buttons match exactly. No horizontal scroll on 11 pages at 1536, 1366 and 1280 px, standalone or in the shell (fixed 16 Dec: the frame was 64 px wider than the window).

## Merging with the team's shell — for the team

Checked on 16 Dec by mounting Books inside both shells locally (nothing of theirs was changed in the repo):

1. **Both shells drop the Books route.** `nisha-feat` sends `/accounting` to the "Planned" placeholder (`ModulePage`) and greys the Books dock icon. `gaurav-feat` routes only `/orders`. At merge, App.tsx needs `<Route path="/accounting/*" element={<AccountingSection />} />` (and the `/accounting` placeholder filter removed). In `modules.ts`, set `/accounting` to `status: 'build'` and its short name to "Books".
2. **Nisha's PlatformShell** (top bar + dock): Books fits as is, with the same sidebar position, spacing and header as Warehouse.
3. **Gaurav's AppShell** is Orders-only: it always draws the Orders sidebar, so Books shows a second sidebar beside it. The shell needs a per-module sidebar (or no sidebar outside Orders) before Books is mounted there.
4. Files both sides touch: `App.tsx`, `main.tsx`, `api/client.ts` (Books needs `accountingClient`; Gaurav's client also adds a brand header), and `src/shared/` (Books' `ui.tsx`, `format`, `errors`, `useAsync` — neither shell branch has it).
5. The shell's search box, `+ New` menu and ⌘K don't know Books yet (later, step 3).

## Verified

- 134 web tests (4 new or rewritten for the sidebar, breadcrumb, collapse and the menu helpers). Root lint, typecheck and build.
- Chrome: the whole B5 April flow (statement import to a ₹0 reconciliation) clicked through on the new layout. Screenshots compared with Warehouse's UI kit and the Orders list at 1440, 1280 and 820 px. Books also checked inside both shells.

## Not done (later)

- Dark mode: comes with the shared theme once merged (Books only uses tokens).
- Filter rows keep labelled fields (date ranges need them). Orders' chip-only filters would need a filter-chip component in `src/shared` for all modules.
- The 13 Dec trial look (DM Serif / Manrope) is dropped. Its stash on the laptop ("UI Looks") and the local branch `satyam-books-ui-design` can be deleted.
