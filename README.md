# Foodle — IMS552 cafe management system

Double-click **Start Foodle.bat**, then open `http://127.0.0.1:4182/`. The first launch installs dependencies, builds the React bundle and seeds a local demo database. Keep the launcher window open. This is the current build; port 4180 and the original groupmate HTML are not this build.

The interface is React 19, bundled by esbuild into `public/app.js`.

```
src/App.jsx            shell, left sidebar, router, session
src/SideNav.jsx        the left sidebar, grouped by screen and task
src/StaffApp.jsx       kitchen board, tables, QR cards, bills, cash drawer, stock
src/AdminApp.jsx       reports, products, staff accounts
src/CustomerApp.jsx    table entry, menu, cart, order tracker
src/CatalogEditor.jsx  the menu editor shared by staff and admin
src/Rail.jsx           the right hand column of every page
src/Skeleton.jsx       skeleton placeholders while a page's first fetch runs
src/Charts.jsx         Chart.js reporting charts, day / month / year buckets
src/PdfImport.jsx      the import dialog for reading a menu out of a PDF
src/lib.js             api, money and session helpers
npm run build          rebuild public/app.js after editing src/
npm run dev            rebuild on save while you work
npm run setup:ocr      copy the PDF and OCR files into public/ocr/vendor
npm run demo:history   write 400 days of sample sales (add -- --clear to remove)
```

The operator screens (Staff and Admin) share one shell: a left sidebar grouped by screen and task, the working area, and the help column. Both pages come through `src/SideNav.jsx`, so they cannot drift apart.

```
python build-photo-credits.py   rebuild the menu photo credits from Wikimedia Commons
```

The look is one POS design layer over the older stylesheets, so every page shares the same grey surface, red accent, tab pills, cards, tables and buttons:

```
public/pos.css         the app (Staff, Admin, Customer, Platform, Docs)
public/pos-public.css  the static pages (landing, manual, policy)
public/cafe.js         the three.js 2.5D cafe on the landing page
public/cafe-vendor.js  three.js itself, bundled so the page needs no CDN
public/ocr/            the PDF menu reader and its runtime files
```

`pos.css` and `pos-public.css` load last and mostly remap the colour and radius tokens the older sheets already read. To retheme the whole product, edit the token block at the top of `pos.css`. To rebuild the three.js vendor file: `node_modules/.bin/esbuild --bundle --format=esm --minify --outfile=public/cafe-vendor.js` on a one line entry that re-exports `three`.

### Menu items: filter, list view and picture view

Staff → Menu Items and Admin → Products show the same editor. Above the table there is a search box, a category filter, a sort order, and a **List / Pictures** switch. Status chips count All, Available, Sold out and Archived, so the shape of the menu is readable before clicking anything. Archived items stay out of All until **Show archived in All** is ticked, so the default list is the live menu. A "Showing N of M items" line confirms what the filter did.

Picture view shows a card per dish. Items that have a reference photo show it; the rest show their initials on a colour block tinted by category, so the grid still reads as one set instead of a row of broken images.

### Reports: charts by day, month and year

Admin → Reports draws three Chart.js charts from the live database:

| Chart | What it shows |
| --- | --- |
| Money over time | Collected against sales before charges, as a line with a filled area |
| Cash and QR by period | The same periods, stacked by payment method |
| Share of takings | One doughnut for the whole range, with the QR percentage in the centre |

The period selector offers the last 7, 30 or 90 days, the last 12 months, the last 3 years, or a custom range with an explicit day / month / year grouping. The day, month and year grouping is done in SQL with `date_trunc`, and the grain is chosen from a fixed table on the server, never from the request string.

Two details matter for honesty. Days with no trade are returned as zero points, so a closed Tuesday does not get silently closed up on the x axis. The period that contains today is marked with a star and drawn faded, because a partial month always looks like a collapse in trade.

### Sample sales history

The seeded database has no sales, so the charts would be a flat line. **Admin → Reports → Add sample history** writes 400 days of believable past orders for the selected branch, using that branch's real menu items and its real service charge and tax settings. It is also available as `npm run demo:history`.

Every row it writes is marked: sessions carry `demo-` request ids and payments carry `demo-` idempotency keys, and one audit row records the run. **Remove sample history** deletes exactly those rows and nothing entered by hand. The generator refuses to run twice on the same branch, so pressing the button again does not double the data.

### Importing a menu from a PDF

**Import from PDF** on the menu items screen reads a PDF menu in the browser and turns it into editable rows:

1. Choose a PDF. Text inside the file is read directly. Pages that are a photograph are rendered and read by the OCR engine, about a second a page with a reused worker.
2. Each row shows the dish name, the price in ringgit, a status, and how confident the read was. Everything is editable before importing.
3. Names already on this menu are flagged **Already listed** and left unticked, so the same dish is not added twice. Renaming a row clears the flag.
4. Pick a category, untick anything unwanted, and import. Each row becomes a normal menu item.

Nothing is uploaded: the file is read in the browser tab. The first scan downloads about 35 MB of reader and language files from the local server, so expect a few seconds on the first run and much less after that. Those files are not in the repository; `npm run setup:ocr` rebuilds them from `node_modules` and fetches the English training data once.

`legacy/index-legacy.html` is the pre React single file kept for reference. It is not served.

## Entry points

