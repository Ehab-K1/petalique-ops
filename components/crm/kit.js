"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { toast } from "../client";

/* Small shared building blocks for the Sales CRM screens. */

export async function send(url, method, body, { quiet = false } = {}) {
  try {
    const res = await fetch(url, {
      method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}),
    });
    const data = await res.json().catch(() => ({}));
    // 409 with a duplicates list is handled by the form itself; other 409s ("already in progress") are shown
    if (!res.ok && !quiet && !(res.status === 409 && data.duplicates)) toast(data.error || "Something went wrong", "err");
    return { ok: res.ok, status: res.status, data };
  } catch {
    if (!quiet) toast("Connection problem — check your internet and try again", "err");
    return { ok: false, status: 0, data: {} };
  }
}

export function newKey() {
  if (typeof crypto !== "undefined" && crypto.randomUUID) return crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function Opt({ pairs, blank }) {
  return (
    <>
      {blank !== undefined && <option value="">{blank}</option>}
      {pairs.map((p) => {
        const [v, l] = Array.isArray(p) ? p : [p, p];
        return <option key={v} value={v}>{l}</option>;
      })}
    </>
  );
}

export function Field({ label, children, hint, wide }) {
  return (
    <label className="field" style={wide ? { gridColumn: "1 / -1" } : undefined}>
      <span>{label}</span>
      {children}
      {hint && <div className="field-hint">{hint}</div>}
    </label>
  );
}

export function SalesSubNav({ canTeam = true }) {
  const path = usePathname();
  const links = [
    ["/crm", "Overview"],
    ["/crm/team", "Team & targets"],
    ["/crm/retention", "Retention"],
    ["/crm/reports", "Sales reports"],
    ["/crm/settings", "CRM settings"],
  ].filter(([h]) => canTeam || !["/crm/team", "/crm/settings"].includes(h));
  return (
    <div className="subnav">
      {links.map(([h, l]) => (
        <Link key={h} href={h} className={path === h ? "on" : ""}>{l}</Link>
      ))}
    </div>
  );
}

export function Dupes({ list }) {
  if (!list?.length) return null;
  const href = (d) => d.type === "account" ? `/crm/accounts/${d.id}` : d.type === "contact" ? `/crm/contacts/${d.id}` : `/customers/${d.id}`;
  const label = { account: "business", contact: "lead", customer: "customer" };
  return (
    <div className="dup-box">
      Possible duplicate:{" "}
      {list.map((d, i) => (
        <span key={`${d.type}${d.id}`}>
          {i > 0 && ", "}
          <Link href={href(d)} target="_blank">{d.label}</Link> ({label[d.type]}, {d.why})
        </span>
      ))}
    </div>
  );
}

export const PRIO_LABEL = { hot: "Hot", high: "High", medium: "Medium", low: "Low" };

export function fmtWhen(ts) {
  if (!ts) return "—";
  const d = new Date(ts);
  if (isNaN(d.getTime())) return "—";
  const mins = Math.floor((Date.now() - d.getTime()) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 30) return `${days}d ago`;
  return d.toLocaleDateString("en-CA", { month: "short", day: "numeric", year: "numeric" });
}

export function dateLabel(iso, today) {
  if (!iso) return "—";
  const s = String(iso).slice(0, 10);
  const t = today || localToday();
  if (s === t) return "Today";
  const d = new Date(s + "T00:00:00");
  const tt = new Date(t + "T00:00:00");
  const diff = Math.round((d - tt) / 86400000);
  if (diff === 1) return "Tomorrow";
  if (diff === -1) return "Yesterday";
  if (diff < 0) return `${-diff}d overdue`;
  if (diff < 7) return d.toLocaleDateString("en-CA", { weekday: "short" });
  return d.toLocaleDateString("en-CA", { month: "short", day: "numeric" });
}

export function localToday() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function money0(n) {
  const v = Number(n || 0);
  return "$" + v.toLocaleString("en-CA", { maximumFractionDigits: 0 });
}
