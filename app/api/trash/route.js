import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
import { logActivity } from "@/lib/activity";
import { syncOrderPayment, syncInvoicePayment } from "@/lib/sync";
import { shortDate } from "@/lib/dates";

const TABLES = {
  order: "orders",
  customer: "customers",
  payment: "payments",
  invoice: "invoices",
  expense: "expenses",
  // v4 Sales CRM
  deal: "opportunities",
  business: "accounts",
  lead: "contacts",
};

/* The safety net: everything deleted anywhere in the app lands here and can
   be restored with one click (admin-only, under Settings → Trash). */
export async function GET() {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  if (user.role !== "admin") return NextResponse.json({ error: "Admins only." }, { status: 403 });
  const sql = await db();

  const [orders, customers, payments, invoices, expenses] = await Promise.all([
    sql`SELECT id, customer_name, delivery_date, total, deleted_at FROM orders WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC LIMIT 50`,
    sql`SELECT id, name, phone, deleted_at FROM customers WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC LIMIT 50`,
    sql`SELECT id, amount, customer_name, paid_date, deleted_at FROM payments WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC LIMIT 50`,
    sql`SELECT id, number, customer_name, deleted_at FROM invoices WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC LIMIT 50`,
    sql`SELECT id, description, amount, expense_date, deleted_at FROM expenses WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC LIMIT 50`,
  ]);

  let crmItems = [];
  if (globalThis.__pfSchemaReady4) {
    const [opps, accts, people] = await Promise.all([
      sql`SELECT id, title, pipeline, value, deleted_at FROM opportunities WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC LIMIT 50`,
      sql`SELECT id, name, industry, deleted_at FROM accounts WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC LIMIT 50`,
      sql`SELECT id, name, kind, phone, deleted_at FROM contacts WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC LIMIT 50`,
    ]);
    crmItems = [
      ...opps.map((r) => ({ entity: "deal", id: r.id, deleted_at: r.deleted_at, title: r.title, sub: `${r.pipeline.toUpperCase()} deal · $${Number(r.value).toFixed(0)}` })),
      ...accts.map((r) => ({ entity: "business", id: r.id, deleted_at: r.deleted_at, title: r.name, sub: r.industry || "business prospect" })),
      ...people.map((r) => ({ entity: "lead", id: r.id, deleted_at: r.deleted_at, title: r.name, sub: `${r.kind === "b2b" ? "contact" : "B2C lead"}${r.phone ? ` · ${r.phone}` : ""}` })),
    ];
  }

  const items = [
    ...crmItems,
    ...orders.map((r) => ({ entity: "order", id: r.id, deleted_at: r.deleted_at, title: `Order #${r.id} — ${r.customer_name}`, sub: `${shortDate(r.delivery_date)}${Number(r.total) > 0 ? ` · $${Number(r.total).toFixed(2)}` : ""}` })),
    ...customers.map((r) => ({ entity: "customer", id: r.id, deleted_at: r.deleted_at, title: r.name, sub: r.phone || "customer" })),
    ...payments.map((r) => ({ entity: "payment", id: r.id, deleted_at: r.deleted_at, title: `$${Number(r.amount).toFixed(2)} — ${r.customer_name || "payment"}`, sub: shortDate(r.paid_date) })),
    ...invoices.map((r) => ({ entity: "invoice", id: r.id, deleted_at: r.deleted_at, title: `${r.number} — ${r.customer_name}`, sub: "invoice / quote" })),
    ...expenses.map((r) => ({ entity: "expense", id: r.id, deleted_at: r.deleted_at, title: r.description, sub: `$${Number(r.amount).toFixed(2)} · ${shortDate(r.expense_date)}` })),
  ].sort((a, b) => new Date(b.deleted_at) - new Date(a.deleted_at));

  // who put each one here (the latest "deleted" entry in the audit log for that record)
  const LOGGED_AS = { deal: "opportunity", business: "account", lead: "contact" };
  if (items.length) {
    const ents = [...new Set(items.map((i) => LOGGED_AS[i.entity] || i.entity))];
    const ids = [...new Set(items.map((i) => i.id))];
    try {
      const who = await sql`SELECT DISTINCT ON (entity, entity_id) entity, entity_id, user_name
        FROM activity WHERE action = 'deleted' AND entity = ANY(${ents}::text[]) AND entity_id = ANY(${ids}::int[])
        ORDER BY entity, entity_id, created_at DESC`;
      const by = Object.fromEntries(who.map((w) => [`${w.entity}:${w.entity_id}`, w.user_name]));
      for (const i of items) i.deleted_by = by[`${LOGGED_AS[i.entity] || i.entity}:${i.id}`] || "";
    } catch { /* the list still works without names */ }
  }

  return NextResponse.json({ items });
}

