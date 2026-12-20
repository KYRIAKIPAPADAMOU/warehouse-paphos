# Europlumb's Warehouse in Paphos

Stock and moves of Europlumb's air-conditioner warehouse in Paphos. Created by Kyriaki Papadamou.

It works in any browser on a computer or a phone, and it can be installed like an app
(Android/Chrome: **Install**; iPhone: **Share → Add to Home Screen**).

## What it does

- **Stock**: units of every model right now. A model turns **red** when it has 2 or fewer (the number can be changed).
- **Moves**: deliveries, received goods, returns and corrections, with the waybill number.
  One waybill can have many lines, and **every line has its own customer**.
- **Who did it**: every move shows who entered it and when. Nobody can enter a move in someone else's name.
- **Notifications**: when someone adds a move, the others get a notification ("3 new moves from Agapios"),
  and everybody is told when stock is low.
- **Excel**: download all moves and the stock as an Excel file.
- **Permissions per person**: the owner chooses which moves each person may enter, whether they may change moves,
  download Excel, and which notifications they get.
- **Owner settings** (Kyriaki only): add people, give a new password, switch a person off,
  add models, change the low-stock number, and close the app for everyone else.

## How it is built

- Front end: plain HTML/CSS/JavaScript in this repository, served by GitHub Pages.
- Data and sign-in: a Supabase project (Postgres with row-level security).
  - `supabase/schema.sql` – tables, access rules and the `save_move` function.
  - `supabase/permissions.sql` – per-person permissions.
  - `supabase/seed_models.sql` – the model list.
  - `supabase/functions/api` – server helper for accounts and push notifications.
- The move history is stored only in the database, never in this repository.

## Files

| File | What it is |
| --- | --- |
| `index.html`, `styles.css`, `app.js` | the app |
| `config.js` | the project address and its public (publishable) key |
| `sw.js`, `manifest.webmanifest`, `icons/` | install as an app, work offline, notifications |

## Reading waybills and unit labels

The big buttons at the top: **New move**, **Read waybills** (photo or PDF, several at once – each one opens
filled in, to check and save) and **Scan unit labels** (photos of the white stickers; serial numbers are kept
with the move, and a sticker chosen once by hand is remembered). Reading is done by the separate server
function `reader`, which is not part of this repository. Nothing is saved until the person presses Save.
