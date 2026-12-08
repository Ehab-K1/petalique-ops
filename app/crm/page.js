import Nav from "@/components/Nav";
import Link from "next/link";
import { Suspense } from "react";
import { requireUser } from "@/lib/auth";
import { db, getCrmSettings } from "@/lib/db";
import { can } from "@/lib/permissions";
import { loadUsers, plain } from "@/lib/crm-queries";
import { salesMetrics, resolveRange } from "@/lib/metrics";
import { SalesSubNav } from "@/components/crm/kit";
import SalesFilters from "@/components/crm/SalesFilters";
import { BarChart } from "@/components/ui";
import { todayISO } from "@/lib/dates";

export const dynamic = "force-dynamic";

const m0 = (n) => "$" + Math.round(Number(n || 0)).toLocaleString("en-CA");
const pct = (n) => (n == null ? "—" : `${Number(n).toFixed(0)}%`);

function Kpi({ label, value, sub, tone, bar, href }) {
  const body = (
    <div className="card kpi">
      <div className="kpi-label">{label}</div>
      <div className="kpi-value">{value}</div>
      {sub && <div className={"kpi-sub" + (tone ? ` ${tone}` : "")}>{sub}</div>}
      {bar != null && <div className={"kpi-bar" + (bar > 100 ? " over" : "")}><span style={{ width: `${Math.min(100, Math.max(0, bar))}%` }} /></div>}
    </div>
  );
  return href ? <Link href={href}>{body}</Link> : body;
}

function StatRow({ label, value, sub, tone, href }) {
  const body = (
    <>
      <div><div className="sl-label">{label}</div>{sub && <div className="sl-sub">{sub}</div>}</div>
      <div className={"sl-value" + (tone ? ` ${tone}` : "")}>{value}</div>
    </>
  );
  return href
    ? <Link href={href} className="statlist-row">{body}</Link>
    : <div className="statlist-row">{body}</div>;
}

