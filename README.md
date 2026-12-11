# Petalique Ops — Studio OS (v8)

The operations system for Petalique Flora: a connected CRM, order pipeline, invoicing,
payments ledger, inventory, reporting, and a public order form — in one Next.js app.
Runs on free tiers: **Vercel** (hosting) + **Neon** (Postgres).

## What v8 added: the work competitors had done for them

Five pieces built on v7's signing and payments, each off or empty until you set it up.

- **Store orders on the board.** Shopify's order webhooks (creation, update, cancellation)
  call `/api/webhooks/shopify`; each order lands on the board once (matched by its Shopify
  id), with the recipient, card message and delivery details, and printable enclosure
  cards, and stays up to date when it's paid, edited or cancelled. Needs the three
  webhooks in Shopify, `SHOPIFY_WEBHOOK_SECRET` in Vercel, and the switch in Settings →
  Online store.
- **Emails to clients.** Quote and invoice sent, booked, payment received, balance
  reminders before, on and after the due date, request received, delivered (with the door
  photo) and a review request, each with wording you can change. Sent through Resend,
  queued in `email_outbox` so nothing goes twice, with an unsubscribe link and your mailing
  address for CASL. Off until Settings → Emails is switched on, which needs
  `RESEND_API_KEY` in Vercel and an address to send from. A booking's balance falls due
  a set number of days before the event (Settings → Payments).
- **Courier runs.** Orders → Plan delivery runs groups a day's deliveries by area, in
  route order, and gives each run a private link (`/r/…`) that works on the courier's
  phone without an account: start, delivered with a photo, or not delivered with a reason.
  No prices or card messages on it; the link stops working two days after the run.
- **Rentals and date limits.** Pieces you lend out (the Bloom Bar, the canopy) are held
  by open quotes and booked by signed ones, with days blocked around each booking, so a
  quote warns when a piece isn't free and signing refuses a clash. Date limits cap the
  work per day, weekend, week or month; quotes warn and Today shows dates that are full.
  Your account has a calendar link (`.ics`) for Google or Apple Calendar.
