import { NextResponse, after } from "next/server";
import { db, invoiceTotals } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
import { runHousekeeping } from "@/lib/housekeeping";
import { tickOutbox } from "@/lib/email/outbox.js";
import { todayISO, shortDate } from "@/lib/dates";
import { money } from "@/lib/payments/format.js";

/*
 * Everything that needs a human's attention, in one feed — powers the bell
 * in the top bar. Each item links straight to the page where it gets fixed.
 */
export async function GET() {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  const sql = await db();
  const __today = todayISO(); // studio-local date (the database clock is UTC)

  const [inquiries, overdue, dueToday, agingStock, openInvoices] = await Promise.all([
    sql`SELECT id, customer_name, delivery_date, created_at FROM orders
        WHERE deleted_at IS NULL AND source = 'webform' AND status = 'pending'
        ORDER BY created_at DESC LIMIT 8`,
    sql`SELECT id, customer_name, delivery_date FROM orders
        WHERE deleted_at IS NULL AND delivery_date < ${__today}::date
          AND status NOT IN ('delivered','picked_up','cancelled')
        ORDER BY delivery_date ASC LIMIT 8`,
    sql`SELECT id, customer_name, delivery_time FROM orders
        WHERE deleted_at IS NULL AND delivery_date = ${__today}::date
          AND status NOT IN ('delivered','picked_up','cancelled')
        ORDER BY delivery_time ASC LIMIT 8`,
    sql`SELECT COUNT(*)::int AS c FROM inventory_batches
        WHERE status = 'available' AND intake_date <= ${__today}::date - 7`,
    sql`SELECT id, number, customer_name, due_date, status, items, tax_rate, discount FROM invoices
        WHERE deleted_at IS NULL AND kind = 'invoice' AND status IN ('sent','partial','accepted')
          AND due_date IS NOT NULL AND due_date < ${__today}::date
        ORDER BY due_date ASC LIMIT 8`,
  ]);

  const items = [];
  for (const o of inquiries) {
    items.push({
      kind: "inquiry", href: `/orders/${o.id}`,
      title: `New web inquiry — ${o.customer_name}`,
      sub: `wants it ${shortDate(o.delivery_date)}`,
    });
  }
  for (const o of dueToday) {
    items.push({
      kind: "today", href: `/orders/${o.id}`,
      title: `Due today — ${o.customer_name}`,
      sub: o.delivery_time ? `at ${o.delivery_time}` : "no time set",
    });
  }
  for (const o of overdue) {
    items.push({
      kind: "overdue", href: `/orders/${o.id}`,
      title: `Overdue — ${o.customer_name}`,
      sub: `was due ${shortDate(o.delivery_date)}`,
    });
  }
  for (const inv of openInvoices) {
    const t = invoiceTotals(inv);
    items.push({
      kind: "invoice", href: `/invoices?open=${inv.id}`,
      title: `Invoice overdue — ${inv.number}`,
      sub: `${inv.customer_name} · $${t.total.toFixed(2)} · due ${shortDate(inv.due_date)}`,
    });
  }
  if (agingStock[0].c > 0) {
    items.push({
      kind: "stock", href: "/inventory",
      title: `${agingStock[0].c} stem batch${agingStock[0].c === 1 ? "" : "es"} at 7+ days`,
      sub: "use or discount before they wilt",
    });
  }

  /* ---- v7: what clients did on their links ---- */
  if (globalThis.__pfSchemaReady7) {
    try {
      const [signedUnpaid, changes, paidOnline] = await Promise.all([
        sql`SELECT id, number, customer_name, items, tax_rate, discount, deposit_pct FROM invoices
            WHERE deleted_at IS NULL AND kind = 'quote' AND status = 'signed' ORDER BY id DESC LIMIT 3`,
        sql`SELECT id, number, customer_name FROM invoices
            WHERE deleted_at IS NULL AND change_request <> '' AND status IN ('sent','signed')
            ORDER BY change_request_at DESC LIMIT 5`,
        sql`SELECT p.amount, p.customer_name, p.invoice_id, p.livemode FROM payments p
            WHERE p.deleted_at IS NULL AND p.provider = 'stripe' AND p.amount > 0 AND p.created_at > now() - interval '48 hours'
            ORDER BY p.created_at DESC LIMIT 5`,
      ]);
      for (const p of paidOnline) {
        items.unshift({
          kind: "today", href: "/payments",
          title: `Paid online — ${money(p.amount)} from ${p.customer_name}`,
          sub: p.livemode ? "by card, through the link" : "Stripe test mode, no real money",
        });
      }
      for (const q of changes) {
        items.unshift({ kind: "inquiry", href: `/invoices?open=${q.id}`, title: `Changes asked for — ${q.number}`, sub: `${q.customer_name} wrote on the quote link` });
      }
      for (const q of signedUnpaid) {
        const t = invoiceTotals(q);
        const dep = (t.total * (Number(q.deposit_pct) || 0)) / 100;
        items.unshift({
          kind: "invoice", href: `/invoices?open=${q.id}`,
          title: `Signed, deposit not paid — ${q.number}`,
          sub: `${q.customer_name}${dep > 0 ? ` · ${money(dep)} deposit` : ""}`,
        });
      }
    } catch (err) {
      console.error("link notifications", err);
    }
  }

  /* ---- v8: store orders that need a person to look ---- */
  if (globalThis.__pfSchemaReady8) {
    try {
      const checks = await sql`SELECT id, customer_name, external_name, needs_check FROM orders
        WHERE deleted_at IS NULL AND needs_check <> '' AND status NOT IN ('delivered','picked_up','cancelled')
        ORDER BY delivery_date ASC LIMIT 5`;
      for (const o of checks) {
        items.unshift({
          kind: "inquiry", href: `/orders/${o.id}`,
          title: `Check ${o.external_name ? `store order ${o.external_name}` : `order #${o.id}`} — ${o.customer_name}`,
          sub: String(o.needs_check).slice(0, 90),
        });
      }
    } catch (err) {
      console.error("store notifications", err);
    }
  }

  /* ---- v4 Sales CRM: my follow-ups, renewals, POs to review ---- */
  if (globalThis.__pfSchemaReady4) {
    // lazy fallback for the daily cron — throttled to once an hour across all users
    after(() => runHousekeeping(sql).catch((e) => console.error("housekeeping", e)));
    // client emails that are waiting (a delivery note held for its photo, a retry): every few minutes at most
    after(() => tickOutbox(sql).catch((e) => console.error("email tick", e)));
    const [myTasks, renewals, poReview, expiring] = await Promise.all([
      sql`SELECT COUNT(*) FILTER (WHERE due_date < ${__today}::date)::int AS overdue,
                 COUNT(*) FILTER (WHERE due_date = ${__today}::date)::int AS today
          FROM tasks WHERE deleted_at IS NULL AND status = 'open' AND (assignee_id = ${user.id} OR assignee_id IS NULL)`,
      sql`SELECT c.id, c.title, a.name, COALESCE(c.renewal_date, c.end_date) AS d FROM contracts c JOIN accounts a ON a.id = c.account_id
          WHERE c.deleted_at IS NULL AND c.status = 'renewal_due' ORDER BY d LIMIT 5`,
      sql`SELECT COUNT(*)::int AS c FROM purchase_orders WHERE deleted_at IS NULL AND status = 'review'`,
      sql`SELECT id, number, customer_name, due_date FROM invoices WHERE deleted_at IS NULL AND kind = 'quote'
          AND status IN ('draft','sent') AND due_date BETWEEN ${__today}::date AND ${__today}::date + 3 ORDER BY due_date LIMIT 5`,
    ]);
    const t = myTasks[0];
    if (t.overdue > 0) items.unshift({ kind: "overdue", href: "/crm/tasks", title: `${t.overdue} overdue follow-up${t.overdue === 1 ? "" : "s"}`, sub: "calls, quotes and cadence steps waiting on you" });
    if (t.today > 0) items.unshift({ kind: "today", href: "/crm/tasks", title: `${t.today} follow-up${t.today === 1 ? "" : "s"} due today`, sub: "open your task list" });
    for (const c of renewals) items.push({ kind: "invoice", href: `/crm/contracts?open=${c.id}`, title: `Renewal due — ${c.name}`, sub: `${c.title} · ${shortDate(c.d)}` });
    if (poReview[0].c > 0) items.push({ kind: "today", href: "/crm/contracts?tab=pos&status=review", title: `${poReview[0].c} recurring PO${poReview[0].c === 1 ? "" : "s"} to review`, sub: "check quantity, capacity and stock, then approve" });
    for (const q of expiring) items.push({ kind: "invoice", href: `/invoices?open=${q.id}`, title: `Quote expiring — ${q.number}`, sub: `${q.customer_name} · valid until ${shortDate(q.due_date)}` });
  }

  return NextResponse.json({
    count: items.length,
    items: items.slice(0, 20),
  });
}
