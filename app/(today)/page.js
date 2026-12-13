import Nav from "@/components/Nav";
import Link from "next/link";
import { Fragment } from "react";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { StatusPill, FreshMeter, money, RevExpChart, Donut, Leaderboard } from "@/components/ui";
import { CountUp } from "@/components/client";
import { todayISO, addDays } from "@/lib/dates";
import { upcomingLimits } from "@/lib/capacity.js";

export const dynamic = "force-dynamic";

function deltaBadge(current, previous) {
  const cur = Number(current) || 0;
  const prev = Number(previous) || 0;
  if (prev === 0) return null;
  const pct = ((cur - prev) / prev) * 100;
  const up = pct >= 0;
  return (
    <span className={up ? "delta-up" : "delta-down"} style={{ fontWeight: 600 }}>
      {up ? "▲" : "▼"} {Math.abs(pct).toFixed(0)}% vs last month
    </span>
  );
}

const WORDS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
const count = (n, one, many) => `${WORDS[n] ?? n} ${n === 1 ? one : many}`;
const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);
const money0 = (n) => "$" + Math.round(Number(n) || 0).toLocaleString("en-CA");
const iso = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10));

function dayName(d, today) {
  if (d === today) return "Today";
  if (d === addDays(today, 1)) return "Tomorrow";
  if (d < today) return "Past due";
  return new Date(d + "T12:00:00").toLocaleDateString("en-CA", { weekday: "long" });
}

