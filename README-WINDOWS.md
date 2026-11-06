# finOS — Setup Guide (Windows)

Books, payments & stock in one ledger — a Next.js 16 finance OS for Indian
wholesalers (GST, invoicing, collections, inventory, partner portal).

This copy has been **verified end-to-end**: all 12 modules open, charts render,
buttons work, Ctrl+K command palette opens, and data persists to SQLite.

---

## ⚠️ Before you start — two rules

1. **Do NOT keep the project inside OneDrive.** OneDrive silently corrupts
   `node_modules` (thousands of small files) and is the #1 cause of
   "buttons don't work / charts disappeared". Move it to a plain local folder
   like `C:\dev\finance-os`.
2. **You must run `npm install` once** before `npm run dev`. If you ever see
   `'next' is not recognized`, it means dependencies are missing — repeat Step 2.

---

## Step 1 — Move the project out of OneDrive

Open PowerShell and run:

```powershell
Move-Item "C:\Users\harsh\OneDrive\Desktop\finance-os\z.ai2-prototype" "C:\dev\z.ai2-prototype"
cd C:\dev\z.ai2-prototype
```

(If `C:\dev` doesn't exist, create it first: `mkdir C:\dev`)

## Step 2 — Check Node.js, then install dependencies

finOS needs **Node.js 20 or newer**:

```powershell
node -v    # must print v20.x.x or higher
```

If Node is missing or older, install the LTS from https://nodejs.org, then
**open a NEW PowerShell window** and continue.

Install dependencies (takes 1–3 minutes):

```powershell
cd C:\dev\z.ai2-prototype
npm install
```

This also runs `prisma generate` automatically. When it finishes you should
have a `node_modules` folder with ~600 packages.

## Step 3 — Start the app

```powershell
npm run dev
```

Wait until you see:

```
▲ Next.js 16.x.x (Turbopack)
- Local:  http://localhost:3000
✓ Ready in ...
```

Then open **http://localhost:3000** in your browser.
First load takes a few extra seconds while Turbopack compiles.

## Step 4 — Verify it works

You should see the **finOS dashboard** with:
- KPI cards (BANK ₹1.96 L, CASH, RECEIVABLES, PAYABLES)
- 3 charts on the dashboard
- Left sidebar: Dashboard, Sales, Purchases, Inventory, Parties, Collections,
  Accounting, GST, Reports, Operations, Partner Portal, Settings — **clicking
  each one must switch the page**
- **Ctrl+K** opens the command palette

If buttons still feel dead, do a hard refresh first: **Ctrl+Shift+R**
(browsers cache old JavaScript from previous failed runs).

---

## What was fixed in this copy

| # | Problem | Fix |
|---|---------|-----|
| 1 | `.env` pointed to a Linux sandbox path `file:/home/z/my-project/db/custom.db` — invalid on Windows, so data would never save | Now uses a portable relative path: `file:../db/custom.db` (resolves to the `db\custom.db` inside the project) |
| 2 | Sandbox-only artifacts (`.zscripts/`, `agent-ctx/`, `tool-results/`, `examples/`, `tests/`, `mini-services/`, `Caddyfile`, one-off refactor script) | Removed — they contained hardcoded Linux paths and did nothing on Windows |
| 3 | **Command palette + keyboard chords didn't open create dialogs** — `bumpTrigger()` was called but no module subscribed to the trigger, so "New invoice / New bill / Record receipt" from Ctrl+K switched modules but never opened the dialog | New `useTriggerDialog` hook (module-level seen-map) wired into Sales, Purchases, Collections |
| 4 | **Hydration mismatches in IST timezone** — `new Date(iso + "T00:00:00")` + `toISOString()` shifts the date back 1 day in UTC+5:30, so the server and client computed different due dates / aging buckets → React hydration warnings and wrong overdue classification | `addDays()` and `daysBetween()` in `money.ts` now use `Date.UTC()` only; all 4 inline call sites in Dashboard & Sales replaced |
| 5 | **Tally XML export duplicated vouchers** — `coveredSources` set had wrong source strings (`purchases.post` vs actual `purchase.post`, etc.), so every purchase/receipt/payment journal was exported twice (once as its proper voucher, once as a generic Journal voucher) | Fixed all 4 source strings to match what `store.ts`/`seedBuilder.ts` actually write; also added `sales.cogs` |
| 6 | **Crash on empty items array** — `state.items[0].id` in Sales/Purchases create-dialog initial state threw `Cannot read properties of undefined` if the items array was ever empty (fresh install, wiped DB) | Guarded with `firstItem` check; `.find()` results now null-checked instead of `!` non-null assertion |
| 7 | CommandPalette chord timer not cleared on unmount — `setTimeout` could fire `setChord` on an unmounted component | Cleanup function now clears the pending timer |
| 8 | Dead code: `src/lib/db.ts` defined a second Prisma client never used anywhere | Deleted (the project uses `src/lib/server/db.ts`) |
| 9 | `src/hooks/use-mobile.ts` missing `"use client"` directive | Added — makes the client boundary explicit |

Everything else is untouched — your code, database (`db\custom.db`, Anand Traders seed data: 9 invoices, 7 parties) and all 15 API routes are exactly as they were.

---

## Troubleshooting

**`'next' is not recognized`**
→ `npm install` was never completed successfully. Run it again and wait for
it to finish. Verify with: `Test-Path node_modules\.bin\next.cmd` (must print True).

**Buttons dead / charts gone in the browser**
→ The dev server is not actually running. Check the PowerShell window — you
must see `✓ Ready`. Then hard-refresh the page with **Ctrl+Shift+R**.

**`EADDRINUSE: address already in use :::3000`**
→ Another dev server is still running. Close old PowerShell windows, or run
`Get-Process node | Stop-Process` and start again.

**Port 3000 busy and you want another port**
→ `npm run dev -- -p 3001`

**Data not saving / "hydration from server failed" in console**
→ Check that `db\custom.db` exists in the project folder and `.env` contains
`DATABASE_URL=file:../db/custom.db`. The API auto-creates tables on first run.

**Fresh start (wipe all data, restore seed)**
→ Delete `db\custom.db` and restart `npm run dev` — the app rebuilds the
demo data automatically on the first API call.

---

## Useful commands

| Command | What it does |
|---------|--------------|
| `npm run dev` | Development server at http://localhost:3000 |
| `npm run build` | Production build (`.next\standalone`) |
| `npm start` | Run the production build |
| `npm run lint` | ESLint check |

## Tech stack

Next.js 16 (App Router, Turbopack) · React 19 · TypeScript · Tailwind CSS 4 ·
shadcn/ui · Prisma 6 + SQLite · Zustand · Recharts · pdfkit (invoice PDFs) ·
qrcode (UPI QR codes)

## API

A REST API backs everything (`/api/v1/...`): invoices, parties, items,
journals, receipts, GSTR-1/GSTR-3B JSON export, Tally XML export, e-invoice
(IRN simulation), UPI links, reminders. Browse the docs at
**http://localhost:3000/api/docs** while the dev server runs.
