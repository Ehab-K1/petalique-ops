"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Segmented } from "../client";
import { Opt, localToday } from "./kit";
import TaskList from "./TaskList";
import TaskForm from "./TaskForm";

const BUCKETS = [
  ["calls", "Calls to make", (t) => t.type === "call"],
  ["emails", "Emails to prepare", (t) => ["email", "message"].includes(t.type)],
  ["meetings", "Meetings", (t) => t.type === "meeting"],
  ["proposal", "Proposal follow-ups", (t) => t.type === "proposal_follow_up"],
  ["quote", "Quote follow-ups", (t) => t.type === "quote_follow_up"],
  ["renewal", "Contract renewals", (t) => t.type === "contract_renewal"],
  ["ops", "Deliveries & payments", (t) => ["delivery", "payment"].includes(t.type)],
  ["occasion", "Occasion reminders", (t) => t.type === "occasion"],
];

function plus(iso, n) {
  const d = new Date(iso + "T00:00:00"); d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export default function Tasks({ tasks, targets, users, me, canAssign }) {
  const today = localToday();
  const [who, setWho] = useState("mine");
  const [bucket, setBucket] = useState("");
  const [layout, setLayout] = useState("list");
  const [creating, setCreating] = useState(false);
  const [cal, setCal] = useState(() => { const d = new Date(); return [d.getFullYear(), d.getMonth()]; });

  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    if (p.get("new")) setCreating(true);
    if (p.get("who") === "all") setWho("");
    const b = p.get("type");
    if (b && BUCKETS.some(([k]) => k === b)) setBucket(b);
  }, []);

  // "Mine" includes unassigned work (e.g. a fresh web inquiry) so nothing falls through the cracks
  const whoList = useMemo(() => tasks.filter((t) => {
    if (who === "none") return !t.assignee_id;
    if (who === "mine") return !t.assignee_id || t.assignee_id === me.id;
    return !who || String(t.assignee_id) === who;
  }), [tasks, who, me.id]);
  const list = useMemo(() => (bucket ? whoList.filter(BUCKETS.find(([k]) => k === bucket)[2]) : whoList), [whoList, bucket]);

  const open = list.filter((t) => t.status !== "done");
  const d = (t) => (t.due_date ? String(t.due_date).slice(0, 10) : "");
  const groups = [
    ["Overdue", open.filter((t) => d(t) && d(t) < today && t.status === "open"), "overdue"],
    ["Due today", open.filter((t) => d(t) === today && t.status === "open")],
    ["Next 7 days", open.filter((t) => d(t) > today && d(t) <= plus(today, 7) && t.status === "open")],
    ["Later", open.filter((t) => (!d(t) || d(t) > plus(today, 7)) && t.status === "open")],
    ["Paused (cadence on hold)", open.filter((t) => t.status === "paused")],
    ["Completed — last 14 days", list.filter((t) => t.status === "done").reverse()],
  ];
  const counts = Object.fromEntries(BUCKETS.map(([k, , f]) => [k, whoList.filter((t) => t.status === "open" && f(t)).length]));

  const [cy, cm] = cal;
  const calendar = (() => {
    const first = new Date(cy, cm, 1);
    const cells = [];
    for (let i = 0; i < first.getDay(); i++) cells.push(null);
    for (let x = 1; x <= new Date(cy, cm + 1, 0).getDate(); x++) cells.push(x);
    const by = {};
    for (const t of list) if (t.status !== "cancelled" && d(t)) (by[d(t)] = by[d(t)] || []).push(t);
    return (
      <div className="card">
        <div className="cal-head">
          <button className="btn btn-ghost btn-sm" onClick={() => setCal(cm === 0 ? [cy - 1, 11] : [cy, cm - 1])}>← Prev</button>
          <div className="cal-month">{first.toLocaleDateString("en-CA", { month: "long", year: "numeric" })}</div>
          <button className="btn btn-ghost btn-sm" onClick={() => setCal(cm === 11 ? [cy + 1, 0] : [cy, cm + 1])}>Next →</button>
        </div>
        <div className="cal-grid">
          {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((x) => <div className="cal-dow" key={x}>{x}</div>)}
          {cells.map((x, i) => {
            if (x === null) return <div key={`e${i}`} className="cal-day dim" />;
            const key = `${cy}-${String(cm + 1).padStart(2, "0")}-${String(x).padStart(2, "0")}`;
            const ev = by[key] || [];
            return (
              <div key={key} className={"cal-day" + (key === today ? " today" : "")}>
                <div className="cal-day-num">{x}</div>
                {ev.slice(0, 3).map((t) => {
                  const href = t.opportunity_id ? `/crm/opportunities/${t.opportunity_id}` : t.contact_id ? `/crm/contacts/${t.contact_id}` : t.account_id ? `/crm/accounts/${t.account_id}` : "/crm/tasks";
                  const cls = t.status === "done" ? "ev-done" : key < today ? "ev-overdue" : t.type === "meeting" ? "ev-pickup" : "";
                  return <Link key={t.id} href={href} className={"cal-event " + cls} title={`${t.title}${t.related_label ? ` — ${t.related_label}` : ""}`}>{t.due_time ? `${t.due_time} ` : ""}{t.title}</Link>;
                })}
                {ev.length > 3 && <div className="cal-more">+{ev.length - 3} more</div>}
              </div>
            );
          })}
        </div>
      </div>
    );
  })();

  return (
    <>
      <div className="kpis">
        <div className="card kpi"><div className="kpi-label">Overdue</div><div className="kpi-value" style={groups[0][1].length ? { color: "var(--rust)" } : undefined}>{groups[0][1].length}</div></div>
        <div className="card kpi"><div className="kpi-label">Due today</div><div className="kpi-value">{groups[1][1].length}</div></div>
        <div className="card kpi"><div className="kpi-label">Next 7 days</div><div className="kpi-value">{groups[2][1].length}</div></div>
        <div className="card kpi"><div className="kpi-label">Completed (14 days)</div><div className="kpi-value">{groups[5][1].length}</div></div>
      </div>
      <div className="filters">
        <select value={who} onChange={(e) => setWho(e.target.value)} aria-label="Assigned to">
          <option value="mine">Mine + unassigned</option><option value={String(me.id)}>Only mine</option><option value="">Everyone</option><option value="none">Unassigned</option>
          <Opt pairs={users.filter((u) => u.id !== me.id).map((u) => [String(u.id), u.name])} />
        </select>
        <Segmented options={[["list", "List"], ["calendar", "Calendar"]]} value={layout} onChange={setLayout} />
        <button className="btn btn-sm" onClick={() => setCreating(true)}>+ New task</button>
      </div>
      <div className="chip-group" style={{ marginBottom: 12 }}>
        <button className={"chip" + (bucket === "" ? " on" : "")} onClick={() => setBucket("")}>All</button>
        {BUCKETS.map(([k, l]) => <button key={k} className={"chip" + (bucket === k ? " on" : "")} onClick={() => setBucket(k)}>{l}{counts[k] ? ` · ${counts[k]}` : ""}</button>)}
      </div>
      {layout === "calendar" ? calendar : (
        <div className="card">
          {groups.every(([, g]) => g.length === 0) && <div className="empty">Nothing here. {who ? "Switch to “Everyone” to see the team's tasks." : ""}</div>}
          {groups.map(([label, g, cls]) => g.length > 0 && (
            <div key={label} style={{ marginBottom: 12 }}>
              <div className={"group-label" + (cls ? ` ${cls}` : "")}>{label} · {g.length}</div>
              <TaskList tasks={g} users={users} showLink />
            </div>
          ))}
        </div>
      )}
      {creating && <TaskForm users={users} targets={targets} canAssign={canAssign} onClose={() => setCreating(false)} />}
    </>
  );
}
