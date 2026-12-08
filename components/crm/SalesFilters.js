"use client";

import { useRouter, usePathname, useSearchParams } from "next/navigation";
import { Opt } from "./kit";
import { LEAD_SOURCES, CUSTOMER_CATEGORIES } from "@/lib/crm-constants";

/* URL-driven filters so every view is shareable and survives refresh. */
export default function SalesFilters({ users, showPipeline = true, showOwner = true, showSource = true, showCategory = true }) {
  const router = useRouter();
  const path = usePathname();
  const sp = useSearchParams();
  const get = (k, d = "") => sp.get(k) || d;
  function set(k, v) {
    const p = new URLSearchParams(sp.toString());
    if (v) p.set(k, v); else p.delete(k);
    if (k === "period" && v !== "custom") { p.delete("from"); p.delete("to"); }
    router.push(`${path}?${p.toString()}`);
  }
  const period = get("period", get("from") ? "custom" : "monthly");
  return (
    <div className="filters">
      {showPipeline && (
        <div className="seg">
          {[["", "Combined"], ["b2b", "B2B"], ["b2c", "B2C"]].map(([v, l]) => (
            <button key={v} type="button" className={get("pipeline") === v ? "on" : ""} onClick={() => set("pipeline", v)}>{l}</button>
          ))}
        </div>
      )}
      <select value={period} onChange={(e) => set("period", e.target.value)} aria-label="Period">
        <Opt pairs={[["daily", "Today"], ["weekly", "This week"], ["monthly", "This month"], ["quarterly", "This quarter"], ["yearly", "This year"], ["custom", "Custom dates"]]} />
      </select>
      {period === "custom" && <>
        <input type="date" value={get("from")} onChange={(e) => set("from", e.target.value)} aria-label="From" />
        <input type="date" value={get("to")} onChange={(e) => set("to", e.target.value)} aria-label="To" />
      </>}
      {showOwner && <select value={get("owner")} onChange={(e) => set("owner", e.target.value)} aria-label="Team member"><option value="">Whole team</option><Opt pairs={users.map((u) => [String(u.id), u.name])} /></select>}
      {showSource && <select value={get("source")} onChange={(e) => set("source", e.target.value)} aria-label="Lead source"><option value="">All sources</option><Opt pairs={LEAD_SOURCES} /></select>}
      {showCategory && <select value={get("category")} onChange={(e) => set("category", e.target.value)} aria-label="Customer category"><option value="">All customer types</option><Opt pairs={CUSTOMER_CATEGORIES} /></select>}
    </div>
  );
}