export async function POST(request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  if (user.role !== "admin") return NextResponse.json({ error: "Admins only." }, { status: 403 });
  const b = await request.json();
  const table = TABLES[b.entity];
  if (!table || !b.id) return NextResponse.json({ error: "Bad request." }, { status: 400 });
  const sql = await db();
  const id = parseInt(b.id, 10);

  if (b.action === "restore") {
    if (table === "orders") await sql`UPDATE orders SET deleted_at = NULL WHERE id = ${id}`;
    if (table === "customers") await sql`UPDATE customers SET deleted_at = NULL WHERE id = ${id}`;
    if (table === "payments") {
      const [p] = await sql`UPDATE payments SET deleted_at = NULL WHERE id = ${id} RETURNING order_id, invoice_id`;
      if (p?.invoice_id) await syncInvoicePayment(sql, p.invoice_id);
      if (p?.order_id) await syncOrderPayment(sql, p.order_id);
    }
    if (table === "invoices") {
      const [i] = await sql`UPDATE invoices SET deleted_at = NULL WHERE id = ${id} RETURNING order_id`;
      if (i?.order_id) await syncOrderPayment(sql, i.order_id);
    }
    if (table === "expenses") await sql`UPDATE expenses SET deleted_at = NULL WHERE id = ${id}`;
    if (table === "opportunities") await sql`UPDATE opportunities SET deleted_at = NULL WHERE id = ${id}`;
    if (table === "accounts") await sql`UPDATE accounts SET deleted_at = NULL WHERE id = ${id}`;
    if (table === "contacts") await sql`UPDATE contacts SET deleted_at = NULL WHERE id = ${id}`;
    await logActivity(sql, user, "restored", b.entity, id, `restored ${b.entity} #${id} from trash`);
    return NextResponse.json({ ok: true });
  }

  if (b.action === "purge") {
    if (table === "orders") await sql`DELETE FROM orders WHERE id = ${id} AND deleted_at IS NOT NULL`;
    if (table === "customers") await sql`DELETE FROM customers WHERE id = ${id} AND deleted_at IS NOT NULL`;
    if (table === "payments") await sql`DELETE FROM payments WHERE id = ${id} AND deleted_at IS NOT NULL`;
    if (table === "invoices") await sql`DELETE FROM invoices WHERE id = ${id} AND deleted_at IS NOT NULL`;
    if (table === "expenses") await sql`DELETE FROM expenses WHERE id = ${id} AND deleted_at IS NOT NULL`;
    // CRM records: detach anything still pointing at them, then remove
    if (table === "opportunities") {
      const r = await sql`DELETE FROM opportunities WHERE id = ${id} AND deleted_at IS NOT NULL RETURNING id`;
      if (r.length) {
        await sql`DELETE FROM stage_history WHERE opportunity_id = ${id}`;
        await sql`UPDATE tasks SET deleted_at = COALESCE(deleted_at, now()) WHERE opportunity_id = ${id}`;
        await sql`UPDATE orders SET opportunity_id = NULL WHERE opportunity_id = ${id}`;
        await sql`UPDATE invoices SET opportunity_id = NULL WHERE opportunity_id = ${id}`;
      }
    }
    if (table === "accounts") {
      const [{ n }] = await sql`SELECT (SELECT COUNT(*) FROM contracts WHERE account_id = ${id}) + (SELECT COUNT(*) FROM purchase_orders WHERE account_id = ${id}) AS n`;
      if (Number(n) > 0) return NextResponse.json({ error: "This business has contracts or purchase orders on record — restore it instead of deleting permanently." }, { status: 400 });
      const r = await sql`DELETE FROM accounts WHERE id = ${id} AND deleted_at IS NOT NULL RETURNING id`;
      if (r.length) {
        await sql`UPDATE contacts SET account_id = NULL WHERE account_id = ${id}`;
        await sql`UPDATE opportunities SET account_id = NULL WHERE account_id = ${id}`;
      }
    }
    if (table === "contacts") {
      const r = await sql`DELETE FROM contacts WHERE id = ${id} AND deleted_at IS NOT NULL RETURNING id`;
      if (r.length) await sql`UPDATE opportunities SET contact_id = NULL WHERE contact_id = ${id}`;
    }
    await logActivity(sql, user, "purged", b.entity, id, `permanently deleted ${b.entity} #${id}`);
    return NextResponse.json({ ok: true });
  }

  return NextResponse.json({ error: "Unknown action." }, { status: 400 });
}
