# Ekkam Sales

Hamper calculator and quotation app for the Ekkam sales team. It runs in the browser,
can be installed on a phone or laptop, and works offline. Prices come from a Google Sheet.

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

## Running it

Needs Node 20+.

```bash
npm install
npm run dev          # http://localhost:5173
npm test             # pricing, quote, backend and Sheets-adapter tests
npm run build        # production build in dist/ + Apps Script bundle in dist-apps-script/
```

With no backend URL set, the app runs in **demo mode**. Sample products and three demo users
(PIN `1234`) are stored in the browser. The account menu has a "Pretend to be offline" switch for trying out offline use.

To connect the real price list, see [docs/GOOGLE_SHEETS_SETUP.md](docs/GOOGLE_SHEETS_SETUP.md).

## Hosting

`dist/` is a static site. Host it on any static host (Netlify, Vercel, Cloudflare Pages, Firebase Hosting).
It must be served over HTTPS for offline use and "Add to Home Screen" to work.

## Code map

| Path | |
|---|---|
| `src/lib/pricing.ts` | All price maths (tested). |
| `src/lib/quoteView.ts` | What the client sees: visibility rules, suffixes, quantity display, WhatsApp text. |
| `src/server/core.ts` | Backend logic, shared by the Google Apps Script and demo mode. |
| `src/server/appsScript.ts` | Google Sheets adapter + web app entry points. |
| `src/data/` | On-device storage (IndexedDB), offline queue, sync. |
| `src/calc/`, `src/quote/`, `src/history/`, `src/admin/` | Screens. |

## Known limits (v1)

- Sign-in is a name + PIN checked by the Apps Script. That's fine for an internal tool. It isn't bank-grade security.
- The discount limit is enforced in the app, not re-checked on the server.
- Each device downloads the latest 1,000 quotes.
- New users are added in the Users sheet. The app edits permissions but doesn't create accounts.
