/*
 * Settings → Data & backup. Every dataset as a spreadsheet, trash included
 * (a deleted_at column says what's in it). Secrets never leave: password
 * hashes, session counters, share-link tokens and raw photo bytes are dropped.
 */
import { invoiceTotals } from "./db";
import { isoDate } from "./dates";

const DROP = new Set(["password_hash", "session_epoch", "token", "data", "thumb"]);

export const DATASETS = [
  ["customers", "Customers", "Everyone who has ordered or asked", (sql) => sql`SELECT * FROM customers ORDER BY id`, "customers"],
  ["orders", "Orders", "Every order with its items, dates and payment status", (sql) => sql`SELECT * FROM orders ORDER BY id`, "orders"],
  ["invoices", "Invoices & quotes", "With subtotal, tax and total worked out", (sql) => sql`SELECT * FROM invoices ORDER BY id`, "invoices"],
  ["payments", "Payments", "Money received, by method", (sql) => sql`SELECT * FROM payments ORDER BY id`, "payments"],
  ["expenses", "Expenses", "Spending, HST paid and categories", (sql) => sql`SELECT * FROM expenses ORDER BY id`, "expenses"],
  ["inventory", "Inventory", "Stem batches, costs and where they went", (sql) => sql`SELECT * FROM inventory_batches ORDER BY id`, "inventory_batches"],
  ["catalog", "Catalog", "Products and add-ons on the order form", (sql) => sql`SELECT * FROM catalog_items ORDER BY id`, "catalog_items"],
  ["businesses", "Businesses", "Sales CRM accounts", (sql) => sql`SELECT * FROM accounts ORDER BY id`, "accounts"],
  ["contacts", "Leads & contacts", "People in the sales book", (sql) => sql`SELECT * FROM contacts ORDER BY id`, "contacts"],
  ["deals", "Deals", "Both pipelines, open and closed", (sql) => sql`SELECT * FROM opportunities ORDER BY id`, "opportunities"],
  ["outreach", "Outreach log", "Calls, emails and messages", (sql) => sql`SELECT * FROM sales_activities ORDER BY id`, "sales_activities"],
  ["tasks", "Tasks & follow-ups", "Every to-do, open and done", (sql) => sql`SELECT * FROM tasks ORDER BY id`, "tasks"],
  ["contracts", "Contracts", "Agreements with businesses and renewals", (sql) => sql`SELECT * FROM contracts ORDER BY id`, "contracts"],
  ["purchase-orders", "Purchase orders", "One-off and recurring business orders", (sql) => sql`SELECT * FROM purchase_orders ORDER BY id`, "purchase_orders"],
  ["team", "Team", "Names, roles and commission; no passwords", (sql) => sql`SELECT id, name, email, role, active, commission_pct, last_login_at, created_at FROM users ORDER BY id`, "users"],
  ["audit-log", "Audit log", "Every recorded change", (sql) => sql`SELECT id, created_at, user_id, user_name, action, entity, entity_id, summary FROM activity ORDER BY id`, "activity"],
  ["sign-ins", "Sign-in history", "Every attempt, with device and network", (sql) => sql`SELECT id, created_at, user_id, email, ok, reason, ip, user_agent FROM auth_events ORDER BY id`, "auth_events"],
  ["quote-signatures", "Quote signatures", "Who signed which quote online, and when", async (sql) => { try { return await sql`SELECT * FROM quote_signatures ORDER BY id`; } catch { return []; } }, "quote_signatures"],
  // v8: these tables arrive with the v8 schema, so an older database gives an empty sheet
  ["emails", "Emails to clients", "What was sent or queued, to whom and when; not the links inside", (sql) => maybe(sql`SELECT id, kind, status, to_email, to_name, subject, error, customer_id, order_id, invoice_id, attempts, send_after, sent_at, created_at FROM email_outbox ORDER BY id`), "email_outbox"],
  ["delivery-runs", "Delivery runs", "Each run, its day and courier; not the courier's link", (sql) => maybe(sql`SELECT * FROM delivery_runs ORDER BY id`), "delivery_runs"],
  ["delivery-stops", "Delivery stops", "Every stop on a run and how it went", (sql) => maybe(sql`SELECT * FROM delivery_stops ORDER BY id`), "delivery_stops"],
  ["rentals", "Rentals", "The pieces you lend out", (sql) => maybe(sql`SELECT * FROM rental_items ORDER BY id`), "rental_items"],
  ["rental-bookings", "Rental bookings", "Holds and bookings of each piece, by date", (sql) => maybe(sql`SELECT * FROM rental_bookings ORDER BY id`), "rental_bookings"],
  ["recipes", "Recipes", "What goes into each product", (sql) => maybe(sql`SELECT * FROM recipes ORDER BY id`), "recipes"],
  ["stem-varieties", "Stem varieties", "Bunch sizes and suppliers", (sql) => maybe(sql`SELECT * FROM stem_varieties ORDER BY id`), "stem_varieties"],
  ["shipments", "Shipments", "Freight, customs and broker fees on incoming stems", (sql) => maybe(sql`SELECT * FROM shipments ORDER BY id`), "shipments"],
];