export default async function SalesOverview({ searchParams }) {
  const user = await requireUser();
  const sp = await searchParams;
  const sql = await db();
  const __today = todayISO(); // studio-local date (the database clock is UTC)
  const crm = await getCrmSettings(sql);
  const viewAll = can(user, "crm.view_all", crm);
  const range = resolveRange(sp);
  const pipeline = ["b2b", "b2c"].includes(sp?.pipeline) ? sp.pipeline : "all";
  // staff without "see everything" get their own numbers
  const owner = viewAll ? (parseInt(sp?.owner, 10) || null) : user.id;
  const [m, users] = await Promise.all([
    salesMetrics(sql, crm, { ...range, pipeline, ownerId: owner, source: sp?.source || "", category: sp?.category || "" }),
    loadUsers(sql),
  ]);
  // six-month closed-won trend
  const trend = await sql`SELECT to_char(date_trunc('month', won_at), 'Mon') AS label, date_trunc('month', won_at) AS m,
      COALESCE(SUM(value),0)::numeric AS v FROM opportunities
    WHERE deleted_at IS NULL AND status = 'won' AND won_at >= date_trunc('month', ${__today}::date) - interval '5 months'
      AND (${pipeline === "all" ? null : pipeline}::text IS NULL OR pipeline = ${pipeline === "all" ? null : pipeline})
      AND (${owner}::int IS NULL OR owner_id = ${owner}::int)
    GROUP BY 1, 2 ORDER BY 2`;
  const months = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - i);
    const label = d.toLocaleDateString("en-US", { month: "short" });
    months.push({ label, value: Number(trend.find((t) => t.label === label)?.v || 0) });
  }
  const targetTone = m.attainment == null ? "" : m.attainment >= 100 ? "good" : m.attainment < 50 ? "bad" : "";
  const isB2C = pipeline === "b2c";

  return (
    <>
      <Nav user={user} />
      <div className="page">
        <div className="page-title">Sales overview</div>
        <div className="page-sub">{range.label}{pipeline !== "all" ? ` · ${pipeline.toUpperCase()}` : " · B2B + B2C"}{!viewAll ? " · your numbers" : owner ? ` · ${users.find((u) => u.id === owner)?.name}` : ""} · live from orders, invoices, payments and the pipeline.</div>
        <SalesSubNav canTeam={can(user, "crm.team", crm)} />
        <Suspense><SalesFilters users={plain(viewAll ? users : [])} showOwner={viewAll} /></Suspense>

        <div className="card" style={{ padding: 0, marginBottom: 16 }}
          title="Four separate measures of the same money moving through the business — they are never added together.">
          <div className="ladder">
            <div><div className="l-label">Closed-won</div><div className="l-value">{m0(m.closedWon)}</div><div className="l-note">{m.dealsWon} deal{m.dealsWon === 1 ? "" : "s"} won · sales value</div></div>
            <div><div className="l-label">Booked orders</div><div className="l-value">{m0(m.booked)}</div><div className="l-note">{m.bookedCount} orders created</div></div>
            <div><div className="l-label">Invoiced</div><div className="l-value">{m0(m.invoiced)}</div><div className="l-note">invoices issued</div></div>
            <div><div className="l-label">Collected</div><div className="l-value">{m0(m.collected)}</div><div className="l-note">payments received</div></div>
          </div>
        </div>
        <div className="kpis">
          <Kpi label="Sales target" value={m.target ? m0(m.target) : "Not set"} sub={m.target ? `${pct(m.attainment)} attained${m.targetFrom ? ` · pro-rated from the ${m.targetFrom} target` : ""}` : "set one in Team & targets"} tone={targetTone} bar={m.attainment} href="/crm/team" />
          <Kpi label="Gap to target" value={m.gap == null ? "—" : m.gap <= 0 ? "Hit" : m0(m.gap)} sub={m.gap != null && m.gap > 0 ? `forecast covers ${m0(Math.max(0, m.forecast - m.closedWon))} of it` : null} />
          <Kpi label="Revenue forecast" value={m0(m.forecast)} sub="won + weighted deals expected to close this period" />
          <Kpi label="Open pipeline" value={m0(m.openValue)} sub={`${m.openCount} open deals`} href={`/crm/${isB2C ? "b2c" : "b2b"}`} />
          <Kpi label="Weighted pipeline" value={m0(m.weighted)} sub="value × stage probability" />
          <Kpi label="Est. gross profit (booked)" value={m0(m.estGrossProfit)} sub={m.booked ? `estimated on ${m0(m.estimatedOn)} of ${m0(m.booked)} booked` : "no orders yet"} />
        </div>

        <div className="grid grid-2" style={{ alignItems: "start", marginBottom: 16 }}>
          <div className="card">
            <div className="card-title">Activity</div>
            <div className="statlist">
              <StatRow label="New leads" value={m.newLeads} sub={`${m.newOpps} new deals`} href="/crm/leads" />
              <StatRow label="Outreach" value={m.outreach} sub={`${m.calls} calls · ${m.messages} messages`} href="/crm/activities" />
              <StatRow label="Decision-maker conversations" value={m.conversations} />
              <StatRow label="Meetings booked" value={m.meetingsBooked} sub={`${m.meetingsCompleted} completed`} />
              <StatRow label="Quotes issued" value={m.quotesIssued} sub={`${pct(m.quoteConversion)} accepted`} />
              <StatRow label="New customers" value={m.newCustomers} sub={`${m.returningCustomers} returning`} />
            </div>
          </div>
          <div className="card">
            <div className="card-title">Outcomes</div>
            <div className="statlist">
              <StatRow label="Deals won" value={m.dealsWon} sub={`${m.dealsLost} lost`} />
              <StatRow label="Win rate" value={pct(m.winRate)} />
              <StatRow label="Average deal" value={m0(m.avgDeal)} />
              <StatRow label="Average sales cycle" value={m.cycleDays == null ? "—" : `${Math.round(m.cycleDays)}d`} sub="first touch → won" />
              {!isB2C && viewAll && <StatRow label="Active contract revenue" value={`${m0(m.contractMonthly)}/mo`} href="/crm/contracts" />}
              {!isB2C && viewAll && <StatRow label="Renewals coming up" value={m.renewalCount} sub={m.renewalCount ? `${m0(m.renewalValue)}/mo up for renewal` : "none due in the next 45 days"} tone={m.renewalCount ? "bad" : ""} href="/crm/contracts?status=renewal_due" />}
            </div>
          </div>
        </div>

        <div className="grid grid-2" style={{ alignItems: "start" }}>
          <div className="card">
            <div className="card-title">Conversion<small>deals created {range.label.toLowerCase()}, by the furthest stage they reached</small></div>
            {m.funnel.map((f) => {
              const max = Math.max(1, ...f.stages.map((s) => s.n));
              return (
                <div key={f.pipeline} style={{ marginBottom: 12 }}>
                  {m.funnel.length > 1 && <div className="group-label">{f.pipeline.toUpperCase()} · {f.total} deal{f.total === 1 ? "" : "s"}</div>}
                  {f.total === 0 && <div className="muted">No {f.pipeline.toUpperCase()} deals created in this period.</div>}
                  <div className="funnel">
                    {f.stages.map((s, i) => (
                      <div className="funnel-row" key={s.key}>
                        <span>{s.label}</span>
                        <div className="funnel-track"><div className="funnel-fill" style={{ width: `${(s.n / max) * 100}%`, opacity: 1 - i * 0.06 }} /></div>
                        <span className="fv">{s.n}{i > 0 && f.stages[0].n ? ` · ${Math.round((s.n / Math.max(1, f.stages[0].n)) * 100)}%` : ""}</span>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
          <div className="stack" style={{ gap: 14 }}>
            <div className="card">
              <div className="card-title">Closed-won, last 6 months</div>
              <BarChart data={months} />
            </div>
            <div className="card">
              <div className="card-title">Why deals were lost</div>
              {m.lostReasons.length === 0 ? <div className="muted">No lost deals in this period.</div> : m.lostReasons.map((r) => (
                <div key={r.reason} className="funnel-row" style={{ gridTemplateColumns: "1fr 60px" }}><span>{r.reason}</span><span className="fv">{r.n}</span></div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