| Page | Address | Who |
| --- | --- | --- |
| Landing page | `/` (also `/landing`, `/register`) | Anyone: introduction, sign in, register a business |
| Terms and privacy | `/policy` (`/terms` and `/privacy` redirect here) | Anyone |
| User manual | `/manual` | Anyone |
| Guest menu | `/order`, or `/order?table=TABLE_TOKEN` | Customers, no login |
| Staff terminal | `/staff` | Staff |
| Cafe admin | `/admin` | Cafe owner/admin |
| Platform owner | `/platform` | Turns cafes on or off |

The landing page is a two column layout that stacks on a phone. Its register tab creates a cafe, a first branch and one cafe admin, and records the policy acceptance in the audit log.

`tests/staff-tools.mjs` checks the landing page, sign up, table cards and stock against a live server. It runs as part of `tests/check-local.py`.

## Quick demo

The demo menu includes **Beverages**, **Roti Canai**, **Kitchen**, and **Desserts & Kuih**. Category filters work alongside search. Reference photos are served locally and credited on the menu. To create, view, edit, archive, or restore a menu item, use **Staff → Menu Items** or **Admin → Products** (the same editor on both roles) and select the correct branch. The prototype offers a built-in photo library, not custom image uploads. Archiving removes an item from guest menus and blocks new orders without deleting past receipts.

Share `/order` with customers (or `/order?table=TABLE_TOKEN` for a table QR). Guests see ordering and tracking only and do not use an operator session. Open `/staff` and `/admin` separately for the demo sign-ins. All three still use the same database.

### Table cards, receipts and stock

Staff have two extra tabs. **Table QR** creates a table, shows one card per table with a real QR code, and has a **Print sheet** button that prints only the cards, three per row on A4. Each card also has a **Print this card** button, which prints that one card alone. A card shows the cafe name from the database, the branch name and the table name above the code. The printed code points at the address you are browsing from, so print the sheet after starting the presentation launcher. **Stock** records a delivery, a correction or waste per item; a count of 0 means the item is not counted and never runs out, and a count that reaches zero is stored as sold out, which removes the item from the guest menu.

### Table times and receipts

**Table List** shows an open time on each occupied table and a close time on each free table. A table opens when a guest places the first order, and it closes when its bill is paid. An open time on a free table is never left over from an earlier visit.

Every bill in **Unpaid Bills** has a **Receipt** button. The receipt shows the cafe name, branch, address and phone number from the database, the table, the open, bill, payment and close times, each item with its chosen options, the charges and the payment. It has three options:

- **Print** opens the browser print window, which can also save the receipt as a PDF.
- **Download PDF** saves a PDF file of the receipt.
- **Download Excel** saves a CSV file that Excel opens, with the amounts as numbers so they can be added up.

The branch phone number is stored in the `phone` column of the `branch` table. It is optional, and a branch without one shows no phone line.

### Present on several devices

1. Connect the host laptop, iPad and phone to the same trusted Wi-Fi or private hotspot. Guest or campus Wi-Fi may block communication between devices.
2. Close the local Foodle server with Ctrl+C, then double-click **Start Presentation.bat** on the host laptop. Select the host's IPv4 address for that shared network. Keep the laptop awake and the launcher window open.
3. Open the printed **Staff** link on the iPad and the **Admin** link on the laptop and phone. Use the printed **Customer** link on a spare device or in a separate browser profile to place a sample order. Use the same branch (Shah Alam) in Staff and Admin. Tap **Refresh orders** after placing an order and **Refresh report** after recording a payment.
4. Print the table cards from **Staff → Table QR** now, so the codes contain the network address rather than `127.0.0.1`.

Only the host runs Foodle and stores demo data. Use the host's printed address on every device, not `localhost`. If Windows asks about network access, allow it only on a trusted private network. Do not forward the port or use real account details; this is a local HTTP demo. Stop the launcher after presenting.

1. Customer → **Open sample table**. Choose an item, review the cart, place the order, and request the bill from the tracker.
2. Staff → **Continue as demo staff**. Move the order through Kitchen Orders, generate a bill in Table List, and confirm a synthetic cash or QR payment under Unpaid Bills.
3. Sign out. Admin → **Continue as demo admin**. Reports, Products and Staff use the same database. Select Shah Alam to see the sample table's branch.

## Document-to-database mapping

Source: `../FoodleSystem Combined System & Frontend Documentation.docx`, Part I §§4–6 and Part II §§2–4. The twelve draft entities map to `tenant`, `branch`, `app_user`, `dining_table`, `category`, `product`, `orders`, `order_item`, `payment`, `shift`, `stock_movement`, and `platform_revenue` in `db/schema.sql`. Supporting tables store role-to-branch assignments, sessions, modifiers and modifier snapshots, bills, bill-to-order coverage, cash movements, and audit events.

The draft mixes `paid` with preparation; Foodle stores preparation (`new → preparing → ready → served`) separately from settlement. Table-session bills explicitly cover orders through `bill_order`; staff confirm only cash or QR. The customer tracker polls; the kitchen board has manual refresh. Stock and collected amounts come from the local database. This build does not include OCR processing, profit/expense accounting, tips, card payments, printers, or delivery. It is not intended for public deployment. PostgreSQL/Supabase connection support is retained but no hosted instance was verified.

See [DESIGN.md](DESIGN.md) for the visual baseline and [db/schema.sql](db/schema.sql) for the implemented relationships. The launcher uses a new `data-guided` directory; it does not migrate or reset data from the previous prototype.
