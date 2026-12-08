import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
import { getCrmSettings } from "@/lib/db";
import { ownerScope } from "@/lib/permissions";
import { shortDate } from "@/lib/dates";

/* Global search across the whole system — powers the ⌘K command palette. */
export async function GET(request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  const q = (new URL(request.url).searchParams.get("q") || "").trim();
  if (q.length < 2) return NextResponse.json({ results: [] });
  const sql = await db();
  const like = `%${q}%`;
  const idNum = /^#?\d+$/.test(q) ? parseInt(q.replace("#", ""), 10) : null;

  const [customers, orders, invoices, payments] = await Promise.all([
    sql`SELECT id, name, phone, email, company, type FROM customers
        WHERE deleted_at IS NULL AND (name ILIKE ${like} OR phone ILIKE ${like} OR email ILIKE ${like} OR company ILIKE ${like})
        ORDER BY name ASC LIMIT 6`,
    sql`SELECT id, customer_name, delivery_date, status, total, fulfillment_type FROM orders
        WHERE deleted_at IS NULL AND (customer_name ILIKE ${like} OR items_desc ILIKE ${like}
          OR address ILIKE ${like} OR notes ILIKE ${like}
          OR (${idNum}::int IS NOT NULL AND id = ${idNum}::int))
        ORDER BY delivery_date DESC LIMIT 6`,
    sql`SELECT id, number, kind, customer_name, status, token FROM invoices
        WHERE deleted_at IS NULL AND (number ILIKE ${like} OR customer_name ILIKE ${like})
        ORDER BY created_at DESC LIMIT 5`,
    sql`SELECT id, amount, customer_name, method, paid_date, order_id FROM payments
        WHERE deleted_at IS NULL AND (customer_name ILIKE ${like} OR reference ILIKE ${like})
        ORDER BY paid_date DESC LIMIT 4`,
  ]);

  // v4: CRM records, filtered to what this user is allowed to see
  let crmResults = [];
  if (globalThis.__pfSchemaReady4) {
    const crm = await getCrmSettings(sql);
    const scope = ownerScope(user, crm);
    const [opps, accts, people, tasks] = await Promise.all([
      sql`SELECT id, title, pipeline, stage, value FROM opportunities
          WHERE deleted_at IS NULL AND (title ILIKE ${like} OR product_requested ILIKE ${like} OR next_action ILIKE ${like})
            AND (${scope}::int IS NULL OR owner_id = ${scope}::int OR owner_id IS NULL)
          ORDER BY status = 'open' DESC, updated_at DESC LIMIT 5`,
      sql`SELECT id, name, industry, city FROM accounts
          WHERE deleted_at IS NULL AND (name ILIKE ${like} OR website ILIKE ${like} OR city ILIKE ${like})
            AND (${scope}::int IS NULL OR owner_id = ${scope}::int OR owner_id IS NULL)
          ORDER BY name LIMIT 5`,
      sql`SELECT id, name, kind, title, phone, email FROM contacts
          WHERE deleted_at IS NULL AND (name ILIKE ${like} OR email ILIKE ${like} OR phone ILIKE ${like} OR instagram ILIKE ${like})
            AND (${scope}::int IS NULL OR owner_id = ${scope}::int OR owner_id IS NULL)
          ORDER BY name LIMIT 5`,
      sql`SELECT id, title, due_date, opportunity_id FROM tasks
          WHERE deleted_at IS NULL AND status = 'open' AND title ILIKE ${like}
            AND (${scope}::int IS NULL OR assignee_id = ${scope}::int OR assignee_id IS NULL)
          ORDER BY due_date LIMIT 4`,
    ]);
    crmResults = [
      ...opps.map((o) => ({ type: "deal", id: o.id, href: `/crm/opportunities/${o.id}`, title: o.title,
        sub: `${o.pipeline.toUpperCase()} deal · ${o.stage.replace(/_/g, " ")} · $${Number(o.value).toFixed(0)}` })),
      ...accts.map((a) => ({ type: "account", id: a.id, href: `/crm/accounts/${a.id}`, title: a.name, sub: [a.industry, a.city].filter(Boolean).join(" · ") || "Business" })),
      ...people.map((c) => ({ type: "lead", id: c.id, href: `/crm/contacts/${c.id}`, title: c.name, sub: [c.title, c.phone, c.email].filter(Boolean).join(" · ") || (c.kind === "b2b" ? "Contact" : "Lead") })),
      ...tasks.map((t) => ({ type: "task", id: t.id, href: t.opportunity_id ? `/crm/opportunities/${t.opportunity_id}` : "/crm/tasks", title: t.title, sub: `Task · due ${shortDate(t.due_date)}` })),
    ];
  }

  const results = [
    ...crmResults,
    ...customers.map((c) => ({
      type: "customer", id: c.id, href: `/customers/${c.id}`,
      title: c.name, sub: [c.company, c.phone, c.email].filter(Boolean).join(" · ") || c.type,
    })),
    ...orders.map((o) => ({
      type: "order", id: o.id, href: `/orders/${o.id}`,
      title: `Order #${o.id} — ${o.customer_name}`,
      sub: `${shortDate(o.delivery_date)} · ${o.status}${Number(o.total) > 0 ? ` · $${Number(o.total).toFixed(2)}` : ""}`,
    })),
    ...invoices.map((i) => ({
      type: "invoice", id: i.id, href: `/invoices?open=${i.id}`,
      title: `${i.number} — ${i.customer_name}`,
      sub: `${i.kind === "quote" ? "Quotation" : "Invoice"} · ${i.status}`,
    })),
    ...payments.map((p) => ({
      type: "payment", id: p.id, href: p.order_id ? `/orders/${p.order_id}` : "/payments",
      title: `$${Number(p.amount).toFixed(2)} — ${p.customer_name || "payment"}`,
      sub: `${shortDate(p.paid_date)} · ${p.method}`,
    })),
  ];
  return NextResponse.json({ results });
}
