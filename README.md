# Ekkam

Sales and inventory app for Ekkam. It runs in the browser, can be installed on a phone or laptop,
and works offline. Prices, stock items and permissions live in a Google Sheet.

## What it does

- **Calculator**: keyboard-first entry. Type a quantity, press Enter, type a product, press Enter, pick a weight, press Enter.
  Weights are limited to the ones the product comes in. Custom prices, packaging, add-ons, discount
  (capped per user), shipping with 5% GST, number of hampers, and a per-hamper budget.
- **Calculation order**: products + packaging (+ add-ons if discounted) → discount → undiscounted add-ons →
  take GST out if "Exclude GST" is on → shipping with 5% GST → × hampers.
- **Budget**: checked after discount. A warning appears when the total goes over. "Mandatory budget" blocks any change that would go over.
- **Highlights**: the highest and lowest unit prices are marked.
- **Advanced settings**: mandatory budget, quantity for every item, add-on discount, Exclude GST and its rate,
  "+ shipping" tag, price and section visibility, MRP or discounted prices, hamper count, and date.
- **Quotes**: branded PDF (share or download) and WhatsApp text. The discount % never appears.
  Quantities show only where they're above 1.
- **History**: search and filter past quotes, then view, share again, edit (the edit is logged), or duplicate.
- **Products & approvals**: anyone can add a product or change a price. Changes from users without edit rights show as "unapproved".
  Approvers write changes into the master sheet from **Admin → Review**.
- **Admin**: review list, custom price log, product removal, and per-user permissions including max discount.
- **Offline**: everything is stored on the device. Changes queue up and sync when the device is back online.

### Inventory

- **Live stock** across warehouses. People pick a single warehouse (their own by default) or, if allowed,
  "All warehouses" for combined totals with a per-warehouse breakdown. Filters cover unit, category, search and zero stock.
- **Stock is only changed by entries**, never typed in directly. There are four kinds, each with an optional description:
  - **Stock inward**: supplier, items, quantities, units and date (defaults to today).
  - **Manufacturing**: what was made and how much. With a recipe in the Recipes sheet, the raw materials and packaging
    are filled in automatically, scaled to the quantity, and stay editable until saved.
  - **Stock outward**: recipient, type (sale, expiry, sampling, other), entry date and dispatch date.
  - **Transfer**: between two warehouses, where total stock doesn't change.
- **Units** convert automatically (kg ↔ g, L ↔ ml). The form warns before an entry takes stock below zero.
- **Inventory History** is separate from Sales History. It can be filtered by type, warehouse, person, date and text.
  Deleting an entry adds a deletion entry; the original stays visible, marked as deleted.
  People can delete their own entries; deleting other people's needs permission.
- **Stock items**: people with permission add or edit items. Edits show at once and reach the master sheet after approval.
- **Permissions** are set per person: Sales and/or Inventory access, the warehouses they can make entries for,
  whether they can see all warehouses, editing stock items, and deleting others' entries.

## Running it

Needs Node 20+.

```bash
npm install
npm run dev          # http://localhost:5173
npm test             # pricing, quote, backend and Sheets-adapter tests
npm run build        # production build in dist/ + Apps Script bundle in dist-apps-script/
```

With no backend URL set, the app runs in **demo mode**. Sample products, warehouses, stock and four demo users
(PIN `1234`) are stored in the browser. The demo users are an admin, a sales executive, senior sales, and godown staff limited to Main Godown. The account menu has a "Pretend to be offline" switch for trying out offline use.

To connect the real price list, see [docs/GOOGLE_SHEETS_SETUP.md](docs/GOOGLE_SHEETS_SETUP.md).

## Hosting

The live app is on **GitHub Pages**: every push to `main` runs the tests, builds, and publishes
(`.github/workflows/deploy.yml`). Production builds talk to the Google Sheets backend in `.env.production`.

The backend is the Apps Script project in `.clasp.json`. After changing anything in `src/server/`, redeploy it
(the app keeps the same URL):

```bash
npm run build:apps-script && npx clasp push --force && npx clasp update-deployment <deploymentId>
```

`dist/` is a plain static site, so any HTTPS static host works too.

## Code map

| Path | |
|---|---|
| `src/lib/pricing.ts` | All price maths (tested). |
| `src/lib/quoteView.ts` | What the client sees: visibility rules, suffixes, quantity display, WhatsApp text. |
| `src/lib/stock.ts` | Stock maths: units, entry effects, recipes, entry validation (tested). |
| `src/server/inventory.ts` | Inventory backend: warehouses, items, recipes, entries, permissions. |
| `src/server/core.ts` | Backend logic, shared by the Google Apps Script and demo mode. |
| `src/server/appsScript.ts` | Google Sheets adapter + web app entry points. |
| `src/data/` | On-device storage (IndexedDB), offline queue, sync. |
| `src/calc/`, `src/quote/`, `src/history/`, `src/inventory/`, `src/admin/` | Screens. |

## Known limits (v1)

- Sign-in is a name + PIN checked by the Apps Script. That's fine for an internal tool. It isn't bank-grade security.
- The discount limit is enforced in the app, not re-checked on the server.
- Each device downloads the latest 1,000 quotes and 1,500 stock entries. Stock levels always cover every entry.
- Stock entries made offline can take stock below zero when two people use the same stock. The app flags negative stock rather than blocking it.
- Recipes are edited in the Recipes sheet, not in the app.
- New users are added in the Users sheet. The app edits permissions but doesn't create accounts.