- **Recipes and real costs.** Inventory → Recipes & costs: what goes into each product,
  freight and customs spread over each shipment's stems, a margin warning on quotes
  while you write them (never on the client's copy), and the Planner's list of stems to
  buy for the next two weeks of booked orders, in whole bunches. The fill-in sheet
  pastes in tab by tab.

The daily job now also sends balance reminders and review requests; Vercel runs it
at 14:00 UTC (9 or 10 a.m. in Toronto), and open pages nudge the email queue every
five minutes. Settings → System shows whether the store and email connections are
in place, and Settings → Data & backup includes the new tables.

## Online signing and card payments (v7)

Clients sign a quote from its link and pay the deposit by card through Stripe
Checkout; the order books itself when the deposit is paid, and invoice links take
the balance the same way. Off until turned on in Settings → Payments. Setup, how
payments are confirmed, and test mode: **[PAYMENTS.md](PAYMENTS.md)**.

## Security and privacy (v6)

Sign-in follows NIST SP 800-63B-4: long passwords checked against known breaches,
two-step codes from an authenticator app (required for admins by default), server-side
sessions that can be ended from anywhere, and lock-outs for repeated guesses. Every
page carries a nonce-based Content Security Policy, and API changes from other sites
are refused. For PIPEDA: a public privacy notice at `/privacy`, customer data export
and erasure, a privacy-incident record, and automatic clean-up of old sign-in records.
Details, the reasoning, and what to do when someone is locked out: **[SECURITY.md](SECURITY.md)**.

## Look and feel (v4.1) — and white-labelling

The interface is a sheet of card stock resting on linen: a quiet rail on the left,
one ivory working sheet, and objects (orders, deals, customers) placed on it.

- **Type:** Instrument Sans for everything you read, type and count (tabular figures in
  money columns); Bodoni Moda only draws the logo. Both are self-hosted via `@fontsource-variable`
  — no Google Fonts request at runtime.
- **Colour:** taken from the studio's own packaging — card ivory, bridal red, stem green,
  marigold, rose. Every brand colour is a token in `app/theme.css`; nothing else hard-codes one.
- **Dark mode:** a "Dark mode" switch in the left menu (and in the phone menu) turns the whole
  staff app to a near-black version of the same palette with a deeper red. The choice is saved per browser in a
  small `pf-theme` cookie, so the server draws the first paint in the right theme (no white flash).
  Light is the default. The palette lives in `app/dark.css` and applies only while
  `<html data-theme="dark">`; printing is always light. Customer-facing pages (order form, shared
  invoices and quotes, delivery runs, unsubscribe, privacy) never switch — see `lib/theme.js`. A new
  colour added to the light theme needs a dark value in `app/dark.css` if it is a literal rather than a token.
- **Progress** is drawn as beads on a thread (order status, deal stage, stem freshness).
- **Home (“Today”)** opens with a plain-language summary of the day and the week's orders and
  follow-ups as a timeline.
- **Lists** are calm ledgers (invoices, payments, expenses, customers, stems) with secondary
  actions in a "⋯" menu; orders are tickets grouped by delivery day.

### Re-branding for another studio

1. Colours and fonts: edit `app/theme.css`, or set `NEXT_PUBLIC_BRAND_COLOR=#1f4e5f` to derive the
   ribbon colour and its tints automatically.
2. Names: `NEXT_PUBLIC_BRAND_NAME` (wordmark), `NEXT_PUBLIC_BRAND_SUB` (the small line under it),
   `NEXT_PUBLIC_BRAND_PRODUCT`, `NEXT_PUBLIC_BRAND_LINE` (sign-in page sentence).
3. Sign-in photo: upload it in **Settings → Brand** (kept in the database). `NEXT_PUBLIC_BRAND_IMAGE`
   (a file in `public/brand/` or a full URL) is the fallback. Without either, the sign-in page shows the logo panel.
4. Browser icon: replace `app/icon.svg`.
5. Invoices and the public order form use the business name saved in **Settings → Business**.

## v5 — photos, reports and admin

**Photos & camera** on orders (reference, finished piece, delivery proof), quotes, expense receipts,
stem intake and business cards (card scanning fills in a lead when `ANTHROPIC_API_KEY` is set).

**Reports** (`/reports`): Overview, Profit & loss (accrual or cash), Sales, Customers, Operations,
Cash flow, HST return figures and Team & commission, each with a period picker, comparisons and
CSV downloads. Which tabs a role sees follows Roles & permissions.

**Team** (`/team`, admins):
- add people with a role (Staff, Manager, Admin), a starting password and a commission %;
- turn access off (signs them out at once, keeps their history), set a new password, sign one
  person — or everyone else — out of every device;
- each person's last sign-in and device, failed attempts this week, and this month's delivered sales and commission;
- sign-in history (every attempt, with device and network). Eight wrong passwords in 15 minutes locks an email for 15 minutes.
- guard rails: you can't turn off or demote yourself, and the studio always keeps one active admin.

**Your account** (everyone): your name at the bottom of the sidebar → change your password (needs the
current one) or sign out your other devices.

**Audit log** (`/audit`): every change and every sign-in, newest first, filterable by person, area,
action, date and text, with a CSV download. Nothing in it can be edited.

**Settings** (`/settings`, admins):

| Tab | What it does |
| --- | --- |
| Business | Name, contact details, HST number, default tax, payment terms, quote validity, deposit, invoice closing line, with a live preview of the invoice header |
| Roles & permissions | Switches per role: sales/money/team reports, expenses, deleting records, downloads, audit log. Enforced on the server |
| Brand | Sign-in photo upload, and the white-label names/colour in effect |
| Catalog | Products and add-ons on the public order form |
| Data & backup | A full backup as a .zip of spreadsheets (trash included, secrets left out), or any one dataset |
| System | Live checks: database, data structure, sign-in key, owner still on the starting password, daily upkeep (with "Run it now"), scheduler protection, card reading, HST number, admins |
| Trash | Restore or permanently delete, with who deleted what |

Permissions travel with the signed-in user (one query), so pages, the sidebar and API routes check
the same switches. Tests: `npm test` (unit) and `npm run test:e2e` (Sales CRM + admin flows against a local server).

## What v4 adds — Sales CRM

A sales layer on top of the operations app, sharing the same customers, orders,
invoices and payments (nothing is entered twice).

- **Two pipelines.** B2B (planners, venues, hotels, offices, retailers → standing
  orders) and B2C (weddings, events, occasions → deposited orders). Kanban with
  drag-and-drop *and* a keyboard-accessible stage menu, table view, filters,
  per-stage totals, weighted values. Every deal always has an owner, a stage, a value
  and a dated next step.
- **Leads & prospects.** Businesses (with decision-makers) and people, grid/table,
  assign/archive, live duplicate checks, CSV import (ZoomInfo / Apollo / sheets) with
  column mapping, preview, duplicate detection and a summary before anything is saved.
- **Profiles.** Account, contact and deal pages with quick actions (log call, task,
  email draft, note, book meeting, quote, profit check), timelines, quotes, invoices,
  orders, payments and contracts.
- **Web form → pipeline.** Each public order-form submission also becomes a B2C lead +
  deal linked to that order. A per-form submission key means a double-tap or retry
  never creates two orders.
- **Outreach.** Calls / DMs / emails / meetings with outcomes; logging one ticks off the
  task it fulfils and schedules the next follow-up. Cadences (default B2B and B2C,
  editable, business-day aware) become dated tasks, pause automatically when a meeting
  is booked, the deal closes, or the contact opts out (CASL).
- **Tasks.** Today / overdue / upcoming / done, call and email queues, list and calendar;
  meetings and deadlines also show on the Planner (same rows, so never duplicated).
- **Quote → order → invoice.** Accepting a quote or winning a deal creates the customer,
  order and (optionally) invoice once — guarded by a row claim plus idempotency keys.
  Order and payment changes flow back into the deal's stage.
- **Contracts & POs.** Terms, renewals and agreed prices (which pre-fill quotes and POs);
  purchase orders with a 4-point review before approval creates the order + invoice;
  weekly / bi-weekly / monthly recurring POs generated ahead as drafts, never twice.
- **Pricing & profitability.** Calculator for retail / event / corporate / wholesale:
  revenue before tax, COGS, gross profit and margin, per-unit profit, break-even and
  target-margin price, volume-tier effects, wastage; margin warnings never block quoting.
  Estimated vs actual gross profit is tracked on POs.
- **Sales overview, team & reports.** Targets, attainment, forecast, weighted pipeline,
  activity, conversion, cycle time, lost reasons; closed-won / booked / invoiced /
  collected are shown as separate measures and never summed. Team targets (daily →
  yearly), per-person dashboards, retention lists, and 16 sales reports with
  permission-checked CSV export.
- **Live sync.** A Postgres trigger bumps a per-table counter on every write; open pages
  poll one tiny endpoint and re-render in place when anything changed (instantly across
  tabs via BroadcastChannel). Polling slows when idle and pauses after 10 minutes so the
  database can sleep.
- **Roles.** Admin (owner), Manager, Staff — enforced in every API route, not just the UI.

### Operational notes

- Schema changes are additive and run once per schema version (`lib/crm-schema.js`,
  `CRM_SCHEMA_VERSION`). Bump the version when adding to it.
- Daily upkeep (`/api/cron/daily`, see `vercel.json`, 14:00 UTC): occasion reminders,
  renewals, recurring POs, overdue PO payments, seasonal campaign prompts, balance
  reminders, review requests and expired rental holds. It also runs lazily at most once
  an hour while the app is open. Set `CRON_SECRET` in Vercel.
- Nothing goes to clients until Settings → Emails is switched on (v8); after that, only
  the kinds left on there. Sales cadences still create tasks and drafts, never emails.
- Tests: `npm test` (pricing, dates, CSV, permissions). End-to-end against a local
  database: `scripts/neon-local.mjs` + `npm run test:e2e`.

## What v3 added (the "everything talks to everything" release)

- **Connected records.** Every order, invoice and payment links to a customer record,
  created or matched automatically (by phone → email → name) — including web form
  submissions and a one-time backfill of all historical data.
- **Detail pages.** `/orders/[id]` (status pipeline, payments with balance, linked
  invoices, activity timeline) and `/customers/[id]` (lifetime value, full history,
  merge-duplicates).
- **Sync engine.** Record a payment → the invoice flips to partial/paid → the linked
  order's payment status updates → dashboard and reports agree. Deleting/restoring a
  payment re-syncs everything it touched.
- **No more destructive mistakes.** All deletes are soft: every delete shows an Undo
  toast, and admins can restore anything from Settings → Trash. Order status can move
  backwards by clicking any step on the pipeline.
- **App shell.** Sidebar navigation, ⌘K global search across all records, a
  notification bell (new inquiries, due today, overdue orders & invoices, aging stock),
  and a "+ New" quick-add menu.
- **Orders three ways.** List, drag-and-drop board, and a delivery calendar.
- **Reports.** Revenue/expenses/profit by period, revenue by product, top customers,
  where orders come from, payment methods, expense categories, and invoice aging
  (who owes what, how late) — all exportable to CSV.
- **Settings.** Business profile (name, contact, tax rate, invoice footer) and an
  editable product/add-on catalog that powers the public order form — no redeploys
  to change the menu. Activity log records who did what across the app.

## Stack

- Next.js 15 App Router (JavaScript, no CSS framework — single `globals.css` design system)
- Neon Postgres via `@neondatabase/serverless`; schema migrates itself in `lib/db.js`
  (`ensureSchema` — all changes are additive, existing data is preserved)
- Server-side sessions, bcryptjs, TOTP two-step sign-in (`lib/security/`), `qrcode` for setup
- Zero other runtime dependencies; charts are hand-rolled SVG

## Key files

| Area | Files |
| --- | --- |
| Schema + migrations + backfill | `lib/db.js` |
| Customer matching + status sync | `lib/sync.js` |
| Audit log | `lib/activity.js` (writes), `lib/audit.js` + `app/audit/` (the log page and download) |
| Team, sign-ins, your account | `app/team/`, `components/admin/TeamClient.js`, `app/api/users/`, `app/account/`, `components/AccountClient.js`, `app/api/auth/account/` |
| Sign-in security | `lib/security/` (passwords, two-step, sessions, tickets, rate limits), `app/api/auth/login/`, `components/LoginForm.js`, `middleware.js` (CSP, cross-site check), `next.config.js` (headers), `lib/v6-schema.js` |
| Privacy | `app/privacy/`, `lib/privacy.js`, `app/api/privacy/`, `components/admin/PrivacySettings.js`, retention in `lib/housekeeping.js` |
| Permissions | `lib/app-perms.js` (studio), `lib/permissions.js` (Sales CRM) |
| Backups, system checks | `lib/backup.js`, `lib/zip.js`, `app/api/admin/backup/`, `lib/health.js`, `app/api/admin/upkeep/` |
| App shell (sidebar, search, bell) | `components/Nav.js`, `CommandPalette.js`, `NotificationBell.js` |
| Orders | `components/OrdersClient.js`, `OrderForm.js`, `OrderDetail.js`, `app/orders/[id]/` |
| Customers | `components/CustomersClient.js`, `CustomerDetail.js`, `app/customers/[id]/` |
| Money | `components/PaymentsClient.js`, `InvoicesClient.js`, `app/reports/` |
| Config | `app/settings/`, `components/admin/*Settings.js`, `app/api/catalog/`, `app/api/settings/` |
| Safety net | `app/api/trash/`, soft-delete columns everywhere |

## Environment

```
DATABASE_URL=postgres://...        # Neon connection string
SESSION_SECRET=<long random string>
ADMIN_EMAIL=owner@petalique.com    # first-boot admin (only used on empty DB)
ADMIN_PASSWORD=<something strong>
CRON_SECRET=<long random string>   # locks the daily upkeep endpoint to Vercel's scheduler
ANTHROPIC_API_KEY=...              # optional: read business cards from a photo
STRIPE_SECRET_KEY=sk_test_...      # optional: card payments (sk_live_ on Production only)
STRIPE_WEBHOOK_SECRET=whsec_...    # with card payments: Stripe's signing secret for /api/webhooks/stripe
APP_URL=https://...                # optional: the address links in emails and card pages use
SHOPIFY_WEBHOOK_SECRET=...         # optional: the signing key of the store's order webhooks
RESEND_API_KEY=re_...              # optional: emails to clients (Settings → Emails)
# RESET_2FA_FOR=you@example.com    # emergency only: see "Locked out" in SECURITY.md
```

Settings → System shows which of these are in place. `SESSION_SECRET` must be at least
32 random characters; changing it signs everyone out and resets two-step keys (see SECURITY.md).

## Deploy

Push to `main` — Vercel builds and deploys. The first request after deploy runs the
additive schema migration and (once) the customer-linking backfill.
