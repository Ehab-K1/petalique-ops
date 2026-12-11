import Nav from "@/components/Nav";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { money } from "@/components/ui";
import { CountUp, Tilt } from "@/components/client";
import Link from "next/link";
import { todayISO } from "@/lib/dates";
import { bookedDemand } from "@/lib/costing.js";
import BuyList from "@/components/BuyList";

export const dynamic = "force-dynamic";

export default async function PlannerPage() {
  const user = await requireUser();
  const sql = await db();
  const __today = todayISO(); // studio-local date (the database clock is UTC)

  const rows = await sql`
    SELECT
      variety,
      COALESCE(SUM(CASE WHEN status = 'available' THEN quantity ELSE 0 END), 0)::int AS on_hand,
      COALESCE(SUM(CASE WHEN status = 'reserved' THEN quantity ELSE 0 END), 0)::int AS reserved,
      COALESCE(SUM(CASE WHEN intake_date >= ${__today}::date - 28 THEN initial_quantity - quantity ELSE 0 END), 0)::int AS consumed_28d,
      AVG(unit_cost) FILTER (WHERE unit_cost IS NOT NULL) AS avg_cost
    FROM inventory_batches
    GROUP BY variety
    ORDER BY variety ASC`;

  const waste = await sql`
    SELECT
      COALESCE(SUM(CASE WHEN status = 'waste' THEN quantity * COALESCE(unit_cost, 0) ELSE 0 END), 0)::numeric AS waste_value,
      COALESCE(SUM(CASE WHEN status = 'waste' THEN quantity ELSE 0 END), 0)::int AS waste_stems
    FROM inventory_batches
    WHERE intake_date >= ${__today}::date - 28`;

  const plan = rows.map((r) => {
    const weekly = Math.ceil(Number(r.consumed_28d) / 4);
    const target = Math.ceil(weekly * 1.1);
    const suggested = Math.max(0, target - Number(r.on_hand));
    return { ...r, weekly, suggested };
  });

  const anyUsage = plan.some((p) => p.weekly > 0);

  /*
   * Week agenda — read straight from the same tasks, orders and purchase
   * orders the rest of the app uses, so a meeting booked in the CRM shows up
   * here without being copied (and can never be duplicated).
   */
  let agenda = [];
  if (globalThis.__pfSchemaReady4) {
    const [tasks, orders, pos] = await Promise.all([
      sql`SELECT t.id, t.title, t.type, t.due_date, t.due_time, t.opportunity_id, t.contract_id, u.name AS who,
            COALESCE(o.title, c.name, a.name) AS related
          FROM tasks t LEFT JOIN users u ON u.id = t.assignee_id
          LEFT JOIN opportunities o ON o.id = t.opportunity_id LEFT JOIN contacts c ON c.id = t.contact_id LEFT JOIN accounts a ON a.id = t.account_id
          WHERE t.deleted_at IS NULL AND t.status = 'open' AND t.due_date BETWEEN ${__today}::date AND ${__today}::date + 6
            AND t.type IN ('meeting','contract_renewal','delivery','proposal_follow_up','quote_follow_up','occasion')
          ORDER BY t.due_date, t.due_time`,
      sql`SELECT id, customer_name, delivery_date, delivery_time, fulfillment_type FROM orders
          WHERE deleted_at IS NULL AND status NOT IN ('delivered','picked_up','cancelled')
            AND delivery_date BETWEEN ${__today}::date AND ${__today}::date + 6 ORDER BY delivery_date, delivery_time`,
      sql`SELECT p.id, p.po_number, p.fulfilment_date, a.name FROM purchase_orders p JOIN accounts a ON a.id = p.account_id
          WHERE p.deleted_at IS NULL AND p.status IN ('review','approved','in_production') AND p.order_id IS NULL
            AND p.fulfilment_date BETWEEN ${__today}::date AND ${__today}::date + 6`,
    ]);
    const iso = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10));
    agenda = [
      ...tasks.map((t) => ({ date: iso(t.due_date), time: t.due_time || "", kind: t.type === "meeting" ? "Meeting" : t.type === "contract_renewal" ? "Renewal" : t.type === "occasion" ? "Occasion" : "Follow-up",
        title: t.title, sub: [t.related, t.who].filter(Boolean).join(" · "), href: t.opportunity_id ? `/crm/opportunities/${t.opportunity_id}` : "/crm/tasks" })),
      ...orders.map((o) => ({ date: iso(o.delivery_date), time: o.delivery_time || "", kind: o.fulfillment_type === "pickup" ? "Pickup" : "Delivery",
        title: `#${o.id} ${o.customer_name}`, sub: "", href: `/orders/${o.id}` })),
      ...pos.map((p) => ({ date: iso(p.fulfilment_date), time: "", kind: "PO due", title: `${p.name} — PO ${p.po_number || p.id}`, sub: "not yet approved into an order", href: `/crm/po/${p.id}` })),
    ].sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  }
  const days = [...new Set(agenda.map((a) => a.date))];
  const booked = globalThis.__pfSchemaReady8 ? await bookedDemand(sql, 14) : null;

  return (
    <>
      <Nav user={user} />
      <div className="page">
        <div className="page-title">Weekly planner</div>
        <div className="page-sub">
          What to buy: what booked orders need from their recipes, and four weeks of real usage, minus what's already on hand.
        </div>

        {booked && <BuyList data={JSON.parse(JSON.stringify(booked))} canEdit />}

        <div className="card" style={{ marginBottom: 16 }}>
          <div className="card-title">This week — meetings, deliveries &amp; deadlines <span className="spacer" /><Link className="btn btn-ghost btn-sm" href="/crm/tasks">All tasks</Link></div>
          {agenda.length === 0 ? <div className="empty">Nothing scheduled in the next 7 days.</div> : days.map((d) => (
            <div key={d} style={{ marginBottom: 10 }}>
              <div className="group-label">{new Date(d + "T00:00:00").toLocaleDateString("en-CA", { weekday: "long", month: "short", day: "numeric" })}</div>
              {agenda.filter((a) => a.date === d).map((a, i) => (
                <Link key={i} href={a.href} className="row row-link" style={{ display: "flex", padding: "6px 0" }}>
                  <div className="row-main"><div className="row-title">{a.time ? `${a.time} · ` : ""}{a.title}</div>{a.sub && <div className="row-sub">{a.sub}</div>}</div>
                  <span className={"pill " + (a.kind === "Meeting" ? "pill-gold" : a.kind === "Delivery" ? "pill-wine" : a.kind === "Pickup" ? "pill-green" : "pill-gray")}>{a.kind}</span>
                </Link>
              ))}
            </div>
          ))}
        </div>

        <div className="grid grid-2 stagger" style={{ marginBottom: 16 }}>
          <Tilt className="card stat">
            <div className="stat-value"><CountUp value={waste[0].waste_stems} /></div>
            <div className="stat-label">Stems wasted in the last 28 days</div>
          </Tilt>
          <Tilt className="card stat">
            <div className="stat-value"><CountUp value={waste[0].waste_value} money /></div>
            <div className="stat-label">Estimated waste cost (where stem cost was logged)</div>
          </Tilt>
        </div>

        <div className="card">
          <div className="card-title">From usage: a week's worth<small>four weeks of real usage, plus 10%, minus what's on hand</small></div>
          {!anyUsage ? (
            <div className="empty">
              Not enough usage history yet. Log intakes in Inventory and mark stems used as you build,
              and this table will start suggesting quantities within a week or two.
            </div>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Variety</th>
                    <th>Weekly usage</th>
                    <th>On hand</th>
                    <th>Reserved</th>
                    <th>Suggested buy</th>
                    <th>Est. cost</th>
                  </tr>
                </thead>
                <tbody>
                  {plan.filter((p) => p.weekly > 0 || p.on_hand > 0).map((p) => (
                    <tr key={p.variety}>
                      <td style={{ fontWeight: 550 }}>{p.variety}</td>
                      <td>{p.weekly}</td>
                      <td>{p.on_hand}</td>
                      <td>{p.reserved}</td>
                      <td style={{ fontWeight: 600, color: p.suggested > 0 ? "var(--green)" : "var(--ink-soft)" }}>
                        {p.suggested > 0 ? p.suggested : "—"}
                      </td>
                      <td>
                        {p.suggested > 0 && p.avg_cost != null
                          ? money(p.suggested * Number(p.avg_cost))
                          : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </>
  );
}