async function maybe(query) {
  try { return await query; } catch { return []; }
}

const V8_COUNTS = [["emails", "email_outbox"], ["delivery-runs", "delivery_runs"], ["delivery-stops", "delivery_stops"], ["rentals", "rental_items"],
  ["rental-bookings", "rental_bookings"], ["recipes", "recipes"], ["stem-varieties", "stem_varieties"], ["shipments", "shipments"]];

export async function datasetCounts(sql) {
  const [r] = await sql`SELECT
    (SELECT COUNT(*) FROM customers)::int AS customers,
    (SELECT COUNT(*) FROM orders)::int AS orders,
    (SELECT COUNT(*) FROM invoices)::int AS invoices,
    (SELECT COUNT(*) FROM payments)::int AS payments,
    (SELECT COUNT(*) FROM expenses)::int AS expenses,
    (SELECT COUNT(*) FROM inventory_batches)::int AS inventory,
    (SELECT COUNT(*) FROM catalog_items)::int AS catalog,
    (SELECT COUNT(*) FROM accounts)::int AS businesses,
    (SELECT COUNT(*) FROM contacts)::int AS contacts,
    (SELECT COUNT(*) FROM opportunities)::int AS deals,
    (SELECT COUNT(*) FROM sales_activities)::int AS outreach,
    (SELECT COUNT(*) FROM tasks)::int AS tasks,
    (SELECT COUNT(*) FROM contracts)::int AS contracts,
    (SELECT COUNT(*) FROM purchase_orders)::int AS purchase_orders,
    (SELECT COUNT(*) FROM users)::int AS team,
    (SELECT COUNT(*) FROM activity)::int AS audit_log,
    (SELECT COUNT(*) FROM auth_events)::int AS sign_ins`;
  let signatures = 0;
  try {
    [{ n: signatures }] = await sql`SELECT COUNT(*)::int AS n FROM quote_signatures`;
  } catch { /* arrives with v7 */ }
  const v8 = {};
  try {
    const [c] = await sql`SELECT
      (SELECT COUNT(*) FROM email_outbox)::int AS "emails",
      (SELECT COUNT(*) FROM delivery_runs)::int AS "delivery-runs",
      (SELECT COUNT(*) FROM delivery_stops)::int AS "delivery-stops",
      (SELECT COUNT(*) FROM rental_items)::int AS "rentals",
      (SELECT COUNT(*) FROM rental_bookings)::int AS "rental-bookings",
      (SELECT COUNT(*) FROM recipes)::int AS "recipes",
      (SELECT COUNT(*) FROM stem_varieties)::int AS "stem-varieties",
      (SELECT COUNT(*) FROM shipments)::int AS "shipments"`;
    Object.assign(v8, c);
  } catch { for (const [k] of V8_COUNTS) v8[k] = 0; /* arrives with v8 */ }
  return {
    ...r,
    ...v8,
    "quote-signatures": signatures,
    "purchase-orders": r.purchase_orders,
    "audit-log": r.audit_log,
    "sign-ins": r.sign_ins,
  };
}


/* every table's columns and types in one query: { table: [{ name, type }] } */
export async function schemaOf(sql) {
  const r = await sql`SELECT table_name, column_name, data_type FROM information_schema.columns
    WHERE table_schema = 'public' ORDER BY table_name, ordinal_position`;
  const out = {};
  for (const c of r) (out[c.table_name] ||= []).push({ name: c.column_name, type: c.data_type });
  return out;
}

function cell(v, type) {
  if (v == null) return "";
  if (type === "date") return isoDate(v);
  if (v instanceof Date) return v.toISOString();
  if (typeof v === "object") return JSON.stringify(v);
  return v;
}

/* rows from SELECT * → { columns, rows } ready for toCSV. `cols` (from schemaOf) gives the
   header for an empty table and keeps calendar dates as plain YYYY-MM-DD. */
export function tableOf(key, rows, cols = []) {
  let list = rows;
  if (key === "invoices") {
    list = rows.map((r) => {
      const t = invoiceTotals(r);
      return { ...r, subtotal: t.subtotal.toFixed(2), tax: t.tax.toFixed(2), total: t.total.toFixed(2) };
    });
  }
  const types = Object.fromEntries(cols.map((c) => [c.name, c.type]));
  const keys = [];
  for (const r of list.slice(0, 50)) for (const k of Object.keys(r)) if (!DROP.has(k) && !keys.includes(k)) keys.push(k);
  if (!list.length) for (const c of cols) if (!DROP.has(c.name)) keys.push(c.name);
  return {
    columns: keys.map((k) => ({ key: k, label: k })),
    rows: list.map((r) => Object.fromEntries(keys.map((k) => [k, cell(r[k], types[k])]))),
  };
}
