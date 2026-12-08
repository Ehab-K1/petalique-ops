import Nav from "@/components/Nav";
import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { StatusPill, FreshMeter, fmtDate, money, RevExpChart, Donut, Leaderboard } from "@/components/ui";
import { CountUp, Tilt } from "@/components/client";
import { todayISO } from "@/lib/dates";

export const dynamic = "force-dynamic";

function deltaBadge(current, previous) {
  const cur = Number(current) || 0;
  const prev = Number(previous) || 0;
  if (prev === 0) return null;
  const pct = ((cur - prev) / prev) * 100;
  const up = pct >= 0;
  return (
    <span className={"stat-delta " + (up ? "delta-up" : "delta-down")}>
      {up ? "▲" : "▼"} {Math.abs(pct).toFixed(0)}% vs last month
    </span>
  );
}

function timeAgo(ts) {
  const t = new Date(ts).getTime();
  if (isNaN(t)) return "";
  const mins = Math.floor((Date.now() - t) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

const ENTITY_HREF = {
  order: (id) => `/orders/${id}`,
  customer: (id) => `/customers/${id}`,
  invoice: (id) => `/invoices?open=${id}`,
  payment: () => "/payments",
  expense: () => "/expenses",
  catalog: () => "/settings",
  settings: () => "/settings",
  opportunity: (id) => `/crm/opportunities/${id}`,
  account: (id) => (id ? `/crm/accounts/${id}` : "/crm/leads"),
  contact: (id) => (id ? `/crm/contacts/${id}` : "/crm/leads"),
  sales_activity: () => "/crm/activities",
  contract: (id) => `/crm/contracts?open=${id}`,
  purchase_order: (id) => `/crm/po/${id}`,
  report: () => "/crm/reports",
};

export default async function Dashboard() {
  const user = await requireUser();
  const sql = await db();
  const __today = todayISO(); // studio-local date (the database clock is UTC)

  const upcoming = await sql`
    SELECT o.*, u.name AS assigned_name FROM orders o
    LEFT JOIN users u ON u.id = o.assigned_user_id
    WHERE o.deleted_at IS NULL AND o.status NOT IN ('delivered','picked_up','cancelled')
    ORDER BY o.delivery_date ASC, o.delivery_time ASC
    LIMIT 10`;

  const overdue = await sql`
    SELECT COUNT(*)::int AS c FROM orders
    WHERE deleted_at IS NULL AND delivery_date < ${__today}::date AND status NOT IN ('delivered','picked_up','cancelled')`;

  const dueToday = await sql`
    SELECT COUNT(*)::int AS c FROM orders
    WHERE deleted_at IS NULL AND delivery_date = ${__today}::date AND status NOT IN ('delivered','picked_up','cancelled')`;

  const aging = await sql`
    SELECT COUNT(*)::int AS c FROM inventory_batches
    WHERE status = 'available' AND intake_date <= ${__today}::date - 7`;

  const newInquiries = await sql`
    SELECT COUNT(*)::int AS c FROM orders
    WHERE deleted_at IS NULL AND source = 'webform' AND status = 'pending'`;

  const thisMonth = await sql`
    SELECT COALESCE(SUM(total),0)::numeric AS rev, COUNT(*)::int AS c
    FROM orders
    WHERE deleted_at IS NULL AND status IN ('delivered','picked_up') AND delivery_date >= date_trunc('month', ${__today}::date)`;

  const lastMonth = await sql`
    SELECT COALESCE(SUM(total),0)::numeric AS rev, COUNT(*)::int AS c
    FROM orders
    WHERE deleted_at IS NULL AND status IN ('delivered','picked_up')
      AND delivery_date >= date_trunc('month', ${__today}::date) - INTERVAL '1 month'
      AND delivery_date < date_trunc('month', ${__today}::date)`;

  const thisYear = await sql`
    SELECT COALESCE(SUM(total),0)::numeric AS rev, COUNT(*)::int AS c
    FROM orders
    WHERE deleted_at IS NULL AND status IN ('delivered','picked_up') AND delivery_date >= date_trunc('year', ${__today}::date)`;

  const unpaid = await sql`
    SELECT COALESCE(SUM(total),0)::numeric AS rev, COUNT(*)::int AS c
    FROM orders
    WHERE deleted_at IS NULL AND payment_status <> 'paid' AND status <> 'cancelled'`;

  const monthly = await sql`
    SELECT to_char(date_trunc('month', delivery_date), 'YYYY-MM') AS m,
           SUM(total)::numeric AS rev
    FROM orders
    WHERE deleted_at IS NULL AND status IN ('delivered','picked_up')
      AND delivery_date >= date_trunc('month', ${__today}::date) - INTERVAL '11 months'
    GROUP BY 1 ORDER BY 1`;

  const monthlyExp = await sql`
    SELECT to_char(date_trunc('month', expense_date), 'YYYY-MM') AS m,
           SUM(amount)::numeric AS s
    FROM expenses
    WHERE deleted_at IS NULL AND expense_date >= date_trunc('month', ${__today}::date) - INTERVAL '11 months'
    GROUP BY 1 ORDER BY 1`;

  const expThisMonth = await sql`
    SELECT COALESCE(SUM(amount),0)::numeric AS s FROM expenses
    WHERE deleted_at IS NULL AND expense_date >= date_trunc('month', ${__today}::date)`;

  const expLastMonth = await sql`
    SELECT COALESCE(SUM(amount),0)::numeric AS s FROM expenses
    WHERE deleted_at IS NULL AND expense_date >= date_trunc('month', ${__today}::date) - INTERVAL '1 month'
      AND expense_date < date_trunc('month', ${__today}::date)`;

  const expThisYear = await sql`
    SELECT COALESCE(SUM(amount),0)::numeric AS s FROM expenses
    WHERE deleted_at IS NULL AND expense_date >= date_trunc('year', ${__today}::date)`;

  const team = await sql`
    SELECT u.name, COALESCE(SUM(o.total),0)::numeric AS rev, COUNT(o.id)::int AS c
    FROM users u
    LEFT JOIN orders o ON o.assigned_user_id = u.id
      AND o.status <> 'cancelled' AND o.deleted_at IS NULL
      AND o.delivery_date >= date_trunc('month', ${__today}::date)
    GROUP BY u.id, u.name
    ORDER BY rev DESC
    LIMIT 6`;

  const fulfillment = await sql`
    SELECT fulfillment_type, COUNT(*)::int AS c
    FROM orders
    WHERE deleted_at IS NULL AND status <> 'cancelled' AND delivery_date >= date_trunc('month', ${__today}::date)
    GROUP BY fulfillment_type`;

  const topCustomers = await sql`
    SELECT c.id AS customer_id, COALESCE(c.name, o.customer_name) AS customer_name, SUM(o.total)::numeric AS rev
    FROM orders o LEFT JOIN customers c ON c.id = o.customer_id
    WHERE o.deleted_at IS NULL AND o.status IN ('delivered','picked_up')
    GROUP BY c.id, COALESCE(c.name, o.customer_name)
    ORDER BY rev DESC
    LIMIT 5`;

  const stock = await sql`
    SELECT variety, SUM(quantity)::int AS qty, MIN(intake_date) AS oldest
    FROM inventory_batches
    WHERE status = 'available' AND quantity > 0
    GROUP BY variety
    ORDER BY MIN(intake_date) ASC
    LIMIT 8`;

  const feed = await sql`
    SELECT * FROM activity ORDER BY created_at DESC LIMIT 12`;

  // build a full 12-month series (fill gaps with 0)
  const MONTH_LABELS = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  const series = [];
  const now = new Date();
  for (let i = 11; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    const hit = monthly.find((r) => r.m === key);
    const hitE = monthlyExp.find((r) => r.m === key);
    series.push({
      label: MONTH_LABELS[d.getMonth()],
      rev: Number(hit?.rev || 0),
      exp: Number(hitE?.s || 0),
    });
  }

  const profitThisMonth = Number(thisMonth[0].rev) - Number(expThisMonth[0].s);
  const profitLastMonth = Number(lastMonth[0].rev) - Number(expLastMonth[0].s);
  const profitYear = Number(thisYear[0].rev) - Number(expThisYear[0].s);
  const marginPct = Number(thisMonth[0].rev) > 0 ? (profitThisMonth / Number(thisMonth[0].rev)) * 100 : null;

  const fulfillmentData = [
    { label: "Delivery", value: Number(fulfillment.find((f) => f.fulfillment_type === "delivery")?.c || 0) },
    { label: "Pickup", value: Number(fulfillment.find((f) => f.fulfillment_type === "pickup")?.c || 0) },
  ];

  // Sales at a glance (v4) — the same numbers the Sales CRM pages show
  let sales = null;
  if (globalThis.__pfSchemaReady4) {
    const [s] = await sql`SELECT
        (SELECT COUNT(*)::int FROM tasks WHERE deleted_at IS NULL AND status = 'open' AND due_date <= ${__today}::date
           AND (assignee_id = ${user.id} OR assignee_id IS NULL)) AS my_tasks,
        (SELECT COUNT(*)::int FROM opportunities WHERE deleted_at IS NULL AND status = 'open') AS open_deals,
        (SELECT COALESCE(SUM(value),0) FROM opportunities WHERE deleted_at IS NULL AND status = 'open')::numeric AS open_value,
        (SELECT COALESCE(SUM(value),0) FROM opportunities WHERE deleted_at IS NULL AND status = 'won'
           AND won_at >= date_trunc('month', ${__today}::date))::numeric AS won_month,
        (SELECT COUNT(*)::int FROM opportunities WHERE deleted_at IS NULL AND status = 'open' AND stage IN ('new_inquiry','new_prospect')) AS new_leads`;
    sales = s;
  }

  const today = __today;
  const hasAlerts = overdue[0].c > 0 || dueToday[0].c > 0 || aging[0].c > 0;
  const avgOrder = thisMonth[0].c > 0 ? Number(thisMonth[0].rev) / thisMonth[0].c : 0;

  return (
    <>
      <Nav user={user} />
      <div className="page">
        <div className="page-title">Good {new Date().getHours() < 12 ? "morning" : new Date().getHours() < 17 ? "afternoon" : "evening"}, {user.name.split(" ")[0]}</div>
        <div className="page-sub">Here&apos;s how the studio is doing. Click any number to dig in.</div>

        {newInquiries[0].c > 0 && (
          <div className="alert alert-info">
            <div className="alert-title">New order inquiries</div>
            <p>
              {newInquiries[0].c} new request{newInquiries[0].c === 1 ? "" : "s"} came in through your order form.{" "}
              <Link href="/orders?filter=webform" style={{ textDecoration: "underline", fontWeight: 600 }}>Review them →</Link>
            </p>
          </div>
        )}

        {hasAlerts && (
          <div className="alert">
            <div className="alert-title">Needs attention</div>
            {overdue[0].c > 0 && (
              <p><Link href="/orders?filter=overdue" style={{ textDecoration: "underline" }}>{overdue[0].c} order{overdue[0].c === 1 ? " is" : "s are"} past due →</Link></p>
            )}
            {dueToday[0].c > 0 && (
              <p><Link href="/orders?filter=today" style={{ textDecoration: "underline" }}>{dueToday[0].c} due today →</Link></p>
            )}
            {aging[0].c > 0 && (
              <p><Link href="/inventory" style={{ textDecoration: "underline" }}>{aging[0].c} stem batch{aging[0].c === 1 ? "" : "es"} at 7+ days old. Use or discount now →</Link></p>
            )}
          </div>
        )}

        {sales && (
          <div className="card" style={{ padding: 0, marginBottom: 16 }}>
            <div className="ladder">
              <Link href="/crm/tasks"><div className="l-label">My follow-ups due</div><div className="l-value" style={sales.my_tasks ? { color: "var(--rust)" } : undefined}>{sales.my_tasks}</div><div className="l-note">today &amp; overdue</div></Link>
              <Link href="/crm/b2c"><div className="l-label">New leads waiting</div><div className="l-value">{sales.new_leads}</div><div className="l-note">not contacted yet</div></Link>
              <Link href="/crm"><div className="l-label">Open pipeline</div><div className="l-value">{money(sales.open_value)}</div><div className="l-note">{sales.open_deals} deals</div></Link>
              <Link href="/crm"><div className="l-label">Won this month</div><div className="l-value">{money(sales.won_month)}</div><div className="l-note">closed-won deal value</div></Link>
            </div>
          </div>
        )}

        <div className="grid grid-4 stagger" style={{ marginBottom: 16 }}>
          <Link href="/reports" className="stat-link">
            <Tilt className="card stat">
              <div className="stat-value"><CountUp value={thisMonth[0].rev} money /></div>
              <div className="stat-label">
                Revenue this month ({thisMonth[0].c} orders)
                {deltaBadge(thisMonth[0].rev, lastMonth[0].rev)}
              </div>
              <div className="stat-hint">Open reports →</div>
            </Tilt>
          </Link>
          <Link href="/reports?range=last_month" className="stat-link">
            <Tilt className="card stat">
              <div className="stat-value"><CountUp value={lastMonth[0].rev} money /></div>
              <div className="stat-label">Last month ({lastMonth[0].c} orders)</div>
              <div className="stat-hint">Open reports →</div>
            </Tilt>
          </Link>
          <Link href="/reports?range=this_year" className="stat-link">
            <Tilt className="card stat">
              <div className="stat-value"><CountUp value={thisYear[0].rev} money /></div>
              <div className="stat-label">This year ({thisYear[0].c} orders)</div>
              <div className="stat-hint">Open reports →</div>
            </Tilt>
          </Link>
          <Link href="/orders?filter=unpaid" className="stat-link">
            <Tilt className="card stat">
              <div className="stat-value"><CountUp value={unpaid[0].rev} money /></div>
              <div className="stat-label">Outstanding, unpaid ({unpaid[0].c} orders)</div>
              <div className="stat-hint">See who owes →</div>
            </Tilt>
          </Link>
        </div>

        <div className="grid grid-3 stagger" style={{ marginBottom: 16 }}>
          <Tilt className="card stat">
            <div className="stat-value" style={{ color: profitThisMonth >= 0 ? "var(--green-bright)" : "var(--rust)" }}>
              <CountUp value={profitThisMonth} money />
            </div>
            <div className="stat-label">
              Profit this month{marginPct != null ? ` · ${marginPct.toFixed(0)}% margin` : ""}
              {deltaBadge(profitThisMonth, profitLastMonth)}
            </div>
          </Tilt>
          <Link href="/expenses" className="stat-link">
            <Tilt className="card stat">
              <div className="stat-value"><CountUp value={expThisMonth[0].s} money /></div>
              <div className="stat-label">Expenses this month</div>
              <div className="stat-hint">Open expenses →</div>
            </Tilt>
          </Link>
          <Tilt className="card stat">
            <div className="stat-value" style={{ color: profitYear >= 0 ? "var(--green-bright)" : "var(--rust)" }}>
              <CountUp value={profitYear} money />
            </div>
            <div className="stat-label">Profit this year</div>
          </Tilt>
        </div>

        <div className="card" style={{ marginBottom: 16 }}>
          <div className="card-title">
            Revenue vs expenses, last 12 months
            <span className="spacer" />
            <span className="legend-item" style={{ fontSize: 12 }}>
              <span className="dot" style={{ background: "#2e4638", marginRight: 4 }} />revenue
              <span className="dot" style={{ background: "#c09aa6", margin: "0 4px 0 10px" }} />expenses
            </span>
          </div>
          <RevExpChart data={series} />
          <div className="muted" style={{ marginTop: 4 }}>avg order this month: {money(avgOrder)}</div>
        </div>

        <div className="grid grid-2 stagger" style={{ marginBottom: 16 }}>
          <div className="card">
            <div className="card-title">
              Upcoming orders
              <span className="spacer" />
              <Link href="/orders?layout=calendar" className="link-green" style={{ fontSize: 12.5 }}>Calendar →</Link>
            </div>
            {upcoming.length === 0 ? (
              <div className="empty">Nothing scheduled. Add orders from the Orders tab.</div>
            ) : (
              upcoming.map((o) => {
                const d = String(o.delivery_date).slice(0, 10);
                return (
                  <Link href={`/orders/${o.id}`} className="row row-link" key={o.id} style={{ display: "flex" }}>
                    <div className="row-main">
                      <div className="row-title">#{o.id} · {o.customer_name}</div>
                      <div className="row-sub">
                        {fmtDate(o.delivery_date)}
                        {o.delivery_time ? ` at ${o.delivery_time}` : ""}
                        {" · "}{o.fulfillment_type === "pickup" ? "pickup" : "delivery"}
                        {Number(o.total) > 0 ? ` · ${money(o.total)}` : ""}
                        {o.assigned_name ? ` · ${o.assigned_name}` : ""}
                      </div>
                    </div>
                    <div className="row-side">
                      {d < today && <span className="pill pill-rust pill-pulse">Overdue</span>}
                      {d === today && <span className="pill pill-amber">Today</span>}
                      <StatusPill status={o.status} />
                    </div>
                  </Link>
                );
              })
            )}
          </div>

          <div className="card">
            <div className="card-title">Recent activity</div>
            {feed.length === 0 ? (
              <div className="empty">Actions across the app will show up here — who did what, when.</div>
            ) : (
              <div className="timeline">
                {feed.map((a) => {
                  const href = ENTITY_HREF[a.entity]?.(a.entity_id);
                  return (
                    <div className="tl-item" key={a.id}>
                      <div className="tl-text">
                        <strong>{a.user_name || "System"}</strong>{" "}
                        {href ? <Link href={href} className="row-link">{a.summary}</Link> : a.summary}
                      </div>
                      <div className="tl-time">{timeAgo(a.created_at)}</div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        <div className="grid grid-2 stagger">
          <div className="stack" style={{ gap: 14 }}>
            <div className="card">
              <div className="card-title">Team sales this month</div>
              {team.every((t) => Number(t.rev) === 0) ? (
                <div className="empty">No assigned sales yet this month. Assign orders to team members from the Orders page.</div>
              ) : (
                <Leaderboard rows={team.map((t) => ({ label: t.name, value: Number(t.rev) }))} />
              )}
            </div>
            <div className="card">
              <div className="card-title">Delivery vs pickup, this month</div>
              {fulfillmentData.every((f) => f.value === 0) ? (
                <div className="empty">No orders yet this month.</div>
              ) : (
                <Donut data={fulfillmentData} />
              )}
            </div>
          </div>

          <div className="stack" style={{ gap: 14 }}>
            <div className="card">
              <div className="card-title">Top customers, all time</div>
              {topCustomers.length === 0 ? (
                <div className="empty">No delivered orders yet.</div>
              ) : (
                topCustomers.map((t, i) => (
                  <div className="row" key={i}>
                    <div className="row-main">
                      <div className="row-title">
                        {t.customer_id
                          ? <Link href={`/customers/${t.customer_id}`} className="link-green">{t.customer_name}</Link>
                          : t.customer_name}
                      </div>
                    </div>
                    <div className="row-side"><strong>{money(t.rev)}</strong></div>
                  </div>
                ))
              )}
            </div>
            <div className="card">
              <div className="card-title">Stock on hand, oldest first</div>
              {stock.length === 0 ? (
                <div className="empty">No stock logged. Add intake from the Inventory tab.</div>
              ) : (
                stock.map((s) => (
                  <div className="row" key={s.variety}>
                    <div className="row-main">
                      <div className="row-title">{s.variety}</div>
                      <div className="row-sub">{s.qty} stems on hand</div>
                    </div>
                    <div className="row-side">
                      <FreshMeter intakeDate={s.oldest} />
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
