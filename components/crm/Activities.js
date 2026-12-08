"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "../client";
import { Opt, send, localToday } from "./kit";
import LogActivity from "./LogActivity";
import { ACTIVITY_TYPES, ACTIVITY_LABEL, OUTCOMES, OUTCOME_LABEL, CALL_TYPES, MESSAGE_TYPES, CONVERSATION_OUTCOMES } from "@/lib/crm-constants";

export default function Activities({ acts, targets, users, me, days }) {
  const router = useRouter();
  const today = localToday();
  const [logging, setLogging] = useState(false);
  const [who, setWho] = useState("");
  const [type, setType] = useState("");
  const [outcome, setOutcome] = useState("");
  const [pipe, setPipe] = useState("");
  const [q, setQ] = useState("");

  useEffect(() => { if (new URLSearchParams(window.location.search).get("new")) setLogging(true); }, []);

  const list = useMemo(() => acts.filter((a) => {
    if (who && String(a.owner_id) !== who) return false;
    if (type && a.type !== type) return false;
    if (outcome && a.outcome !== outcome) return false;
    if (pipe && a.pipeline !== pipe) return false;
    if (q && ![a.related_label, a.notes, a.subject].filter(Boolean).some((v) => v.toLowerCase().includes(q.toLowerCase()))) return false;
    return true;
  }), [acts, who, type, outcome, pipe, q]);

  const isToday = (a) => {
    const d = new Date(a.occurred_at);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}` === today;
  };
  const todayList = list.filter(isToday);
  const k = (arr) => ({
    calls: arr.filter((a) => CALL_TYPES.includes(a.type)).length,
    msgs: arr.filter((a) => MESSAGE_TYPES.includes(a.type)).length,
    convos: arr.filter((a) => CONVERSATION_OUTCOMES.includes(a.outcome) || ["meeting", "discovery_call", "connected_call"].includes(a.type)).length,
    meetings: arr.filter((a) => a.outcome === "meeting_booked").length,
  });
  const t = k(todayList);
  const p = k(list);

  async function remove(a) {
    const r = await send("/api/crm/activities", "DELETE", { id: a.id });
    if (r.ok) { toast("Removed"); router.refresh(); }
  }

  return (
    <>
      <div className="kpis">
        <div className="card kpi"><div className="kpi-label">Calls today</div><div className="kpi-value">{t.calls}</div><div className="kpi-sub">{p.calls} in {days} days</div></div>
        <div className="card kpi"><div className="kpi-label">Messages &amp; emails today</div><div className="kpi-value">{t.msgs}</div><div className="kpi-sub">{p.msgs} in {days} days</div></div>
        <div className="card kpi"><div className="kpi-label">Real conversations today</div><div className="kpi-value">{t.convos}</div><div className="kpi-sub">{p.calls ? Math.round((p.convos / Math.max(1, p.calls + p.msgs)) * 100) : 0}% of touches convert to a conversation</div></div>
        <div className="card kpi"><div className="kpi-label">Meetings booked today</div><div className="kpi-value">{t.meetings}</div><div className="kpi-sub">{p.meetings} in {days} days</div></div>
      </div>
      <div className="filters">
        <button className="btn btn-sm" onClick={() => setLogging(true)}>+ Log activity</button>
        <div className="search">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="11" cy="11" r="7" /><path d="M21 21l-4.3-4.3" /></svg>
          <input placeholder="Search notes or names…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search activities" />
        </div>
        <select value={who} onChange={(e) => setWho(e.target.value)} aria-label="Team member"><option value="">Everyone</option><option value={String(me.id)}>Me</option><Opt pairs={users.filter((u) => u.id !== me.id).map((u) => [String(u.id), u.name])} /></select>
        <select value={type} onChange={(e) => setType(e.target.value)} aria-label="Type"><option value="">All types</option><Opt pairs={ACTIVITY_TYPES.map(([a, b]) => [a, b])} /></select>
        <select value={outcome} onChange={(e) => setOutcome(e.target.value)} aria-label="Outcome"><option value="">Any outcome</option><Opt pairs={OUTCOMES} /></select>
        <select value={pipe} onChange={(e) => setPipe(e.target.value)} aria-label="Pipeline"><option value="">B2B + B2C</option><option value="b2b">B2B</option><option value="b2c">B2C</option></select>
        <select value={days} onChange={(e) => router.push(`/crm/activities?days=${e.target.value}`)} aria-label="Period">
          <option value="7">Last 7 days</option><option value="30">Last 30 days</option><option value="90">Last 90 days</option><option value="365">Last 12 months</option>
        </select>
      </div>
      <div className="card" style={{ padding: 0 }}>
        <div className="table-wrap">
          <table className="dtable">
            <thead><tr><th>When</th><th>Type</th><th>With</th><th>Outcome</th><th>Notes</th><th>Next action</th><th>By</th><th></th></tr></thead>
            <tbody>
              {list.map((a) => (
                <tr key={a.id}>
                  <td style={{ whiteSpace: "nowrap" }}>{new Date(a.occurred_at).toLocaleString("en-CA", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</td>
                  <td>{ACTIVITY_LABEL[a.type] || a.type}<div className="sub">{a.channel}</div></td>
                  <td>{a.opportunity_id ? <Link className="rowlink" href={`/crm/opportunities/${a.opportunity_id}`}>{a.related_label}</Link>
                    : a.contact_id ? <Link className="rowlink" href={`/crm/contacts/${a.contact_id}`}>{a.related_label}</Link>
                    : a.account_id ? <Link className="rowlink" href={`/crm/accounts/${a.account_id}`}>{a.related_label}</Link>
                    : a.customer_id ? <Link className="rowlink" href={`/customers/${a.customer_id}`}>{a.related_label}</Link> : "—"}
                    {a.pipeline && <div className="sub">{a.pipeline.toUpperCase()}</div>}</td>
                  <td>{a.outcome ? <span className={"pill " + (["meeting_booked", "interested"].includes(a.outcome) ? "pill-green" : a.outcome === "not_interested" ? "pill-rust" : "pill-gray")}>{OUTCOME_LABEL[a.outcome]}</span> : "—"}</td>
                  <td style={{ maxWidth: 320 }}>{a.subject && <strong>{a.subject} </strong>}{(a.notes || "").slice(0, 160)}{(a.notes || "").length > 160 ? "…" : ""}</td>
                  <td>{a.next_action || "—"}</td>
                  <td>{a.owner_name || "—"}</td>
                  <td>{a.owner_id === me.id && <button className="btn btn-danger" onClick={() => remove(a)}>Remove</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {list.length === 0 && <div className="empty">No activity in this period. Log your first call with “+ Log activity”.</div>}
        </div>
      </div>
      {logging && <LogActivity targets={targets} onClose={() => setLogging(false)} />}
    </>
  );
}
