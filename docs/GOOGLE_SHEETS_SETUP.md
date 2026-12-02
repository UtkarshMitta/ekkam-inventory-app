# Connecting the app to a Google Sheet

The Google Sheet is the master price list and the app's backend. A small Apps Script
attached to the sheet answers the app; there's no other server.

## 1. Make the sheet

1. Create a new Google Sheet (e.g. "Ekkam Master").
2. **Extensions → Apps Script**.
3. Run `npm run build:apps-script` in this project. It writes `dist-apps-script/Code.js`.
4. In the Apps Script editor, replace the contents of `Code.gs` with `dist-apps-script/Code.js`.
5. Open **Project settings** (gear icon) → tick *Show "appsscript.json" manifest file*,
   then replace `appsscript.json` with `dist-apps-script/appsscript.json`.
6. Back in the editor, pick the `setup` function and click **Run**. Approve the permissions.
   This creates every tab with its headers.

## 2. Fill it in

| Tab | What goes there |
|---|---|
| **Products** | The master price list. One row per product *and weight* (Roasted Dal Mix 55g and 100g are two rows). MRP includes GST. Leave **ID** blank; the app fills it in. |
| **Packaging** | Packaging options and prices. |
| **Users** | One row per person: **Name**, a **PIN** (it's replaced with a hash the first time they sign in), **Max discount %**, and TRUE/FALSE for each permission. Leave ID blank. |
| **Settings** | `gstRate` (default GST % for "Exclude GST", e.g. `5`), `companyLine` (shown under the logo on quotes), `quoteFooter` (shown at the bottom). |

You can reorder columns or add your own (e.g. "Notes"). The app matches columns by header name.

The app manages these tabs. Read them, but don't edit them by hand:

- **Pending Changes**: new products and price changes waiting for approval to the master.
- **Custom Prices**: every custom price used in a quote.
- **Removed Items**: removed products, approved ones first, then unapproved ones.
- **Quotes**: every quote. The last column is the app's copy of it.

## 3. Publish it

1. **Deploy → New deployment → Web app**.
2. *Execute as*: **Me**. *Who has access*: **Anyone**.
   The app has its own PIN sign-in. The URL itself is the only other protection, so share it only with the team.
3. Copy the web app URL (ends in `/exec`).
4. In the app's sign-in screen, open **Connection settings**, paste the URL and save.
   To set it for everyone instead, build with `VITE_BACKEND_URL=<url> npm run build`.

After changing the script, use **Deploy → Manage deployments → Edit → New version**.
That keeps the same URL.

## Permissions (Users tab)

| Column | Meaning |
|---|---|
| Max discount % | Highest discount this person can give. |
| Edit products & prices | Their new products and price changes go live as approved. They still need approval before reaching the master Products tab. Without this permission, the changes show as "unapproved" to everyone. |
| Remove items | Can remove products (moved to Removed Items). |
| View custom prices | Sees the custom price log. |
| Approve to master | Sees the Review list and can approve or reject changes into the master Products tab. |
| Manage users | Can change other people's permissions in the app. |
| View all quotes | Sees everyone's quotes in History, not just their own. |

Setting **Active** to FALSE stops someone signing in or syncing.
