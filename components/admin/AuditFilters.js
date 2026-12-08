"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { IconSearch } from "../icons";
import { addDays } from "@/lib/dates";

function presets(today) {
  return [
    ["any", "Any time", null, null],
    ["today", "Today", today, today],
    ["yesterday", "Yesterday", addDays(today, -1), addDays(today, -1)],
    ["7", "Last 7 days", addDays(today, -6), null],
    ["30", "Last 30 days", addDays(today, -29), null],
    ["month", "This month", `${today.slice(0, 8)}01`, null],
  ];
}

/* Filter bar for the audit log. Every choice goes into the URL, so a filtered view can be bookmarked or shared. */
export default function AuditFilters({ f, people, areas, actions, today }) {
  const router = useRouter();
  const [q, setQ] = useState(f.q || "");
  const P = presets(today);
  const match = P.find(([, , from, to]) => (from || null) === (f.from || null) && (to || null) === (f.to || null));
  const [custom, setCustom] = useState(!match);
  useEffect(() => { setQ(f.q || ""); }, [f.q]);
  useEffect(() => { if (!match) setCustom(true); }, [match]);

  function go(patch) {
    const v = { ...f, ...patch };
    const p = new URLSearchParams();
    if (v.q) p.set("q", v.q);
    if (v.who !== undefined) { if (v.who) p.set("who", v.who); }
    else if (f.whoId) p.set("who", String(f.whoId));
    else if (f.system) p.set("who", "system");
    if (v.area) p.set("area", v.area);
    if (v.action) p.set("action", v.action);
    if (v.from) p.set("from", v.from);
    if (v.to) p.set("to", v.to);
    router.push(`/audit${p.toString() ? `?${p.toString()}` : ""}`, { scroll: false });
  }

  function pickWhen(key) {
    if (key === "custom") { setCustom(true); return; }
    setCustom(false);
    const [, , from, to] = P.find(([k]) => k === key);
    go({ from, to });
  }

  const who = f.whoId ? String(f.whoId) : f.system ? "system" : "";
  const signins = f.area === "signin";
  const when = custom ? "custom" : match?.[0] || "any";

  return (
    <div className="filters audit-filters">
      <form className="search" role="search" onSubmit={(e) => { e.preventDefault(); go({ q: q.trim() || null }); }}>
        <IconSearch />
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)}
          placeholder={signins ? "Search email or network" : "Search the log"}
          aria-label="Search the audit log" />
      </form>
      <select value={who} onChange={(e) => go({ who: e.target.value || "" })} aria-label="Person">
        <option value="">Everyone</option>
        {people.map((p) => (
          <option key={p.id} value={String(p.id)}>{p.name}{p.active ? "" : " (access off)"}</option>
        ))}
        {!signins && <option value="system">Automatic (the app itself)</option>}
      </select>
      <select value={f.area || ""} onChange={(e) => go({ area: e.target.value || null, action: null })} aria-label="Area">
        <option value="">All areas</option>
        {areas.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
      </select>
      <select value={f.action || ""} onChange={(e) => go({ action: e.target.value || null })} aria-label="Action">
        {signins ? (
          <>
            <option value="">Every attempt</option>
            <option value="signed_in">Signed in</option>
            <option value="failed">Failed</option>
          </>
        ) : (
          <>
            <option value="">Every action</option>
            {actions.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
          </>
        )}
      </select>
      <select value={when} onChange={(e) => pickWhen(e.target.value)} aria-label="When">
        {P.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
        <option value="custom">Pick dates</option>
      </select>
      {custom && (
        <span className="audit-dates">
          <input type="date" value={f.from || ""} max={f.to || today} onChange={(e) => go({ from: e.target.value || null })} aria-label="From" />
          <span className="muted">to</span>
          <input type="date" value={f.to || ""} min={f.from || undefined} max={today} onChange={(e) => go({ to: e.target.value || null })} aria-label="To" />
        </span>
      )}
    </div>
  );
}
