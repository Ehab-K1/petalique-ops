import Nav from "@/components/Nav";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db, invoiceTotals } from "@/lib/db";
import CustomerDetail from "@/components/CustomerDetail";
import CustomerCrm from "@/components/crm/CustomerCrm";
import { getBusiness } from "@/lib/db";
import { loadTimeline } from "@/lib/crm-queries";

export const dynamic = "force-dynamic";

/*
 * Customer 360 — everything the studio knows about one person: orders,
 * invoices, payments, lifetime value, notes and history, all cross-linked.
 */
export default async function CustomerDetailPage({ params }) {
  const user = await requireUser();
  const { id: rawId } = await params;
  const id = parseInt(rawId, 10);
  if (!Number.isFinite(id)) notFound();
  const sql = await db();

  const [customer] = await sql`SELECT * FROM customers WHERE id = ${id}`;
  if (!customer) notFound();

  if (customer.deleted_at) {
    return (
      <>
        <Nav user={user} />
        <div className="page">
          <div className="card" style={{ textAlign: "center", padding: 40 }}>
            <div className="page-title">{customer.name} is in the trash</div>
            <p className="muted" style={{ marginBottom: 16 }}>
              An admin can restore this customer from Settings → Trash.
            </p>
            <Link href="/customers" className="btn">← Back to customers</Link>
            {user.role === "admin" && <Link href="/settings?tab=trash" className="btn btn-ghost" style={{ marginLeft: 8 }}>Open the trash</Link>}
          </div>
        </div>
      </>
    );
  }

  const [orders, invoices, payments, activity, allCustomers] = await Promise.all([
    sql`SELECT o.*, u.name AS assigned_name FROM orders o
        LEFT JOIN users u ON u.id = o.assigned_user_id
        WHERE o.customer_id = ${id} AND o.deleted_at IS NULL
        ORDER BY o.delivery_date DESC LIMIT 100`,
    sql`SELECT * FROM invoices WHERE customer_id = ${id} AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 50`,
    sql`SELECT p.*, i.number AS invoice_number FROM payments p
        LEFT JOIN invoices i ON i.id = p.invoice_id
        WHERE p.deleted_at IS NULL AND (
          p.customer_id = ${id}
          OR p.order_id IN (SELECT id FROM orders WHERE customer_id = ${id})
          OR p.invoice_id IN (SELECT id FROM invoices WHERE customer_id = ${id})
        )
        ORDER BY p.paid_date DESC LIMIT 100`,
    sql`SELECT * FROM activity WHERE entity = 'customer' AND entity_id = ${id} ORDER BY created_at DESC LIMIT 20`,
    sql`SELECT id, name FROM customers WHERE deleted_at IS NULL AND id <> ${id} ORDER BY name ASC`,
  ]);

  const delivered = orders.filter((o) => ["delivered", "picked_up"].includes(o.status));
  const lifetime = delivered.reduce((s, o) => s + Number(o.total || 0), 0);
  const totalPaid = payments.reduce((s, p) => s + Number(p.amount || 0), 0);
  const openOrders = orders.filter((o) => !["delivered", "picked_up", "cancelled"].includes(o.status));
  const stats = {
    lifetime,
    totalPaid,
    orderCount: orders.length,
    openCount: openOrders.length,
    avgOrder: delivered.length > 0 ? lifetime / delivered.length : 0,
    firstOrder: orders.length ? orders[orders.length - 1].delivery_date : null,
    lastOrder: orders.length ? orders[0].delivery_date : null,
  };

  const invoicesWithTotals = invoices.map((inv) => ({ ...inv, computed_total: invoiceTotals(inv).total }));

  // v4 relationship view: retention metrics, preferences, occasions, open deals
  const completed = orders.filter((o) => o.status !== "cancelled");
  const dates = completed.map((o) => new Date(o.delivery_date).getTime()).filter((t) => !isNaN(t)).sort((a, b) => a - b);
  const gaps = dates.slice(1).map((t, i) => (t - dates[i]) / 86400000);
  const outstanding = invoicesWithTotals.filter((i) => i.kind === "invoice" && !["void", "paid"].includes(i.status))
    .reduce((s, i) => s + Math.max(0, i.computed_total - payments.filter((p) => p.invoice_id === i.id).reduce((t, p) => t + Number(p.amount), 0)), 0)
    + orders.filter((o) => !o.deleted_at && o.status !== "cancelled" && o.payment_status !== "paid"
        && !invoices.some((i) => i.order_id === o.id && i.kind === "invoice"))
      .reduce((s, o) => s + Math.max(0, Number(o.total || 0) - payments.filter((p) => p.order_id === o.id).reduce((t, p) => t + Number(p.amount), 0)), 0);
  const crmStats = {
    ltv: completed.reduce((s, o) => s + Number(o.total || 0), 0),
    completedCount: orders.filter((o) => ["delivered", "picked_up"].includes(o.status)).length,
    bookedCount: completed.length,
    avg: completed.length ? completed.reduce((s, o) => s + Number(o.total || 0), 0) / completed.length : 0,
    first: dates.length ? new Date(dates[0]).toISOString().slice(0, 10) : null,
    last: dates.length ? new Date(dates[dates.length - 1]).toISOString().slice(0, 10) : null,
    avgGapDays: gaps.length ? Math.round(gaps.reduce((a, b) => a + b, 0) / gaps.length) : null,
    outstanding,
  };
  let crmData = { opps: [], tasks: [], activities: [] };
  if (globalThis.__pfSchemaReady4) {
    const [opps, tasks, activities] = await Promise.all([
      sql`SELECT o.*, u.name AS owner_name FROM opportunities o LEFT JOIN users u ON u.id = o.owner_id
          WHERE o.customer_id = ${id} AND o.deleted_at IS NULL ORDER BY o.status = 'open' DESC, o.created_at DESC LIMIT 20`,
      sql`SELECT t.*, u.name AS assignee_name FROM tasks t LEFT JOIN users u ON u.id = t.assignee_id
          WHERE t.customer_id = ${id} AND t.status IN ('open','paused') AND t.deleted_at IS NULL ORDER BY t.due_date LIMIT 20`,
      loadTimeline(sql, { customerId: id }, 30),
    ]);
    crmData = { opps, tasks, activities };
  }
  const users = await sql`SELECT id, name FROM users ORDER BY name`;
  const business = await getBusiness(sql);
  let gallery = [];
  try {
    gallery = await sql`SELECT m.id, m.kind, m.caption, m.created_at, o.id AS order_id, o.delivery_date, o.occasion
      FROM media m JOIN orders o ON o.id = m.entity_id
      WHERE m.entity = 'order' AND m.kind IN ('arrangement','delivery') AND m.deleted_at IS NULL
        AND o.customer_id = ${id} AND o.deleted_at IS NULL
      ORDER BY o.delivery_date DESC, m.id DESC LIMIT 24`;
  } catch { /* photos arrive with the v5 migration */ }
  const plain = (x) => JSON.parse(JSON.stringify(x));

  return (
    <>
      <Nav user={user} />
      <div className="page">
        <CustomerDetail
          canDelete={user.perms?.["records.delete"] !== false}
          customer={plain(customer)}
          orders={plain(orders)}
          invoices={plain(invoicesWithTotals)}
          payments={plain(payments)}
          activity={plain(activity)}
          allCustomers={plain(allCustomers)}
          stats={plain(stats)}
          isAdmin={user.role === "admin"}
          gallery={plain(gallery)}
        />
        <CustomerCrm customer={plain(customer)} stats={plain(crmStats)} orders={plain(orders)}
          opps={plain(crmData.opps)} tasks={plain(crmData.tasks)} activities={plain(crmData.activities)}
          users={plain(users)} business={plain(business)} me={{ id: user.id, name: user.name }} />
      </div>
    </>
  );
}
