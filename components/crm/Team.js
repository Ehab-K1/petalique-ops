"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "../client";
import { send, Opt, Field, money0, dateLabel, localToday } from "./kit";
import TaskList from "./TaskList";
import { stageLabel } from "@/lib/crm-constants";

const MONEY = ["revenue", "gross_profit"];

export default function Team({ rows, goals, allGoals, metrics, users, manager, memberId, personal, goalPeriod }) {
  const router = useRouter();
  const today = localToday();
  const [g, setG] = useState({ user_id: "", period: "monthly", metric: "revenue", pipeline: "all", target: "" });
  const label = Object.fromEntries(metrics);
  const goalFor = (uid, metric) => {
    const mine = goals.find((x) => x.user_id === uid && x.metric === metric);
    return mine ? Number(mine.target) : null;
  };
  const teamGoal = (metric) => goals.find((x) => x.user_id == null && x.metric === metric);
  const cols = metrics.map(([k]) => k);
  const fmt = (k, v) => (v == null ? "—" : MONEY.includes(k) ? money0(v) : Math.round(v));
  const totals = Object.fromEntries(cols.map((k) => [k, rows.reduce((s, r) => s + Number(r[k] || 0), 0)]));

  async function saveGoal(e) {
    e.preventDefault();
    const r = await send("/api/crm/goals", "POST", g);
    if (r.ok) { toast("Target saved"); setG({ ...g, target: "" }); router.refresh(); }
  }

  function cell(r, k) {
    const v = r[k];
    const t = goalFor(r.id, k);
    if (t == null || t === 0) return <td className="num" key={k}>{fmt(k, v)}</td>;
    const p = (Number(v || 0) / t) * 100;
    return (
      <td className="num" key={k}>
        <div>{fmt(k, v)} <span className="sub">/ {fmt(k, t)}</span></div>
        <div className={"kpi-bar" + (p > 100 ? " over" : "")} style={{ marginTop: 4 }}><span style={{ width: `${Math.min(100, p)}%` }} /></div>
      </td>
    );
  }

  const me = memberId ? rows.find((r) => r.id === memberId) : null;

  return (
    <>
      {manager && (
        <div className="filters">
          <select value={memberId || ""} onChange={(e) => router.push(`/crm/team${e.target.value ? `?member=${e.target.value}` : ""}`)} aria-label="Person">
            <option value="">Whole team</option><Opt pairs={users.map((u) => [String(u.id), u.name])} />
          </select>
        </div>
      )}

      {me && personal && (
        <>
          <div className="kpis">
            {["revenue", "deals_won", "calls", "meetings_booked", "quotes", "gross_profit"].map((k) => {
              const t = goalFor(me.id, k) ?? (teamGoal(k) ? null : null);
              const p = t ? (Number(me[k] || 0) / t) * 100 : null;
              return (
                <div className="card kpi" key={k}>
                  <div className="kpi-label">{label[k]}</div>
                  <div className="kpi-value">{fmt(k, me[k])}</div>
                  <div className={"kpi-sub" + (p != null && p >= 100 ? " good" : "")}>{t ? `of ${fmt(k, t)} ${goalPeriod} target` : "no personal target"}</div>
                  {p != null && <div className={"kpi-bar" + (p > 100 ? " over" : "")}><span style={{ width: `${Math.min(100, p)}%` }} /></div>}
                </div>
              );
            })}
          </div>
          <div className="grid grid-2" style={{ alignItems: "start", marginBottom: 16 }}>
            <div className="card">
              <div className="card-title">Assigned deals <span className="spacer" /><span className="muted">{personal.leads} leads owned</span></div>
              {personal.opps.length === 0 && <div className="muted">No open deals.</div>}
              {personal.opps.map((o) => (
                <Link key={o.id} href={`/crm/opportunities/${o.id}`} className="row row-link" style={{ display: "flex", padding: "6px 0" }}>
                  <div className="row-main"><div className="row-title">{o.title} · {money0(o.value)}</div>
                    <div className="row-sub">{o.pipeline.toUpperCase()} · {stageLabel(o.pipeline, o.stage)}{o.next_action ? ` · ${o.next_action}` : ""}</div></div>
                  <span className={"pill " + (o.next_follow_up && String(o.next_follow_up).slice(0, 10) < today ? "pill-rust" : "pill-gray")}>{o.next_follow_up ? dateLabel(o.next_follow_up, today) : "no step"}</span>
                </Link>
              ))}
            </div>
            <div className="card">
              <div className="card-title">Pending tasks</div>
              <TaskList tasks={personal.tasks} users={users} showLink empty="All caught up." />
            </div>
          </div>
        </>
      )}

      {manager && (
        <div className="card" style={{ padding: 0, marginBottom: 16 }}>
          <div className="table-wrap">
            <table className="dtable">
              <thead><tr><th>Team member</th>{cols.map((k) => <th key={k} className="num">{label[k].replace(" ($)", "")}</th>)}<th className="num">Win rate</th></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td><Link className="rowlink" href={`/crm/team?member=${r.id}`}>{r.name}</Link><div className="sub">{r.role}</div></td>
                    {cols.map((k) => cell(r, k))}
                    <td className="num">{r.win_rate == null ? "—" : `${Math.round(r.win_rate)}%`}</td>
                  </tr>
                ))}
                <tr>
                  <td><strong>Team</strong></td>
                  {cols.map((k) => {
                    const t = teamGoal(k);
                    const p = t ? (totals[k] / Number(t.target)) * 100 : null;
                    return <td className="num" key={k}><strong>{fmt(k, totals[k])}</strong>{t && <><span className="sub"> / {fmt(k, t.target)}</span><div className={"kpi-bar" + (p > 100 ? " over" : "")} style={{ marginTop: 4 }}><span style={{ width: `${Math.min(100, p)}%` }} /></div></>}</td>;
                  })}
                  <td />
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      )}

      {manager && (
        <div className="grid grid-2" style={{ alignItems: "start" }}>
          <div className="card">
            <div className="card-title">Set a target</div>
            <form className="stack" onSubmit={saveGoal}>
              <div className="form-grid-2">
                <Field label="For"><select value={g.user_id} onChange={(e) => setG({ ...g, user_id: e.target.value })}><option value="">Whole team</option><Opt pairs={users.map((u) => [String(u.id), u.name])} /></select></Field>
                <Field label="Period"><select value={g.period} onChange={(e) => setG({ ...g, period: e.target.value })}><Opt pairs={[["daily", "Daily"], ["weekly", "Weekly"], ["monthly", "Monthly"], ["quarterly", "Quarterly"], ["yearly", "Yearly"]]} /></select></Field>
                <Field label="Metric"><select value={g.metric} onChange={(e) => setG({ ...g, metric: e.target.value })}><Opt pairs={metrics} /></select></Field>
                <Field label="Pipeline" hint="B2B / B2C targets show on the filtered overview"><select value={g.pipeline} onChange={(e) => setG({ ...g, pipeline: e.target.value })}><Opt pairs={[["all", "Combined"], ["b2b", "B2B"], ["b2c", "B2C"]]} /></select></Field>
                <Field label="Target"><input type="number" min="0" value={g.target} onChange={(e) => setG({ ...g, target: e.target.value })} required /></Field>
              </div>
              <button className="btn btn-sm" style={{ alignSelf: "flex-start" }}>Save target</button>
            </form>
          </div>
          <div className="card">
            <div className="card-title">All targets</div>
            {allGoals.length === 0 && <div className="muted">No targets yet. A sensible start for a growing studio: 40 calls a week per person, 4 meetings booked a week, and a monthly revenue goal.</div>}
            {allGoals.map((x) => (
              <div className="row" key={x.id} style={{ padding: "6px 0" }}>
                <div className="row-main"><div className="row-title">{x.user_name || "Whole team"} · {label[x.metric]}</div>
                  <div className="row-sub">{x.period}{x.pipeline !== "all" ? ` · ${x.pipeline.toUpperCase()}` : ""} · {fmt(x.metric, x.target)}</div></div>
                <button className="btn btn-danger" onClick={async () => { await send("/api/crm/goals", "DELETE", { id: x.id }); router.refresh(); }}>Remove</button>
              </div>
            ))}
          </div>
        </div>
      )}
    </>
  );
}