/* The server runs on UTC; greetings and dates follow the studio's clock. */
function greeting() {
  const h = Number(new Intl.DateTimeFormat("en-CA", { hour: "numeric", hourCycle: "h23", timeZone: "America/Toronto" }).format(new Date()));
  return h < 12 ? "morning" : h < 17 ? "afternoon" : "evening";
}
function longDate(d) {
  return new Date(d + "T12:00:00").toLocaleDateString("en-CA", { weekday: "long", month: "long", day: "numeric" });
}
function shortDay(d) {
  return new Date(d + "T12:00:00").toLocaleDateString("en-CA", { weekday: "short", month: "short", day: "numeric" });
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
  catalog: () => "/settings?tab=catalog",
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
  const weekEnd = addDays(__today, 6);
  const crmReady = !!globalThis.__pfSchemaReady4;

  // independent reads, fetched together
  const [
    agenda, overdue, dueToday, aging, newInquiries, thisMonth, lastMonth, thisYear, unpaid,
    monthly, monthlyExp, expThisMonth, expThisYear, team, fulfillment, topCustomers, stock, feed,
    salesRows, myTasks,
  ] = await Promise.all([
    sql`SELECT o.*, u.name AS assigned_name FROM orders o
        LEFT JOIN users u ON u.id = o.assigned_user_id
        WHERE o.deleted_at IS NULL AND o.status NOT IN ('delivered','picked_up','cancelled')
          AND o.delivery_date <= ${weekEnd}::date
        ORDER BY o.delivery_date ASC, o.delivery_time ASC LIMIT 14`,
    sql`SELECT COUNT(*)::int AS c FROM orders
        WHERE deleted_at IS NULL AND delivery_date < ${__today}::date AND status NOT IN ('delivered','picked_up','cancelled')`,
    sql`SELECT COUNT(*)::int AS c, COALESCE(SUM(total),0)::numeric AS v FROM orders
        WHERE deleted_at IS NULL AND delivery_date = ${__today}::date AND status NOT IN ('delivered','picked_up','cancelled')`,
    sql`SELECT COUNT(*)::int AS c FROM inventory_batches
        WHERE status = 'available' AND intake_date <= ${__today}::date - 7`,
    sql`SELECT COUNT(*)::int AS c FROM orders WHERE deleted_at IS NULL AND source = 'webform' AND status = 'pending'`,
    sql`SELECT COALESCE(SUM(total),0)::numeric AS rev, COUNT(*)::int AS c FROM orders
        WHERE deleted_at IS NULL AND status IN ('delivered','picked_up') AND delivery_date >= date_trunc('month', ${__today}::date)`,
    sql`SELECT COALESCE(SUM(total),0)::numeric AS rev, COUNT(*)::int AS c FROM orders
        WHERE deleted_at IS NULL AND status IN ('delivered','picked_up')
          AND delivery_date >= date_trunc('month', ${__today}::date) - INTERVAL '1 month'
          AND delivery_date < date_trunc('month', ${__today}::date)`,
    sql`SELECT COALESCE(SUM(total),0)::numeric AS rev, COUNT(*)::int AS c FROM orders
        WHERE deleted_at IS NULL AND status IN ('delivered','picked_up') AND delivery_date >= date_trunc('year', ${__today}::date)`,
    sql`SELECT COALESCE(SUM(total),0)::numeric AS rev, COUNT(*)::int AS c FROM orders
        WHERE deleted_at IS NULL AND payment_status <> 'paid' AND status <> 'cancelled'`,
    sql`SELECT to_char(date_trunc('month', delivery_date), 'YYYY-MM') AS m, SUM(total)::numeric AS rev FROM orders
        WHERE deleted_at IS NULL AND status IN ('delivered','picked_up')
          AND delivery_date >= date_trunc('month', ${__today}::date) - INTERVAL '11 months'
        GROUP BY 1 ORDER BY 1`,
    sql`SELECT to_char(date_trunc('month', expense_date), 'YYYY-MM') AS m, SUM(amount)::numeric AS s FROM expenses
        WHERE deleted_at IS NULL AND expense_date >= date_trunc('month', ${__today}::date) - INTERVAL '11 months'
        GROUP BY 1 ORDER BY 1`,
    sql`SELECT COALESCE(SUM(amount),0)::numeric AS s FROM expenses
        WHERE deleted_at IS NULL AND expense_date >= date_trunc('month', ${__today}::date)`,
    sql`SELECT COALESCE(SUM(amount),0)::numeric AS s FROM expenses
        WHERE deleted_at IS NULL AND expense_date >= date_trunc('year', ${__today}::date)`,
    sql`SELECT u.name, COALESCE(SUM(o.total),0)::numeric AS rev, COUNT(o.id)::int AS c
        FROM users u
        LEFT JOIN orders o ON o.assigned_user_id = u.id AND o.status <> 'cancelled' AND o.deleted_at IS NULL
          AND o.delivery_date >= date_trunc('month', ${__today}::date)
        GROUP BY u.id, u.name ORDER BY rev DESC LIMIT 6`,
    sql`SELECT fulfillment_type, COUNT(*)::int AS c FROM orders
        WHERE deleted_at IS NULL AND status <> 'cancelled' AND delivery_date >= date_trunc('month', ${__today}::date)
        GROUP BY fulfillment_type`,
    sql`SELECT c.id AS customer_id, COALESCE(c.name, o.customer_name) AS customer_name, SUM(o.total)::numeric AS rev
        FROM orders o LEFT JOIN customers c ON c.id = o.customer_id
        WHERE o.deleted_at IS NULL AND o.status IN ('delivered','picked_up')
        GROUP BY c.id, COALESCE(c.name, o.customer_name) ORDER BY rev DESC LIMIT 5`,
    sql`SELECT variety, SUM(quantity)::int AS qty, MIN(intake_date) AS oldest FROM inventory_batches
        WHERE status = 'available' AND quantity > 0 GROUP BY variety ORDER BY MIN(intake_date) ASC LIMIT 6`,
    sql`SELECT * FROM activity ORDER BY created_at DESC LIMIT 7`,
    crmReady ? sql`SELECT
        (SELECT COUNT(*)::int FROM tasks WHERE deleted_at IS NULL AND status = 'open' AND due_date <= ${__today}::date
           AND (assignee_id = ${user.id} OR assignee_id IS NULL)) AS my_tasks,
        (SELECT COUNT(*)::int FROM opportunities WHERE deleted_at IS NULL AND status = 'open') AS open_deals,
        (SELECT COALESCE(SUM(value),0) FROM opportunities WHERE deleted_at IS NULL AND status = 'open')::numeric AS open_value,
        (SELECT COALESCE(SUM(value),0) FROM opportunities WHERE deleted_at IS NULL AND status = 'won'
           AND won_at >= date_trunc('month', ${__today}::date))::numeric AS won_month,
        (SELECT COUNT(*)::int FROM opportunities WHERE deleted_at IS NULL AND status = 'open' AND stage IN ('new_inquiry','new_prospect')) AS new_leads` : [],
    crmReady ? sql`SELECT t.id, t.title, t.due_date, t.due_time, t.priority, t.opportunity_id, t.account_id, t.contact_id,
          COALESCE(op.title, a.name, ct.name) AS about
        FROM tasks t
        LEFT JOIN opportunities op ON op.id = t.opportunity_id
        LEFT JOIN accounts a ON a.id = t.account_id
        LEFT JOIN contacts ct ON ct.id = t.contact_id
        WHERE t.deleted_at IS NULL AND t.status = 'open' AND t.due_date <= ${__today}::date
          AND (t.assignee_id = ${user.id} OR t.assignee_id IS NULL)
          AND (t.opportunity_id IS NULL OR op.deleted_at IS NULL)
        ORDER BY t.due_date ASC, CASE t.priority WHEN 'hot' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END
        LIMIT 5` : [],
  ]);
  const sales = salesRows[0] || null;

  // a full 12-month series (gaps filled with 0)
  const MONTH_LABELS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const series = [];
  const [ty, tm] = __today.split("-").map(Number);
  for (let i = 11; i >= 0; i--) {
    const d = new Date(Date.UTC(ty, tm - 1 - i, 1));
    const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
    series.push({
      label: MONTH_LABELS[d.getUTCMonth()],
      rev: Number(monthly.find((r) => r.m === key)?.rev || 0),
      exp: Number(monthlyExp.find((r) => r.m === key)?.s || 0),
    });
  }

  const revMonth = Number(thisMonth[0].rev);
  const profitThisMonth = revMonth - Number(expThisMonth[0].s);
  const profitYear = Number(thisYear[0].rev) - Number(expThisYear[0].s);
  const marginPct = revMonth > 0 ? (profitThisMonth / revMonth) * 100 : null;
  const avgOrder = thisMonth[0].c > 0 ? revMonth / thisMonth[0].c : 0;
  const fulfillmentData = [
    { label: "Delivery", value: Number(fulfillment.find((f) => f.fulfillment_type === "delivery")?.c || 0) },
    { label: "Pickup", value: Number(fulfillment.find((f) => f.fulfillment_type === "pickup")?.c || 0) },
  ];
  const today = __today;
  const monthName = new Date(today + "T12:00:00").toLocaleDateString("en-CA", { month: "long" });

  // one plain sentence about the day
  const nToday = dueToday[0].c;
  const nTasks = sales?.my_tasks || 0;
  const parts = [];
  parts.push(nToday > 0 ? `${count(nToday, "order goes", "orders go")} out today` : "Nothing goes out today");
  if (overdue[0].c > 0) parts.push(`${count(overdue[0].c, "order is", "orders are")} past due`);
  if (nTasks > 0) parts.push(`${count(nTasks, "follow-up is", "follow-ups are")} waiting on you`);
  let summary = parts.length > 1 ? parts.slice(0, -1).join(", ") + " and " + parts[parts.length - 1] : parts[0];
  summary = cap(summary) + ".";
  const doneMonth = thisMonth[0].c;
  const moneyLine = doneMonth === 0
    ? `No orders finished in ${monthName} yet.`
    : revMonth > 0
      ? `${monthName} has brought in ${money0(revMonth)} from ${count(doneMonth, "finished order", "finished orders")} so far.`
      : doneMonth === 1
        ? `One order finished in ${monthName}, but it has no price on it yet.`
        : `${cap(count(doneMonth, "order", "orders"))} finished in ${monthName}, but none has a price yet.`;

  // v8: what's filling up in the next two weeks, and rentals to send out or chase back
  let limitsFull = [];
  let rentalsOut = [];
  let rentalsLate = [];
  if (globalThis.__pfSchemaReady8) {
    try {
      limitsFull = (await upcomingLimits(sql, 14)).filter((u) => u.full || u.over).slice(0, 3);
      [rentalsOut, rentalsLate] = await Promise.all([
        sql`SELECT b.quantity, r.name FROM rental_bookings b JOIN rental_items r ON r.id = b.item_id
            WHERE b.status = 'booked' AND b.start_date <= ${addDays(__today, 1)}::date`,
        sql`SELECT b.quantity, r.name, b.end_date::text AS end_date FROM rental_bookings b JOIN rental_items r ON r.id = b.item_id
            WHERE b.status = 'out' AND b.end_date < ${__today}::date ORDER BY b.end_date`,
      ]);
    } catch (e) {
      console.error("today: limits and rentals", e);
    }
  }
  const rentalWords = (rows) => rows.slice(0, 2).map((r) => `${r.quantity > 1 ? `${r.quantity} × ` : ""}${r.name}`).join(", ") + (rows.length > 2 ? ` and ${rows.length - 2} more` : "");

  // the thread: orders for the coming week + follow-ups due now, grouped by day
  const days = [];
  const push = (key, item) => {
    let g = days.find((x) => x.key === key);
    if (!g) { g = { key, items: [] }; days.push(g); }
    g.items.push(item);
  };
  for (const o of agenda) {
    const d = iso(o.delivery_date);
    push(d < today ? "late" : d, { kind: "order", o, d });
  }
  for (const t of myTasks) push(iso(t.due_date) < today ? "late" : today, { kind: "task", t });
  days.sort((a, b) => (a.key === "late" ? -1 : b.key === "late" ? 1 : a.key.localeCompare(b.key)));
  const taskHref = (t) => t.opportunity_id ? `/crm/opportunities/${t.opportunity_id}` : t.contact_id ? `/crm/contacts/${t.contact_id}` : t.account_id ? `/crm/accounts/${t.account_id}` : "/crm/tasks";

  return (
    <>
      <Nav user={user} />
      <div className="page">
        <header className="today-head">
          <h1 className="today-greeting">Good {greeting()}, {user.name.split(" ")[0]}</h1>
          <p className="today-summary">
            {longDate(today)}. {summary} {moneyLine}
          </p>
        </header>

        {(newInquiries[0].c > 0 || aging[0].c > 0 || limitsFull.length > 0 || rentalsOut.length > 0 || rentalsLate.length > 0) && (
          <div className="notices">
            {limitsFull.map((u) => (
              <Link key={`${u.id}-${u.start}`} href={user.role === "admin" ? "/settings?tab=limits" : "/orders?layout=calendar"} className={"notice" + (u.over ? " warn" : "")}>
                <span className="notice-dot" />
                <span><strong>{u.when}</strong> {u.over ? "is over your limit" : "is full"}: {u.used} of {u.max} {u.label.toLowerCase()}</span>
                <span className="notice-go">{user.role === "admin" ? "See limits" : "Open the calendar"}</span>
              </Link>
            ))}
            {rentalsLate.length > 0 && (
              <Link href="/inventory?tab=rentals" className="notice warn">
                <span className="notice-dot" />
                <span><strong>{rentalWords(rentalsLate)}</strong> should be back by now</span>
                <span className="notice-go">Open rentals</span>
              </Link>
            )}
            {rentalsOut.length > 0 && (
              <Link href="/inventory?tab=rentals" className="notice">
                <span className="notice-dot" />
                <span><strong>{rentalWords(rentalsOut)}</strong> {rentalsOut.length === 1 && rentalsOut[0].quantity === 1 ? "goes" : "go"} out by tomorrow</span>
                <span className="notice-go">Open rentals</span>
              </Link>
            )}
            {newInquiries[0].c > 0 && (
              <Link href="/orders?filter=webform" className="notice">
                <span className="notice-dot" />
                <span><strong>{cap(count(newInquiries[0].c, "new request", "new requests"))}</strong> from your order form</span>
                <span className="notice-go">Review requests</span>
              </Link>
            )}
            {aging[0].c > 0 && (
              <Link href="/inventory" className="notice warn">
                <span className="notice-dot" />
                <span><strong>{cap(count(aging[0].c, "stem batch is", "stem batches are"))}</strong> a week old or more — use or discount them</span>
                <span className="notice-go">Open inventory</span>
              </Link>
            )}
          </div>
        )}

        <div className="today-grid">
          <section aria-label="This week">
            <div className="today-col-title">
              This week
              <span className="spacer" />
              <Link href="/orders?layout=calendar">Calendar</Link>
            </div>
            {days.length === 0 ? (
              <div className="thread"><div className="thread-empty">Nothing due this week. A good time to follow up with leads.</div></div>
            ) : (
              <div className="thread">
                {days.map((g, gi) => (
                  <Fragment key={g.key}>
                    <div className="thread-day" style={g.key === "late" ? { color: "var(--rust)" } : undefined}>
                      {g.key === "late" ? "Past due" : dayName(g.key, today)}
                      {g.key !== "late" && g.key !== today && <small>{shortDay(g.key)}</small>}
                    </div>
                    {g.items.map((it, i) => it.kind === "order" ? (
                      <Link key={"o" + it.o.id} href={`/orders/${it.o.id}`}
                        className={"thread-item" + (g.key === "late" ? " is-late" : it.o.fulfillment_type === "pickup" ? " is-pickup" : "")}>
                        <span className="thread-bead" style={{ animationDelay: `${0.15 + (gi * 3 + i) * 0.05}s` }} />
                        <div className="thread-main">
                          <div className="thread-title">
                            {it.o.delivery_time && <span className="when">{it.o.delivery_time}</span>}
                            {it.o.customer_name}
                          </div>
                          <div className="thread-sub">
                            {it.o.fulfillment_type === "pickup" ? "Pickup" : "Delivery"} — {it.o.items_desc || `order #${it.o.id}`}
                            {g.key === "late" ? `, was due ${shortDay(it.d)}` : ""}
                          </div>
                        </div>
                        <div className="thread-side">
                          {Number(it.o.total) > 0 && <span className="thread-amt">{money(it.o.total)}</span>}
                          <StatusPill status={it.o.status} />
                        </div>
                      </Link>
                    ) : (
                      <Link key={"t" + it.t.id} href={taskHref(it.t)} className="thread-item is-task">
                        <span className="thread-bead" style={{ animationDelay: `${0.15 + (gi * 3 + i) * 0.05}s` }} />
                        <div className="thread-main">
                          <div className="thread-title">{it.t.title}</div>
                          <div className="thread-sub">Follow-up{it.t.about ? ` with ${it.t.about}` : ""}{iso(it.t.due_date) < today ? `, due ${shortDay(iso(it.t.due_date))}` : ""}</div>
                        </div>
                        <div className="thread-side">
                          {(it.t.priority === "hot" || it.t.priority === "high") && <span className="pill pill-rust">{it.t.priority === "hot" ? "Hot" : "High"}</span>}
                        </div>
                      </Link>
                    ))}
                  </Fragment>
                ))}
              </div>
            )}
          </section>

          <aside aria-label="This month">
            <div className="today-col-title">
              {monthName}
              <span className="spacer" />
              <Link href="/reports">Reports</Link>
            </div>
            <div className="ledger">
              <Link href="/reports" className="ledger-row">
                <div>
                  <div className="ledger-label">Revenue</div>
                  <div className="ledger-note">{thisMonth[0].c} finished order{thisMonth[0].c === 1 ? "" : "s"}{avgOrder > 0 ? `, ${money0(avgOrder)} average` : ""}</div>
                </div>
                <div className="ledger-value"><CountUp value={revMonth} money />{deltaBadge(revMonth, lastMonth[0].rev) && <small>{deltaBadge(revMonth, lastMonth[0].rev)}</small>}</div>
              </Link>
              <Link href="/expenses" className="ledger-row">
                <div>
                  <div className="ledger-label">Expenses</div>
                  <div className="ledger-note">flowers, supplies and services</div>
                </div>
                <div className="ledger-value"><CountUp value={expThisMonth[0].s} money /></div>
              </Link>
              <Link href="/reports" className="ledger-row">
                <div>
                  <div className="ledger-label">Profit</div>
                  <div className="ledger-note">{marginPct != null ? `${marginPct.toFixed(0)}% margin` : "no revenue yet"} · {money0(profitYear)} this year</div>
                </div>
                <div className="ledger-value" style={{ color: profitThisMonth >= 0 ? "var(--ok)" : "var(--rust)" }}><CountUp value={profitThisMonth} money /></div>
              </Link>
              <Link href="/orders?filter=unpaid" className="ledger-row">
                <div>
                  <div className="ledger-label">Waiting to be paid</div>
                  <div className="ledger-note">{unpaid[0].c} order{unpaid[0].c === 1 ? "" : "s"} not fully paid</div>
                </div>
                <div className="ledger-value"><CountUp value={unpaid[0].rev} money /></div>
              </Link>
            </div>
            <div style={{ marginTop: 22 }}>
              <RevExpChart data={series} height={96} />
              <div className="muted" style={{ marginTop: 8, display: "flex", gap: 16 }}>
                <span><span className="legend-dot" style={{ background: "var(--accent)" }} />Revenue</span>
                <span><span className="legend-dot" style={{ background: "var(--exp, #d7c2a6)" }} />Expenses</span>
                <span style={{ marginLeft: "auto" }}>last 12 months</span>
              </div>
            </div>
          </aside>
        </div>

        {sales && (
          <section className="card" style={{ marginBottom: 20 }}>
            <div className="card-title">
              Sales
              <small>pipeline and follow-ups</small>
              <span className="spacer" />
              <Link href="/crm" className="link-green" style={{ fontSize: 13 }}>Sales overview</Link>
            </div>
            <div className="ladder">
              <Link href="/crm/tasks"><div className="l-label">Follow-ups due</div><div className="l-value" style={sales.my_tasks ? { color: "var(--rust)" } : undefined}>{sales.my_tasks}</div><div className="l-note">today and overdue</div></Link>
              <Link href="/crm/b2c"><div className="l-label">New leads</div><div className="l-value">{sales.new_leads}</div><div className="l-note">not contacted yet</div></Link>
              <Link href="/crm"><div className="l-label">Open pipeline</div><div className="l-value">{money0(sales.open_value)}</div><div className="l-note">{sales.open_deals} open deal{sales.open_deals === 1 ? "" : "s"}</div></Link>
              <Link href="/crm"><div className="l-label">Won in {monthName}</div><div className="l-value">{money0(sales.won_month)}</div><div className="l-note">closed-won value</div></Link>
            </div>
          </section>
        )}

        <div className="grid grid-3" style={{ alignItems: "start" }}>
          <section className="card">
            <div className="card-title">Team sales<small>{monthName}</small></div>
            {team.every((t) => Number(t.rev) === 0) ? (
              <div className="empty">No assigned sales yet this month.</div>
            ) : (
              <Leaderboard rows={team.map((t) => ({ label: t.name, value: Number(t.rev) }))} />
            )}
            {!fulfillmentData.every((f) => f.value === 0) && (
              <div style={{ marginTop: 22, paddingTop: 18, borderTop: "1px solid var(--border)" }}>
                <Donut data={fulfillmentData} />
              </div>
            )}
          </section>

          <section className="card">
            <div className="card-title">Stems on hand<small>oldest first</small></div>
            {stock.length === 0 ? (
              <div className="empty">No stock logged. Record an intake from Inventory.</div>
            ) : (
              stock.map((s) => (
                <div className="row" key={s.variety}>
                  <div className="row-main">
                    <div className="row-title">{s.variety}</div>
                    <div className="row-sub">{s.qty} stems</div>
                  </div>
                  <div className="row-side"><FreshMeter intakeDate={s.oldest} /></div>
                </div>
              ))
            )}
            {topCustomers.length > 0 && (
              <>
                <div className="card-title" style={{ marginTop: 22, fontSize: 17 }}>Best customers</div>
                {topCustomers.map((t, i) => (
                  <div className="row" key={i}>
                    <div className="row-main">
                      <div className="row-title">
                        {t.customer_id ? <Link href={`/customers/${t.customer_id}`}>{t.customer_name}</Link> : t.customer_name}
                      </div>
                    </div>
                    <div className="row-side fig" style={{ fontSize: 16 }}>{money(t.rev)}</div>
                  </div>
                ))}
              </>
            )}
          </section>

          <section className="card">
            <div className="card-title">Recent activity</div>
            {feed.length === 0 ? (
              <div className="empty">Changes made by anyone on the team show up here.</div>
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
          </section>
        </div>
      </div>
    </>
  );
}
